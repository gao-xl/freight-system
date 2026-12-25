'use strict';

const router = require('express').Router();
const { authRequired, forcePasswordChange } = require('../middleware/auth');
const { dataScope } = require('../middleware/dataScope');
const { demoGuard } = require('../middleware/demoGuard');
const { attachUiConfigVersionHeader } = require('../middleware/moduleGuard');

// 全部 API 响应轻量附带 X-UI-Config-Version 供前端无感热同步模块与岗位配置
router.use(attachUiConfigVersionHeader);

// 全局中间件：公开认证/初始化端点无凭证可验直接放行，其余请求统一走 鉴权 → 演示守卫 → 数据隔离 → 强制改密 链
const PUBLIC_POST = new Set([
  '/auth/login',
  '/auth/refresh',
  '/auth/2fa/send',
  '/auth/2fa/verify',
  '/system/setup-admin',
  '/system/client-error',
  '/ai/webhooks/inbound',
]);
const PUBLIC_GET = new Set(['/system/init-status']);
function isPublicImRoute(req) {
  if (req.method === 'GET' && /^\/im\/oauth\/[^/]+\/authorize$/.test(req.path)) return true;
  if (req.method === 'POST' && /^\/im\/oauth\/[^/]+\/exchange$/.test(req.path)) return true;
  if (
    (req.method === 'GET' || req.method === 'POST') &&
    /^\/im\/callbacks\/[^/]+$/.test(req.path)
  ) {
    return true;
  }
  return false;
}
function isPublicVatRoute(req) {
  if (/^\/open\/vat-invoices(\/|$)/.test(req.path)) return true;
  if (req.method === 'POST' && /^\/vat\/webhooks\/[^/]+$/.test(req.path)) return true;
  return false;
}
function isPublicDepotWebhookRoute(req) {
  return req.method === 'POST' && /^\/depot-sync\/webhook\/[^/]+$/.test(req.path);
}
const globalChain = [authRequired, demoGuard, dataScope, forcePasswordChange];
router.use((req, res, next) => {
  if (req.method === 'POST' && PUBLIC_POST.has(req.path)) return next();
  if (req.method === 'GET' && PUBLIC_GET.has(req.path)) return next();
  if (isPublicImRoute(req)) return next();
  if (isPublicVatRoute(req)) return next();
  if (isPublicDepotWebhookRoute(req)) return next();
  let i = 0;
  const run = (err) => {
    if (err) return next(err);
    if (i >= globalChain.length) return next();
    globalChain[i++](req, res, run);
  };
  run();
});

// 12 组核心业务域与外部集成路由统一挂载
router.use(require('../domains/auth/routes'));
router.use(require('../domains/crm/routes'));
router.use(require('../domains/quotation/routes'));
router.use(require('../domains/order/routes'));
router.use(require('../domains/finance/routes'));
router.use(require('../domains/vat/routes'));
router.use(require('../domains/commission/routes'));
router.use(require('../domains/document/routes'));
router.use(require('../domains/system/routes'));
router.use(require('../domains/ai/routes'));
router.use(require('../domains/automation/routes'));
router.use(require('../integrations/im/imRoutes'));

module.exports = router;
