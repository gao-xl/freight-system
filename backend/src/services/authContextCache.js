'use strict';

/**
 * 进程内短效鉴权与数据范围上下文缓存（默认 30s TTL）
 * 将每请求固定 5 次查库（authRequired 2 次 + dataScope 3 次）降至 0 次内存命中，
 * 并在改密、踢会话、禁用账号、改角色权限时本机 0ms 延迟即时失效。
 */
const config = require('../config');
const { TtlCache } = require('../core/ttlCache');
const clusterSync = require('./clusterSync');

const authCache = new TtlCache({
  defaultTtlMs: config.authCacheTtlMs ?? 30000,
  maxEntries: 600,
});

const scopeCache = new TtlCache({
  defaultTtlMs: config.authCacheTtlMs ?? 30000,
  maxEntries: 600,
});

function ttlMs() {
  return config.authCacheTtlMs ?? 30000;
}

function authKey(userId, sessionId) {
  return `u:${userId}:s:${sessionId || 'nosid'}`;
}

function scopeKey(userId, teamMode) {
  return `u:${userId}:m:${teamMode || config.teamMode || 'single'}`;
}

function getCachedAuth(userId, sessionId) {
  if (ttlMs() <= 0) return undefined;
  return authCache.get(authKey(userId, sessionId));
}

function setCachedAuth(userId, sessionId, payload) {
  if (ttlMs() <= 0) return payload;
  return authCache.set(authKey(userId, sessionId), payload, ttlMs());
}

function getCachedScope(userId) {
  if (ttlMs() <= 0) return undefined;
  return scopeCache.get(scopeKey(userId));
}

function setCachedScope(userId, payload) {
  if (ttlMs() <= 0) return payload;
  return scopeCache.set(scopeKey(userId), payload, ttlMs());
}

function invalidateUser(userId, opts = {}) {
  if (!userId) return clearAll(opts);
  authCache.deleteByPrefix(`u:${userId}:`);
  scopeCache.deleteByPrefix(`u:${userId}:`);
  if (!opts.localOnly) {
    clusterSync.publish('auth.user', { userId }).catch(() => {});
  }
}

function invalidateSession(sessionId, opts = {}) {
  if (!sessionId) return;
  const suffix = `:s:${sessionId}`;
  authCache.deleteWhere((k) => String(k).endsWith(suffix));
  if (!opts.localOnly) {
    clusterSync.publish('auth.session', { sessionId }).catch(() => {});
  }
}

function clearAll(opts = {}) {
  authCache.clear();
  scopeCache.clear();
  if (!opts.localOnly) {
    clusterSync.publish('auth.clear', {}).catch(() => {});
  }
}

clusterSync.subscribe('auth.user', (payload) => {
  if (payload?.userId) invalidateUser(payload.userId, { localOnly: true });
});
clusterSync.subscribe('auth.session', (payload) => {
  if (payload?.sessionId) invalidateSession(payload.sessionId, { localOnly: true });
});
clusterSync.subscribe('auth.clear', () => {
  clearAll({ localOnly: true });
});

let hooksRegistered = false;
function registerModelInvalidationHooks(models) {
  if (hooksRegistered || !models) return;
  hooksRegistered = true;
  const { User, Session, Role, UserRole, UserGroup, Group } = models;
  if (User && typeof User.addHook === 'function') {
    User.addHook('afterUpdate', 'authCacheUserUpd', (inst) => invalidateUser(inst?.id));
    User.addHook('afterDestroy', 'authCacheUserDel', (inst) => invalidateUser(inst?.id));
  }
  if (Session && typeof Session.addHook === 'function') {
    Session.addHook('afterUpdate', 'authCacheSessUpd', (inst) => invalidateSession(inst?.id));
    Session.addHook('afterDestroy', 'authCacheSessDel', (inst) => invalidateSession(inst?.id));
  }
  for (const M of [Role, UserRole, UserGroup, Group]) {
    if (M && typeof M.addHook === 'function') {
      M.addHook('afterCreate', 'authCacheRoleCreate', () => clearAll());
      M.addHook('afterUpdate', 'authCacheRoleUpd', () => clearAll());
      M.addHook('afterDestroy', 'authCacheRoleDel', () => clearAll());
    }
  }
}

module.exports = {
  getCachedAuth,
  setCachedAuth,
  getCachedScope,
  setCachedScope,
  invalidateUser,
  invalidateSession,
  clearAll,
  registerModelInvalidationHooks,
};
