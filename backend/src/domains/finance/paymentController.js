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
const { ok, fail, asyncHandler, genCode, getPagination } = require('../../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne, getScope } = require('../../middleware/dataScope');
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
const { withOrderLock, withOrdersLock } = require('../../core/orderLock');
const receiptSvc = require('./receiptService');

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

// 收款/付款核销（累加 paidAmount 并更新状态，遵循 Order → FinanceRecord 锁序）
const writeoff = asyncHandler(async (req, res) => {
  const { amount, remark } = req.body;
  const amt = Number(amount);
  if (!amt || amt <= 0) return fail(res, '核销金额必须大于 0', 1, 400);

  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);

  const result = await withOrderLock(preRec.orderId, async (t) => {
    const rec = await FinanceRecord.findByPk(preRec.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!rec) throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    await assertRecordEditable(rec);
    if (rec.status === 'paid' || rec.status === 'waived') {
      throw Object.assign(new Error('该记录已完成，无需核销'), { status: 400 });
    }
    const total = Number(rec.amount);
    const paidPrev = Number(rec.paidAmount);
    const newPaid = Math.min(paidPrev + amt, total);
    const status = newPaid >= total ? 'paid' : 'partial';
    await rec.update(
      {
        paidAmount: newPaid,
        status,
        paidAt: status === 'paid' ? new Date() : rec.paidAt,
        remark: remark || rec.remark,
      },
      { transaction: t }
    );
    return { ...rec.toJSON(), applied: newPaid - paidPrev, leftover: total - newPaid };
  });
  ok(res, result, '核销成功');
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
  const preFees = await FinanceRecord.findAll({ where: feeWhere });
  await assertRecordsEditable(preFees);
  if (!preFees.length) return fail(res, '未找到费用记录', 1, 404);
  const wantDir = direction === 'received' ? 'receivable' : 'payable';
  const preTargets = preFees.filter(
    (f) => f.direction === wantDir && f.status !== 'paid' && f.status !== 'waived'
  );
  if (!preTargets.length) return fail(res, '所选费用无需核销（已结清或方向不符）', 1, 400);

  const orderIds = preTargets.map((f) => f.orderId).filter(Boolean);
  const { rec, appliedCount, appliedAmount, remaining, updated } = await withOrdersLock(
    orderIds,
    async (t) => {
      const targetIds = preTargets.map((f) => f.id).sort((a, b) => a - b);
      const targets = await FinanceRecord.findAll({
        where: { id: { [Op.in]: targetIds } },
        order: [['id', 'ASC']],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      await assertRecordsEditable(targets);

      let rem = amt;
      let count = 0;
      let totalApp = 0;
      const changed = [];
      for (const f of targets) {
        if (rem <= 0) break;
        if (f.direction !== wantDir || f.status === 'paid' || f.status === 'waived') continue;
        const total = Number(f.amount);
        const paidPrev = Number(f.paidAmount);
        const open = total - paidPrev;
        if (open <= 0.001) continue;
        const pay = Math.min(open, rem);
        const newPaid = Number((paidPrev + pay).toFixed(2));
        const status = newPaid >= total - 0.001 ? 'paid' : 'partial';

        const updateData = {
          paidAmount: newPaid,
          status,
          paidAt: status === 'paid' ? new Date() : f.paidAt,
        };

        if (settlementRate) {
          const sRate = Number(settlementRate);
          const bRate = Number(f.exchangeRate || 1);
          if (f.currency && String(f.currency).toUpperCase() !== 'CNY') {
            updateData.settlementRate = sRate;
            const gainLoss =
              direction === 'received' ? (sRate - bRate) * pay : (bRate - sRate) * pay;
            updateData.realizedGainLoss = Number(gainLoss.toFixed(2));
          }
        }

        await f.update(updateData, { transaction: t });
        rem = Number((rem - pay).toFixed(2));
        count += 1;
        totalApp += pay;
        changed.push(f);
        if (status === 'paid' && f.invoiceNo) await syncInvoiceStatusByNo(f.invoiceNo, t);
      }
      const code = `${direction === 'received' ? 'REC' : 'PAY'}${Date.now()}`;
      const payRec = await PaymentRecord.create(
        {
          code,
          direction,
          customerId: customerId || null,
          supplierId: supplierId || null,
          amount: amt,
          currency: currency || 'CNY',
          paidAt: paidAt || new Date().toISOString().slice(0, 10),
          appliedCount: count,
          appliedAmount: Number(totalApp.toFixed(2)),
          remark,
          groupId: req.user?.groupId || null,
          ownerId: req.user?.id || null,
        },
        { transaction: t }
      );
      return {
        rec: payRec,
        appliedCount: count,
        appliedAmount: totalApp,
        remaining: rem,
        updated: changed,
      };
    }
  );
  for (const f of updated)
    events.emit('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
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

// 收款水单：列表 / 详情 / 登记 / 跨单拆分核销
const listReceipts = asyncHandler(async (req, res) => {
  ok(res, await receiptSvc.listReceipts(req, req.query));
});

const getReceipt = asyncHandler(async (req, res) => {
  ok(res, await receiptSvc.getReceipt(req, req.params.id));
});

const createReceipt = asyncHandler(async (req, res) => {
  const created = await receiptSvc.createReceipt(req, req.body);
  ok(res, created, '收款水单登记成功');
});

const allocateReceipt = asyncHandler(async (req, res) => {
  const result = await receiptSvc.allocateReceipt(req, req.params.id, req.body);
  ok(
    res,
    result,
    `拆分核销 ${result.allocations.length} 笔应收，余未分配 ${result.remainingUnallocated} ${result.receipt.currency}`
  );
});

module.exports = {
  writeoff,
  batchWriteoff,
  createPayment,
  paymentList,
  listReceipts,
  getReceipt,
  createReceipt,
  allocateReceipt,
};
