'use strict';

// 外部身份 → 本系统账号的映射与自动建号（LDAP / OIDC 共用）。
//
// 两种模式：
//   linkByUsername  按用户名匹配本系统已存在账号（推荐，先同步账号再登录）
//   autoProvision   首登时找不到匹配账号 → 按映射属性自动创建（默认 operator 角色）
//
// 安全约束：
//   - 外部认证成功后才会触达这里，未认证的外部身份不会创建/更新任何本地账号
//   - 自动建号的密码置为不可用（随机串），避免本地明文口令认证绕过外部策略
//   - 记录审计，便于追溯外部账号落库
const crypto = require('crypto');
const { User } = require('../services/dataAccess');
const auditService = require('../core/auditService');

// 由外部身份解析出的标准字段
function normalizeIdentity({ username, email, displayName, externalId, provider, role }) {
  return {
    username: String(username || '').trim(),
    email: String((email || '').trim()),
    displayName: String(displayName || '').trim() || String(username || '').trim(),
    externalId: String(externalId || '').trim(),
    provider,
    role: role || null,
  };
}

// 查重：用户名（唯一）优先；其次邮箱。返回本系统 User 或 null
async function findLocalUser(identity) {
  if (identity.username) {
    const byName = await User.findOne({ where: { username: identity.username } });
    if (byName) return byName;
  }
  if (identity.email) {
    return User.findOne({ where: { email: identity.email } });
  }
  return null;
}

// 把外部已认证身份解析成本系统账号：
//   - 命中已存在账号 → 返回，可选更新展示名/邮箱
//   - 未命中且 autoProvision → 创建一个不可本地口令登录的账号
//   - 未命中且 !autoProvision → { ok:false }
async function resolveAccount(
  identity,
  { autoProvision = false, defaultRole = 'operator', syncProfile = false } = {}
) {
  const ident = normalizeIdentity(identity);
  if (!ident.username && !ident.email)
    return { ok: false, reason: '外部身份缺少可映射的用户名或邮箱' };

  const existing = await findLocalUser(ident);
  if (existing) {
    if (existing.status !== 'active') return { ok: false, reason: '账号不可用，请联系管理员' };
    if (syncProfile) {
      const patch = {};
      if (ident.displayName && ident.displayName !== existing.name) patch.name = ident.displayName;
      if (ident.email && ident.email !== existing.email) patch.email = ident.email;
      if (Object.keys(patch).length) await existing.update(patch);
    }
    return { ok: true, user: existing };
  }

  if (!autoProvision) {
    return {
      ok: false,
      reason: `未找到与 ${ident.provider} 账号关联的本系统账号，请联系管理员开通`,
    };
  }

  // 自动建号：密码不可用（外部身份策略由 IdP/LDAP 把关，本地口令登录必然失败）
  const user = await User.create({
    username: ident.username,
    name: ident.displayName,
    email: ident.email || null,
    password: crypto.randomBytes(32).toString('hex'),
    role: defaultRole,
    status: 'active',
    source: ident.provider,
    provider: ident.provider,
    providerId: ident.externalId || null,
  });
  await auditService.record({
    module: 'auth',
    action: 'provision_external_user',
    targetId: user.id,
    summary: `由 ${ident.provider} 自动创建账号 ${ident.username}（${ident.externalId || ''}）`,
  });
  return { ok: true, user, provisioned: true };
}

module.exports = { resolveAccount, normalizeIdentity, findLocalUser };
