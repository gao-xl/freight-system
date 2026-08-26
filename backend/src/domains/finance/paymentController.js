const { FinanceRecord, Order, Customer, Supplier, Invoice, AccountingPeriod, PaymentRecord, CompanyProfile, CompanyAccount, InvoiceTitle, User } = require('../../services/dataAccess');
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
  if (rec.status === 'paid' || rec.status === 'waived') return fail(res, '该记录已完成，无需核销', 1, 400);

  const total = Number(rec.amount);
  const paidPrev = Number(rec.paidAmount);
  const newPaid = Math.min(paidPrev + amt, total);
  const status = newPaid >= total ? 'paid' : 'partial';

  await rec.update({ paidAmount: newPaid, status, paidAt: status === 'paid' ? new Date() : rec.paidAt, remark: remark || rec.remark });
  ok(res, { ...rec.toJSON(), applied: newPaid - paidPrev, leftover: total - newPaid }, '核销成功');
});

// 批量核销（批量记为已收付）：POST /finance/batch-writeoff { ids: [] }

// N3 收款/付款单：一笔到账按顺序分摊核销多张费用，联动发票状态
// POST /finance/payments { customerId|supplierId, direction, amount, currency, paidAt, financeIds, remark }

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
    order: [['id', 'DESC']], limit: pageLimit, offset: (pageNum - 1) * pageLimit,
  });
  ok(res, { list: rows, total: count, page: pageNum, pageSize: pageLimit });
});

module.exports = {
  writeoff, batchWriteoff, createPayment, paymentList
};
