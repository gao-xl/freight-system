'use strict';

// 商业授权只读保护中间件：到期且超出宽限期时拦截写操作，始终放行查询、导出与授权激活
const { getLicenseState, isSeatEnforcementEnabled } = require('../core/license/licenseService');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const ALLOWED_PATH_PREFIXES = [
  '/auth/login',
  '/auth/logout',
  '/auth/refresh',
  '/system/license',
  '/system/client-error',
  '/public/share',
];

function isReadOnlyAllowedPath(reqPath) {
  const clean = String(reqPath || '').split('?')[0];
  if (ALLOWED_PATH_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`))) {
    return true;
  }
  if (clean.includes('/export') || clean.includes('/download')) {
    return true;
  }
  return false;
}

function createLicenseReadOnlyGuard(deps = {}) {
  return async function licenseReadOnlyGuard(req, res, next) {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!isSeatEnforcementEnabled() && !deps.forceEnforce) return next();
    if (isReadOnlyAllowedPath(req.path || req.originalUrl)) return next();
    try {
      const state = await getLicenseState(deps);
      if (state.readOnly) {
        return res.status(402).json({
          code: 402,
          errorCode: 'LICENSE_EXPIRED_READONLY',
          message:
            '商业授权已过期且超出宽限期，系统已进入只读保护模式（数据查询与导出不受影响），请联系管理员导入新授权码',
        });
      }
      return next();
    } catch {
      return next();
    }
  };
}

module.exports = {
  licenseReadOnlyGuard: createLicenseReadOnlyGuard(),
  createLicenseReadOnlyGuard,
  isReadOnlyAllowedPath,
};
