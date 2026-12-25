'use strict';

// 免登录微信外部协同短链服务（256-bit 随机 Token、提取码校验、SHA-256 快照存证、确认留痕与撤回）
const crypto = require('crypto');
const defaultModels = require('../models');
const { getLicenseState } = require('../core/license/licenseService');

function httpError(message, status = 400, code = 'SHARE_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function hashAccessCode(code, salt) {
  const s = salt || crypto.randomBytes(8).toString('hex');
  const h = crypto
    .createHash('sha256')
    .update(`${s}:${String(code)}`)
    .digest('hex');
  return `${s}:${h}`;
}

function verifyAccessCode(rawCode, storedHash) {
  if (!storedHash) return true;
  if (!rawCode) return false;
  const [salt, expected] = String(storedHash).split(':');
  if (!salt || !expected) return false;
  const actual = crypto
    .createHash('sha256')
    .update(`${salt}:${String(rawCode)}`)
    .digest('hex');
  const a = Buffer.from(actual, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function computeSnapshotSha256(snapshot) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(snapshot || {}))
    .digest('hex');
}

function resolveDeps(deps = {}) {
  return {
    ExternalShareLink: deps.ExternalShareLink || defaultModels.ExternalShareLink,
    getLicense: deps.getLicenseState || getLicenseState,
  };
}

async function createShareLink(payload = {}, actor = {}, deps = {}) {
  const { ExternalShareLink } = resolveDeps(deps);
  const {
    shareType = 'bl_draft',
    targetId = null,
    customerId = null,
    ourTitleId = null,
    expiresInDays = 7,
    accessCode = '',
    snapshot = {},
  } = payload;

  const days = Math.min(90, Math.max(1, parseInt(expiresInDays, 10) || 7));
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  const snapshotSha256 = computeSnapshotSha256(snapshot);
  const accessCodeHash = accessCode ? hashAccessCode(String(accessCode).trim()) : null;

  return ExternalShareLink.create({
    token,
    shareType,
    targetId: targetId || null,
    customerId: customerId || null,
    ourTitleId: ourTitleId || null,
    accessCodeHash,
    expiresAt,
    status: 'active',
    snapshotJson: snapshot,
    snapshotSha256,
    viewCount: 0,
    createdBy: actor.id || null,
  });
}

function assertShareAccessible(row) {
  if (!row) throw httpError('分享链接不存在或已失效', 404, 'SHARE_NOT_FOUND');
  if (row.status === 'revoked' || row.revokedAt) {
    throw httpError('该分享链接已被发送方撤回', 410, 'SHARE_REVOKED');
  }
  if (row.expiresAt && new Date(row.expiresAt).getTime() < Date.now()) {
    throw httpError('该分享链接已过期，请联系对接操作员重新发送', 410, 'SHARE_EXPIRED');
  }
}

async function viewShareLink(token, { accessCode = '' } = {}, deps = {}) {
  const { ExternalShareLink, getLicense } = resolveDeps(deps);
  const row = await ExternalShareLink.findOne({ where: { token: String(token || '').trim() } });
  assertShareAccessible(row);

  const lic = await getLicense().catch(() => ({ whiteLabel: false, brandName: 'Logix Lite' }));
  if (row.accessCodeHash && !verifyAccessCode(accessCode, row.accessCodeHash)) {
    return {
      requiresAccessCode: true,
      shareType: row.shareType,
      status: row.status,
      expiresAt: row.expiresAt,
      whiteLabel: Boolean(lic.whiteLabel),
      brandName: lic.brandName || 'Logix Lite',
    };
  }

  await row.update({ viewCount: (row.viewCount || 0) + 1 });
  return {
    requiresAccessCode: false,
    shareType: row.shareType,
    status: row.status,
    expiresAt: row.expiresAt,
    snapshot: row.snapshotJson || {},
    snapshotSha256: row.snapshotSha256,
    confirmedAt: row.confirmedAt,
    confirmedByName: row.confirmedByName,
    confirmRemark: row.confirmRemark,
    viewCount: row.viewCount,
    whiteLabel: Boolean(lic.whiteLabel),
    brandName: lic.brandName || 'Logix Lite',
  };
}

async function confirmShareLink(token, payload = {}, deps = {}) {
  const { ExternalShareLink } = resolveDeps(deps);
  const row = await ExternalShareLink.findOne({ where: { token: String(token || '').trim() } });
  assertShareAccessible(row);

  if (row.accessCodeHash && !verifyAccessCode(payload.accessCode, row.accessCodeHash)) {
    throw httpError('访问提取码错误', 403, 'SHARE_BAD_CODE');
  }
  if (row.status === 'confirmed') {
    throw httpError(
      '该单据已完成确认，如需修改请联系操作员重发新确认链',
      409,
      'SHARE_ALREADY_CONFIRMED'
    );
  }
  const name = String(payload.name || '').trim();
  if (!name) throw httpError('请填写确认人姓名');

  await row.update({
    status: 'confirmed',
    confirmedAt: new Date(),
    confirmedByName: name.slice(0, 80),
    confirmedByContact:
      String(payload.contact || '')
        .trim()
        .slice(0, 80) || null,
    confirmedIp: String(payload.ip || '').slice(0, 64) || null,
    confirmRemark:
      String(payload.remark || '')
        .trim()
        .slice(0, 500) || null,
  });

  return {
    status: row.status,
    confirmedAt: row.confirmedAt,
    confirmedByName: row.confirmedByName,
    snapshotSha256: row.snapshotSha256,
  };
}

async function revokeShareLink(id, deps = {}) {
  const { ExternalShareLink } = resolveDeps(deps);
  const row = await ExternalShareLink.findByPk(id);
  if (!row) throw httpError('分享链接不存在', 404);
  await row.update({ status: 'revoked', revokedAt: new Date() });
  return row;
}

module.exports = {
  hashAccessCode,
  verifyAccessCode,
  computeSnapshotSha256,
  createShareLink,
  viewShareLink,
  confirmShareLink,
  revokeShareLink,
};
