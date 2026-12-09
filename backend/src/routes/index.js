'use strict';

const router = require('express').Router();
const { authRequired, forcePasswordChange } = require('../middleware/auth');
const { dataScope } = require('../middleware/dataScope');
const { demoGuard } = require('../middleware/demoGuard');

// 全局中间件：公开认证/初始化端点无凭证可验直接放行，其余请求统一走 鉴权 → 演示守卫 → 数据隔离 → 强制改密 链
const PUBLIC_POST = new Set([
  '/auth/login',
  '/auth/refresh',
  '/auth/2fa/send',
  '/auth/2fa/verify',
  '/system/setup-admin',
  '/system/client-error',
]);
const PUBLIC_GET = new Set(['/system/init-status']);
const globalChain = [authRequired, demoGuard, dataScope, forcePasswordChange];
router.use((req, res, next) => {
  if (req.method === 'POST' && PUBLIC_POST.has(req.path)) return next();
  if (req.method === 'GET' && PUBLIC_GET.has(req.path)) return next();
  let i = 0;
  const run = (err) => {
    if (err) return next(err);
    if (i >= globalChain.length) return next();
    globalChain[i++](req, res, run);
  };
  run();
});

// 7 大核心业务域路由统一挂载
router.use(require('../domains/auth/routes'));
router.use(require('../domains/crm/routes'));
router.use(require('../domains/quotation/routes'));
router.use(require('../domains/order/routes'));
router.use(require('../domains/finance/routes'));
router.use(require('../domains/document/routes'));
router.use(require('../domains/system/routes'));

module.exports = router;
