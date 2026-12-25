'use strict';

// 商业授权管理控制器：查看当前授权状态、离线激活、清除并恢复社区免费版
const { ok, fail, asyncHandler } = require('../utils/response');
const auditService = require('../core/auditService');
const {
  getLicenseState,
  activateLicense,
  clearLicense,
} = require('../core/license/licenseService');

const getStatus = asyncHandler(async (_req, res) => {
  const state = await getLicenseState();
  ok(res, state);
});

const activate = asyncHandler(async (req, res) => {
  const token = req.body?.token;
  if (!token || !String(token).trim()) {
    return fail(res, '请输入离线授权码（FSL1...）', 1, 400);
  }
  const state = await activateLicense(token);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'system',
    action: 'license_activate',
    targetId: state.licenseId || 'commercial',
    summary: `激活商业授权：${state.customerName}（席位 ${state.maxSeats}，白标 ${state.whiteLabel ? '是' : '否'}）`,
  });
  ok(res, state, '商业授权激活成功');
});

const remove = asyncHandler(async (req, res) => {
  const state = await clearLicense();
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'system',
    action: 'license_clear',
    targetId: 'community',
    summary: '清除商业授权并恢复社区免费版（≤2 席位）',
  });
  ok(res, state, '已恢复为社区免费版');
});

module.exports = {
  getStatus,
  activate,
  remove,
};
