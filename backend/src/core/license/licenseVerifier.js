'use strict';

// 离线 Ed25519 License 签发与验签核心（零外部依赖，仅使用 Node 内置 crypto）
// 令牌格式：FSL1.<base64url(JSON payload)>.<base64url(Ed25519 signature)>
const crypto = require('crypto');
const fs = require('fs');

const TOKEN_PREFIX = 'FSL1';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const COMMUNITY_MAX_SEATS = 2;
const DEFAULT_GRACE_DAYS = 15;
const DEFAULT_BRAND_NAME = 'Logix Lite';

// 官方默认 Ed25519 验签公钥（私钥由发行方离线保管，绝不入仓）
// 可通过 LICENSE_PUBLIC_KEY_PEM / LICENSE_PUBLIC_KEY_FILE 覆盖以支持密钥轮换或测试
const DEFAULT_PUBLIC_KEY_PEM = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEA6S9MQQQaz5sPp6qlOifQoERL3rt8rmoCYi3yaB0imww=',
  '-----END PUBLIC KEY-----',
].join('\n');

function resolvePublicKeyPem(overridePem) {
  if (overridePem && String(overridePem).trim()) {
    return String(overridePem).trim();
  }
  if (process.env.LICENSE_PUBLIC_KEY_PEM && process.env.LICENSE_PUBLIC_KEY_PEM.trim()) {
    return process.env.LICENSE_PUBLIC_KEY_PEM.replace(/\\n/g, '\n').trim();
  }
  if (process.env.LICENSE_PUBLIC_KEY_FILE && fs.existsSync(process.env.LICENSE_PUBLIC_KEY_FILE)) {
    return fs.readFileSync(process.env.LICENSE_PUBLIC_KEY_FILE, 'utf8').trim();
  }
  return DEFAULT_PUBLIC_KEY_PEM;
}

function getCommunityState() {
  return {
    edition: 'community',
    status: 'community_free',
    licenseId: null,
    customerName: '',
    maxSeats: COMMUNITY_MAX_SEATS,
    whiteLabel: false,
    brandName: process.env.BRAND_NAME || DEFAULT_BRAND_NAME,
    issuedAt: null,
    expiresAt: null,
    graceDays: DEFAULT_GRACE_DAYS,
    inGrace: false,
    graceRemainingDays: null,
    readOnly: false,
  };
}

function licenseError(message, code = 'LICENSE_INVALID', status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function normalizeToken(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '');
}

function parseTokenParts(rawToken) {
  const token = normalizeToken(rawToken);
  if (!token) {
    throw licenseError('授权码不能为空', 'LICENSE_EMPTY', 400);
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) {
    throw licenseError('授权码格式无效（须以 FSL1. 开头并包含三段）', 'LICENSE_MALFORMED', 400);
  }
  return {
    prefix: parts[0],
    payloadB64: parts[1],
    sigB64: parts[2],
    signingInput: `${parts[0]}.${parts[1]}`,
  };
}

function signLicensePayload(payload, privateKeyPem) {
  if (!privateKeyPem) {
    throw new Error('缺少 Ed25519 私钥 PEM');
  }
  const normalized = {
    version: 1,
    licenseId: payload.licenseId || `LIC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
    customerName: String(payload.customerName || '').trim(),
    edition: payload.edition === 'community' ? 'community' : 'commercial',
    maxSeats: Math.max(1, parseInt(payload.maxSeats, 10) || COMMUNITY_MAX_SEATS),
    whiteLabel: Boolean(payload.whiteLabel),
    brandName: String(payload.brandName || DEFAULT_BRAND_NAME).trim() || DEFAULT_BRAND_NAME,
    issuedAt: payload.issuedAt || new Date().toISOString(),
    expiresAt: payload.expiresAt || null,
    graceDays:
      payload.graceDays !== undefined && Number.isFinite(Number(payload.graceDays))
        ? Math.max(0, parseInt(payload.graceDays, 10))
        : DEFAULT_GRACE_DAYS,
  };
  if (!normalized.customerName && normalized.edition === 'commercial') {
    throw new Error('商业授权必须指定 customerName');
  }
  const payloadB64 = Buffer.from(JSON.stringify(normalized), 'utf8').toString('base64url');
  const signingInput = `${TOKEN_PREFIX}.${payloadB64}`;
  const sigBuf = crypto.sign(null, Buffer.from(signingInput, 'utf8'), privateKeyPem);
  return `${signingInput}.${sigBuf.toString('base64url')}`;
}

function verifyLicenseToken(rawToken, opts = {}) {
  const { prefix, payloadB64, sigB64, signingInput } = parseTokenParts(rawToken);
  if (prefix !== TOKEN_PREFIX) {
    throw licenseError('不支持的授权码版本前缀', 'LICENSE_UNSUPPORTED', 400);
  }
  const publicKeyPem = resolvePublicKeyPem(opts.publicKeyPem);
  let sigBuf;
  try {
    sigBuf = Buffer.from(sigB64, 'base64url');
  } catch {
    throw licenseError('授权码签名编码无效', 'LICENSE_MALFORMED', 400);
  }
  let validSig = false;
  try {
    validSig = crypto.verify(null, Buffer.from(signingInput, 'utf8'), publicKeyPem, sigBuf);
  } catch {
    validSig = false;
  }
  if (!validSig) {
    throw licenseError(
      '授权码签名校验失败，可能已被篡改或与当前发行公钥不匹配',
      'LICENSE_BAD_SIGNATURE',
      400
    );
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw licenseError('授权码载荷 JSON 解析失败', 'LICENSE_MALFORMED', 400);
  }
  if (!payload || typeof payload !== 'object') {
    throw licenseError('授权码载荷无效', 'LICENSE_MALFORMED', 400);
  }

  const nowMs =
    opts.now instanceof Date ? opts.now.getTime() : opts.now ? Number(opts.now) : Date.now();
  const maxSeats = Math.max(1, parseInt(payload.maxSeats, 10) || COMMUNITY_MAX_SEATS);
  const graceDays =
    payload.graceDays !== undefined && Number.isFinite(Number(payload.graceDays))
      ? Math.max(0, parseInt(payload.graceDays, 10))
      : DEFAULT_GRACE_DAYS;
  const expiresMs = payload.expiresAt ? Date.parse(payload.expiresAt) : null;
  if (payload.expiresAt && !Number.isFinite(expiresMs)) {
    throw licenseError('授权码到期时间格式无效', 'LICENSE_MALFORMED', 400);
  }

  let status = 'active';
  let inGrace = false;
  let graceRemainingDays = null;
  let readOnly = false;
  let whiteLabel = Boolean(payload.whiteLabel);

  if (expiresMs !== null) {
    if (nowMs <= expiresMs) {
      status = 'active';
    } else if (nowMs <= expiresMs + graceDays * MS_PER_DAY) {
      status = 'grace';
      inGrace = true;
      graceRemainingDays = Math.max(
        1,
        Math.ceil((expiresMs + graceDays * MS_PER_DAY - nowMs) / MS_PER_DAY)
      );
    } else {
      status = 'expired_readonly';
      readOnly = true;
      whiteLabel = false;
    }
  }

  return {
    edition: payload.edition === 'community' ? 'community' : 'commercial',
    status,
    licenseId: payload.licenseId || null,
    customerName: String(payload.customerName || '').trim(),
    maxSeats,
    whiteLabel,
    brandName:
      String(payload.brandName || process.env.BRAND_NAME || DEFAULT_BRAND_NAME).trim() ||
      DEFAULT_BRAND_NAME,
    issuedAt: payload.issuedAt || null,
    expiresAt: payload.expiresAt || null,
    graceDays,
    inGrace,
    graceRemainingDays,
    readOnly,
  };
}

module.exports = {
  TOKEN_PREFIX,
  COMMUNITY_MAX_SEATS,
  DEFAULT_GRACE_DAYS,
  DEFAULT_BRAND_NAME,
  DEFAULT_PUBLIC_KEY_PEM,
  resolvePublicKeyPem,
  getCommunityState,
  normalizeToken,
  signLicensePayload,
  verifyLicenseToken,
};
