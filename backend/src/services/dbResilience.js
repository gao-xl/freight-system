'use strict';

// 数据库启动探活与退避重试助手
const { logger } = require('../utils/logger');

function sleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

async function waitForDatabase(sequelize, opts = {}) {
  const maxAttempts = Math.max(1, Number(opts.maxAttempts) || 10);
  const baseDelayMs = Math.max(50, Number(opts.baseDelayMs) || 1000);
  const maxDelayMs = Math.max(baseDelayMs, Number(opts.maxDelayMs) || 5000);
  const log = opts.logger || logger;

  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await sequelize.authenticate();
      if (attempt > 1) {
        log.info(`[DB] 数据库在第 ${attempt} 次尝试后连通`);
      }
      return true;
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts) break;
      const delay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));
      log.warn(`[DB] 数据库暂不可达，${delay}ms 后重试 (${attempt}/${maxAttempts})`, {
        message: err?.message,
      });
      await sleep(delay);
    }
  }
  throw lastErr;
}

module.exports = { waitForDatabase };
