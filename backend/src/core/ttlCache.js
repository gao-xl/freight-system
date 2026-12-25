'use strict';

/**
 * 轻量级有界进程内 TTL 缓存（零外部依赖，适配 5~20 人单团队单实例部署）
 * - 支持 maxEntries 上限（FIFO/LRU 淘汰，杜绝内存泄漏）
 * - 支持按精确 key、按前缀或 predicate 批量即时失效（改密/踢会话/改角色 0 延迟清除）
 */
class TtlCache {
  constructor({ defaultTtlMs = 30000, maxEntries = 500 } = {}) {
    this.defaultTtlMs = defaultTtlMs;
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    const effectiveTtl = Number(ttlMs);
    if (!Number.isFinite(effectiveTtl) || effectiveTtl <= 0) {
      this.store.delete(key);
      return value;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const firstKey = this.store.keys().next().value;
      if (firstKey !== undefined) this.store.delete(firstKey);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + effectiveTtl,
    });
    return value;
  }

  delete(key) {
    return this.store.delete(key);
  }

  deleteByPrefix(prefix) {
    let removed = 0;
    for (const k of this.store.keys()) {
      if (String(k).startsWith(prefix)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  deleteWhere(predicate) {
    let removed = 0;
    for (const [k, v] of this.store.entries()) {
      if (predicate(k, v.value)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }
}

module.exports = { TtlCache };
