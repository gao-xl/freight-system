'use strict';

// 模块装配与岗位工作台配置 HTTP 控制器（v1.2）
const { ok, fail, asyncHandler } = require('../utils/response');
const uiConfigService = require('../services/uiConfigService');

const getConfig = asyncHandler(async (req, res) => {
  const data = await uiConfigService.getClientUiConfig(req);
  ok(res, data);
});

const updateModules = asyncHandler(async (req, res) => {
  try {
    const data = await uiConfigService.updateModuleConfig(req, req.body || {});
    ok(res, data, '全局模块配置已更新并生效');
  } catch (e) {
    if (e.status === 409) {
      return res.status(409).json({
        code: 409,
        message: e.message,
        pendingReleaseCount: e.pendingReleaseCount || 0,
      });
    }
    return fail(res, e.message || '保存失败', 1, e.status || 400);
  }
});

const updateRoleConfig = asyncHandler(async (req, res) => {
  const roleCode = String(req.params.code || '').trim();
  if (!roleCode) return fail(res, '缺少角色编码', 1, 400);
  const data = await uiConfigService.updateRoleWorkbenchConfig(req, roleCode, req.body || {});
  ok(res, data, '岗位装配配置已更新并生效');
});

const resetConfig = asyncHandler(async (req, res) => {
  const data = await uiConfigService.resetUiConfig(req);
  ok(res, data, '已恢复系统默认 8 模块与 5 岗位装配预设');
});

module.exports = { getConfig, updateModules, updateRoleConfig, resetConfig };
