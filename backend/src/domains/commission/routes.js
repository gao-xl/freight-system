'use strict';

const router = require('express').Router();
const { guard } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const c = require('./commissionController');

// 佣金记录
router.get('/commissions/sales-users', guard('commission', 'read'), c.salesUsers);
router.get('/commissions', guard('commission', 'read'), c.list);
router.post(
  '/commissions/generate',
  guard('commission', 'create'),
  validate(S.commissionGenerate),
  c.generate
);
router.post('/commissions', guard('commission', 'create'), validate(S.commissionCreate), c.create);
router.put(
  '/commissions/:id',
  guard('commission', 'update'),
  validate(S.commissionUpdate),
  c.update
);
router.post('/commissions/:id/confirm', guard('commission', 'approve'), c.confirm);
router.post(
  '/commissions/:id/cancel',
  guard('commission', 'delete'),
  validate(S.commissionReason),
  c.cancel
);
router.post(
  '/commissions/:id/receive',
  guard('commission', 'approve'),
  validate(S.commissionReceive),
  c.receive
);

// 佣金规则
router.get('/commission-rules', guard('commission', 'read'), c.rules.list);
router.get('/commission-rules/:id', guard('commission', 'read'), c.rules.get);
router.post(
  '/commission-rules',
  guard('commission', 'update'),
  validate(S.commissionRuleCreate),
  c.rules.create
);
router.put(
  '/commission-rules/:id',
  guard('commission', 'update'),
  validate(S.commissionRuleUpdate),
  c.rules.update
);
router.delete('/commission-rules/:id', guard('commission', 'update'), c.rules.remove);

module.exports = router;
