'use strict';

// 统一事务服务层
// 封装跨模块操作的数据库事务，保证原子性，并对 PostgreSQL 瞬态死锁/序列化冲突自动退避重试。
// 用法：
//   const { withTransaction } = require('../services/transaction');
//   const result = await withTransaction(async (t) => { ... return x; });
const { sequelize } = require('../models');
const { logger } = require('../utils/logger');

const RETRYABLE_TX_CODES = new Set(['40P01', '40001']);

function isRetryableTxError(err) {
  const code = err?.parent?.code || err?.original?.code || err?.code;
  return Boolean(code && RETRYABLE_TX_CODES.has(String(code)));
}

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

async function withTransaction(fn, opts = {}) {
  const maxRetries = opts.maxRetries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 30;
  const runner = opts.sequelize || sequelize;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await runner.transaction(async (t) => fn(t));
    } catch (err) {
      if (!isRetryableTxError(err) || attempt >= maxRetries) {
        throw err;
      }
      const code = err?.parent?.code || err?.original?.code || err?.code;
      const delay = baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 25);
      logger.warn('[TX] 检测到数据库死锁/并发冲突，准备重试', {
        code,
        attempt: attempt + 1,
        maxRetries,
        delayMs: delay,
      });
      await sleep(delay);
    }
  }
}

module.exports = { withTransaction, tx: withTransaction, isRetryableTxError };
