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
const { shouldMaskProfit, maskFinanceRecords } = require('../../services/profitMaskService');

// 对账单生成（按订单或客户汇总应收/应付；聚合逻辑在 financeService.summarizeReconcile）
const reconcile = asyncHandler(async (req, res) => {
  const { orderId, customerId } = req.query;
  let where = {};
  if (orderId) where.orderId = orderId;
  if (customerId) where.counterpartyId = customerId;
  where = await scopedWhere(req, where);

  const data = await finance.buildReconcile(where);
  if (await shouldMaskProfit(req)) {
    return ok(res, {
      orderId: orderId ? Number(orderId) : null,
      customerId: customerId ? Number(customerId) : null,
      ...data,
      receivable: null,
      receivableTotal: null,
      balance: null,
      rows: Array.isArray(data.rows) ? maskFinanceRecords(data.rows) : data.rows,
      items: Array.isArray(data.items) ? maskFinanceRecords(data.items) : data.items,
      records: Array.isArray(data.records) ? maskFinanceRecords(data.records) : data.records,
      _profitMasked: true,
    });
  }

  ok(res, {
    orderId: orderId ? Number(orderId) : null,
    customerId: customerId ? Number(customerId) : null,
    ...data,
  });
});

// P3 币种级对账：按币种统计应收/实收、应付/实付，并标记未核销差异
const currencyReconcile = asyncHandler(async (req, res) => {
  const base = (req.query.base || 'USD').toUpperCase();
  const masked = await shouldMaskProfit(req);
  const where = await scopedWhere(req, masked ? { direction: 'payable' } : {});
  const data = await currencySvc.currencyReconcile(base, where);
  if (masked && data && typeof data === 'object') {
    return ok(res, {
      ...data,
      list: Array.isArray(data.list)
        ? data.list.map((row) => ({
            ...row,
            receivable: null,
            received: null,
            receivableBalance: null,
            receivableStatus: 'masked',
            _profitMasked: true,
          }))
        : [],
      _profitMasked: true,
    });
  }
  ok(res, data);
});

// P0 应收对账：Invoice ↔ House BL ↔ FinanceRecord(应收)
const reconcileReceivable = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return ok(res, { list: [], summary: {}, _profitMasked: true });
  }
  const where = await scopedWhere(req, {});
  const data = await reconciliation.reconcileReceivable(where);
  ok(res, data);
});

// P0 应付对账：DebitNote ↔ Master BL ↔ FinanceRecord(应付)
const reconcilePayable = asyncHandler(async (req, res) => {
  const where = await scopedWhere(req, {});
  const data = await reconciliation.reconcilePayable(where);
  ok(res, data);
});

// P0 单票对账：按订单维度，主单费用 vs 分单收入 → 单票毛利
const reconcilePerShipment = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return ok(res, { list: [], summary: {}, _profitMasked: true });
  }
  const where = await scopedWhere(req, {});
  const data = await reconciliation.reconcilePerShipment(where);
  ok(res, data);
});

// P0 对账导出 Excel
const exportReconciliation = asyncHandler(async (req, res) => {
  const { type } = req.query;
  if ((await shouldMaskProfit(req)) && type !== 'ap') {
    return fail(res, '当前岗位已启用应收与毛利脱敏，仅允许导出应付对账单', 1, 403);
  }
  const where = await scopedWhere(req, {});
  const buf = await reconciliation.exportExcel(type, where);
  const label = { ar: '应收对账', ap: '应付对账', shipment: '单票对账' }[type] || '对账';
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = encodeURIComponent(`${label}_${dateStr}.xlsx`);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  res.send(Buffer.from(buf));
});

// P0 自动匹配：将费用与发票/借记通知单自动关联
const autoMatchReconcile = asyncHandler(async (req, res) => {
  const base = (await shouldMaskProfit(req)) ? { direction: 'payable' } : {};
  const where = await scopedWhere(req, base);
  const result = await reconciliation.autoMatch(where);
  ok(res, result);
});

module.exports = {
  reconcile,
  currencyReconcile,
  reconcileReceivable,
  reconcilePayable,
  reconcilePerShipment,
  exportReconciliation,
  autoMatchReconcile,
};
