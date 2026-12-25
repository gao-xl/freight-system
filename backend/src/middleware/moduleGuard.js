'use strict';

// 模块开关守卫与配置版本响应头中间件（v1.2）
const { isModuleEnabled, getUiConfigVersion } = require('../services/uiConfigService');

function requireModule(moduleKey) {
  return async (req, res, next) => {
    try {
      const enabled = await isModuleEnabled(moduleKey);
      if (!enabled) {
        return res.status(403).json({
          code: 403,
          errorCode: 'MODULE_DISABLED',
          module: moduleKey,
          message: `该功能模块（${moduleKey}）已由管理员停用`,
        });
      }
      return next();
    } catch (e) {
      return next(e);
    }
  };
}

function attachUiConfigVersionHeader(req, res, next) {
  res.setHeader('X-UI-Config-Version', String(getUiConfigVersion()));
  next();
}

module.exports = { requireModule, attachUiConfigVersionHeader };
