'use strict';

const router = require('express').Router();
const { guard, requireReauthIfEnabled } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { requireModule } = require('../../middleware/moduleGuard');
const S = require('../../validation/schemas');

const invoice = require('./invoiceController');
const payment = require('./paymentController');
const statement = require('./statementController');
const reconciliation = require('./reconciliationController');
const finance = require('./financeController');
const financeStatement = require('../../controllers/financeStatementController');
const debitNote = require('../../controllers/debitNoteController');
const exchangeRate = require('../../controllers/exchangeRateController');
const changeOrder = require('./changeOrderController');
const paymentRequest = require('./paymentRequestController');
const netting = require('./nettingController');
const voucherExport = require('./voucherExportController');

// 财务静态路径（须全部在 /finance/:id 之前注册）
router.get('/finance', guard('finance', 'read'), finance.list);
router.get('/finance/export', guard('finance', 'read'), finance.exportExcel);
router.get('/finance/summary', guard('finance', 'read'), finance.summary);
router.get('/finance/currency-summary', guard('finance', 'read'), finance.currencySummary);
router.get(
  '/finance/currency-reconcile',
  guard('finance', 'read'),
  reconciliation.currencyReconcile
);
router.get('/finance/customers/:customerId/credit', guard('finance', 'read'), finance.creditCheck);
router.get('/finance/monthly-trend', guard('finance', 'read'), finance.monthlyTrend);
router.get('/finance/profit-compare', guard('finance', 'read'), finance.profitCompare);
router.get('/finance/reconcile', guard('finance', 'read'), reconciliation.reconcile);
router.get(
  '/finance/reconcile/receivable',
  guard('finance', 'read'),
  reconciliation.reconcileReceivable
);
router.get('/finance/reconcile/payable', guard('finance', 'read'), reconciliation.reconcilePayable);
router.get(
  '/finance/reconcile/per-shipment',
  guard('finance', 'read'),
  reconciliation.reconcilePerShipment
);
router.get(
  '/finance/reconcile/export',
  guard('finance', 'read'),
  reconciliation.exportReconciliation
);
router.post(
  '/finance/reconcile/auto-match',
  guard('finance', 'update'),
  reconciliation.autoMatchReconcile
);
router.get('/finance/statement', guard('finance', 'read'), financeStatement.statement);
router.get('/finance/aging', guard('finance', 'read'), finance.aging);

// 结账/锁帐期间 & 年度管理
router.get('/finance/periods', guard('finance', 'read'), statement.periods);
router.post('/finance/periods/ensure', guard('finance', 'create'), statement.ensurePeriods);
router.post(
  '/finance/periods/:code/open',
  requireModule('advanced_finance'),
  guard('finance', 'close'),
  statement.openPeriod
);
router.get('/finance/periods/:code/check', guard('finance', 'read'), statement.checkPeriod);
router.get('/finance/periods/:code/statement', guard('finance', 'read'), statement.periodStatement);
router.post(
  '/finance/periods/:code/close',
  requireModule('advanced_finance'),
  guard('finance', 'close'),
  requireReauthIfEnabled,
  statement.closePeriod
);
router.post(
  '/finance/periods/:code/lock',
  requireModule('advanced_finance'),
  guard('finance', 'lock'),
  statement.lockPeriod
);
router.post(
  '/finance/periods/:code/reopen',
  requireModule('advanced_finance'),
  guard('finance', 'close'),
  statement.reopenPeriod
);
router.post(
  '/finance/periods/:code/unlock',
  requireModule('advanced_finance'),
  guard('finance', 'unlock'),
  requireReauthIfEnabled,
  statement.unlockPeriod
);

// 会计年度（提前开新年 / 正式年结封账 / 反年结）
router.get('/finance/fiscal-years', guard('finance', 'read'), statement.listFiscalYears);
router.post(
  '/finance/fiscal-years/:year/open',
  requireModule('advanced_finance'),
  guard('finance', 'close'),
  statement.openFiscalYear
);
router.post(
  '/finance/fiscal-years/:year/close',
  requireModule('advanced_finance'),
  guard('finance', 'lock'),
  requireReauthIfEnabled,
  statement.closeFiscalYear
);
router.post(
  '/finance/fiscal-years/:year/reopen',
  requireModule('advanced_finance'),
  guard('finance', 'unlock'),
  requireReauthIfEnabled,
  statement.reopenFiscalYear
);

// 应付请款审批单、同行客商对冲与金蝶/用友凭证导出（必须在 /finance/:id 之前注册）
router.get('/finance/payment-requests', guard('finance', 'read'), paymentRequest.list);
router.get('/finance/payment-requests/:id', guard('finance', 'read'), paymentRequest.get);
router.post('/finance/payment-requests', guard('order', 'read'), paymentRequest.create);
router.post(
  '/finance/payment-requests/:id/approve',
  guard('finance', 'approve'),
  paymentRequest.approve
);
router.post(
  '/finance/payment-requests/:id/reject',
  guard('finance', 'approve'),
  paymentRequest.reject
);
router.post('/finance/payment-requests/:id/pay', guard('finance', 'update'), paymentRequest.pay);

router.get('/finance/nettings', guard('finance', 'read'), netting.list);
router.post('/finance/nettings', guard('finance', 'update'), netting.create);

router.get('/finance/accounting-mappings', guard('finance', 'read'), voucherExport.listMappings);
router.post('/finance/accounting-mappings', guard('finance', 'update'), voucherExport.saveMapping);
router.delete(
  '/finance/accounting-mappings/:id',
  guard('finance', 'update'),
  voucherExport.deleteMapping
);
router.post('/finance/vouchers/export', guard('finance', 'read'), voucherExport.exportVouchers);
router.get('/finance/vouchers/logs', guard('finance', 'read'), voucherExport.exportLogs);

// 财务费用更改单（必须在 /finance/:id 之前注册）
router.get('/finance/change-orders', guard('finance', 'read'), changeOrder.list);
router.get('/finance/change-orders/:id', guard('finance', 'read'), changeOrder.get);
router.post(
  '/finance/change-orders',
  guard('order', 'read'),
  validate(S.feeChangeOrderCreate),
  changeOrder.create
);
router.post('/finance/change-orders/:id/approve', guard('finance', 'approve'), changeOrder.approve);
router.post('/finance/change-orders/:id/reject', guard('finance', 'approve'), changeOrder.reject);
router.post('/finance/change-orders/:id/cancel', guard('order', 'read'), changeOrder.cancel);
router.post(
  '/finance/:id/invoice-adjust-done',
  guard('finance', 'update'),
  changeOrder.markInvoiceAdjustDone
);

// 发票管理
router.get('/finance/invoices', guard('finance', 'read'), invoice.invoiceList);
router.post(
  '/finance/invoices',
  requireModule('advanced_finance'),
  guard('finance', 'create'),
  invoice.createInvoice
);
router.post(
  '/finance/invoices/from-fees',
  requireModule('advanced_finance'),
  guard('finance', 'create'),
  invoice.createInvoiceFromFees
);
router.post(
  '/finance/invoices/batch-issue',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  invoice.batchIssueInvoice
);
router.post(
  '/finance/invoices/:id/issue',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  invoice.issueInvoice
);
router.post(
  '/finance/invoices/:id/cancel',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  invoice.cancelInvoice
);

// 批量操作 & 收付款核销
router.post(
  '/finance/batch-delete',
  guard('finance', 'delete'),
  requireReauthIfEnabled,
  finance.batchRemove
);
router.post('/finance/batch-update', guard('finance', 'update'), finance.batchUpdate);
router.post(
  '/finance/batch-writeoff',
  guard('finance', 'update'),
  validate(S.batchWriteoff),
  payment.batchWriteoff
);
router.post('/finance/batch', guard('finance', 'create'), finance.batchCreate);
router.post('/finance/orders/:orderId/lock-fees', guard('finance', 'lock'), finance.lockOrderFees);
router.get('/finance/receipts', guard('finance', 'read'), payment.listReceipts);
router.get('/finance/receipts/:id', guard('finance', 'read'), payment.getReceipt);
router.post(
  '/finance/receipts',
  guard('finance', 'create'),
  validate(S.receiptCreate),
  payment.createReceipt
);
router.post(
  '/finance/receipts/:id/allocate',
  guard('finance', 'update'),
  validate(S.receiptAllocate),
  payment.allocateReceipt
);
router.post(
  '/finance/receipts/:id/allocations/:allocationId/reverse',
  guard('finance', 'update'),
  payment.reverseReceiptAllocation
);
router.post(
  '/finance/allocations/:allocationId/reverse',
  guard('finance', 'update'),
  payment.reverseAnyAllocation
);
router.get('/finance/payments', guard('finance', 'read'), payment.paymentList);
router.post('/finance/payments', guard('finance', 'create'), payment.createPayment);

// 单条费用记录及锁费/核销/冲销/恢复
router.post('/finance/:id/lock', guard('finance', 'lock'), finance.lockFee);
router.post('/finance/:id/unlock', guard('finance', 'unlock'), finance.unlockFee);
router.post('/finance/:id/writeoff', guard('finance', 'update'), payment.writeoff);
router.post(
  '/finance/:id/reverse',
  guard('finance', 'update'),
  requireReauthIfEnabled,
  finance.reverse
);
router.get('/finance/:id/reversals', guard('finance', 'read'), finance.getReversals);
router.post('/finance/:id/restore', guard('finance', 'update'), finance.restore);
router.get('/finance/:id', guard('finance', 'read'), finance.get);
router.post('/finance', guard('finance', 'create'), validate(S.financeCreate), finance.create);
router.put('/finance/:id', guard('finance', 'update'), validate(S.financeUpdate), finance.update);
router.delete('/finance/:id', guard('finance', 'delete'), requireReauthIfEnabled, finance.remove);

// 借记通知单
router.get('/debit-notes', guard('finance', 'read'), debitNote.list);
router.post(
  '/debit-notes/batch-delete',
  guard('finance', 'delete'),
  requireReauthIfEnabled,
  debitNote.batchRemove
);
router.post('/debit-notes/batch-update', guard('finance', 'update'), debitNote.batchUpdate);
router.post('/debit-notes/:id/restore', guard('finance', 'update'), debitNote.restore);
router.get('/debit-notes/:id', guard('finance', 'read'), debitNote.get);
router.post(
  '/debit-notes',
  guard('finance', 'create'),
  validate(S.debitNoteCreate),
  debitNote.create
);
router.put(
  '/debit-notes/:id',
  guard('finance', 'update'),
  validate(S.debitNoteUpdate),
  debitNote.update
);
router.delete(
  '/debit-notes/:id',
  guard('finance', 'delete'),
  requireReauthIfEnabled,
  debitNote.remove
);

// 汇率管理
router.get('/exchange-rates', guard('finance', 'read'), exchangeRate.list);
router.post('/exchange-rates/convert', guard('finance', 'read'), exchangeRate.convert);
router.post('/exchange-rates/refresh', guard('finance', 'update'), exchangeRate.refresh);
router.put('/exchange-rates/:id', guard('finance', 'update'), exchangeRate.update);
router.post('/exchange-rates', guard('finance', 'update'), exchangeRate.upsert);

module.exports = router;
