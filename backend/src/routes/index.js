const router = require('express').Router();
const { authRequired, requirePermission, requireRole, guard, requireReauthIfEnabled, denyApiKeyAuth, forcePasswordChange } = require('../middleware/auth');
const { dataScope } = require('../middleware/dataScope');
const { validate } = require('../middleware/validate');
const { uploadMemory } = require('../middleware/upload');
const { demoGuard } = require('../middleware/demoGuard');

// 全局中间件：公开认证端点（登录/刷新/2FA 暂态）无凭证可验，直接放行，
// 其余请求统一走 鉴权 → 演示守卫 → 数据隔离 → 强制改密 链
const PUBLIC_AUTH = new Set(['/auth/login', '/auth/refresh', '/auth/2fa/send', '/auth/2fa/verify']);
const globalChain = [authRequired, demoGuard, dataScope, forcePasswordChange];
router.use((req, res, next) => {
  if (req.method === 'POST' && PUBLIC_AUTH.has(req.path)) return next();
  let i = 0;
  const run = (err) => {
    if (err) return next(err);
    if (i >= globalChain.length) return next();
    globalChain[i++](req, res, run);
  };
  run();
});

// 模块路由已全部收敛至 src/modules/*，由 ModuleRegistry.mountRoutes 统一挂载。
// 此文件仅作为统一入口/网关：挂载全局中间件链，不再直挂任何业务路由。

module.exports = router;
