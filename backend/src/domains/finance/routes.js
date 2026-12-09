'use strict';

const router = require('express').Router();
const { guard, requireReauthIfEnabled } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');

const invoice = require('./invoiceController');
const payment = require('./paymentController');
const statement = require('./statementController');
const reconciliation = require('./reconciliationController');
const finance = require('./financeController');
const financeStatement = require('../../controllers/financeStatementController');
const debitNote = require('../../controllers/debitNoteController');
const exchangeRate = require('../../controllers/exchangeRateController');

// 财务静态路径（须全部在 /finance/:id 之前注册）
router.get('/finance', guard('finance', 'read'), finance.list);
router.get('/finance/export', guard('finance', 'read'), finance.exportExcel);
router.get('/finance/summary', guard('finance', 'read'), finance.summary);
router.get('/finance/currency-summary', guard('finance', 'read'), finance.currencySummary);
router.get('/finance/currency-reconcile', guard('finance', 'read'), reconciliation.currencyReconcile);
router.get('/finance/customers/:customerId/credit', guard('finance', 'read'), finance.creditCheck);
router.get('/finance/monthly-trend', guard('finance', 'read'), finance.monthlyTrend);
router.get('/finance/profit-compare', guard('finance', 'read'), finance.profitCompare);
router.get('/finance/reconcile', guard('finance', 'read'), reconciliation.reconcile);
router.get('/finance/reconcile/receivable', guard('finance', 'read'), reconciliation.reconcileReceivable);
router.get('/finance/reconcile/payable', guard('finance', 'read'), reconciliation.reconcilePayable);
router.get('/finance/reconcile/per-shipment', guard('finance', 'read'), reconciliation.reconcilePerShipment);
router.get('/finance/reconcile/export', guard('finance', 'read'), reconciliation.exportReconciliation);
router.post('/finance/reconcile/auto-match', guard('finance', 'update'), reconciliation.autoMatchReconcile);
router.get('/finance/statement', guard('finance', 'read'), financeStatement.statement);
router.get('/finance/aging', guard('finance', 'read'), finance.aging);

// 结账/锁帐期间
router.get('/finance/periods', guard('finance', 'read'), statement.periods);
router.post('/finance/periods/ensure', guard('finance', 'create'), statement.ensurePeriods);
router.get('/finance/periods/:code/statement', guard('finance', 'read'), statement.periodStatement);
router.post(
  '/finance/periods/:code/close',
  guard('finance', 'close'),
  requireReauthIfEnabled,
  statement.closePeriod
);
router.post('/finance/periods/:code/lock', guard('finance', 'lock'), statement.lockPeriod);
router.post('/finance/periods/:code/unlock', guard('finance', 'unlock'), statement.unlockPeriod);

// 发票管理
router.get('/finance/invoices', guard('finance', 'read'), invoice.invoiceList);
router.post('/finance/invoices', guard('finance', 'create'), invoice.createInvoice);
router.post('/finance/invoices/from-fees', guard('finance', 'create'), invoice.createInvoiceFromFees);
router.post('/finance/invoices/batch-issue', guard('finance', 'update'), invoice.batchIssueInvoice);
router.post('/finance/invoices/:id/issue', guard('finance', 'update'), invoice.issueInvoice);
router.post('/finance/invoices/:id/cancel', guard('finance', 'update'), invoice.cancelInvoice);

// 批量操作 & 收付款核销
router.post('/finance/batch-delete', guard('finance', 'delete'), requireReauthIfEnabled, finance.batchRemove);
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
router.post('/finance/receipts', guard('finance', 'create'), validate(S.receiptCreate), payment.createReceipt);
router.post(
  '/finance/receipts/:id/allocate',
  guard('finance', 'update'),
  validate(S.receiptAllocate),
  payment.allocateReceipt
);
router.get('/finance/payments', guard('finance', 'read'), payment.paymentList);
router.post('/finance/payments', guard('finance', 'create'), payment.createPayment);

// 单条费用记录及锁费/核销/冲销/恢复
router.post('/finance/:id/lock', guard('finance', 'lock'), finance.lockFee);
router.post('/finance/:id/unlock', guard('finance', 'unlock'), finance.unlockFee);
router.post('/finance/:id/writeoff', guard('finance', 'update'), payment.writeoff);
router.post('/finance/:id/reverse', guard('finance', 'update'), requireReauthIfEnabled, finance.reverse);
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
router.post('/debit-notes', guard('finance', 'create'), validate(S.debitNoteCreate), debitNote.create);
router.put('/debit-notes/:id', guard('finance', 'update'), validate(S.debitNoteUpdate), debitNote.update);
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
