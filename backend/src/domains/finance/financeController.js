const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const {
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  Invoice,
  AccountingPeriod,
  PaymentRecord,
  CompanyProfile,
  CompanyAccount,
  InvoiceTitle,
  User,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, asyncHandler, genCode } = require('../../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne } = require('../../middleware/dataScope');
const { exportBuffer } = require('../../services/exportService');
const { sequelize } = require('../../services/dataAccess');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../../services/currencyService');
const currencySvc = require('../../services/currencyService');
const finance = require('./financeService');
const {
  resolveDefaultSettleMonth,
  assertPeriodOpen,
  assertRecordEditable,
  assertRecordsEditable,
} = require('../../services/periodGuard');
const { PaymentAllocation } = require('../../services/dataAccess');
const { toLocalDateString, monthStartDate, nextMonthCode } = require('../../utils/dateUtils');
const reconciliation = require('./reconciliationService');
const { nextNumber } = require('../../services/numberingService');
const events = require('../../services/eventBus');
const auditService = require('../../core/auditService'); // A1/A2 加固：财务合规操作审计留痕
const { withOrderLock } = require('../../core/orderLock');
const {
  assertFeeUnlockedForUser,
  assertFeeStatusTransitionAllowed,
  assertOrderNotReleaseLocked,
} = require('./financeGuards');
const { isModuleEnabled } = require('../../services/uiConfigService');
const { assertFinanceRecordPatchAllowed, assertFinanceMutable } = require('./settlementGuards');
const {
  shouldMaskProfit,
  maskFinancialSummary,
  maskFinanceRecord,
  maskFinanceRecords,
} = require('../../services/profitMaskService');

// beforeWrite 钩子：脱敏防护 + 禁止手工负额 + 已核销/已开票防篡改 + 锁账 + 锁费 + 放单锁定
async function beforeWrite(req, item, body) {
  const masked = await shouldMaskProfit(req);
  const releaseLockOn = await isModuleEnabled('release_lock');
  if (!item) {
    if (masked && body?.direction === 'receivable') {
      const err = new Error('当前岗位已启用应收脱敏，仅允许维护应付成本');
      err.status = 403;
      throw err;
    }
    if (body && (Number(body.amount) < 0 || Number(body.unitPrice) < 0)) {
      const err = new Error('普通新增费用不允许录入负数，调减或冲销请提交费用更改单或使用红字冲销');
      err.status = 400;
      throw err;
    }
    if (body?.category === 'commission') {
      const err = new Error('佣金/返佣类费用由佣金模块确认后自动生成，不能在财务总账手工新建');
      err.status = 400;
      throw err;
    }
    // 新建：实收金额、核销状态、发票号、冲销标记不允许在创建时直接写入；归属人只能是登录用户本人（attachOwnership 已注入）
    assertFinanceRecordPatchAllowed(null, body, { createOwnerId: req.user?.id });
    await assertFeeStatusTransitionAllowed(req, body);
    const order =
      body && body.orderId
        ? await Order.findByPk(body.orderId, {
            attributes: ['id', 'status', 'releaseStatus', 'atd', 'etd'],
          })
        : null;
    if (order && order.status === 'cancelled') {
      const err = new Error('订单已取消，禁止新增费用');
      err.status = 409;
      throw err;
    }
    const resolvedMonth = await resolveDefaultSettleMonth({
      order,
      requestedSettleMonth: body?.settleMonth || null,
    });
    if (body) body.settleMonth = resolvedMonth;
    await assertPeriodOpen(String(resolvedMonth).slice(0, 7));
    if (releaseLockOn && order) {
      assertOrderNotReleaseLocked(order, 'create', null, body);
    }
    return;
  }
  const list = Array.isArray(item) ? item : [item];
  const action = body ? 'update' : 'delete';
  if (body) await assertFeeStatusTransitionAllowed(req, body);
  if (body && body.amount !== undefined && Number(body.amount) < 0) {
    const err = new Error('不允许直接修改为负数金额，请提交费用更改单');
    err.status = 400;
    throw err;
  }
  const orderIds = [...new Set(list.map((r) => r.orderId).filter(Boolean))];
  const orders = orderIds.length
    ? await Order.findAll({
        where: { id: { [Op.in]: orderIds } },
        attributes: ['id', 'releaseStatus'],
      })
    : [];
  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const feeIds = list.filter((r) => r instanceof FinanceRecord).map((r) => r.id);
  const activeAllocFeeIds = new Set();
  if (feeIds.length && PaymentAllocation && typeof PaymentAllocation.findAll === 'function') {
    const allocs = await PaymentAllocation.findAll({
      where: { financeRecordId: { [Op.in]: feeIds }, status: 'active' },
      attributes: ['financeRecordId'],
    }).catch(() => []);
    for (const a of allocs) activeAllocFeeIds.add(Number(a.financeRecordId));
  }
  for (const rec of list) {
    if (!(rec instanceof FinanceRecord)) continue;
    if (masked && (rec.direction === 'receivable' || body?.direction === 'receivable')) {
      const err = new Error('当前岗位已启用应收脱敏，仅允许维护应付成本');
      err.status = 403;
      throw err;
    }
    if (body) assertFinanceRecordPatchAllowed(rec, body);
    // 佣金类费用由佣金模块生成并关联，禁止在总账直接删除、改成佣金类别或改动金额/单价/数量/币种/方向/往来单位/订单
    if (body && rec.category !== 'commission' && body.category === 'commission') {
      const err = new Error('不能将普通费用改为佣金/返佣类别，请使用佣金模块管理');
      err.status = 400;
      throw err;
    }
    if (rec.category === 'commission') {
      const isFieldChanged = (k) => {
        if (body[k] === undefined) return false;
        const before = rec[k];
        const after = body[k];
        if (before == null && after == null) return false;
        if (k === 'currency') {
          return (
            String(before || '')
              .trim()
              .toUpperCase() !==
            String(after || '')
              .trim()
              .toUpperCase()
          );
        }
        if (['amount', 'unitPrice', 'quantity', 'counterpartyId', 'orderId'].includes(k)) {
          if (before == null || after == null || before === '' || after === '') {
            return String(before ?? '') !== String(after ?? '');
          }
          return Math.abs(Number(before) - Number(after)) > 1e-6;
        }
        return String(before ?? '') !== String(after ?? '');
      };
      const protectedKeys = [
        'amount',
        'unitPrice',
        'quantity',
        'currency',
        'direction',
        'category',
        'orderId',
        'counterpartyId',
      ];
      const touched = !body || protectedKeys.some(isFieldChanged);
      if (touched) {
        const err = new Error(
          body
            ? '佣金类费用的金额与币种请在佣金模块确认前调整'
            : '佣金类费用由佣金模块管理，不能直接删除'
        );
        err.status = 400;
        throw err;
      }
    }
    assertFinanceMutable(rec, action, body, {
      hasActiveAllocations: activeAllocFeeIds.has(Number(rec.id)),
    });
    await assertRecordEditable(rec);
    if (body && body.settleMonth !== undefined) {
      if (body.settleMonth === null || body.settleMonth === '') {
        await assertRecordEditable({ createdAt: rec.createdAt });
      } else {
        await assertPeriodOpen(String(body.settleMonth).slice(0, 7));
      }
    }
    await assertFeeUnlockedForUser(req, rec);
    if (releaseLockOn) assertOrderNotReleaseLocked(orderMap.get(rec.orderId), action, rec, body);
  }
}

const base = crudController({
  name: 'finance',
  model: FinanceRecord,
  searchFields: ['description', 'invoiceNo'],
  includes: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  order: [['id', 'DESC']],
  scoped: true,
  beforeWrite,
  beforeRestore: async (_req, item) => assertRecordEditable(item),
});

// 财务汇总：应收/应付/已收/已付/利润（聚合逻辑在 financeService.summarizeRecords）
const summary = asyncHandler(async (req, res) => {
  const finalWhere = await scopedWhere(req, {});
  const data = await finance.getFinancialSummary(finalWhere);
  ok(res, (await shouldMaskProfit(req)) ? maskFinancialSummary(data) : data);
});

// 月度应收应付趋势（统一按 settleMonth 口径，为空回退 createdAt）
const monthlyTrend = asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const start = new Date(year, 0, 1);
  const end = new Date(year + 1, 0, 1);
  const startStr = `${year}-01-01`;
  const endStr = `${year + 1}-01-01`;
  const baseWhere = {
    [Op.or]: [
      { settleMonth: { [Op.gte]: startStr, [Op.lt]: endStr } },
      { settleMonth: null, createdAt: { [Op.gte]: start, [Op.lt]: end } },
    ],
  };
  const finalWhere = await scopedWhere(req, baseWhere);
  const data = await finance.getMonthlyTrend(year, finalWhere);
  if (await shouldMaskProfit(req)) {
    const maskedRows = Array.isArray(data)
      ? data.map((m) => ({
          ...m,
          receivable: null,
          received: null,
          profit: null,
          _profitMasked: true,
        }))
      : data;
    return ok(res, maskedRows);
  }
  ok(res, data);
});

// 利润对比（环比/同比，统一按 settleMonth 口径，为空回退 createdAt）
const profitCompare = asyncHandler(async (req, res) => {
  const type = req.query.type === 'yoy' ? 'yoy' : 'mom';
  const now = new Date();
  const rangeStart =
    type === 'yoy'
      ? new Date(now.getFullYear() - 1, now.getMonth(), 1)
      : new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const startStr = toLocalDateString(rangeStart);
  const endStr = monthStartDate(nextMonthCode(toLocalDateString(now).slice(0, 7)));
  const baseWhere = {
    [Op.or]: [
      { settleMonth: { [Op.gte]: startStr, [Op.lt]: endStr } },
      { settleMonth: null, createdAt: { [Op.gte]: rangeStart, [Op.lt]: rangeEnd } },
    ],
  };
  const finalWhere = await scopedWhere(req, baseWhere);
  const data = await finance.getProfitCompare(finalWhere, type);
  ok(res, (await shouldMaskProfit(req)) ? maskFinancialSummary(data) : data);
});

// Excel 导出财务流水
const exportExcel = asyncHandler(async (req, res) => {
  const masked = await shouldMaskProfit(req);
  const finalWhere = await scopedWhere(req, masked ? { direction: 'payable' } : {});
  const rows = await FinanceRecord.findAll({
    where: finalWhere,
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    order: [['id', 'DESC']],
  });
  const data = rows.map((r) => ({
    orderNo: r.order?.orderNo || '',
    方向: r.direction === 'receivable' ? '应收' : '应付',
    费用类别: r.category,
    说明: r.description,
    币种: r.currency,
    金额: Number(r.amount),
    已收付: Number(r.paidAmount),
    状态: r.status,
    开票号: r.invoiceNo || '',
  }));
  const buf = await exportBuffer(
    data,
    [
      { header: '订单号', key: 'orderNo', width: 18 },
      { header: '方向', key: '方向', width: 8 },
      { header: '费用类别', key: '费用类别', width: 16 },
      { header: '说明', key: '说明', width: 30 },
      { header: '币种', key: '币种', width: 8 },
      { header: '金额', key: '金额', width: 14 },
      { header: '已收付', key: '已收付', width: 14 },
      { header: '状态', key: '状态', width: 10 },
      { header: '开票号', key: '开票号', width: 16 },
    ],
    '财务流水'
  );
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="finance.xlsx"');
  res.send(Buffer.from(buf));
});

// B6 多币种汇总：按币种分组并换算为基准币种
const currencySummary = asyncHandler(async (req, res) => {
  const base = req.query.base ? String(req.query.base).toUpperCase() : undefined;
  const masked = await shouldMaskProfit(req);
  // B2 数据隔离 + 脱敏：汇总仅统计当前用户可见范围的财务记录；脱敏岗仅统计应付
  const where = await scopedWhere(req, masked ? { direction: 'payable' } : {});
  const data = await financeSummaryByCurrency(base, where);
  if (masked && data && typeof data === 'object') {
    return ok(res, {
      ...data,
      list: Array.isArray(data.list)
        ? data.list.map((row) => ({
            ...row,
            receivable: null,
            received: null,
            receivableBase: null,
            receivedBase: null,
            _profitMasked: true,
          }))
        : [],
      total: data.total
        ? { ...data.total, receivable: null, received: null }
        : { receivable: null, received: null, payable: 0, paid: 0 },
      _profitMasked: true,
    });
  }
  ok(res, data);
});

// B6 客户信用额度校验
const creditCheck = asyncHandler(async (req, res) => {
  const { customerId } = req.params;
  // B2 数据隔离：仅允许查询当前用户可见范围内的客户（admin=all 不受限）
  const customer = await scopedFindOne(req, Customer, { id: customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const base = req.query.base ? String(req.query.base).toUpperCase() : undefined;
  const data = await checkCustomerCredit(customerId, base);
  ok(res, data);
});

// N1 批量创建费用：POST /finance/batch { orderId, items: [{direction,category,description,amount,currency,dueDate,settleMonth}] }
// 走锁账拦截 + 模型钩子汇率折算 + 事件总线（finance.created 逐条）
const batchCreate = asyncHandler(async (req, res) => {
  const { orderId, items } = req.body || {};
  if (!orderId) return fail(res, '缺少订单号', 1, 400);
  if (!Array.isArray(items) || !items.length) return fail(res, '缺少费用明细', 1, 400);
  const order = await scopedFindOne(req, Order, { id: orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  if (order.status === 'cancelled') return fail(res, '订单已取消，禁止批量新增费用', 1, 409);
  const list = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (!it) continue;
    const calcAmt =
      it.unitPrice != null && it.unitPrice !== ''
        ? Number(it.unitPrice) * Number(it.quantity ?? 1)
        : Number(it.amount);
    if (!Number.isFinite(calcAmt) || calcAmt <= 0) {
      return fail(
        res,
        `第 ${i + 1} 行费用金额必须大于 0（调减或红冲请走更改单或红字冲销）`,
        1,
        400
      );
    }
    list.push(it);
  }
  if (!list.length) return fail(res, '费用明细金额均为空', 1, 400);
  const masked = await shouldMaskProfit(req);
  if (masked && list.some((it) => it.direction !== 'payable')) {
    return fail(res, '当前岗位已启用应收脱敏，仅允许维护应付成本', 1, 403);
  }
  if (list.some((it) => it.category === 'commission')) {
    return fail(res, '佣金/返佣类费用由佣金模块管理，不能在财务总账批量新建', 1, 400);
  }
  const releaseLockOn = await isModuleEnabled('release_lock');
  const preparedItems = [];
  for (const it of list) {
    if (releaseLockOn) assertOrderNotReleaseLocked(order, 'create', null, it);
    const settleMonth = await resolveDefaultSettleMonth({
      order,
      requestedSettleMonth: it.settleMonth || null,
    });
    await assertPeriodOpen(String(settleMonth).slice(0, 7));
    preparedItems.push({ ...it, settleMonth });
  }
  const rows = await withOrderLock(order.id, async (transaction, lockedOrder) => {
    if (releaseLockOn) {
      for (const it of preparedItems) assertOrderNotReleaseLocked(lockedOrder, 'create', null, it);
    }
    return FinanceRecord.bulkCreate(
      preparedItems.map((it) => ({
        orderId,
        direction: it.direction === 'payable' ? 'payable' : 'receivable',
        category: it.category || 'other',
        transportScope: it.transportScope || null,
        description: String(it.description || '').slice(0, 255),
        unitPrice: it.unitPrice ?? null,
        quantity: it.quantity ?? 1,
        unitType: it.unitType || null,
        amount: Number(it.amount) || 0,
        currency: String(it.currency || 'USD')
          .toUpperCase()
          .slice(0, 10),
        exchangeRate: it.exchangeRate ?? null,
        exchangeRateMode: it.exchangeRateMode || 'locked',
        dueDate: it.dueDate || null,
        settleMonth: it.settleMonth,
        counterpartyId: it.counterpartyId ?? (it.direction === 'payable' ? null : order.customerId),
        recordType: 'normal',
        remark: String(it.remark || '').slice(0, 500),
        groupId: req.user?.groupId || null,
        ownerId: req.user?.id || null,
      })),
      { validate: true, individualHooks: true, transaction }
    );
  });
  for (const r of rows)
    events.emit('finance.created', { id: r.id, data: r.toJSON(), user: req.user });
  ok(res, { count: rows.length }, `已创建 ${rows.length} 条费用`);
});

// N5 AR 账龄：按客户聚合未收（应收-已收），账龄分桶 0-30/31-60/61-90/90+/已结清
// 口径：dueDate 优先（未设到期日按 createdAt）；未收原币 = amount - paidAmount；本币未收 = localAmount * (1 - paidAmount/amount)
// 聚合逻辑在 financeService.bucketAgAging
const aging = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return ok(res, { list: [], summary: { total: null }, buckets: {}, _profitMasked: true });
  }
  const finalWhere = await scopedWhere(req, { ...CUSTOMER_RECEIVABLE });
  const data = await finance.getAgAging(finalWhere);
  ok(res, data);
});

// 红字冲销：创建一笔与原记录金额相等、方向相反的冲销记录，并将原记录标记为已冲销
// POST /finance/:id/reverse { reason? }
const reverse = asyncHandler(async (req, res) => {
  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);
  const reason = ((req.body || {}).reason || '').toString().trim() || '红字冲销';
  // 脱敏岗位仅允许维护应付成本，禁止经红字冲销改写应收
  if (preRec.direction === 'receivable' && (await shouldMaskProfit(req))) {
    return fail(res, '当前岗位已启用应收脱敏，仅允许维护应付成本', 1, 403);
  }

  const { rec, reverseRecord } = await withOrderLock(preRec.orderId, async (t, lockedOrder) => {
    const lockedRec = await FinanceRecord.findByPk(preRec.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!lockedRec) {
      throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    }
    await assertRecordEditable(lockedRec, { transaction: t });
    await assertFeeUnlockedForUser(req, lockedRec);
    assertOrderNotReleaseLocked(lockedOrder, 'reverse', lockedRec);
    if (Number(lockedRec.paidAmount) > 0) {
      // 已有实收/实付的记录若被红冲，原记录会被写成“全额已收”，客户已付款项随即失去对应费用
      throw Object.assign(
        new Error('该记录已有实收/实付金额，请先反核销或冲销相关收付款，再进行红字冲销'),
        { status: 400 }
      );
    }
    if (lockedRec.status === 'paid' || lockedRec.status === 'waived') {
      throw Object.assign(new Error('已完成记录不可冲销'), { status: 400 });
    }
    if (lockedRec.category === 'commission') {
      throw Object.assign(new Error('佣金/返佣类费用由佣金模块管理，禁止在财务总账直接红字冲销'), {
        status: 400,
      });
    }
    if (lockedRec.reverseRef) {
      throw Object.assign(new Error('该记录已是冲销记录，不可再次冲销'), { status: 400 });
    }
    const existingReverse = await FinanceRecord.findOne({
      where: { reverseRef: lockedRec.id },
      transaction: t,
    });
    if (existingReverse) {
      throw Object.assign(new Error('该记录已被冲销，请勿重复操作'), { status: 400 });
    }

    // 同方向红字负额冲销：消除原“反方向正数”导致的应收/应付双向虚增
    const negAmt = Number((-Math.abs(Number(lockedRec.amount))).toFixed(2));
    const negLocal =
      lockedRec.localAmount != null
        ? Number((-Math.abs(Number(lockedRec.localAmount))).toFixed(2))
        : null;
    const revAt = new Date();
    const revRec = await FinanceRecord.create(
      {
        orderId: lockedRec.orderId,
        direction: lockedRec.direction,
        category: lockedRec.category,
        transportScope: lockedRec.transportScope,
        description: `[红冲] ${lockedRec.description}（${reason}）`,
        amount: negAmt,
        currency: lockedRec.currency,
        exchangeRate: lockedRec.exchangeRate,
        localAmount: negLocal,
        status: 'paid',
        paidAmount: negAmt,
        paidAt: revAt,
        counterpartyId: lockedRec.counterpartyId,
        dueDate: lockedRec.dueDate,
        settleMonth: lockedRec.settleMonth || monthStartDate(toLocalDateString(revAt).slice(0, 7)),
        recordType: 'reversal',
        adjustRefId: lockedRec.id,
        invoiceAdjustStatus: lockedRec.invoiceNo ? 'pending' : 'none',
        remark: `同方向红冲原记录 #${lockedRec.id}，${reason}`,
        groupId: lockedRec.groupId,
        ownerId: req.user?.id || lockedRec.ownerId,
        reverseRef: lockedRec.id,
        reverseType: 'full',
        reversedAt: revAt,
        reversedBy: req.user?.id || null,
        reversedReason: reason,
      },
      { transaction: t }
    );

    await lockedRec.update(
      {
        status: 'paid',
        paidAmount: lockedRec.amount,
        paidAt: revAt,
        reversedAt: revAt,
        reversedBy: req.user?.id || null,
        reversedReason: reason,
        remark: (lockedRec.remark || '') + ` [已红冲 ${toLocalDateString(revAt)}]`,
      },
      { transaction: t }
    );

    return { rec: lockedRec, reverseRecord: revRec };
  });

  events.emit('finance.created', {
    id: reverseRecord.id,
    data: reverseRecord.toJSON(),
    user: req.user,
  });
  events.emit('finance.updated', { id: rec.id, data: rec.toJSON(), user: req.user });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'red_letter_reversal',
    targetId: rec.id,
    summary: `红字冲销原记录 #${rec.id}，金额 ${Number(rec.amount)} ${rec.currency}，原因：${reason}`,
  });

  ok(res, { original: rec.toJSON(), reversed: reverseRecord.toJSON() }, '红字冲销成功');
});

// 查询冲销记录：GET /finance/:id/reversals
const getReversals = asyncHandler(async (req, res) => {
  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  // 查找该记录的所有冲销记录
  const reversals = await FinanceRecord.findAll({ where: { reverseRef: rec.id } });
  // 如果该记录本身就是冲销记录，查找原记录
  let original = null;
  if (rec.reverseRef) {
    original = await FinanceRecord.findByPk(rec.reverseRef, {
      attributes: [
        'id',
        'orderId',
        'direction',
        'category',
        'description',
        'amount',
        'currency',
        'status',
      ],
    });
  }
  const masked = await shouldMaskProfit(req);
  ok(res, {
    reversals: masked ? maskFinanceRecords(reversals) : reversals,
    original: masked && original ? maskFinanceRecord(original) : original,
  });
});

// 财务锁费：POST /finance/:id/lock（加订单行锁防并发竞态，跳过已豁免/红冲记录）
const lockFee = asyncHandler(async (req, res) => {
  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);
  const rec = await withOrderLock(preRec.orderId, async (t) => {
    const locked = await FinanceRecord.findByPk(preRec.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!locked) throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    await assertRecordEditable(locked, { transaction: t });
    if (locked.status === 'waived' || locked.recordType === 'reversal') {
      throw Object.assign(new Error('已豁免或红冲记录无需锁定'), { status: 400 });
    }
    await locked.update(
      { feeStatus: 'locked', confirmedBy: req.user?.id || null, confirmedAt: new Date() },
      { transaction: t }
    );
    return locked;
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'fee_lock',
    targetId: rec.id,
    summary: `锁定费用 #${rec.id}（${rec.direction} ${Number(rec.amount)} ${rec.currency}）`,
  });
  ok(res, rec, '费用已锁定');
});

// 财务解锁：POST /finance/:id/unlock（加订单行锁；已放单/已交付订单禁止解锁应收费用）
const unlockFee = asyncHandler(async (req, res) => {
  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);
  const releaseLockOn = await isModuleEnabled('release_lock');
  const rec = await withOrderLock(preRec.orderId, async (t, lockedOrder) => {
    const locked = await FinanceRecord.findByPk(preRec.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!locked) throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    await assertRecordEditable(locked, { transaction: t });
    if (
      releaseLockOn &&
      locked.direction === 'receivable' &&
      lockedOrder &&
      ['approved', 'delivered'].includes(lockedOrder.releaseStatus)
    ) {
      throw Object.assign(
        new Error('订单已批准放单或已交付，禁止解锁应收费用；如需调账请提交费用更改单或先撤销放单'),
        { status: 409 }
      );
    }
    await locked.update({ feeStatus: 'draft' }, { transaction: t });
    return locked;
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'fee_unlock',
    targetId: rec.id,
    summary: `解锁费用 #${rec.id}`,
  });
  ok(res, rec, '费用已解锁');
});

// 按订单一键锁费：POST /finance/orders/:orderId/lock-fees（跳过 waived 与红冲记录）
const lockOrderFees = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const lockedCount = await withOrderLock(order.id, async (t) => {
    const fees = await FinanceRecord.findAll({
      where: {
        orderId: order.id,
        feeStatus: { [Op.ne]: 'locked' },
        status: { [Op.ne]: 'waived' },
        recordType: { [Op.ne]: 'reversal' },
      },
      order: [['id', 'ASC']],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    await assertRecordsEditable(fees, { transaction: t });
    const now = new Date();
    for (const f of fees) {
      await f.update(
        { feeStatus: 'locked', confirmedBy: req.user?.id || null, confirmedAt: now },
        { transaction: t }
      );
    }
    return fees.length;
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'order_fees_lock',
    targetId: order.id,
    summary: `订单 ${order.orderNo} 整票锁定 ${lockedCount} 条费用`,
  });
  ok(res, { orderId: order.id, lockedCount }, `已锁定 ${lockedCount} 条费用`);
});

module.exports = {
  ...base,
  // 单条详情覆盖：脱敏岗位自动隐藏 AR 应收金额/单价，保留 AP 应付成本
  get: asyncHandler(async (req, res) => {
    const where = await scopedWhere(req, { id: req.params.id });
    const rec = await FinanceRecord.findOne({
      where,
      include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    });
    if (!rec) return fail(res, '费用记录不存在', 1, 404);
    ok(res, (await shouldMaskProfit(req)) ? maskFinanceRecord(rec) : rec);
  }),
  // 列表接口覆盖：脱敏岗位自动隐藏 AR 应收金额/单价
  list: asyncHandler(async (req, res) => {
    const { getPagination } = require('../../utils/response');
    const { page, pageSize, offset, limit } = getPagination(req.query);
    const where = {};
    if (req.query.direction) where.direction = req.query.direction;
    if (req.query.status) where.status = req.query.status;
    if (req.query.orderId) where.orderId = req.query.orderId;
    if (req.query.currency) where.currency = req.query.currency;
    if (req.query.keyword) {
      where[Op.or] = ['description', 'invoiceNo'].map((f) => ({
        [f]: { [Op.like]: `%${req.query.keyword}%` },
      }));
    }
    const finalWhere = await scopedWhere(req, where);
    const { rows, count } = await FinanceRecord.findAndCountAll({
      where: finalWhere,
      include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
      order: [['id', 'DESC']],
      offset,
      limit,
      distinct: true,
    });
    const masked = await shouldMaskProfit(req);
    ok(res, { list: masked ? maskFinanceRecords(rows) : rows, total: count, page, pageSize });
  }),
  summary,
  monthlyTrend,
  profitCompare,
  exportExcel,
  currencySummary,
  creditCheck,
  batchCreate,
  aging,
  reverse,
  getReversals,
  lockFee,
  unlockFee,
  lockOrderFees,
};
