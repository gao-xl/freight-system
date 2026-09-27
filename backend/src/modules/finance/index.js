'use strict';

// finance 模块 —— 路由收敛（架构 P1-3）：从 routes/finance.js 迁出全部财务域路由，
// 含结账锁帐、对账、凭证、数电票、美元支付；资金相关推送采用交互会话与二次复核。
const { guard, denyApiKeyAuth, requireReauthIfEnabled } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const {
  FinanceRecord,
  Invoice,
  InvoiceTitle,
  PaymentTransaction,
  CompanyAccount,
  CompanyProfile,
} = require('../../models');

const invoice = require('../../domains/finance/invoiceController');
const payment = require('../../domains/finance/paymentController');
const statement = require('../../domains/finance/statementController');
const reconciliation = require('../../domains/finance/reconciliationController');
const finance = require('../../domains/finance/financeController');
const voucher = require('../../controllers/voucherController');
const usdPayment = require('../../controllers/paymentController'); // C3 美元支付/汇出交易
const financeStatement = require('../../controllers/financeStatementController');
const customField = require('../../controllers/customFieldController');

const cfFinance = customField.customFieldValues('finance', FinanceRecord);

module.exports = {
  name: 'finance',
  title: '财务管理',
  dependencies: ['order', 'customer'],
  models: [
    FinanceRecord,
    Invoice,
    InvoiceTitle,
    PaymentTransaction,
    CompanyAccount,
    CompanyProfile,
  ],
  routes(router) {
    router.get('/finance/:id/custom-fields', guard('finance', 'read'), cfFinance.getValues);
    router.put('/finance/:id/custom-fields', guard('finance', 'update'), cfFinance.updateValues);

    // 财务
    router.get('/finance', guard('finance', 'read'), finance.list);
    router.get('/finance/export', guard('finance', 'read'), finance.exportExcel);
    router.get('/finance/summary', guard('finance', 'read'), finance.summary);
    router.get('/finance/currency-summary', guard('finance', 'read'), finance.currencySummary); // B6 多币种汇总
    router.get(
      '/finance/currency-reconcile',
      guard('finance', 'read'),
      reconciliation.currencyReconcile
    ); // P3 币种级对账
    router.get(
      '/finance/customers/:customerId/credit',
      guard('finance', 'read'),
      finance.creditCheck
    ); // B6 信用额度
    router.get('/finance/monthly-trend', guard('finance', 'read'), finance.monthlyTrend);
    router.get('/finance/profit-compare', guard('finance', 'read'), finance.profitCompare);
    router.get('/finance/reconcile', guard('finance', 'read'), reconciliation.reconcile);
    router.get('/finance/statement', guard('finance', 'read'), financeStatement.statement); // P2.4 对账单
    // 结账/扎帐/锁帐（须在 /finance/:id 之前注册，避免 periods 被 :id 捕获）
    router.get('/finance/periods', guard('finance', 'read'), statement.periods);
    router.post('/finance/periods/ensure', guard('finance', 'create'), statement.ensurePeriods);
    router.get(
      '/finance/periods/:code/statement',
      guard('finance', 'read'),
      statement.periodStatement
    );
    router.post(
      '/finance/periods/:code/close',
      guard('finance', 'close'),
      requireReauthIfEnabled,
      statement.closePeriod
    );
    router.post('/finance/periods/:code/lock', guard('finance', 'lock'), statement.lockPeriod);
    router.post(
      '/finance/periods/:code/unlock',
      guard('finance', 'unlock'),
      statement.unlockPeriod
    );
    router.get('/finance/invoices', guard('finance', 'read'), invoice.invoiceList);
    router.get('/finance/aging', guard('finance', 'read'), finance.aging); // N5 AR 账龄
    router.post('/finance/invoices', guard('finance', 'create'), invoice.createInvoice);
    router.post(
      '/finance/invoices/from-fees',
      guard('finance', 'create'),
      invoice.createInvoiceFromFees
    ); // N2 从费用生成发票
    router.post(
      '/finance/invoices/batch-issue',
      guard('finance', 'update'),
      invoice.batchIssueInvoice
    ); // E3 批量开票
    router.post(
      '/finance/invoices/digital-tax-preview',
      guard('finance', 'read'),
      invoice.digitalTaxPreview
    ); // 数电票预览
    router.post(
      '/finance/invoices/digital-tax-export',
      guard('finance', 'read'),
      invoice.exportDigitalTax
    ); // 数电票导出
    router.post('/finance/invoices/:id/issue', guard('finance', 'update'), invoice.issueInvoice);
    router.post('/finance/invoices/:id/cancel', guard('finance', 'update'), invoice.cancelInvoice);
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
    router.post('/finance/batch', guard('finance', 'create'), finance.batchCreate); // N1 批量建费（多行快录）
    router.get('/finance/payments', guard('finance', 'read'), payment.paymentList); // N3 收款/付款单
    router.post('/finance/payments', guard('finance', 'create'), payment.createPayment); // N3 收款核销
    router.post(
      '/finance/push-voucher',
      guard('finance', 'update'),
      denyApiKeyAuth,
      requireReauthIfEnabled,
      finance.pushVoucher
    ); // 外部凭证推流属于敏感写操作
    router.post('/finance/:id/writeoff', guard('finance', 'update'), payment.writeoff);
    router.post(
      '/finance/:id/reverse',
      guard('finance', 'update'),
      requireReauthIfEnabled,
      finance.reverse
    ); // P0.1 红字冲销
    router.get('/finance/:id/reversals', guard('finance', 'read'), finance.getReversals); // P0.1 查询冲销记录
    router.post('/finance/:id/restore', guard('finance', 'update'), finance.restore); // U5 回收站恢复
    router.get('/finance/:id', guard('finance', 'read'), finance.get);
    router.post('/finance', guard('finance', 'create'), validate(S.financeCreate), finance.create);
    router.put(
      '/finance/:id',
      guard('finance', 'update'),
      validate(S.financeUpdate),
      finance.update
    );
    router.delete(
      '/finance/:id',
      guard('finance', 'delete'),
      requireReauthIfEnabled,
      finance.remove
    );

    // P0 对账（应收/应付/单票三维）
    router.get(
      '/finance/reconcile/receivable',
      guard('finance', 'read'),
      reconciliation.reconcileReceivable
    );
    router.get(
      '/finance/reconcile/payable',
      guard('finance', 'read'),
      reconciliation.reconcilePayable
    );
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

    // P2-3 财务凭证导出/推送 + 数电发票推送
    router.get('/finance/vouchers/preview', guard('finance', 'read'), voucher.preview);
    router.get('/finance/vouchers/export', guard('finance', 'read'), voucher.exportVoucher);
    router.post(
      '/finance/vouchers/push',
      guard('finance', 'update'),
      denyApiKeyAuth,
      requireReauthIfEnabled,
      voucher.pushVoucher
    );
    router.post(
      '/finance/vouchers/invoices/push',
      guard('finance', 'update'),
      denyApiKeyAuth,
      requireReauthIfEnabled,
      voucher.pushInvoice
    );

    // C3 美元支付
    router.get('/payments', guard('finance', 'read'), usdPayment.list);
    router.post('/payments', guard('finance', 'create'), usdPayment.create);
    router.post(
      '/payments/:id/submit',
      guard('finance', 'update'),
      denyApiKeyAuth,
      requireReauthIfEnabled,
      usdPayment.submit
    );
    router.get('/payments/:id', guard('finance', 'read'), usdPayment.status);
  },
  services: {},
  menu: { path: '/finance', icon: 'Money', permission: 'finance:read' },
  events: ['finance.created', 'finance.updated', 'finance.deleted', 'finance.billed'],
};
