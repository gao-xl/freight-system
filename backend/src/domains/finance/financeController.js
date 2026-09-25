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
  buildDigitalTaxExcel,
  validateInvoice,
  countRemarkChars,
  getTaxInfo,
  TAX_CODE_MAP,
  TRANSPORT_MODE_MAP,
} = require('../../services/digitalTaxInvoiceService');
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

// beforeWrite 钩子：锁账拦截（落入已锁账期则拒绝写操作）
async function beforeWrite(req, item, body) {
  // 新增：按目标结算月份校验
  if (!item) {
    await assertBodyEditable(body || {});
    return;
  }
  const list = Array.isArray(item) ? item : [item];
  for (const rec of list) {
    if (rec instanceof FinanceRecord) await assertRecordEditable(rec);
  }
  // 编辑时若将结算月份改到已锁账期，一并拦截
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
  const list = items.filter((i) => i && Number(i.amount) > 0);
  if (!list.length) return fail(res, '费用明细金额均为空', 1, 400);
  // 锁账拦截：订单级 + 逐项结算月份
  await assertOrderEditable(orderId);
  for (const it of list) {
    if (it.settleMonth) await assertBodyEditable({ settleMonth: it.settleMonth });
  }
  const rows = await FinanceRecord.bulkCreate(
    list.map((it) => ({
      orderId,
      direction: it.direction === 'payable' ? 'payable' : 'receivable',
      category: it.category || 'other',
      transportScope: it.transportScope || null,
      description: String(it.description || '').slice(0, 255),
      amount: Number(it.amount) || 0,
      currency: String(it.currency || 'USD')
        .toUpperCase()
        .slice(0, 10),
      dueDate: it.dueDate || null,
      settleMonth: it.settleMonth || null,
      remark: String(it.remark || '').slice(0, 500),
      groupId: req.user?.groupId || null,
      ownerId: req.user?.id || null,
    })),
    { validate: true, individualHooks: true }
  ); // individualHooks 触发每条 beforeCreate 汇率折算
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
  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  await assertRecordEditable(rec);
  if (rec.status === 'paid' || rec.status === 'waived')
    return fail(res, '已完成记录不可冲销', 1, 400);
  if (rec.reverseRef) return fail(res, '该记录已是冲销记录，不可再次冲销', 1, 400);

  // 查找是否存在已冲销的记录（防止重复冲销）
  const existingReverse = await FinanceRecord.findOne({ where: { reverseRef: rec.id } });
  if (existingReverse) return fail(res, '该记录已被冲销，请勿重复操作', 1, 400);

  const reason = ((req.body || {}).reason || '').toString().trim() || '红字冲销';

  const t = await sequelize.transaction();
  try {
    // 1. 创建冲销记录（方向相反、金额相同、币种一致）
    const reverseDir = rec.direction === 'receivable' ? 'payable' : 'receivable';
    const reverseRecord = await FinanceRecord.create(
      {
        orderId: rec.orderId,
        direction: reverseDir,
        category: rec.category,
        description: `[红冲] ${rec.description}（${reason}）`,
        amount: rec.amount,
        currency: rec.currency,
        exchangeRate: rec.exchangeRate,
        localAmount: rec.localAmount ? Number(-Math.abs(Number(rec.localAmount)).toFixed(2)) : null,
        status: 'paid', // 冲销记录直接标记为已完成
        counterpartyId: rec.counterpartyId,
        dueDate: rec.dueDate,
        settleMonth: rec.settleMonth,
        remark: `冲销原记录 #${rec.id}，${reason}`,
        groupId: rec.groupId,
        ownerId: req.user?.id || rec.ownerId,
        // 冲销关联
        reverseRef: rec.id,
        reverseType: 'full',
        reversedAt: new Date(),
        reversedBy: req.user?.id || null,
        reversedReason: reason,
      },
      { transaction: t }
    );

    // 2. 将原记录标记为已冲销（保留原记录，不删除）
    await rec.update(
      {
        status: 'paid',
        paidAmount: rec.amount, // 全额冲销
        paidAt: new Date(),
        remark: (rec.remark || '') + ` [已冲销 ${new Date().toISOString().slice(0, 10)}]`,
      },
      { transaction: t }
    );

    await t.commit();
    events.emit('finance.created', {
      id: reverseRecord.id,
      data: reverseRecord.toJSON(),
      user: req.user,
    });
    events.emit('finance.updated', { id: rec.id, data: rec.toJSON(), user: req.user });
    // A2 审计：红字冲销直接影响账务，事务提交后留痕
    await auditService.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'red_letter_reversal',
      targetId: rec.id,
      summary: `红字冲销原记录 #${rec.id}，金额 ${Number(rec.amount)} ${rec.currency}，原因：${reason}`,
    });

    ok(res, { original: rec.toJSON(), reversed: reverseRecord.toJSON() }, '红字冲销成功');
  } catch (e) {
    await t.rollback();
    throw e;
  }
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

// 凭证同步：推流到财务系统
const pushVoucher = asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || !ids.length) return fail(res, '请选择要推送的费用记录', 1, 400);

  const feeWhere = await scopedWhere(req, { id: { [Op.in]: ids } });
  const fees = await FinanceRecord.findAll({
    where: feeWhere,
    include: [{ model: require('../../models').Order, as: 'order' }],
  });

  if (!fees.length) return fail(res, '未找到合法的费用记录', 1, 404);

  // 构建标准凭证 Payload
  const voucherLines = fees.map((f) => {
    return {
      id: f.id,
      direction: f.direction,
      amount: Number(f.amount),
      currency: f.currency,
      localAmount: Number(f.localAmount),
      exchangeRate: Number(f.exchangeRate),
      accountCode: f.direction === 'receivable' ? '1122' : '2202', // 简单映射：1122应收账款, 2202应付账款
      description: f.description || `单号 ${f.order ? f.order.orderNo : '无'} 费用`,
      partnerId: f.counterpartyId,
      date: f.createdAt.toISOString().slice(0, 10),
    };
  });

  const voucherPayload = {
    voucherId: `VOUCHER-${Date.now()}`,
    date: new Date().toISOString().slice(0, 10),
    lines: voucherLines,
    totalLocalAmount: voucherLines.reduce(
      (acc, l) => acc + (l.direction === 'receivable' ? l.localAmount : -l.localAmount),
      0
    ),
    source: 'FREIGHT_SYSTEM',
  };

  try {
    const { IntegrationClient } = require('../../integrations');
    const client = await IntegrationClient.get('finance');
    // 如果没有抛异常且启用了配置，就会 send
    await client.send(voucherPayload);
    ok(res, { voucherId: voucherPayload.voucherId, lines: voucherLines.length }, '凭证推送成功');
  } catch (err) {
    if (err.message.includes('未启用')) {
      // 优雅降级，如果未配置真实财务系统，做 Mock 记录
      console.log(
        '[Mock Finance Sync] Push Voucher Payload:',
        JSON.stringify(voucherPayload, null, 2)
      );
      return ok(
        res,
        { voucherId: voucherPayload.voucherId, lines: voucherLines.length, mock: true },
        '凭证生成成功（模拟推送）'
      );
    }
    throw err;
  }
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
  pushVoucher,
};
