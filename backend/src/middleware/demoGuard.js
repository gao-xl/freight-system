'use strict';

const { fail } = require('../utils/response');

function demoGuard(req, res, next) {
  // 检查是否开启演示模式
  if (process.env.DEMO_MODE !== '1' && process.env.DEMO_MODE !== 'true') {
    return next();
  }

  // 1. 禁用敏感操作（密码修改、系统设置、删库、备份恢复等），无论什么角色都不允许
  const sensitivePaths = [
    '/auth/password',
    '/system/settings',
    '/system/api-keys',
    '/system/audit-logs',
  ];
  if (sensitivePaths.some((p) => req.path.includes(p))) {
    return fail(res, '演示环境已禁用该敏感操作', 1, 403);
  }

  // 2. 允许读操作（GET）
  if (req.method === 'GET') {
    return next();
  }

  // 3. 允许认证相关的写操作
  const allowedWritePaths = ['/auth/login', '/auth/logout', '/system/client-error'];
  if (allowedWritePaths.some((p) => req.path.includes(p))) {
    return next();
  }

  // 4. 其他 POST/PUT/DELETE 操作限制：仅允许超级管理员（admin）操作，其它角色只读
  if (req.user && req.user.role === 'admin') {
    return next();
  }

  return fail(
    res,
    '演示环境写操作受限：当前账号仅拥有只读权限，请使用 admin 账号登录或在本地部署体验。',
    1,
    403
  );
}

module.exports = { demoGuard };
