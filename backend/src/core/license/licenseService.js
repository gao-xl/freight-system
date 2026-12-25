'use strict';

// 离线 License 运行态服务：加载、缓存、席位校验、激活与清除
// 架构铁律：只经 services/dataAccess 访问模型，禁止依赖控制器层。
const fs = require('fs');
const path = require('path');
const { getCommunityState, verifyLicenseToken, normalizeToken } = require('./licenseVerifier');

const CACHE_TTL_MS = 30 * 1000;
const DEFAULT_LICENSE_FILE = path.resolve(__dirname, '../../../data/license.lic');

let cachedState = null;
let cachedAt = 0;

function getDataAccess(deps = {}) {
  if (deps.CompanyProfile || deps.User) {
    return {
      CompanyProfile: deps.CompanyProfile || null,
      User: deps.User || null,
    };
  }
  try {
    return require('../../services/dataAccess');
  } catch {
    return { CompanyProfile: null, User: null };
  }
}

function getLicenseFilePath(deps = {}) {
  return deps.licenseFilePath || process.env.LICENSE_FILE_PATH || DEFAULT_LICENSE_FILE;
}

function isSeatEnforcementEnabled() {
  return process.env.NODE_ENV !== 'test' || process.env.ENFORCE_LICENSE_IN_TEST === 'true';
}

function invalidateLicenseCache() {
  cachedState = null;
  cachedAt = 0;
}

async function loadRawLicenseToken(deps = {}) {
  if (deps.rawToken !== undefined) {
    return normalizeToken(deps.rawToken);
  }
  const { CompanyProfile } = getDataAccess(deps);
  if (CompanyProfile && typeof CompanyProfile.findByPk === 'function') {
    try {
      const profile = await CompanyProfile.findByPk(1, { attributes: ['licenseToken'] });
      if (profile && profile.licenseToken) {
        return normalizeToken(profile.licenseToken);
      }
    } catch {
      // 数据库未就绪或 0013 迁移尚未执行时，平滑回退至本地文件/环境变量
    }
  }
  const filePath = getLicenseFilePath(deps);
  try {
    if (filePath && fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8');
      if (normalizeToken(content)) return normalizeToken(content);
    }
  } catch {
    // 忽略文件读取异常
  }
  return normalizeToken(process.env.LICENSE_TOKEN || '');
}

async function countActiveSeats(deps = {}) {
  if (typeof deps.activeSeats === 'number') {
    return deps.activeSeats;
  }
  const { User } = getDataAccess(deps);
  if (!User || typeof User.count !== 'function') return 0;
  try {
    return await User.count({ where: { status: 'active' } });
  } catch {
    return 0;
  }
}

async function getLicenseState(deps = {}) {
  const bypassCache =
    deps.bypassCache ||
    deps.rawToken !== undefined ||
    deps.publicKeyPem !== undefined ||
    deps.now !== undefined ||
    deps.CompanyProfile !== undefined ||
    deps.User !== undefined ||
    deps.activeSeats !== undefined ||
    deps.licenseFilePath !== undefined;

  let baseState;
  const nowMs = Date.now();
  if (!bypassCache && cachedState && nowMs - cachedAt < CACHE_TTL_MS) {
    baseState = cachedState;
  } else {
    const rawToken = await loadRawLicenseToken(deps);
    if (!rawToken) {
      baseState = { ...getCommunityState(), tokenConfigured: false, invalidReason: null };
    } else {
      try {
        const verified = verifyLicenseToken(rawToken, {
          publicKeyPem: deps.publicKeyPem,
          now: deps.now,
        });
        baseState = { ...verified, tokenConfigured: true, invalidReason: null };
      } catch (err) {
        baseState = {
          ...getCommunityState(),
          tokenConfigured: true,
          invalidReason: err.message || '授权码校验失败',
        };
      }
    }
    if (!bypassCache) {
      cachedState = baseState;
      cachedAt = nowMs;
    }
  }

  const activeSeats = await countActiveSeats(deps);
  return {
    ...baseState,
    activeSeats,
    seatExceeded: activeSeats > baseState.maxSeats,
    enforcementEnabled: isSeatEnforcementEnabled(),
  };
}

function seatExceededError(state, message) {
  const err = new Error(
    message ||
      `当前启用用户数（${state.activeSeats}）已达授权席位上限（${state.maxSeats}），请停用闲置账号或导入商业授权码升级席位`
  );
  err.status = 402;
  err.code = 'LICENSE_SEAT_LIMIT_EXCEEDED';
  return err;
}

async function assertSeatAvailable(extraSeats = 1, deps = {}) {
  if (!isSeatEnforcementEnabled() && !deps.forceEnforce) return null;
  const state = await getLicenseState(deps);
  if (state.readOnly) {
    const err = new Error('商业授权已过期且超出宽限期，当前为只读保护模式，禁止新增或启用用户');
    err.status = 402;
    err.code = 'LICENSE_EXPIRED_READONLY';
    throw err;
  }
  if (state.activeSeats + Number(extraSeats || 0) > state.maxSeats) {
    throw seatExceededError(
      state,
      `操作失败：当前已启用 ${state.activeSeats} 个账号，授权席位上限为 ${state.maxSeats} 个（社区版免费含 2 席位）。请先停用闲置账号或升级商业授权。`
    );
  }
  return state;
}

async function assertUserWithinSeatQuota(userId, deps = {}) {
  if (!isSeatEnforcementEnabled() && !deps.forceEnforce) return null;
  const state = await getLicenseState(deps);
  if (state.activeSeats <= state.maxSeats) return state;

  const { User } = getDataAccess(deps);
  if (!User || typeof User.findAll !== 'function') return state;

  const allowedUsers = await User.findAll({
    where: { status: 'active' },
    attributes: ['id'],
    order: [['id', 'ASC']],
    limit: state.maxSeats,
  });
  const allowedIds = new Set(allowedUsers.map((u) => Number(u.id)));
  if (!allowedIds.has(Number(userId))) {
    throw seatExceededError(
      state,
      `当前启用账号数（${state.activeSeats}）已超过授权席位上限（${state.maxSeats}），仅允许最早创建的前 ${state.maxSeats} 个活跃账号登录。请联系管理员停用多余账号或导入商业授权码。`
    );
  }
  return state;
}

async function activateLicense(rawToken, opts = {}) {
  const token = normalizeToken(rawToken);
  const verified = verifyLicenseToken(token, {
    publicKeyPem: opts.publicKeyPem,
    now: opts.now,
  });
  if (verified.readOnly) {
    const err = new Error('该授权码已过期且超出宽限期，请使用有效商业授权码激活');
    err.status = 400;
    err.code = 'LICENSE_EXPIRED';
    throw err;
  }

  const { CompanyProfile } = getDataAccess(opts);
  if (CompanyProfile && typeof CompanyProfile.findByPk === 'function') {
    try {
      let profile = await CompanyProfile.findByPk(1);
      if (!profile && typeof CompanyProfile.create === 'function') {
        profile = await CompanyProfile.create({ id: 1, companyName: '' });
      }
      if (profile && typeof profile.update === 'function') {
        await profile.update({ licenseToken: token });
      }
    } catch {
      // 若数据库字段尚未迁移，仍会落盘到本地文件
    }
  }

  const filePath = getLicenseFilePath(opts);
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, token, 'utf8');
  } catch {
    // 某些只读容器环境允许仅落库
  }

  invalidateLicenseCache();
  return getLicenseState({ ...opts, bypassCache: true });
}

async function clearLicense(opts = {}) {
  const { CompanyProfile } = getDataAccess(opts);
  if (CompanyProfile && typeof CompanyProfile.findByPk === 'function') {
    try {
      const profile = await CompanyProfile.findByPk(1);
      if (profile && typeof profile.update === 'function') {
        await profile.update({ licenseToken: null });
      }
    } catch {
      // 忽略
    }
  }
  const filePath = getLicenseFilePath(opts);
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // 忽略
  }
  invalidateLicenseCache();
  return getLicenseState({ ...opts, bypassCache: true });
}

module.exports = {
  getLicenseState,
  isSeatEnforcementEnabled,
  invalidateLicenseCache,
  assertSeatAvailable,
  assertUserWithinSeatQuota,
  activateLicense,
  clearLicense,
};
