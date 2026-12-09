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
  periodCodeFromDate,
  getOrCreatePeriod,
  buildPeriodDefaults,
  recordsOfPeriod,
  summarize,
  computePeriodSummary,
  assertRecordEditable,
  assertRecordsEditable,
  assertBodyEditable,
  assertOrderEditable,
} = require('../../services/periodGuard');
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

// beforeWrite 钩子：锁账 + 锁费 + 放单锁定三重拦截
async function beforeWrite(req, item, body) {
  if (!item) {
    await assertBodyEditable(body || {});
    await assertFeeStatusTransitionAllowed(req, body);
    if (body && body.orderId) {
      const order = await Order.findByPk(body.orderId, { attributes: ['id', 'releaseStatus'] });
      assertOrderNotReleaseLocked(order, 'create', null, body);
    }
    return;
  }
  const list = Array.isArray(item) ? item : [item];
  const action = body ? 'update' : 'delete';
  if (body) await assertFeeStatusTransitionAllowed(req, body);
  const orderIds = [...new Set(list.map((r) => r.orderId).filter(Boolean))];
  const orders = orderIds.length
    ? await Order.findAll({ where: { id: { [Op.in]: orderIds } }, attributes: ['id', 'releaseStatus'] })
    : [];
  const orderMap = new Map(orders.map((o) => [o.id, o]));
  for (const rec of list) {
    if (!(rec instanceof FinanceRecord)) continue;
    await assertRecordEditable(rec);
    await assertFeeUnlockedForUser(req, rec);
    assertOrderNotReleaseLocked(orderMap.get(rec.orderId), action, rec, body);
  }
  if (!Array.isArray(item) && body && body.settleMonth) {
    await assertBodyEditable(body);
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
});

// 财务汇总：应收/应付/已收/已付/利润（聚合逻辑在 financeService.summarizeRecords）
const summary = asyncHandler(async (req, res) => {
  const finalWhere = await scopedWhere(req, {});
  const data = await finance.getFinancialSummary(finalWhere);
  ok(res, data);
});

// 月度应收应付趋势
const monthlyTrend = asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const start = new Date(`${year}-01-01`);
  const end = new Date(`${year + 1}-01-01`);
  const baseWhere = { createdAt: { [Op.gte]: start, [Op.lt]: end } };
  const finalWhere = await scopedWhere(req, baseWhere);
  const data = await finance.getMonthlyTrend(year, finalWhere);
  ok(res, data);
});

// 利润对比（环比/同比）
const profitCompare = asyncHandler(async (req, res) => {
  const type = req.query.type === 'yoy' ? 'yoy' : 'mom';
  const now = new Date();
  const rangeStart =
    type === 'yoy'
      ? new Date(now.getFullYear() - 1, now.getMonth(), 1)
      : new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const baseWhere = { createdAt: { [Op.gte]: rangeStart, [Op.lt]: rangeEnd } };
  const finalWhere = await scopedWhere(req, baseWhere);
  const data = await finance.getProfitCompare(finalWhere, type);
  ok(res, data);
});

// Excel 导出财务流水
const exportExcel = asyncHandler(async (req, res) => {
  const finalWhere = await scopedWhere(req, {});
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
  const base = (req.query.base || 'USD').toUpperCase();
  // B2 数据隔离：汇总仅统计当前用户可见范围的财务记录（admin=all 不受限）
  const where = await scopedWhere(req, {});
  const data = await financeSummaryByCurrency(base, where);
  ok(res, data);
});

// B6 客户信用额度校验
const creditCheck = asyncHandler(async (req, res) => {
  const { customerId } = req.params;
  // B2 数据隔离：仅允许查询当前用户可见范围内的客户（admin=all 不受限）
  const customer = await scopedFindOne(req, Customer, { id: customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const base = (req.query.base || 'CNY').toUpperCase();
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
  const list = items.filter((i) => {
    if (!i) return false;
    const calcAmt =
      i.unitPrice != null && i.unitPrice !== ''
        ? Number(i.unitPrice) * Number(i.quantity ?? 1)
        : Number(i.amount);
    return Number.isFinite(calcAmt) && calcAmt > 0;
  });
  if (!list.length) return fail(res, '费用明细金额均为空', 1, 400);
  // 锁账 + 放单锁定拦截：订单级 + 逐项结算月份
  await assertOrderEditable(orderId);
  for (const it of list) {
    assertOrderNotReleaseLocked(order, 'create', null, it);
    if (it.settleMonth) await assertBodyEditable({ settleMonth: it.settleMonth });
  }
  const rows = await withOrderLock(order.id, async (transaction, lockedOrder) => {
    for (const it of list) assertOrderNotReleaseLocked(lockedOrder, 'create', null, it);
    return FinanceRecord.bulkCreate(
      list.map((it) => ({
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
        settleMonth: it.settleMonth || null,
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
  const finalWhere = await scopedWhere(req, { direction: 'receivable' });
  const data = await finance.getAgAging(finalWhere);
  ok(res, data);
});

// 红字冲销：创建一笔与原记录金额相等、方向相反的冲销记录，并将原记录标记为已冲销
// POST /finance/:id/reverse { reason? }
const reverse = asyncHandler(async (req, res) => {
  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);
  const reason = ((req.body || {}).reason || '').toString().trim() || '红字冲销';

  const { rec, reverseRecord } = await withOrderLock(preRec.orderId, async (t, lockedOrder) => {
    const lockedRec = await FinanceRecord.findByPk(preRec.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!lockedRec) {
      throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    }
    await assertRecordEditable(lockedRec);
    await assertFeeUnlockedForUser(req, lockedRec);
    assertOrderNotReleaseLocked(lockedOrder, 'reverse', lockedRec);
    if (lockedRec.status === 'paid' || lockedRec.status === 'waived') {
      throw Object.assign(new Error('已完成记录不可冲销'), { status: 400 });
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

    const reverseDir = lockedRec.direction === 'receivable' ? 'payable' : 'receivable';
    const revRec = await FinanceRecord.create(
      {
        orderId: lockedRec.orderId,
        direction: reverseDir,
        category: lockedRec.category,
        description: `[红冲] ${lockedRec.description}（${reason}）`,
        amount: lockedRec.amount,
        currency: lockedRec.currency,
        exchangeRate: lockedRec.exchangeRate,
        localAmount: lockedRec.localAmount
          ? Number(-Math.abs(Number(lockedRec.localAmount)).toFixed(2))
          : null,
        status: 'paid',
        counterpartyId: lockedRec.counterpartyId,
        dueDate: lockedRec.dueDate,
        settleMonth: lockedRec.settleMonth,
        remark: `冲销原记录 #${lockedRec.id}，${reason}`,
        groupId: lockedRec.groupId,
        ownerId: req.user?.id || lockedRec.ownerId,
        reverseRef: lockedRec.id,
        reverseType: 'full',
        reversedAt: new Date(),
        reversedBy: req.user?.id || null,
        reversedReason: reason,
      },
      { transaction: t }
    );

    await lockedRec.update(
      {
        status: 'paid',
        paidAmount: lockedRec.amount,
        paidAt: new Date(),
        remark: (lockedRec.remark || '') + ` [已冲销 ${new Date().toISOString().slice(0, 10)}]`,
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
  ok(res, { reversals, original });
});

// 财务锁费：POST /finance/:id/lock
const lockFee = asyncHandler(async (req, res) => {
  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  await assertRecordEditable(rec);
  await rec.update({
    feeStatus: 'locked',
    confirmedBy: req.user?.id || null,
    confirmedAt: new Date(),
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

// 财务解锁：POST /finance/:id/unlock
const unlockFee = asyncHandler(async (req, res) => {
  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  await assertRecordEditable(rec);
  await rec.update({ feeStatus: 'draft' });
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

// 按订单一键锁费：POST /finance/orders/:orderId/lock-fees
const lockOrderFees = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const lockedCount = await withOrderLock(order.id, async (t) => {
    const fees = await FinanceRecord.findAll({
      where: { orderId: order.id, feeStatus: { [Op.ne]: 'locked' } },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    await assertRecordsEditable(fees);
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
