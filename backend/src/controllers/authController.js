const bcrypt = require('bcryptjs');
const { User, Session } = require('../services/dataAccess');
const config = require('../config');
const { ok, fail, asyncHandler } = require('../utils/response');
const { getPermissions } = require('../services/permissionService');
const sessionService = require('../services/sessionService');
const twoFactorService = require('../services/twoFactorService');
const auditService = require('../core/auditService');
const events = require('../services/eventBus');
const { TtlCache } = require('../core/ttlCache');
const clusterSync = require('../services/clusterSync');
const { resolveClientIp, normalizeIp } = require('../middleware/networkZone');
// A4 可插拔认证框架：登录入口委托给当前配置的 AuthProvider；
// 会话签发（access/refresh token 抓发 + httpOnly cookie）统一走 sessionIssuer，与实际来源解耦。
const { resolveAuthProvider } = require('../auth/authProvider');
const {
  REFRESH_COOKIE,
  setRefreshCookie,
  clearRefreshCookie,
  signAccessToken,
  deviceInfo,
  expireInSeconds,
  publicUser,
  issueSession,
} = require('../auth/sessionIssuer');

// 公网密码喷洒检测：10 分钟内同一 IP 对不同账号失败 ≥15 次则临时封禁 15 分钟
const SPRAY_WINDOW_MS = 10 * 60 * 1000;
const SPRAY_BLOCK_MS = 15 * 60 * 1000;
const SPRAY_THRESHOLD = 15;
const sprayTracker = new TtlCache({ defaultTtlMs: SPRAY_WINDOW_MS, maxEntries: 5000 });
const sprayBlocked = new TtlCache({ defaultTtlMs: SPRAY_BLOCK_MS, maxEntries: 5000 });

function recordPublicLoginFailure(ip, username) {
  if (!ip) return { blocked: false, count: 0 };
  const key = `spray:${ip}`;
  const current = sprayTracker.get(key) || { users: new Set(), count: 0, firstAt: Date.now() };
  current.count += 1;
  if (username) current.users.add(String(username).toLowerCase());
  sprayTracker.set(key, current, SPRAY_WINDOW_MS);
  if (current.users.size >= SPRAY_THRESHOLD || current.count >= SPRAY_THRESHOLD * 2) {
    const blockedAt = Date.now();
    sprayBlocked.set(key, { blockedAt, distinctUsers: current.users.size }, SPRAY_BLOCK_MS);
    sprayTracker.delete(key);
    clusterSync
      .publish('security.spray_block', {
        ip,
        blockedAt,
        distinctUsers: current.users.size,
      })
      .catch(() => {});
    events.emit('security.password_spray_blocked', {
      ip,
      distinctUsers: current.users.size,
      totalAttempts: current.count,
      blockMinutes: Math.round(SPRAY_BLOCK_MS / 60000),
    });
    return { blocked: true, count: current.users.size };
  }
  return { blocked: false, count: current.users.size };
}

clusterSync.subscribe('security.spray_block', (payload) => {
  if (!payload?.ip) return;
  const blockedAt = Number(payload.blockedAt) || Date.now();
  const remaining = SPRAY_BLOCK_MS - (Date.now() - blockedAt);
  if (remaining > 0) {
    sprayBlocked.set(
      `spray:${payload.ip}`,
      { blockedAt, distinctUsers: payload.distinctUsers || SPRAY_THRESHOLD },
      remaining
    );
  }
});

function ipSubnet24(ip) {
  const norm = normalizeIp(ip);
  if (!norm) return '';
  const parts = norm.split('.');
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
  return norm.split(':').slice(0, 4).join(':');
}

async function checkNewPublicIpLogin(user, ip) {
  try {
    const subnet = ipSubnet24(ip);
    if (!subnet) return;
    const recent = await Session.findAll({
      where: { userId: user.id },
      order: [['createdAt', 'DESC']],
      limit: 10,
      attributes: ['ip', 'zone'],
    });
    if (!recent.length) return;
    const seen = recent.some((s) => ipSubnet24(s.ip) === subnet);
    if (!seen) {
      events.emit('security.new_ip_login', {
        userId: user.id,
        username: user.username,
        name: user.name,
        ip,
        subnet,
      });
    }
  } catch {
    /* 非关键告警不阻断登录 */
  }
}

function isForce2faRole(role) {
  const list = Array.isArray(config.force2faRoles) ? config.force2faRoles : [];
  return list.includes(role);
}

// 解析请求 Cookie 头（不引入 cookie-parser 依赖，仅需读取一个名值对）
function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      // 恶意或损坏的 Cookie 编码不应导致刷新接口 500；把原始值交给后续
      // 会话校验统一按无效 token 处理。
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

const login = asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return fail(res, '用户名和密码不能为空');

  const zone = req.networkZone || 'public';
  const isIntranet = zone === 'intranet';
  const clientIp = resolveClientIp(req);

  // 公网密码喷洒临时封禁检查
  if (!isIntranet && clientIp && sprayBlocked.get(`spray:${clientIp}`)) {
    return fail(res, '检测到异常频繁尝试，当前 IP 已临时封禁，请 15 分钟后再试', 1, 429);
  }

  // A4：凭证校验委托给当前认证 provider（local/ldap）。provider 失败时携带
  // statusCode（如 423 锁定）与已识别账号引用，给到统一的失败口径。
  const provider = resolveAuthProvider(config);
  const result = await provider.authenticate(username, password);
  if (!result.ok) {
    if (!isIntranet && clientIp) {
      const sp = recordPublicLoginFailure(clientIp, username);
      if (sp.blocked) {
        return fail(res, '检测到异常频繁尝试，当前 IP 已临时封禁，请 15 分钟后再试', 1, 429);
      }
    }
    if (result.statusCode) return fail(res, result.reason, 1, result.statusCode);
    return fail(res, result.reason, 1, 401);
  }
  const user = result.user;

  // 双区 2FA 策略：
  // 1) 可信内网且 INTRANET_SKIP_LOGIN_2FA=true → 免登录二次验证（敏感写操作仍保留 reauth）
  // 2) 公网生产高权角色若系统开启 2FA 但尚未绑定 → 强制提示先绑定
  const skip2fa = isIntranet && config.intranetSkipLogin2fa;
  if (!skip2fa) {
    const settings = await twoFactorService.getSecuritySettings();
    const system2faOn = !!settings.enabled;
    if (
      !isIntranet &&
      config.isProd &&
      system2faOn &&
      isForce2faRole(user.role) &&
      !user.twoFactorEnabled
    ) {
      const data = await issueSession(user, req, res, { zone, mfaVerified: false });
      return ok(res, { ...data, mustSetup2fa: true }, '管理员/财务公网登录必须先绑定二次验证');
    }
    if (await twoFactorService.needs2fa(user)) {
      const pendingToken = twoFactorService.signPendingToken(user);
      return ok(
        res,
        {
          pending: true,
          pendingToken,
          channels: twoFactorService.channelsFor(user, settings),
          mustChangePassword: !!user.mustChangePassword,
        },
        '登录成功，请完成二次验证'
      );
    }
  }

  // 公网新 /24 网段登录异步告警（在创建新会话之前比对历史）
  if (!isIntranet && clientIp) {
    checkNewPublicIpLogin(user, clientIp);
  }

  // 统一签发会话（refresh httpOnly cookie + access token）
  const data = await issueSession(user, req, res, { zone, mfaVerified: false });
  ok(res, data, '登录成功');
});

// 刷新：校验 refresh token → 检测二次重放盗用 → 轮换（撤销旧会话、签发全新 access+refresh）
// P0-2：token 优先取自 httpOnly cookie（前端 JS 不可读），body 为兼容回退
const refresh = asyncHandler(async (req, res) => {
  const fromCookie = parseCookies(req.headers.cookie)[REFRESH_COOKIE];
  const { refreshToken: bodyToken } = req.body || {};
  const refreshToken = fromCookie || bodyToken;
  const session = refreshToken ? await sessionService.findSessionByTokenRaw(refreshToken) : null;
  // 无效统一文案，不暴露具体原因
  if (!session) return fail(res, '登录会话已失效，请重新登录', 1, 401);

  const user = session.user;
  // Refresh Token 二次重放盗用检测：已撤销超过 5 秒宽限期（排除多标签并发刷新）仍被重放
  if (session.revokedAt) {
    const elapsedMs = Date.now() - new Date(session.revokedAt).getTime();
    if (elapsedMs > 5000 && user) {
      await User.increment('tokenVersion', { by: 1, where: { id: user.id } });
      await sessionService.revokeAllForUser(user.id);
      await auditService.record({
        userId: user.id,
        username: user.username,
        module: 'auth',
        action: 'refresh_reuse_detected',
        targetId: session.id,
        summary: `检测到已撤销刷新令牌被重放（相隔 ${Math.round(elapsedMs / 1000)}s），已强制全局下线`,
      });
      events.emit('security.refresh_reuse_detected', {
        userId: user.id,
        username: user.username,
        sessionId: session.id,
        ip: resolveClientIp(req),
        elapsedSec: Math.round(elapsedMs / 1000),
      });
    }
    return fail(res, '登录会话已失效，请重新登录', 1, 401);
  }

  if (session.expiresAt && new Date(session.expiresAt) < new Date()) {
    return fail(res, '登录会话已失效，请重新登录', 1, 401);
  }
  if (!user || user.status !== 'active') {
    await sessionService.revokeSession(session.id);
    return fail(res, '账号不可用，请重新登录', 1, 401);
  }
  // 改密后 tokenVersion 递增，旧会话 ver 与当前不一致 → 拒刷并撤销，保证改密即全局下线
  if ((session.ver || 0) !== Number(user.tokenVersion || 0)) {
    await sessionService.revokeSession(session.id);
    return fail(res, '登录会话已失效，请重新登录', 1, 401);
  }
  const zone = req.networkZone || session.zone || 'public';
  const mfaVerified = !!session.mfaVerified;
  // 轮换：撤销旧会话，签发新会话（refresh token 单次使用）
  await sessionService.revokeSession(session.id);
  const newSession = await sessionService.createSession(user, {
    deviceLabel: session.deviceLabel,
    ip: resolveClientIp(req) || session.ip,
    userAgent: session.userAgent,
    zone,
    mfaVerified,
  });
  const token = signAccessToken(user, newSession.sessionId, { zone, mfaVerified });
  const permissions = await getPermissions(user.id);
  // P1 加固：新 refresh 仅经 httpOnly cookie 下发，不在响应体暴露
  setRefreshCookie(res, newSession.refreshToken, req);
  ok(
    res,
    {
      token,
      expiresIn: expireInSeconds(zone),
      zone,
      user: publicUser(user, permissions),
    },
    '刷新成功'
  );
});

// 端线下线：撤销当前会话（access token 中携带的 sid）
const logout = asyncHandler(async (req, res) => {
  if (req.sessionId) {
    await sessionService.revokeSession(req.sessionId);
  }
  clearRefreshCookie(res, req);
  ok(res, null, '已退出登录');
});

// 全部端线下线 + 递增 tokenVersion（使该用户所有 access token 立即失效）
const logoutAll = asyncHandler(async (req, res) => {
  const user = await User.findByPk(req.user.id);
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save();
  await sessionService.revokeAllForUser(req.user.id);
  clearRefreshCookie(res, req);
  ok(res, null, '已在所有设备下线');
});

// 活跃会话列表（支持管理员 ?all=1 查看全团队在线设备）
const sessions = asyncHandler(async (req, res) => {
  const wantAll = req.query.all === '1' || req.query.all === 'true';
  let isAdmin = false;
  if (wantAll) {
    const perms = req.user.permissions || (await getPermissions(req.user.id));
    isAdmin = req.user.role === 'admin' || perms.includes('*') || perms.includes('system:*');
  }
  const list = await sessionService.listActiveSessions(req.user.id, {
    allTeam: wantAll && isAdmin,
  });
  ok(
    res,
    list.map((s) => ({
      id: s.id,
      userId: s.userId,
      user: s.user || undefined,
      deviceLabel: s.deviceLabel,
      ip: s.ip,
      zone: s.zone || 'public',
      mfaVerified: !!s.mfaVerified,
      expiresAt: s.expiresAt,
      lastUsedAt: s.lastUsedAt,
      createdAt: s.createdAt,
      current: s.id === req.sessionId,
    }))
  );
});

// 按会话 ID 踢出在线设备（本人或 system:* 管理员）
const revokeSessionById = asyncHandler(async (req, res) => {
  const sid = Number(req.params.sid);
  if (!Number.isInteger(sid) || sid <= 0) return fail(res, '无效会话 ID', 1, 400);
  const target = await Session.findByPk(sid);
  if (!target || target.revokedAt) return fail(res, '会话不存在或已下线', 1, 404);
  if (target.userId !== req.user.id) {
    const perms = req.user.permissions || (await getPermissions(req.user.id));
    const isAdmin = req.user.role === 'admin' || perms.includes('*') || perms.includes('system:*');
    if (!isAdmin) return fail(res, '无权踢出他人会话', 1, 403);
  }
  await sessionService.revokeSession(sid);
  await auditService.record({
    userId: req.user.id,
    username: req.user.username,
    module: 'auth',
    action: 'revoke_session',
    targetId: sid,
    summary: `手动强制下线会话 #${sid} (userId=${target.userId}, ip=${target.ip || '-'})`,
  });
  ok(res, null, '设备已强制下线');
});

const me = asyncHandler(async (req, res) => {
  const user = await User.findByPk(req.user.id, {
    attributes: [
      'id',
      'username',
      'name',
      'role',
      'email',
      'phone',
      'lastLoginAt',
      'customerId',
      'mustChangePassword',
      'twoFactorEnabled',
      'twoFactorType',
      'totpVerifiedAt',
    ],
  });
  const permissions = await getPermissions(user.id);
  ok(res, { ...user.toJSON(), permissions });
});

const changePassword = asyncHandler(async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const user = await User.findByPk(req.user.id);
  if (!(await bcrypt.compare(oldPassword, user.password))) return fail(res, '原密码错误');
  user.password = await bcrypt.hash(newPassword, 10);
  // D8：改密后递增版本号，使该用户此前签发的所有 token 失效
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  // Onboarding：改密成功即清除强制改密标记
  user.mustChangePassword = false;
  await user.save();
  // M3：改密即全局下线所有会话
  await sessionService.revokeAllForUser(user.id);
  ok(res, null, '密码修改成功，其他设备需重新登录');
});

// S4 ── 二次认证端点 ──
// 从 pending token 解析用户并校验 tokenVersion 未变（改密/禁用后暂态立即失效）
async function userFromPending(token) {
  if (!token) return null;
  const decoded = twoFactorService.verifyPendingToken(token);
  if (!decoded) return null;
  const user = await User.findByPk(decoded.userId);
  if (!user || user.status !== 'active') return null;
  if ((decoded.ver || 0) !== Number(user.tokenVersion || 0)) return null;
  return user;
}

// 登录 2FA 发送邮箱验证码（pending 态）
const post2faSend = asyncHandler(async (req, res) => {
  const user = await userFromPending((req.body || {}).pendingToken);
  if (!user) return fail(res, '暂态凭证无效或已过期，请重新登录', 1, 401);
  const result = await twoFactorService.sendEmailCode(user, { purpose: '登录' });
  if (result.skipped) return fail(res, result.reason || '邮箱验证码发送失败', 1, 429);
  if (result.sent) return ok(res, null, '验证码已发送');
  return fail(res, '验证码发送失败，请稍后再试', 1, 500);
});

// 登录 2FA 校验（邮箱码/TOTP/备份码）→ 签发正式会话
const post2faVerify = asyncHandler(async (req, res) => {
  const { pendingToken, code } = req.body || {};
  const user = await userFromPending(pendingToken);
  if (!user) return fail(res, '暂态凭证无效或已过期，请重新登录', 1, 401);
  if (!code) return fail(res, '请输入验证码');
  if (!(await twoFactorService.verifyAny(user, code)))
    return fail(res, '验证码错误或已过期', 1, 401);
  const zone = req.networkZone || 'public';
  const data = await issueSession(user, req, res, { zone, mfaVerified: true });
  ok(res, data, '二次验证通过');
});

// TOTP 绑定（登录态）：返回 secret / otpauth URI / 二维码 + 备份码
// P1 修复：绑定/重绑 TOTP 前校验当前密码，防止会话劫持者无复核地重绑二次因子接管 2FA；
// 与 disable2fa 口径一致（敏感启停均需当前密码或重认证）。
const setupTotp = asyncHandler(async (req, res) => {
  const { password } = req.body || {};
  const user = await User.findByPk(req.user.id);
  if (!(await bcrypt.compare(password || '', user.password)))
    return fail(res, '密码校验失败', 1, 403);
  const { secret, otpauthUri, qrDataURL } = await twoFactorService.setupTotp(user);
  const { codes, hashes } = twoFactorService.generateBackupCodes();
  await twoFactorService.storeBackupHashes(user, hashes);
  ok(res, { secret, otpauthUri, qrDataURL, backupCodes: codes });
});

// 解绑 2FA（登录态 + 校验当前密码）
const disable2fa = asyncHandler(async (req, res) => {
  const { password } = req.body || {};
  const user = await User.findByPk(req.user.id);
  if (!(await bcrypt.compare(password || '', user.password))) return fail(res, '密码校验失败');
  user.twoFactorEnabled = false;
  user.twoFactorType = null;
  user.totpSecretEnc = null;
  user.totpVerifiedAt = null;
  user.backupCodesEnc = null;
  await user.save();
  ok(res, null, '已关闭二次验证');
});

// 敏感操作复核：发送邮箱验证码（登录态）
const reauthSend = asyncHandler(async (req, res) => {
  const user = await User.findByPk(req.user.id);
  const result = await twoFactorService.sendEmailCode(user, { purpose: '操作复核' });
  if (result.skipped) return fail(res, result.reason || '邮箱验证码发送失败', 1, 429);
  if (result.sent) return ok(res, null, '验证码已发送');
  return fail(res, '验证码发送失败，请稍后再试', 1, 500);
});

// 敏感操作复核：校验 2FA → 签发短效 reauth token
const reauthVerify = asyncHandler(async (req, res) => {
  const { code } = req.body || {};
  const user = await User.findByPk(req.user.id);
  if (!code) return fail(res, '请输入验证码');
  if (!(await twoFactorService.verifyAny(user, code)))
    return fail(res, '验证码错误或已过期', 1, 401);
  ok(res, { reauthToken: twoFactorService.signReauthToken(user) }, '验证通过');
});

// B1 加固：管理员手动解锁被登录锁定冻结的账号
const unlockAccount = asyncHandler(async (req, res) => {
  const { username } = req.params;
  const user = await User.findOne({ where: { username } });
  if (!user) return fail(res, '用户不存在', 1, 404);
  await user.update({ loginFails: 0, lockedUntil: null });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'auth',
    action: 'unlock_account',
    targetId: user.id,
    summary: `管理员解锁被锁定账号 ${username}`,
  });
  ok(res, null, '账号已解锁，可重新登录');
});

// A4 OIDC：发起授权跳转（仅 provider 已配置且支持交互重定向时可用）
const oidcAuthorize = asyncHandler(async (req, res) => {
  const provider = resolveAuthProvider(config);
  if (
    !provider ||
    !provider.isInteractiveOidc ||
    typeof provider.buildAuthorizeUrl !== 'function'
  ) {
    return fail(res, 'OIDC 登录未启用，请使用账号密码登录', 1, 400);
  }
  const url = await provider.buildAuthorizeUrl(req);
  res.redirect(url);
});

// A4 OIDC：处理 IdP 授权回调（provider 内部完成 code 换 token、身份映射与会话签发后重定向回前端）
const oidcCallback = asyncHandler(async (req, res) => {
  const provider = resolveAuthProvider(config);
  if (!provider || typeof provider.handleCallback !== 'function') {
    return fail(res, 'OIDC 登录未启用', 1, 400);
  }
  await provider.handleCallback(req, res);
});

module.exports = {
  login,
  refresh,
  logout,
  logoutAll,
  sessions,
  revokeSessionById,
  me,
  changePassword,
  post2faSend,
  post2faVerify,
  setupTotp,
  disable2fa,
  reauthSend,
  reauthVerify,
  unlockAccount,
  oidcAuthorize,
  oidcCallback,
  recordPublicLoginFailure,
  ipSubnet24,
  _sprayBlocked: sprayBlocked,
  _sprayTracker: sprayTracker,
};
