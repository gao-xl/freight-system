'use strict';

const jwt = require('jsonwebtoken');

const config = require('../config');
const { User, Session } = require('../models');
const { getPermissions } = require('../services/permissionService');
const twoFactorService = require('../services/twoFactorService');
const { getCachedAuth, setCachedAuth } = require('../services/authContextCache');
const { logger } = require('../utils/logger');

// P1 加固：固定 JWT 算法并声明 issuer/audience，杜绝算法混淆注入
const JWT_ISSUER = 'freight-system';
const JWT_AUDIENCE = 'freight-web';

// 支持两种认证方式，优先级固定：
//   1. Authorization: Bearer <jwt>   交互式会话（前端登录）
//   2. X-API-Key: <key>              非交互式调用（脚本 / 定时任务 / 第三方系统）
// 两者同时出现时以 Authorization 为准，不做回退——避免 JWT 过期后被密钥静默顶替，
// 让调用方的身份始终是确定的。
async function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (token) {
    try {
      const decoded = jwt.verify(token, config.jwtSecret, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
      });
      const sid = decoded.sid || null;
      let cached = getCachedAuth(decoded.id, sid);
      let user = cached?.user || null;
      let session = cached?.session || null;

      if (!cached) {
        const userQuery = User.findByPk(decoded.id, {
          attributes: [
            'id',
            'status',
            'role',
            'tokenVersion',
            'customerId',
            'mustChangePassword',
            'twoFactorEnabled',
            'twoFactorType',
          ],
        });
        const sessionQuery = sid
          ? Session.findByPk(sid, {
              attributes: ['id', 'revokedAt', 'expiresAt', 'zone', 'mfaVerified'],
            })
          : Promise.resolve(null);
        const [dbUser, dbSession] = await Promise.all([userQuery, sessionQuery]);
        user = dbUser ? dbUser.toJSON() : null;
        session = dbSession ? dbSession.toJSON() : null;
        if (user) {
          setCachedAuth(decoded.id, sid, { user, session });
        }
      }

      const sessionInvalid =
        !!session &&
        (!!session.revokedAt || (session.expiresAt && new Date(session.expiresAt) < new Date()));
      if (
        !user ||
        user.status !== 'active' ||
        (decoded.ver || 0) !== Number(user.tokenVersion || 0) ||
        sessionInvalid
      ) {
        return res.status(401).json({ code: 401, message: '凭证无效，请重新登录' });
      }

      // 跨区会话漫游防护：在内网免 2FA 签发的会话若被拿到公网环境调用，且该用户需 2FA，立即拦截要求补验
      const currentZone = req.networkZone || 'public';
      const tokenZone = session?.zone || decoded.zone || 'public';
      const mfaDone = !!(session?.mfaVerified || decoded.mfa);
      if (
        currentZone === 'public' &&
        tokenZone === 'intranet' &&
        !mfaDone &&
        (await twoFactorService.needs2fa(user))
      ) {
        return res.status(401).json({
          code: 401,
          stepUp2faRequired: true,
          message: '内网免检会话已切换至公网网络，请重新登录并完成二次验证',
        });
      }

      // 公网生产高权角色强制绑定 2FA：系统开启 2FA 时未绑定者仅可访问绑定与会话退出端点
      if (
        currentZone === 'public' &&
        config.isProd &&
        Array.isArray(config.force2faRoles) &&
        config.force2faRoles.includes(user.role || decoded.role) &&
        !user.twoFactorEnabled
      ) {
        const settings = await twoFactorService.getSecuritySettings();
        if (settings && settings.enabled) {
          const reqPath = String(req.originalUrl || req.path || '').split('?')[0];
          const setupAllowed =
            /^\/api\/auth\/2fa\//.test(reqPath) ||
            [
              '/api/auth/me',
              '/api/auth/logout',
              '/api/auth/logout-all',
              '/api/auth/change-password',
            ].includes(reqPath);
          if (!setupAllowed) {
            return res.status(403).json({
              code: 403,
              mustSetup2fa: true,
              message: '管理员/财务公网登录必须先绑定二次验证后才能访问业务接口',
            });
          }
        }
      }

      req.user = {
        ...decoded,
        role: user.role || decoded.role,
        customerId: user.customerId ?? decoded.customerId ?? null,
        mustChangePassword: !!user.mustChangePassword,
      };
      req.sessionId = sid;
      req.authType = 'jwt';
      return next();
    } catch (e) {
      return res.status(401).json({ code: 401, message: '凭证无效，请重新登录' });
    }
  }

  return res.status(401).json({ code: 401, message: '未登录或登录已过期' });
}

// 兼容保留导出：v1.0 已移除 API Key，一律放行标准 JWT 会话
function denyApiKeyAuth(req, res, next) {
  next();
}

// 角色权限控制（兼容旧用法）
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ code: 401, message: '未登录' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ code: 403, message: '无权限执行该操作' });
    }
    next();
  };
}

// P0-1 纵深防御：用户 mustChangePassword=true（默认账号首登强制改密）时，
// 除白名单端点（改密/登出/本人信息/会话/刷新/引导流程）外一律 403，防止绕过前端直接调用接口。
// V3 加固：本条现已在业务路由层 router.use(authRequired, dataScope, forcePasswordChange) 全局启用，
// 服务端强制首登改密（API Key 认证的 req.user 不带 mustChangePassword，不受影响）。
function forcePasswordChange(req, res, next) {
  if (req.user && req.user.mustChangePassword) {
    // 精确白名单路径（防止 endsWith('status') 误放行 /orders/batch-status、/documents/:id/status 等业务端点）
    const exactAllowed = new Set([
      '/api/auth/change-password',
      '/api/auth/logout',
      '/api/auth/logout-all',
      '/api/auth/me',
      '/api/auth/sessions',
      '/api/auth/refresh',
      '/api/onboarding/status',
      '/api/onboarding/wizard/done',
      '/api/onboarding/demo-data',
      '/api/system/capabilities',
      '/api/capabilities',
      '/auth/change-password',
      '/auth/logout',
      '/auth/logout-all',
      '/auth/me',
      '/auth/sessions',
      '/auth/refresh',
      '/onboarding/status',
      '/onboarding/wizard/done',
      '/onboarding/demo-data',
      '/system/capabilities',
      '/capabilities',
    ]);
    const rawPath = String(req.originalUrl || req.path || '')
      .split('?')[0]
      .replace(/\/+$/, '');
    const relPath = String(req.path || '')
      .split('?')[0]
      .replace(/\/+$/, '');
    const allowed =
      exactAllowed.has(rawPath) ||
      exactAllowed.has(relPath) ||
      /^\/api\/auth\/sessions\/[^/]+$/.test(rawPath) ||
      /^\/auth\/sessions\/[^/]+$/.test(relPath);
    if (!allowed) {
      return res.status(403).json({ code: 403, message: '请先修改初始密码后再继续操作' });
    }
  }
  next();
}

// 解析当前请求的有效权限集合
function resolvePermissions(req) {
  return getPermissions(req.user.id);
}

// 细粒度权限校验：requirePermission(module, action)
// admin 拥有全部权限；否则校验用户角色包含的权限点
function requirePermission(module, action) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ code: 401, message: '未登录' });
    try {
      const perms = await resolvePermissions(req);
      const need = `${module}:${action}`;
      if (perms.includes('*') || perms.includes(need) || perms.includes(`${module}:*`)) {
        return next();
      }
      return res.status(403).json({ code: 403, message: '无权限执行该操作' });
    } catch (e) {
      return next(e);
    }
  };
}

// 便捷封装：登录 + 权限一步到位
const guard = (module, action) => [authRequired, requirePermission(module, action)];

// S4 敏感操作复核：若当前用户需 2FA，则要求 X-Reauth-Token（3 分钟短效）有效，
// 否则返回 428 触发前端二次验证。改密/禁用后 tokenVersion 变化 → 即时失效。
const requireReauthIfEnabled = async (req, res, next) => {
  try {
    // authRequired 的 req.user 不含 twoFactorEnabled，需按 DB 加载，避免误判
    const dbUser =
      req.user && req.user.id
        ? await User.findByPk(req.user.id, {
            attributes: ['id', 'twoFactorEnabled', 'tokenVersion'],
          })
        : null;
    if (!dbUser || !(await twoFactorService.needs2fa(dbUser))) return next();
    const token = (req.headers['x-reauth-token'] || '').trim();
    if (!token) {
      return res.status(428).json({ code: 428, message: '需要二次验证', reauthRequired: true });
    }
    const decoded = twoFactorService.verifyReauthToken(token);
    // 比对 DB 的 tokenVersion，改密/禁用后即刻失效
    if (
      !decoded ||
      decoded.userId !== req.user.id ||
      (decoded.ver || 0) !== Number(dbUser.tokenVersion || 0)
    ) {
      return res
        .status(428)
        .json({ code: 428, message: '二次验证已过期，请重新验证', reauthRequired: true });
    }
    return next();
  } catch (e) {
    return next(e);
  }
};

module.exports = {
  authRequired,
  denyApiKeyAuth,
  requireRole,
  requirePermission,
  forcePasswordChange,
  resolvePermissions,
  guard,
  requireReauthIfEnabled,
};
