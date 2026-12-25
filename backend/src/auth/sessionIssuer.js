'use strict';

// 登录成功后的统一会话签发：本地登录与 OIDC 回调共用此路径，
// 保证两处签发的 access/refresh token 行为（抓发策略、cookie 属性、ver/sid）完全一致。
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('../config');
const sessionService = require('../services/sessionService');
const { getPermissions } = require('../services/permissionService');
const { resolveClientIp } = require('../middleware/networkZone');
const { assertUserWithinSeatQuota } = require('../core/license/licenseService');

// 与 middleware/auth.js 校验对齐的 issuer/audience，固定 HS256 防算法混淆
const JWT_ISSUER = 'freight-system';
const JWT_AUDIENCE = 'freight-web';
// refresh token（30 天长期凭证）经 httpOnly Cookie 承载，前端 JS 无法读取
const REFRESH_COOKIE = 'ft_refresh';
const COOKIE_MAX_AGE = sessionService.exprToMs(config.jwtRefreshExpiresIn);

function isSecureRequest(req) {
  if (!config.isProd) return false;
  // 内网局域网纯 HTTP IP 访问时自动降级 Cookie Secure，避免浏览器拒绝保存 ft_refresh 导致掉线
  if (req && req.networkZone === 'intranet') {
    return !!(req.secure || req.headers['x-forwarded-proto'] === 'https');
  }
  return true;
}

function setRefreshCookie(res, refreshToken, req, { sameSite = 'lax' } = {}) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite,
    secure: isSecureRequest(req),
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });
}

function clearRefreshCookie(res, req) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(req),
    path: '/',
  });
}

function effectiveExpiresInExpr(zone) {
  if (zone === 'intranet' && config.intranetJwtExpiresIn) {
    return config.intranetJwtExpiresIn;
  }
  return config.jwtExpiresIn;
}

// 签发 access token；携带 sid（会话 id）与 zone/mfa 标记，供端线下线及跨区漫游补验精确定位
function signAccessToken(user, sessionId, { zone = 'public', mfaVerified = false } = {}) {
  const expiresIn = effectiveExpiresInExpr(zone);
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      ver: user.tokenVersion || 0,
      sid: sessionId,
      zone,
      mfa: !!mfaVerified,
      jti: crypto.randomUUID(),
    },
    config.jwtSecret,
    {
      expiresIn,
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
}

// 从请求提取设备信息（仅取经可信代理校验后的真实客户端 IP，防 X-Forwarded-For 首段伪造污染审计日志）
function deviceInfo(req) {
  const ua = req.headers['user-agent'] || '';
  const label = ua ? ua.slice(0, 60) : '未知设备';
  const ip = resolveClientIp(req);
  return { deviceLabel: label, ip, userAgent: ua };
}

function expireInSeconds(zone = 'public') {
  return Math.floor(sessionService.exprToMs(effectiveExpiresInExpr(zone)) / 1000);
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
async function issueSession(user, req, res, opts = {}) {
  await assertUserWithinSeatQuota(user.id);
  const zone = opts.zone || req.networkZone || 'public';
  const mfaVerified = !!opts.mfaVerified;
  const session = await sessionService.createSession(user, {
    ...deviceInfo(req),
    zone,
    mfaVerified,
  });
  const token = signAccessToken(user, session.sessionId, { zone, mfaVerified });
  const permissions = await getPermissions(user.id);
  setRefreshCookie(res, session.refreshToken, req);
  return {
    token,
    expiresIn: expireInSeconds(zone),
    zone,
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
