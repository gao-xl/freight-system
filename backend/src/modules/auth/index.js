'use strict';

// auth 模块 —— 路由收敛（架构 P1-4）：从 routes/auth.js 迁出全部认证路由，
// 与迁移前守卫/校验/注册顺序等价（含会话管理、2FA、二次认证、账号解锁）。
const {
  authRequired,
  requirePermission,
  denyApiKeyAuth,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const { User, Role, Permission, UserRole, RolePermission } = require('../../models');
const auth = require('../../controllers/authController');

module.exports = {
  name: 'auth',
  title: '认证与权限',
  dependencies: [],
  models: [User, Role, Permission, UserRole, RolePermission],
  routes(router) {
    // 认证（公开）
    /**
     * @openapi
     * /api/auth/login:
     *   post:
     *     tags: [认证]
     *     summary: 用户登录
     *     description: |
     *       校验用户名密码，返回 JWT 与权限点清单。
     *       密码错误与用户不存在返回同一文案，且服务端做恒定时间比较，避免通过响应时间枚举用户名。
     *       该端点独立限流（默认 15 分钟内 20 次），超限返回 429。
     *     security: []
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             $ref: '#/components/schemas/LoginRequest'
     *     responses:
     *       200:
     *         description: 登录成功
     *         content:
     *           application/json:
     *             schema:
     *               allOf:
     *                 - $ref: '#/components/schemas/ApiResponse'
     *                 - type: object
     *                   properties:
     *                     data:
     *                       $ref: '#/components/schemas/LoginData'
     *       400:
     *         description: 用户名或密码为空
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       401:
     *         description: 用户名或密码错误，或账号已禁用
     *         content:
     *           application/json:
     *             schema:
     *               $ref: '#/components/schemas/ErrorResponse'
     *       429:
     *         description: 登录请求过于频繁
     */
    router.post('/auth/login', validate(S.login), auth.login);
    // A4 OIDC：授权码 + PKCE 登录流程（仅在 provider=oidc 且已配置时生效）
    router.get('/auth/oidc/authorize', auth.oidcAuthorize);
    router.get('/auth/oidc/callback', auth.oidcCallback);
    // M3 会话增强：公开刷新；登录用户端线下线 / 全局下线 / 会话列表
    router.post('/auth/refresh', validate(S.refresh), auth.refresh);
    router.post('/auth/logout', authRequired, auth.logout);
    router.post('/auth/logout-all', authRequired, denyApiKeyAuth, auth.logoutAll);
    router.get('/auth/sessions', authRequired, denyApiKeyAuth, auth.sessions);
    router.get('/auth/me', authRequired, auth.me);
    router.post(
      '/auth/change-password',
      authRequired,
      denyApiKeyAuth,
      requireReauthIfEnabled,
      validate(S.changePassword),
      auth.changePassword
    );

    // S4 二次认证：登录暂态（pendingToken 在体内校验）与登录态 TOTP 绑定/解绑、敏感操作复核
    // V4 加固：密钥自/会话/2FA 生命周期端点禁用 API Key 认证，避免一把密钥接管他人认证生命周期
    router.post('/auth/2fa/send', validate(S.twoFactorSend), auth.post2faSend);
    router.post('/auth/2fa/verify', validate(S.twoFactorVerify), auth.post2faVerify);
    router.post('/auth/2fa/setup', authRequired, denyApiKeyAuth, auth.setupTotp);
    router.post('/auth/2fa/disable', authRequired, denyApiKeyAuth, auth.disable2fa);
    router.post('/auth/2fa/reauth/send', authRequired, denyApiKeyAuth, auth.reauthSend);
    router.post(
      '/auth/2fa/reauth/verify',
      authRequired,
      denyApiKeyAuth,
      validate(S.twoFactorVerify),
      auth.reauthVerify
    );
    // B1 加固：管理员手动解锁被登录锁定冻结的账号（清空失败计数 + 锁定到期时间）
    router.post(
      '/auth/unlock/:username',
      authRequired,
      requirePermission('system', '*'),
      denyApiKeyAuth,
      auth.unlockAccount
    );
  },
  services: {},
  events: ['user.login'],
};
