'use strict';

// 登录成功后的统一会话签发：本地登录与 OIDC 回调共用此路径，
// 保证两处签发的 access/refresh token 行为（抓发策略、cookie 属性、ver/sid）完全一致。
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const sessionService = require('../services/sessionService');
const { getPermissions } = require('../services/permissionService');

// 与 middleware/auth.js 校验对齐的 issuer/audience，固定 HS256 防算法混淆
const JWT_ISSUER = 'freight-system';
const JWT_AUDIENCE = 'freight-web';
// refresh token（30 天长期凭证）经 httpOnly Cookie 承载，前端 JS 无法读取
const REFRESH_COOKIE = 'ft_refresh';
const COOKIE_MAX_AGE = sessionService.exprToMs(config.jwtRefreshExpiresIn);

function setRefreshCookie(res, refreshToken) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
  });
}

// 签发 access token；携带 sid（会话 id），供端线下线时精确定位撤销
function signAccessToken(user, sessionId) {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      ver: user.tokenVersion || 0,
      sid: sessionId,
      jti: crypto.randomUUID(),
    },
    config.jwtSecret,
    {
      expiresIn: config.jwtExpiresIn,
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
}

// 从请求提取设备信息（浏览器 UA / IP）
function deviceInfo(req) {
  const ua = req.headers['user-agent'] || '';
  const label = ua ? ua.slice(0, 60) : '未知设备';
  const ip =
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '';
  return { deviceLabel: label, ip, userAgent: ua };
}

function expireInSeconds() {
  return Math.floor(sessionService.exprToMs(config.jwtExpiresIn) / 1000);
}

function publicUser(user, permissions) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    email: user.email,
    permissions,
    mustChangePassword: !!user.mustChangePassword,
  };
}

// 统一签发会话并组装响应数据（写 refresh cookie + 返回 access token 载荷）
async function issueSession(user, req, res) {
  const session = await sessionService.createSession(user, deviceInfo(req));
  const token = signAccessToken(user, session.sessionId);
  const permissions = await getPermissions(user.id);
  setRefreshCookie(res, session.refreshToken);
  return {
    token,
    expiresIn: expireInSeconds(),
    user: publicUser(user, permissions),
  };
}

module.exports = {
  REFRESH_COOKIE,
  setRefreshCookie,
  clearRefreshCookie,
  signAccessToken,
  deviceInfo,
  expireInSeconds,
  publicUser,
  issueSession,
};
