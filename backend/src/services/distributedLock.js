'use strict';

// 零外部依赖分布式选主锁（基于 PostgreSQL session 级 advisory lock）
// 多副本部署时，确保同一时刻只有一个实例执行定时任务（预警/自动化/数电同步/保留清理/备份）。
const crypto = require('crypto');

function hashLockName(name) {
  const digest = crypto.createHash('sha256').update(`freight-lock:${name}`).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

async function withAdvisoryLock(lockName, fn, { sequelize: seq } = {}) {
  const sequelize = seq || require('../db');
  const isPg = typeof sequelize?.getDialect === 'function' && sequelize.getDialect() === 'postgres';
  const cm = sequelize?.connectionManager;
  if (!isPg || !cm || typeof cm.getConnection !== 'function') {
    const result = await fn();
    return { acquired: true, result };
  }

  const [k1, k2] = hashLockName(lockName);
  const conn = await cm.getConnection({ type: 'write' });
  let acquired = false;
  try {
    const res = await conn.query('SELECT pg_try_advisory_lock($1, $2) AS locked', [k1, k2]);
    acquired = Boolean(res?.rows?.[0]?.locked);
    if (!acquired) {
      return { acquired: false, skipped: true };
    }
    const result = await fn();
    return { acquired: true, result };
  } finally {
    if (acquired) {
      await conn.query('SELECT pg_advisory_unlock($1, $2)', [k1, k2]).catch(() => {});
    }
    if (typeof cm.releaseConnection === 'function') {
      await cm.releaseConnection(conn);
    }
  }
}

module.exports = { withAdvisoryLock, hashLockName };
