'use strict';

const router = require('express').Router();
const { authRequired, requirePermission, guard } = require('../../middleware/auth');
const { requireModule } = require('../../middleware/moduleGuard');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const quotationController = require('../../controllers/quotationController');
const quotationTemplate = require('../../controllers/quotationTemplateController');
const feeTemplate = require('../../controllers/feeTemplateController');

// 报价
router.get(
  '/quotations',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationController.list
);
router.get(
  '/quotations/stats',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationController.stats
);
router.get(
  '/quotations/:id',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationController.get
);
router.post(
  '/quotations',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'create'),
  validate(S.quotationCreate),
  quotationController.create
);
router.put(
  '/quotations/:id',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'update'),
  validate(S.quotationUpdate),
  quotationController.update
);
router.delete(
  '/quotations/:id',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'delete'),
  quotationController.remove
);
router.post(
  '/quotations/:id/send',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'update'),
  quotationController.send
);
router.post(
  '/quotations/:id/confirm',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'update'),
  quotationController.confirm
);
router.post(
  '/quotations/:id/convert-order',
  authRequired,
  requireModule('quotations'),
  requirePermission('quotation', 'convert'),
  quotationController.convertOrder
);

// 报价模板（/match 先于 /:id）
router.get(
  '/quotation-templates',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationTemplate.list
);
router.get(
  '/quotation-templates/match',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationTemplate.match
);
router.get(
  '/quotation-templates/:id',
  authRequired,
  requirePermission('quotation', 'read'),
  quotationTemplate.get
);
router.post(
  '/quotation-templates',
  authRequired,
  requirePermission('quotation', 'create'),
  quotationTemplate.create
);
router.put(
  '/quotation-templates/:id',
  authRequired,
  requirePermission('quotation', 'update'),
  quotationTemplate.update
);
router.delete(
  '/quotation-templates/:id',
  authRequired,
  requirePermission('quotation', 'delete'),
  quotationTemplate.remove
);

// 费用模板
router.get('/fee-templates', guard('finance', 'read'), feeTemplate.list);
router.get('/fee-templates/:id', guard('finance', 'read'), feeTemplate.get);
router.post('/fee-templates', guard('finance', 'create'), feeTemplate.create);
router.put('/fee-templates/:id', guard('finance', 'update'), feeTemplate.update);
router.delete('/fee-templates/:id', guard('finance', 'delete'), feeTemplate.remove);

module.exports = router;
