const {
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  Invoice,
  AccountingPeriod,
  PaymentRecord,
  PaymentTransaction,
  CompanyProfile,
  CompanyAccount,
  InvoiceTitle,
  User,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, asyncHandler, genCode, getPagination } = require('../../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne, getScope } = require('../../middleware/dataScope');
const { IntegrationClient } = require('../../integrations');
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

// 发票联动：发票 items 关联费用全部结清 → 发票置 paid
async function syncInvoiceStatusByNo(invoiceNo, t) {
  const inv = await Invoice.findOne({ where: { invoiceNo }, transaction: t });
  if (!inv || inv.status !== 'issued') return;
  const items = parseJsonArray(inv.items);
  if (!items.length) return;
  const feeIds = items.map((i) => i.financeId).filter(Boolean);
  const fees = await FinanceRecord.findAll({ where: { id: { [Op.in]: feeIds } }, transaction: t });
  if (fees.length && fees.every((f) => f.status === 'paid' || f.status === 'waived')) {
    await inv.update({ status: 'paid' }, { transaction: t });
  }
}

// 安全解析 JSON 数组（缺失/非法 JSON 回退为空数组）
function parseJsonArray(str) {
  try {
    const v = JSON.parse(str || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// 收款/付款核销（累加 paidAmount 并更新状态）
const writeoff = asyncHandler(async (req, res) => {
  const { amount, remark } = req.body;
  const amt = Number(amount);
  if (!amt || amt <= 0) return fail(res, '核销金额必须大于 0', 1, 400);

  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  await assertRecordEditable(rec);
  if (rec.status === 'paid' || rec.status === 'waived')
    return fail(res, '该记录已完成，无需核销', 1, 400);

  const total = Number(rec.amount);
  const paidPrev = Number(rec.paidAmount);
  const newPaid = Math.min(paidPrev + amt, total);
  const status = newPaid >= total ? 'paid' : 'partial';

  await rec.update({
    paidAmount: newPaid,
    status,
    paidAt: status === 'paid' ? new Date() : rec.paidAt,
    remark: remark || rec.remark,
  });
  ok(res, { ...rec.toJSON(), applied: newPaid - paidPrev, leftover: total - newPaid }, '核销成功');
});

// 批量核销（批量记为已收付）：POST /finance/batch-writeoff { ids: [] }
const batchWriteoff = asyncHandler(async (req, res) => {
  const { ids, amount } = req.body;
  const idList = (Array.isArray(ids) ? ids : String(ids || '').split(','))
    .map(Number)
    .filter((n) => n > 0);
  if (!idList.length) return fail(res, '请先选择要核销的费用记录', 1, 400);
  const fixedAmt = amount ? Number(amount) : null;
  const fsWhere = await scopedWhere(req, { id: { [Op.in]: idList } });
  const recs = await FinanceRecord.findAll({ where: fsWhere });
  await assertRecordsEditable(recs);
  const done = [],
    skipped = [];
  for (const rec of recs) {
    if (rec.status === 'paid' || rec.status === 'waived') {
      skipped.push(rec.id);
      continue;
    }
    const total = Number(rec.amount);
    const paidPrev = Number(rec.paidAmount);
    const newPaid = fixedAmt ? Math.min(paidPrev + fixedAmt, total) : total;
    const status = newPaid >= total ? 'paid' : 'partial';
    await rec.update({
      paidAmount: newPaid,
      status,
      paidAt: status === 'paid' ? new Date() : rec.paidAt,
    });
    done.push(rec.id);
  }
  ok(
    res,
    { done: done.length, skipped: skipped.length },
    `已核销 ${done.length} 条${skipped.length ? `，跳过已完成 ${skipped.length} 条` : ''}`
  );
});

// N3 收款/付款单：一笔到账按顺序分摊核销多张费用，自动计算汇兑损益
// POST /finance/payments { customerId|supplierId, direction, amount, currency, paidAt, financeIds, remark, settlementRate }
const createPayment = asyncHandler(async (req, res) => {
  const {
    customerId,
    supplierId,
    direction = 'received',
    amount,
    currency,
    paidAt,
    financeIds = [],
    remark,
    settlementRate,
  } = req.body || {};
  const amt = Number(amount || 0);
  if (amt <= 0) return fail(res, '到账金额必须大于 0', 1, 400);
  if (!Array.isArray(financeIds) || !financeIds.length)
    return fail(res, '请选择要核销的费用', 1, 400);
  if (direction === 'received' && !customerId) return fail(res, '收款需指定客户', 1, 400);
  if (direction === 'paid' && !supplierId) return fail(res, '付款需指定供应商', 1, 400);
  const idList = financeIds.map(Number).filter((n) => n > 0);
  const feeWhere = await scopedWhere(req, { id: { [Op.in]: idList } });
  const fees = await FinanceRecord.findAll({ where: feeWhere });
  await assertRecordsEditable(fees);
  if (!fees.length) return fail(res, '未找到费用记录', 1, 404);
  const wantDir = direction === 'received' ? 'receivable' : 'payable';
  const targets = fees.filter(
    (f) => f.direction === wantDir && f.status !== 'paid' && f.status !== 'waived'
  );
  if (!targets.length) return fail(res, '所选费用无需核销（已结清或方向不符）', 1, 400);

  const t = await sequelize.transaction();
  try {
    let remaining = amt;
    let appliedCount = 0,
      appliedAmount = 0;
    const updated = [];
    for (const f of targets) {
      if (remaining <= 0) break;
      const total = Number(f.amount);
      const paidPrev = Number(f.paidAmount);
      const open = total - paidPrev;
      if (open <= 0.001) continue;
      const pay = Math.min(open, remaining);
      const newPaid = Number((paidPrev + pay).toFixed(2));
      const status = newPaid >= total - 0.001 ? 'paid' : 'partial';

      const updateData = {
        paidAmount: newPaid,
        status,
        paidAt: status === 'paid' ? new Date() : f.paidAt,
      };

      // P3 汇兑损益核算
      if (settlementRate) {
        const sRate = Number(settlementRate);
        const bRate = Number(f.exchangeRate || 1);
        if (f.currency && String(f.currency).toUpperCase() !== 'CNY') {
          updateData.settlementRate = sRate;
          // 应收：汇率上涨收益，应付：汇率下跌收益
          const gainLoss = direction === 'received' ? (sRate - bRate) * pay : (bRate - sRate) * pay;
          updateData.realizedGainLoss = Number(gainLoss.toFixed(2));
        }
      }

      await f.update(updateData, { transaction: t });
      remaining = Number((remaining - pay).toFixed(2));
      appliedCount += 1;
      appliedAmount += pay;
      updated.push(f);
      if (status === 'paid' && f.invoiceNo) await syncInvoiceStatusByNo(f.invoiceNo, t);
    }
    const code = `${direction === 'received' ? 'REC' : 'PAY'}${Date.now()}`;
    const rec = await PaymentRecord.create(
      {
        code,
        direction,
        customerId: customerId || null,
        supplierId: supplierId || null,
        amount: amt,
        currency: currency || 'CNY',
        paidAt: paidAt || new Date().toISOString().slice(0, 10),
        appliedCount,
        appliedAmount: Number(appliedAmount.toFixed(2)),
        remark,
        groupId: req.user?.groupId || null,
        ownerId: req.user?.id || null,
      },
      { transaction: t }
    );
    for (const f of updated)
      events.emit('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
    await t.commit();
    ok(
      res,
      {
        payment: rec.toJSON(),
        appliedCount,
        appliedAmount: Number(appliedAmount.toFixed(2)),
        leftover: remaining,
      },
      `核销 ${appliedCount} 条费用，金额 ${appliedAmount.toFixed(2)}${remaining > 0 ? `，余 ${remaining.toFixed(2)} 未核销` : ''}`
    );
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 收款/付款单列表
const paymentList = asyncHandler(async (req, res) => {
  const { page = 1, pageSize = 10, direction, customerId } = req.query;
  const pageNum = Math.max(parseInt(page) || 1, 1);
  const pageLimit = Math.min(parseInt(pageSize) || 10, 500);
  const where = {};
  if (direction) where.direction = direction;
  if (customerId) where.customerId = customerId;
  const finalWhere = await scopedWhere(req, where);
  const { rows, count } = await PaymentRecord.findAndCountAll({
    where: finalWhere,
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'name'] },
      { model: Supplier, as: 'supplier', attributes: ['id', 'name'] },
    ],
    order: [['id', 'DESC']],
    limit: pageLimit,
    offset: (pageNum - 1) * pageLimit,
  });
  ok(res, { list: rows, total: count, page: pageNum, pageSize: pageLimit });
});

// P0 资金越权修复：支付交易无隔离列，须先校验其关联业务对象（订单/费用记录）对当前用户可见，
// 防止持 finance 权限的用户提交/查看其它小组订单的支付草稿，进而触发真实资金汇出。
async function assertPayableVisible(req, tx) {
  let related = false;
  if (tx.orderId != null) {
    const order = await scopedFindOne(req, Order, { id: tx.orderId });
    if (!order) return false;
    related = true;
  }
  if (tx.financeId != null) {
    const rec = await scopedFindOne(req, FinanceRecord, { id: tx.financeId });
    if (!rec) return false;
    // 同时关联订单和费用时必须是同一业务链，防止拼接两个不同小组的对象绕过校验。
    if (tx.orderId != null && Number(rec.orderId) !== Number(tx.orderId)) return false;
    related = true;
  }
  return related;
}

// 创建支付/汇出交易
const create = asyncHandler(async (req, res) => {
  let { financeId, orderId, amount, currency, beneficiary, beneficiaryBank, type } = req.body || {};
  if (!amount || Number(amount) <= 0) return fail(res, '交易金额必须大于0');
  if (financeId == null && orderId == null)
    return fail(res, '支付交易必须关联订单或费用记录', 1, 400);
  // P0 资金越权修复：创建前必须确认关联订单/费用记录对当前用户可见，防止跨组建单
  if (financeId) {
    const rec = await scopedFindOne(req, FinanceRecord, { id: financeId });
    if (!rec) return fail(res, '费用记录不存在或无权访问', 1, 404);
    await assertRecordEditable(rec);
    if (orderId != null && Number(orderId) !== Number(rec.orderId))
      return fail(res, '订单与费用记录不匹配', 1, 400);
    // 以服务端费用归属订单为准，不接受客户端可篡改的关联关系。
    orderId = rec.orderId;
  } else if (orderId != null) {
    const order = await scopedFindOne(req, Order, { id: orderId });
    if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
    await assertOrderEditable(orderId);
  }
  const txNo = `PAY${Date.now()}`;
  const tx = await PaymentTransaction.create({
    txNo,
    orderId,
    financeId,
    amount: Number(amount),
    currency: currency || 'USD',
    beneficiary,
    beneficiaryBank,
    type: type || 'outward',
    status: 'draft',
  });
  ok(res, tx, '支付交易已创建');
});

// 提交到通道
const submit = asyncHandler(async (req, res) => {
  const tx = await PaymentTransaction.findByPk(req.params.id);
  if (!tx) return fail(res, '交易不存在', 1, 404);
  // P0 资金越权修复：提交会触发真实汇出，必须先确权关联业务对象对当前用户可见
  if (!(await assertPayableVisible(req, tx))) return fail(res, '交易不存在或无权访问', 1, 404);
  if (tx.status !== 'draft') return fail(res, '仅草稿可提交', 1, 400);
  const client = await IntegrationClient.get('usd_pay');
  try {
    const result = await client.send({
      amount: Number(tx.amount),
      currency: tx.currency,
      beneficiary: tx.beneficiary,
      orderId: tx.orderId,
    });
    await tx.update({
      status: result.status === 'success' ? 'success' : 'processing',
      externalRef: result.externalRef || null,
      error: result.message || null,
      paidAt: result.status === 'success' ? new Date() : null,
    });
    ok(res, tx, '已提交支付通道');
  } catch (e) {
    await tx.update({ status: 'failed', error: e.message });
    fail(res, `支付通道调用失败：${e.message}`, 1, 502);
  }
});

// 查询状态
const status = asyncHandler(async (req, res) => {
  const tx = await PaymentTransaction.findByPk(req.params.id);
  if (!tx) return fail(res, '交易不存在', 1, 404);
  // P0 资金越权修复：查询状态也不返回跨组交易
  if (!(await assertPayableVisible(req, tx))) return fail(res, '交易不存在或无权访问', 1, 404);
  if (tx.status !== 'processing' && tx.status !== 'success') return ok(res, tx);
  const client = await IntegrationClient.get('usd_pay');
  const result = await client.query({ externalRef: tx.externalRef });
  if (result.status)
    await tx.update({
      status: result.status === 'success' ? 'success' : 'processing',
      externalRef: result.externalRef || tx.externalRef,
      paidAt: result.status === 'success' ? new Date() : tx.paidAt,
    });
  ok(res, tx);
});

// 交易列表
const list = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.orderId) where.orderId = req.query.orderId;
  if (req.query.status) where.status = req.query.status;
  // P0 数据越权修复：按当前用户可见范围过滤关联订单，避免枚举跨组支付/收款明细
  const scopeReq = await getScope(req);
  if (scopeReq.scope !== 'all') {
    const visibleOrderIds = await Order.findAll({
      where: await scopedWhere(req, {}),
      attributes: ['id'],
      raw: true,
    }).then((rows) => rows.map((r) => r.id));
    where[Op.and] = [{ orderId: { [Op.in]: visibleOrderIds.length ? visibleOrderIds : [0] } }];
  }
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const { rows, count } = await PaymentTransaction.findAndCountAll({
    where,
    order: [['id', 'DESC']],
    limit,
    offset,
  });
  ok(res, { list: rows, total: count, page, pageSize });
});

module.exports = {
  writeoff,
  batchWriteoff,
  createPayment,
  paymentList,
  create,
  submit,
  status,
  list,
};
