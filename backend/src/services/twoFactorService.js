'use strict';

// S4 二次认证(2FA)服务：TOTP / 邮箱验证码 / 备份码 / 暂态凭证
// 依赖方向：本服务经 dataAccess 取模型与 CompanyProfile 配置；配置读取走本项目既有 crypto 与 notificationService。
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const config = require('../config');
const { CompanyProfile } = require('../services/dataAccess');
const { encryptSecret, decryptSecret } = require('../utils/crypto');
const { TtlCache } = require('../core/ttlCache');
const clusterSync = require('./clusterSync');

async function sendSmtpEmail(to, { subject, text }) {
  const target = String(to || '').trim();
  if (!target) return { sent: false, skipped: true, reason: '用户未配置邮箱' };
  const profile = await CompanyProfile.findOne();
  const host = String(profile?.smtpHost || '').trim();
  if (!host) return { sent: false, skipped: true, reason: 'SMTP 未配置' };
  const port = Number(profile.smtpPort || 465);
  const user = String(profile.smtpUser || '').trim();
  const pass = profile.smtpPassEnc ? decryptSecret(profile.smtpPassEnc) : '';
  const from = String(profile.smtpFrom || '').trim() || (user ? `货代系统 <${user}>` : '');
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
  });
  await transporter.sendMail({ from, to: target, subject, text });
  return { sent: true };
}

// otplib 默认 preset 即 RFC 6238 / RFC 4226 兼容（30s 一步），这里显式声明窗口容忍 ±1 步
authenticator.options = { ...authenticator.options, window: 1 };

const ISSUER = '货代系统';

// ── 系统级安全设置（单行 CompanyProfile）──
async function getSecuritySettings() {
  const profile = await CompanyProfile.findOne();
  return {
    enabled: !!(profile && profile.security2faEnabled),
    emailEnabled: !!(profile && profile.securityEmailEnabled),
    totpEnabled: !!(profile && profile.securityTotpEnabled),
  };
}

// 该用户需 2FA 时，可用的通道列表（绑定过则用绑定通道；未绑定优先邮箱，其次 TOTP）
function channelsFor(user, settings) {
  if (user.twoFactorType) return [user.twoFactorType];
  if (settings.emailEnabled) return ['email'];
  if (settings.totpEnabled) return ['totp'];
  return [];
}

// 是否需要对当前用户做二次验证（总开关关 → fail-open 直接放行）
async function needs2fa(user) {
  if (!user || !user.twoFactorEnabled) return false;
  const settings = await getSecuritySettings();
  if (!settings.enabled) return false;
  return channelsFor(user, settings).length > 0;
}

function signToken(payload, ttl) {
  return jwt.sign({ ...payload, jti: crypto.randomUUID() }, config.jwtSecret, { expiresIn: ttl });
}

// ── 登录暂态 token（pending）：5 分钟，仅允许访问 2fa 端点 ──
function signPendingToken(user) {
  return signToken(
    { scope: '2fa_pending', userId: user.id, ver: user.tokenVersion || 0 },
    config.twoFactor.pendingTtl
  );
}
function verifyPendingToken(token) {
  const decoded = jwt.verify(token, config.jwtSecret);
  if (decoded.scope !== '2fa_pending' || !decoded.userId) return null;
  return decoded;
}

// ── 敏感操作复核 token（reauth）：3 分钟，供 requireReauthIfEnabled 校验 ──
function signReauthToken(user) {
  return signToken(
    { scope: 'reauth', userId: user.id, ver: user.tokenVersion || 0 },
    config.twoFactor.reauthTtl
  );
}
function verifyReauthToken(token) {
  const decoded = jwt.verify(token, config.jwtSecret);
  if (decoded.scope !== 'reauth' || !decoded.userId) return null;
  return decoded;
}

// ── TOTP ──
async function setupTotp(user) {
  const secret = authenticator.generateSecret();
  const otpauthUri = authenticator.keyuri(user.email || user.username, ISSUER, secret);
  user.totpSecretEnc = encryptSecret(secret);
  user.twoFactorType = user.twoFactorType || 'totp';
  await user.save();
  const qrDataURL = await QRCode.toDataURL(otpauthUri);
  return { secret, otpauthUri, qrDataURL };
}

function verifyTotp(user, code) {
  const secret = decryptSecret(user.totpSecretEnc);
  if (!secret) return false;
  return authenticator.check(String(code).trim(), secret);
}

// ── 备份码（一次性）──
function generateBackupCodes() {
  const codes = [];
  const hashes = [];
  for (let i = 0; i < 10; i += 1) {
    const code =
      crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 4) +
      '-' +
      crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 4);
    codes.push(code);
    hashes.push(crypto.createHash('sha256').update(code).digest('hex'));
  }
  return { codes, hashes };
}
function readBackupHashes(user) {
  try {
    const raw = decryptSecret(user.backupCodesEnc);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
async function storeBackupHashes(user, hashes) {
  user.backupCodesEnc = encryptSecret(JSON.stringify(hashes));
  await user.save();
}
async function consumeBackupCode(user, code) {
  const hash = crypto.createHash('sha256').update(String(code).trim().toUpperCase()).digest('hex');
  const hashes = readBackupHashes(user);
  const idx = hashes.indexOf(hash);
  if (idx === -1) return false;
  hashes.splice(idx, 1);
  await storeBackupHashes(user, hashes);
  return true;
}

// ── 邮箱验证码（有界 TTL 缓存 + PG LISTEN/NOTIFY 加密同步，适配多副本）──
const emailStore = new TtlCache({
  defaultTtlMs: Math.max(60000, config.twoFactor.codeTtlMs || 300000),
  maxEntries: 2000,
});

function publishEmailCodeRecord(userId, rec) {
  try {
    const dataEnc = encryptSecret(JSON.stringify(rec));
    clusterSync.publish('2fa.email.set', { userId, dataEnc }).catch(() => {});
  } catch {
    /* fail-open */
  }
}

clusterSync.subscribe('2fa.email.set', (payload) => {
  if (!payload?.userId || !payload?.dataEnc) return;
  try {
    const raw = decryptSecret(payload.dataEnc);
    const rec = raw ? JSON.parse(raw) : null;
    if (!rec || !rec.expiresAt) return;
    const remaining = rec.expiresAt - Date.now();
    if (remaining > 0) emailStore.set(payload.userId, rec, remaining);
  } catch {
    /* ignore malformed payload */
  }
});

clusterSync.subscribe('2fa.email.del', (payload) => {
  if (payload?.userId) emailStore.delete(payload.userId);
});

function generateEmailCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}
async function sendEmailCode(user, { purpose = '登录' } = {}) {
  if (!user.email) return { skipped: true, reason: '用户未绑定邮箱' };
  const rec = emailStore.get(user.id);
  const now = Date.now();
  if (rec && now - rec.lastSentAt < config.twoFactor.resendWindowMs) {
    return {
      skipped: true,
      reason: '发送过于频繁，请稍后再试',
      retryAfterMs: config.twoFactor.resendWindowMs - (now - rec.lastSentAt),
    };
  }
  const code = generateEmailCode();
  const nextRec = {
    code,
    expiresAt: now + config.twoFactor.codeTtlMs,
    lastSentAt: now,
    attempts: 0,
  };
  emailStore.set(user.id, nextRec, config.twoFactor.codeTtlMs);
  publishEmailCodeRecord(user.id, nextRec);
  const result = await sendSmtpEmail(user.email, {
    subject: `【货代系统】${purpose}验证码`,
    text: `您的${purpose}验证码是：${code}\n有效期 ${Math.floor(config.twoFactor.codeTtlMs / 60000)} 分钟，请勿泄露给他人。`,
  });
  return result;
}
function verifyEmailCode(user, code) {
  const rec = emailStore.get(user.id);
  if (!rec) return false;
  if (Date.now() > rec.expiresAt) {
    emailStore.delete(user.id);
    clusterSync.publish('2fa.email.del', { userId: user.id }).catch(() => {});
    return false;
  }
  if (rec.attempts >= config.twoFactor.maxAttempts) {
    emailStore.delete(user.id);
    clusterSync.publish('2fa.email.del', { userId: user.id }).catch(() => {});
    return false;
  }
  rec.attempts += 1;
  if (rec.code === String(code).trim()) {
    emailStore.delete(user.id);
    clusterSync.publish('2fa.email.del', { userId: user.id }).catch(() => {});
    return true;
  }
  publishEmailCodeRecord(user.id, rec);
  return false;
}

// 统一验证入口：按用户绑定通道校验邮箱码 / TOTP / 备份码
async function verifyAny(user, code) {
  if (user.twoFactorType === 'email') return verifyEmailCode(user, code);
  if (user.twoFactorType === 'totp') {
    if (verifyTotp(user, code)) return true;
    return consumeBackupCode(user, code);
  }
  // 未绑定具体通道：邮箱码优先，其次 TOTP，最后备份码
  if (verifyEmailCode(user, code)) return true;
  if (verifyTotp(user, code)) return true;
  return consumeBackupCode(user, code);
}

module.exports = {
  getSecuritySettings,
  channelsFor,
  needs2fa,
  signPendingToken,
  verifyPendingToken,
  signReauthToken,
  verifyReauthToken,
  setupTotp,
  verifyTotp,
  generateBackupCodes,
  storeBackupHashes,
  consumeBackupCode,
  sendEmailCode,
  verifyEmailCode,
  verifyAny,
  emailStore,
};
