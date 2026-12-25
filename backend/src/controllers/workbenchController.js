'use strict';

// 岗位工作台聚合控制器（v1.2）
const { ok, fail, asyncHandler } = require('../utils/response');
const { getWorkbenchData } = require('../services/workbenchService');
const { resolveEffectiveUiContext } = require('../services/uiConfigService');

const getWorkbench = asyncHandler(async (req, res) => {
  const roleCode = String(req.params.roleCode || '').trim();
  if (!['sales', 'operator', 'finance', 'manager'].includes(roleCode)) {
    return fail(res, `不支持的岗位工作台：${roleCode}`, 1, 400);
  }
  const ctx = await resolveEffectiveUiContext(req);
  const allowed = ctx.availableRoles.some((r) => r.code === roleCode);
  if (!allowed) {
    return fail(res, '无权访问该岗位工作台', 1, 403);
  }
  const data = await getWorkbenchData(req, roleCode);
  ok(res, data);
});

module.exports = { getWorkbench };
