'use strict';

const router = require('express').Router();
const {
  authRequired,
  requirePermission,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const auth = require('../../controllers/authController');

/**
 * @openapi
 * /api/auth/login:
 *   post:
 *     tags: [认证]
 *     summary: 用户登录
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
 */
router.post('/auth/login', validate(S.login), auth.login);
router.post('/auth/refresh', validate(S.refresh), auth.refresh);
router.post('/auth/logout', authRequired, auth.logout);
router.post('/auth/logout-all', authRequired, auth.logoutAll);
router.get('/auth/sessions', authRequired, auth.sessions);
router.delete('/auth/sessions/:sid', authRequired, auth.revokeSessionById);
router.get('/auth/me', authRequired, auth.me);
router.post(
  '/auth/change-password',
  authRequired,
  requireReauthIfEnabled,
  validate(S.changePassword),
  auth.changePassword
);

// 二次认证(2FA)：TOTP / 邮箱验证码 / 敏感操作复核
router.post('/auth/2fa/send', validate(S.twoFactorSend), auth.post2faSend);
router.post('/auth/2fa/verify', validate(S.twoFactorVerify), auth.post2faVerify);
router.post('/auth/2fa/setup', authRequired, auth.setupTotp);
router.post('/auth/2fa/disable', authRequired, auth.disable2fa);
router.post('/auth/2fa/reauth/send', authRequired, auth.reauthSend);
router.post(
  '/auth/2fa/reauth/verify',
  authRequired,
  validate(S.twoFactorVerify),
  auth.reauthVerify
);

// 管理员手动解锁被登录锁定冻结的账号
router.post(
  '/auth/unlock/:username',
  authRequired,
  requirePermission('system', '*'),
  auth.unlockAccount
);

module.exports = router;
