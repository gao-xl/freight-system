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
const { round2 } = require('../../utils/money');
const { scopedWhere, scopedFindOne } = require('../../middleware/dataScope');
const { exportBuffer } = require('../../services/exportService');
const { sequelize } = require('../../services/dataAccess');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../../services/currencyService');
const currencySvc = require('../../services/currencyService');
const finance = require('./financeService');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const { resolveTaxRate } = require('../../services/taxRateService');
const reconciliation = require('./reconciliationService');
const { nextNumber } = require('../../services/numberingService');
const { withOrderLock } = require('../../core/orderLock');
const events = require('../../services/eventBus');
const { shouldMaskProfit } = require('../../services/profitMaskService');
const { validateManualInvoiceInput, assertInvoiceCounterparty } = require('./settlementGuards');

// 脱敏岗位仅允许维护应付发票，禁止操作应收发票
async function assertInvoiceRoleAllowed(req, invoiceType) {
  if (invoiceType === 'receivable' && (await shouldMaskProfit(req))) {
    throw Object.assign(new Error('当前岗位已启用应收脱敏，禁止操作应收发票'), { status: 403 });
  }
}
// 发票号：优先按配置号段顺序发号，未配置则回退随机号（AR/AP 前缀）
async function issueInvoiceNo(invoiceType, groupId, transaction) {
  const bizType = invoiceType === 'receivable' ? 'invoice_ar' : 'invoice_ap';
  const prefix = invoiceType === 'receivable' ? 'AR' : 'AP';
  const no = await nextNumber({ bizType, groupId: groupId || null, transaction });
  if (no) return no;
  return `${prefix}-${genCode('').slice(-8)}-${Math.floor(Math.random() * 9000) + 1000}`;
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

// 开票记录列表
// V4 加固：分页参数钳制到安全区间，防止客户端以极大 pageSize 拉取全表/耗尽内存
const invoiceList = asyncHandler(async (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    orderId,
    status,
    invoiceType,
    vatStatus,
    vatInvoiceType,
    invoiceKind,
    keyword,
  } = req.query;
  const pageNum = Math.max(parseInt(page) || 1, 1);
  const pageLimit = Math.min(parseInt(pageSize) || 10, 500);
  let where = {};
  if (orderId) where.orderId = orderId;
  if (status) where.status = status;
  if (invoiceType) where.invoiceType = invoiceType;
  if (vatStatus) where.vatStatus = vatStatus;
  if (vatInvoiceType) where.vatInvoiceType = vatInvoiceType;
  if (invoiceKind) where.invoiceKind = invoiceKind;
  if (keyword && String(keyword).trim()) {
    const kw = `%${String(keyword).trim()}%`;
    where[Op.or] = [
      { invoiceNo: { [Op.iLike]: kw } },
      { taxInvoiceNo: { [Op.iLike]: kw } },
      { taxSerialNo: { [Op.iLike]: kw } },
      { buyerName: { [Op.iLike]: kw } },
    ];
  }
  where = await scopedWhere(req, where);
  const { rows, count } = await Invoice.findAndCountAll({
    where,
    include: [
      { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
      { model: Customer, as: 'customer', attributes: ['id', 'name'] },
      { model: Supplier, as: 'supplier', attributes: ['id', 'name'] },
    ],
    order: [['id', 'DESC']],
    limit: pageLimit,
    offset: (pageNum - 1) * pageLimit,
  });
  const masked = await shouldMaskProfit(req);
  const safeRows = masked
    ? rows.map((row) => {
        const obj = row.toJSON();
        if (obj.invoiceType === 'receivable') {
          obj.amount = null;
          obj.taxAmount = null;
          obj.totalAmount = null;
          obj._profitMasked = true;
        }
        return obj;
      })
    : rows;
  ok(res, { list: safeRows, total: count, page: pageNum, pageSize: pageLimit });
});

// 创建开票记录（含税率计算）
// B2 数据隔离：订单须在用户可见范围内；D13 发票号并发冲突自动重试
const createInvoice = asyncHandler(async (req, res) => {
  const { invoiceType, orderId, customerId, supplierId, remark } = req.body;
  let input;
  // 开票对象：有订单时自动填充客户（不可见订单视为不存在）
  let cid = customerId,
    sid = supplierId;
  try {
    await assertInvoiceRoleAllowed(req, invoiceType);
    // 入参校验：开票类型、金额必须大于 0、税率 0–100、币种合法
    input = validateManualInvoiceInput(req.body);
    if (orderId) {
      const order = await scopedFindOne(req, Order, { id: orderId });
      if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
      if (order.status === 'cancelled') return fail(res, '订单已取消，禁止开票', 1, 409);
      if (!cid && !sid) cid = order.customerId;
    }
    // 权责与收付分离：开票校验实际开票日所处账期是否开放，不阻断次月补开上月未开票费用
    await assertPaymentDateEditable(req.body.issuedAt || new Date());
    assertInvoiceCounterparty({ invoiceType, customerId: cid, supplierId: sid });
  } catch (e) {
    return fail(res, e.message, 1, e.status || 400);
  }
  const me = await User.findByPk(req.user.id);
  const t = await sequelize.transaction();
  try {
    const invoiceNo = await issueInvoiceNo(invoiceType, me?.groupId, t);
    const inv = await Invoice.create(
      {
        invoiceNo,
        invoiceType,
        orderId,
        customerId: cid,
        supplierId: sid,
        amount: input.amount,
        currency: input.currency,
        taxRate: input.taxRate,
        taxAmount: input.taxAmount,
        totalAmount: input.totalAmount,
        status: 'draft',
        remark,
        createdBy: req.user?.id,
        groupId: me?.groupId || null,
        ownerId: req.user.id,
      },
      { transaction: t }
    );
    await t.commit();
    ok(res, inv, '开票记录已创建');
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 开票（草稿 → 已开）
const issueInvoice = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertInvoiceRoleAllowed(req, inv.invoiceType);
  await assertPaymentDateEditable(req.body?.issuedAt || new Date());
  if (inv.status !== 'draft') return fail(res, '仅草稿状态可开票', 1, 400);
  await inv.update({
    status: 'issued',
    issuedAt: req.body?.issuedAt ? new Date(req.body.issuedAt) : new Date(),
  });
  ok(res, inv, '已开票');
});

// 批量开票：POST /finance/invoices/batch-issue { ids: [] }
const batchIssueInvoice = asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : String(req.body?.ids || '').split(','))
    .map(Number)
    .filter((n) => n > 0);
  if (!ids.length) return fail(res, '请选择要开具的发票', 1, 400);
  const succeeded = [];
  const failed = [];
  for (const id of ids) {
    const inv = await scopedFindOne(req, Invoice, { id });
    if (!inv) {
      failed.push({ id, reason: '发票不存在' });
      continue;
    }
    try {
      await assertInvoiceRoleAllowed(req, inv.invoiceType);
      await assertPaymentDateEditable(new Date());
      if (inv.status !== 'draft') {
        failed.push({ id, reason: `非草稿状态(${inv.status})` });
        continue;
      }
      await inv.update({ status: 'issued', issuedAt: new Date() });
      succeeded.push(id);
    } catch (e) {
      failed.push({ id, reason: e.message || '开票失败' });
    }
  }
  ok(
    res,
    { succeeded, failed, total: succeeded.length + failed.length },
    `批量开票完成：成功 ${succeeded.length} 张，失败 ${failed.length} 张`
  );
});

// N2 从费用勾选生成发票：POST /finance/invoices/from-fees { orderId, feeIds?, invoiceType, taxRate }
// 按币种分组生成多张发票（同币种一张）；开票明细行 items 记录；回写费用 invoiceNo（勾稽）
// feeIds 为空 = 该订单全部未开票费用
const createInvoiceFromFees = asyncHandler(async (req, res) => {
  const { orderId, feeIds = [], invoiceType = 'receivable', taxRate = 0 } = req.body || {};
  if (!orderId) return fail(res, '缺少订单号', 1, 400);
  await assertInvoiceRoleAllowed(req, invoiceType);
  const parsedTaxRate =
    taxRate === undefined || taxRate === null || taxRate === '' ? 0 : Number(taxRate);
  if (!Number.isFinite(parsedTaxRate) || parsedTaxRate < 0 || parsedTaxRate > 100) {
    return fail(res, '税率必须在 0–100 之间', 1, 400);
  }
  await assertPaymentDateEditable(new Date());
  const order = await scopedFindOne(req, Order, { id: orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  if (order.status === 'cancelled') return fail(res, '订单已取消，禁止开票', 1, 409);

  const whereFees = { orderId };
  if (Array.isArray(feeIds) && feeIds.length) whereFees.id = { [Op.in]: feeIds };
  const fees = await FinanceRecord.findAll({ where: whereFees });
  const wantDir = invoiceType === 'payable' ? 'payable' : 'receivable';
  const candidates = fees.filter(
    (f) =>
      f.direction === wantDir &&
      !(wantDir === 'receivable' && f.category === 'commission') &&
      f.reverseRef == null &&
      f.reversedAt == null &&
      !f.invoiceNo &&
      Math.abs(Number(f.amount)) > 0
  );
  if (!candidates.length)
    return fail(
      res,
      `该订单没有未开票的${invoiceType === 'payable' ? '应付' : '应收'}费用`,
      1,
      400
    );

  const me = await User.findByPk(req.user.id);
  const applyTax = (f) =>
    parsedTaxRate > 0
      ? { rate: parsedTaxRate, exempt: false }
      : resolveTaxRate(f.category, f.transportScope);

  const candidateIds = candidates.map((f) => f.id).sort((a, b) => a - b);
  const created = await withOrderLock(order.id, async (t) => {
    const lockedFees = await FinanceRecord.findAll({
      where: { id: { [Op.in]: candidateIds } },
      order: [['id', 'ASC']],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    const freshCandidates = lockedFees.filter(
      (f) =>
        f.direction === wantDir &&
        !(wantDir === 'receivable' && f.category === 'commission') &&
        f.reverseRef == null &&
        f.reversedAt == null &&
        !f.invoiceNo &&
        Math.abs(Number(f.amount)) > 0
    );
    if (!freshCandidates.length) {
      throw Object.assign(
        new Error(`该订单没有未开票的${invoiceType === 'payable' ? '应付' : '应收'}费用`),
        { status: 400 }
      );
    }
    await assertPaymentDateEditable(new Date(), { transaction: t });

    const grouped = {};
    for (const f of freshCandidates) {
      const cur = f.currency || 'USD';
      (grouped[cur] = grouped[cur] || []).push(f);
    }

    const out = [];
    for (const [currency, list] of Object.entries(grouped)) {
      const lines = list.map((f) => {
        const tx = applyTax(f);
        return {
          financeId: f.id,
          description: f.description,
          amount: Number(f.amount),
          currency: f.currency,
          category: f.category,
          transportScope: f.transportScope,
          sl: tx.rate,
          exempt: tx.exempt,
        };
      });
      const amt = round2((s, f) => s + Number(f.amount), 0);
      const tax = Number(
        lines.reduce((s, l) => s + round2((Number(l.amount) * Number(l.sl)) / 100), 0).toFixed(2)
      );
      const distinctRates = new Set(lines.map((l) => (l.exempt ? 0 : Number(l.sl))));
      const invTaxRate = distinctRates.size === 1 ? [...distinctRates][0] : 0;
      const invoiceNo = await issueInvoiceNo(invoiceType, me?.groupId, t);
      const inv = await Invoice.create(
        {
          invoiceNo,
          invoiceType,
          orderId,
          customerId: invoiceType === 'receivable' ? order.customerId : null,
          supplierId: null,
          amount: amt,
          currency,
          taxRate: invTaxRate,
          taxAmount: tax,
          totalAmount: round2(amt + tax),
          items: JSON.stringify(lines),
          status: 'draft',
          createdBy: req.user?.id,
          groupId: me?.groupId || null,
          ownerId: req.user.id,
        },
        { transaction: t }
      );
      // list 已来自按 id ASC 排序的 lockedFees，严格保持升序更新
      for (const f of list) await f.update({ invoiceNo: inv.invoiceNo }, { transaction: t });
      out.push(inv);
    }
    return out;
  });
  ok(
    res,
    { count: created.length, invoices: created.map((i) => i.toJSON()) },
    `已生成 ${created.length} 张发票`
  );
});

// 作废发票：同时解除关联费用记录的发票号回写，否则原费用会永远被判定为“已开票”而无法重新开票
const cancelInvoice = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertInvoiceRoleAllowed(req, inv.invoiceType);
  if (inv.status === 'cancelled') return fail(res, '发票已作废，请勿重复操作', 1, 400);
  if (['issuing', 'issued', 'partial_red', 'red_reversed'].includes(inv.vatStatus)) {
    return fail(res, '已提交或已开具数电票禁止直接作废，请走红冲流程', 1, 409);
  }
  await assertPaymentDateEditable(inv.issuedAt || inv.createdAt || new Date());
  if (inv.status === 'paid') return fail(res, '已核销发票不可作废', 1, 400);
  const released = await sequelize.transaction(async (t) => {
    const locked = await Invoice.findByPk(inv.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!locked || locked.status === 'cancelled') return [];
    if (locked.status === 'paid') {
      throw Object.assign(new Error('已核销发票不可作废'), { status: 400 });
    }
    await locked.update({ status: 'cancelled' }, { transaction: t });
    const fees = await FinanceRecord.findAll({
      where: { invoiceNo: locked.invoiceNo },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    for (const fee of fees) {
      await fee.update({ invoiceNo: null }, { transaction: t });
    }
    return fees.map((f) => f.id);
  });
  ok(res, { ...inv.toJSON(), status: 'cancelled', releasedFinanceIds: released }, '已作废');
});

module.exports = {
  invoiceList,
  createInvoice,
  issueInvoice,
  batchIssueInvoice,
  createInvoiceFromFees,
  cancelInvoice,
};
