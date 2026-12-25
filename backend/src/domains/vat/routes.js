'use strict';

const router = require('express').Router();
const { guard, requirePermission } = require('../../middleware/auth');
const { requireModule } = require('../../middleware/moduleGuard');
const { uploadMemory } = require('../../middleware/upload');
const { enforceUploadedFileMagic } = require('../../utils/fileMagic');
const { openApiAuth } = require('../../middleware/openApiAuth');
const vat = require('./vatController');
const openVat = require('./openVatController');

// ── 公开/独立验签路由（在 routes/index.js 中放行出 JWT 链）──
router.post('/vat/webhooks/:provider', vat.providerWebhook);

router.post('/open/vat-invoices', openApiAuth, openVat.createOpenInvoice);
router.get('/open/vat-invoices/:identifier', openApiAuth, openVat.getOpenInvoice);
router.post('/open/vat-invoices/:identifier/red-flush', openApiAuth, openVat.redFlushOpenInvoice);
router.get(
  '/open/vat-invoices/:identifier/files/:format',
  openApiAuth,
  openVat.downloadOpenInvoiceFile
);

// ── 业务开票静态路由（须全部注册在 /finance/invoices/:id/... 之前）──
router.post(
  '/finance/invoices/from-fees-vat',
  requireModule('advanced_finance'),
  guard('finance', 'create'),
  vat.fromFeesVat
);
router.post(
  '/finance/invoices/vat-batch-issue',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.vatBatchIssue
);
router.get(
  '/finance/invoices/import-template',
  guard('finance', 'read'),
  vat.downloadImportTemplate
);
router.post(
  '/finance/invoices/import-excel',
  requireModule('advanced_finance'),
  guard('finance', 'create'),
  uploadMemory.single('file'),
  enforceUploadedFileMagic,
  vat.importExcel
);
router.post(
  '/finance/invoices/export-tax-excel',
  requireModule('advanced_finance'),
  guard('finance', 'read'),
  vat.exportTaxExcel
);
router.post(
  '/finance/invoices/import-tax-result',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  uploadMemory.single('file'),
  enforceUploadedFileMagic,
  vat.importTaxResult
);

// ── 单张发票数电票操作 ──
router.post(
  '/finance/invoices/:id/vat-issue',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.vatIssueSingle
);
router.post(
  '/finance/invoices/:id/vat-sync',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.vatSync
);
router.post(
  '/finance/invoices/:id/red-flush',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.redFlush
);
router.get('/finance/invoices/:id/files/:format', guard('finance', 'read'), vat.downloadFile);
router.post(
  '/finance/invoices/:id/send-email',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.sendEmail
);
router.get('/finance/invoices/:id/vat-logs', guard('finance', 'read'), vat.listVatLogs);

// ── 19 位税收分类编码映射维护 ──
router.get('/vat/tax-codes', guard('finance', 'read'), vat.listTaxCodes);
router.post(
  '/vat/tax-codes/reset-defaults',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.resetDefaultTaxCodes
);
router.post(
  '/vat/tax-codes',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.createTaxCode
);
router.put(
  '/vat/tax-codes/:id',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.updateTaxCode
);
router.delete(
  '/vat/tax-codes/:id',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.deleteTaxCode
);

// ── 开票通道配置与连通性测试 ──
router.get('/vat/providers', guard('finance', 'read'), vat.listProviders);
router.put(
  '/vat/providers/:code',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.updateProvider
);
router.post(
  '/vat/providers/:code/activate',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.activateProvider
);
router.post(
  '/vat/providers/:code/test',
  requireModule('advanced_finance'),
  guard('finance', 'update'),
  vat.testProvider
);

// ── 对外 OpenAPI 客户端与 Webhook 密钥管理 ──
router.get(
  '/vat/api-clients',
  requireModule('advanced_finance'),
  guard('finance', 'read'),
  vat.listApiClients
);
router.post(
  '/vat/api-clients',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.createApiClient
);
router.put(
  '/vat/api-clients/:id',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.updateApiClient
);
router.delete(
  '/vat/api-clients/:id',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.deleteApiClient
);
router.post(
  '/vat/api-clients/:id/rotate-secret',
  requireModule('advanced_finance'),
  requirePermission('system', 'finance'),
  vat.rotateApiClientSecret
);

module.exports = router;
