'use strict';

// 跨副本进程内缓存失效同步（基于 PostgreSQL LISTEN/NOTIFY，零 Redis 依赖）
// 仅在显式调用 startClusterSync() 时建立监听连接，import 本模块不会产生任何网络连接副作用。
const crypto = require('crypto');
const { Client } = require('pg');
const config = require('../config');
const { logger: defaultLogger } = require('../utils/logger');

const DEFAULT_CHANNEL = 'freight_cluster_sync';
const MAX_PAYLOAD_BYTES = 7500;
const BASE_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 30000;

function createClusterSync(opts = {}) {
  const channel = opts.channel || DEFAULT_CHANNEL;
  const instanceId = opts.instanceId || crypto.randomUUID();
  const log = opts.logger || defaultLogger;
  const getDbConfig = () => opts.pgConfig || config.db;
  const getSequelize = () => opts.sequelize || require('../db');

  const handlers = new Map();
  let client = null;
  let started = false;
  let stopping = false;
  let connected = false;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let lastError = null;

  function buildClientConfig() {
    const db = getDbConfig();
    const clientOpts = {
      host: db.host,
      port: Number(db.port) || 5432,
      database: db.name,
      user: db.user,
      password: db.password,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    };
    if (db.ssl) {
      clientOpts.ssl = { require: true, rejectUnauthorized: false };
    }
    return clientOpts;
  }

  function dispatchMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || msg.src === instanceId || !msg.type) return;
    const list = handlers.get(msg.type);
    if (!list || !list.size) return;
    for (const fn of list) {
      try {
        const res = fn(msg.payload, msg);
        if (res && typeof res.catch === 'function') {
          res.catch((e) =>
            log.warn('[CLUSTER-SYNC] 订阅处理器异步异常', { type: msg.type, message: e?.message })
          );
        }
      } catch (e) {
        log.warn('[CLUSTER-SYNC] 订阅处理器异常', { type: msg.type, message: e?.message });
      }
    }
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function scheduleReconnect() {
    if (stopping || reconnectTimer) return;
    const delay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * Math.pow(2, reconnectAttempts));
    reconnectAttempts += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopping) {
        connect().catch(() => {});
      }
    }, delay);
    if (typeof reconnectTimer.unref === 'function') reconnectTimer.unref();
  }

  async function teardownClient() {
    const old = client;
    client = null;
    connected = false;
    if (!old) return;
    old.removeAllListeners();
    try {
      await old.end();
    } catch {
      /* ignore close errors */
    }
  }

  async function connect() {
    if (stopping) return false;
    await teardownClient();
    const next = new Client(buildClientConfig());
    client = next;

    const handleDrop = (err) => {
      if (client !== next) return;
      connected = false;
      if (err) {
        lastError = err.message;
        log.warn('[CLUSTER-SYNC] 监听连接中断，准备重连', { message: err.message });
      }
      if (!stopping) {
        teardownClient().finally(() => scheduleReconnect());
      }
    };

    next.on('error', handleDrop);
    next.on('end', () => handleDrop(null));
    next.on('notification', (n) => {
      if (n && n.channel === channel && n.payload) {
        dispatchMessage(n.payload);
      }
    });

    try {
      await next.connect();
      await next.query(`LISTEN "${channel}"`);
      connected = true;
      reconnectAttempts = 0;
      lastError = null;
      log.info(`[CLUSTER-SYNC] 已启用跨副本缓存同步 (channel=${channel})`);
      return true;
    } catch (err) {
      lastError = err.message;
      log.warn('[CLUSTER-SYNC] 启动监听失败，稍后退避重试', { message: err.message });
      await teardownClient();
      scheduleReconnect();
      return false;
    }
  }

  async function startClusterSync() {
    if (started) return connected;
    const db = getDbConfig();
    if (!db || db.dialect !== 'postgres') return false;
    started = true;
    stopping = false;
    return connect();
  }

  async function stopClusterSync() {
    stopping = true;
    started = false;
    clearReconnectTimer();
    await teardownClient();
  }

  async function publish(type, payload = {}) {
    if (!started || stopping || !type) return false;
    let msg;
    try {
      msg = JSON.stringify({ src: instanceId, type, payload, ts: Date.now() });
      if (Buffer.byteLength(msg, 'utf8') > MAX_PAYLOAD_BYTES) {
        msg = JSON.stringify({ src: instanceId, type, payload: {}, ts: Date.now() });
      }
    } catch {
      return false;
    }
    try {
      const sequelize = getSequelize();
      if (typeof sequelize?.getDialect === 'function' && sequelize.getDialect() !== 'postgres') {
        return false;
      }
      await sequelize.query('SELECT pg_notify(:ch, :msg)', {
        replacements: { ch: channel, msg },
      });
      return true;
    } catch (err) {
      log.warn('[CLUSTER-SYNC] 广播失效消息失败（已忽略，依赖 TTL 兜底）', {
        type,
        message: err?.message,
      });
      return false;
    }
  }

  function subscribe(type, handler) {
    if (!type || typeof handler !== 'function') return () => {};
    let set = handlers.get(type);
    if (!set) {
      set = new Set();
      handlers.set(type, set);
    }
    set.add(handler);
    return () => {
      set.delete(handler);
    };
  }

  function getClusterSyncStatus() {
    return {
      instanceId,
      channel,
      started,
      connected,
      reconnectAttempts,
      lastError,
    };
  }

  return {
    instanceId,
    channel,
    startClusterSync,
    stopClusterSync,
    publish,
    subscribe,
    getClusterSyncStatus,
  };
}

const defaultInstance = createClusterSync();

module.exports = {
  ...defaultInstance,
  createClusterSync,
};
