'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

const PORT = '3079';
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'ha-resilience-test-secret-0123456789abcdef0123456789abcdef';

const testEnv = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET,
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || process.env.DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || process.env.DB_PORT || '5433',
  DB_NAME: process.env.TEST_DB_NAME || process.env.DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || process.env.DB_USER || 'freight',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD || '',
  PORT,
  RATE_LIMIT_MAX: '5',
  BACKUP_AUTO: 'off',
  FCL_ALERT_AUTO: 'off',
  AUTOMATION_AUTO: 'off',
  VAT_SYNC_AUTO: 'off',
  CLUSTER_SYNC: 'on',
};

Object.assign(process.env, testEnv);

const { withTransaction, isRetryableTxError } = require('../src/services/transaction');
const { withAdvisoryLock, hashLockName } = require('../src/services/distributedLock');
const { createClusterSync } = require('../src/services/clusterSync');
const permissionService = require('../src/services/permissionService');
const sequelize = require('../src/db');

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health/ready`);
      if (r.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('后端测试实例启动超时');
}

describe('高可用与核心稳定性加固验证', () => {
  after(async () => {
    await sequelize.close().catch(() => {});
  });

  it('withTransaction 对 40P01/40001 自动重试，对 23505 立即抛出', async () => {
    let calls40p01 = 0;
    const mockSeqDeadlock = {
      transaction: async (fn) => {
        calls40p01 += 1;
        if (calls40p01 < 3) {
          const e = new Error('deadlock detected');
          e.parent = { code: '40P01' };
          throw e;
        }
        return fn({ id: 'tx' });
      },
    };
    const r1 = await withTransaction(async () => 'ok-deadlock', {
      sequelize: mockSeqDeadlock,
      baseDelayMs: 5,
    });
    assert.equal(r1, 'ok-deadlock');
    assert.equal(calls40p01, 3);

    let calls40001 = 0;
    const mockSeqSerial = {
      transaction: async (fn) => {
        calls40001 += 1;
        if (calls40001 < 2) {
          const e = new Error('could not serialize');
          e.original = { code: '40001' };
          throw e;
        }
        return fn({ id: 'tx' });
      },
    };
    const r2 = await withTransaction(async () => 'ok-serial', {
      sequelize: mockSeqSerial,
      baseDelayMs: 5,
    });
    assert.equal(r2, 'ok-serial');
    assert.equal(calls40001, 2);

    let callsUnique = 0;
    const mockSeqUnique = {
      transaction: async () => {
        callsUnique += 1;
        const e = new Error('duplicate key');
        e.parent = { code: '23505' };
        throw e;
      },
    };
    assert.equal(isRetryableTxError({ parent: { code: '23505' } }), false);
    await assert.rejects(
      () => withTransaction(async () => 'never', { sequelize: mockSeqUnique, baseDelayMs: 5 }),
      /duplicate key/
    );
    assert.equal(callsUnique, 1);
  });

  it('permissionService invalidate 支持 localOnly 且不抛异常', () => {
    assert.doesNotThrow(() => permissionService.invalidate(1, { localOnly: true }));
    assert.doesNotThrow(() => permissionService.invalidate(null, { localOnly: true }));
  });

  it('distributedLock.withAdvisoryLock 在真实 PostgreSQL 下保证互斥并在异常后释放', async () => {
    const lockName = `ha-test-lock-${Date.now()}`;
    const [k1, k2] = hashLockName(lockName);
    assert.equal(typeof k1, 'number');
    assert.equal(typeof k2, 'number');

    let releaseFirst;
    let enteredFirst;
    const firstEntered = new Promise((r) => (enteredFirst = r));
    const holdFirst = new Promise((r) => (releaseFirst = r));

    const p1 = withAdvisoryLock(lockName, async () => {
      enteredFirst();
      await holdFirst;
      return 'first-done';
    });

    await firstEntered;
    const second = await withAdvisoryLock(lockName, async () => 'should-not-run');
    assert.equal(second.acquired, false);
    assert.equal(second.skipped, true);

    releaseFirst();
    const first = await p1;
    assert.equal(first.acquired, true);
    assert.equal(first.result, 'first-done');

    await assert.rejects(
      () =>
        withAdvisoryLock(lockName, async () => {
          throw new Error('boom');
        }),
      /boom/
    );

    const afterErr = await withAdvisoryLock(lockName, async () => 'recovered');
    assert.equal(afterErr.acquired, true);
    assert.equal(afterErr.result, 'recovered');
  });

  it('clusterSync 双实例经真实 PostgreSQL LISTEN/NOTIFY 广播失效且忽略自身回声', async () => {
    const channel = `freight_sync_test_${Date.now()}`;
    const pgConfig = {
      dialect: 'postgres',
      host: testEnv.DB_HOST,
      port: Number(testEnv.DB_PORT),
      name: testEnv.DB_NAME,
      user: testEnv.DB_USER,
      password: testEnv.DB_PASSWORD,
      ssl: false,
    };
    const syncA = createClusterSync({ channel, pgConfig, sequelize });
    const syncB = createClusterSync({ channel, pgConfig, sequelize });
    const receivedA = [];
    const receivedB = [];

    syncA.subscribe('auth.user', (p) => receivedA.push(p));
    syncB.subscribe('auth.user', (p) => receivedB.push(p));
    syncB.subscribe('ui.config', (p) => receivedB.push(p));

    try {
      assert.equal(await syncA.startClusterSync(), true);
      assert.equal(await syncB.startClusterSync(), true);

      await syncA.publish('auth.user', { userId: 42 });
      await syncA.publish('ui.config', { version: 99999 });

      const deadline = Date.now() + 2000;
      while (receivedB.length < 2 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(receivedB.length, 2);
      assert.deepEqual(receivedB[0], { userId: 42 });
      assert.deepEqual(receivedB[1], { version: 99999 });
      assert.equal(receivedA.length, 0, '实例 A 必须忽略自身广播');
    } finally {
      await syncA.stopClusterSync();
      await syncB.stopClusterSync();
    }
  });

  describe('独立进程探针、指标、限流隔离与 SIGTERM 优雅停机', () => {
    let proc;
    let stderr = '';

    before(async () => {
      proc = spawn(process.execPath, ['src/server.js'], {
        cwd: BACKEND,
        env: testEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      proc.stderr.on('data', (d) => {
        stderr += d.toString();
      });
      await waitForHealth();
    });

    after(() => {
      if (proc && proc.exitCode === null) {
        proc.kill('SIGKILL');
      }
    });

    it('GET /api/health/live 与 /api/health/ready 返回完整运行态指标', async () => {
      const live = await fetch(`${BASE}/api/health/live`);
      assert.equal(live.status, 200);
      const liveBody = await live.json();
      assert.equal(liveBody.status, 'alive');

      const ready = await fetch(`${BASE}/api/health/ready`);
      assert.equal(ready.status, 200);
      const readyBody = await ready.json();
      assert.equal(readyBody.status, 'up');
      assert.equal(readyBody.ready, true);
      assert.equal(readyBody.db, 'up');
      assert.ok(readyBody.memoryMb && readyBody.memoryMb.rss > 0);
      assert.ok(typeof readyBody.inflight === 'number');
      assert.ok(readyBody.dbPool);
    });

    it('突发流量下 /api/health 绕过 globalLimiter（RATE_LIMIT_MAX=5 连续 12 次全部 200）', async () => {
      const responses = await Promise.all(
        Array.from({ length: 12 }, () => fetch(`${BASE}/api/health`))
      );
      for (const r of responses) {
        assert.equal(r.status, 200, `期望健康检查不被限流，实际 ${r.status}`);
      }
    });

    it('GET /api/metrics 暴露 Prometheus 运行指标与安全事件计数器', async () => {
      // 触发一次 401 以确保 auth_fail 计数可读
      await fetch(`${BASE}/api/orders`);
      const m = await fetch(`${BASE}/api/metrics`);
      assert.equal(m.status, 200);
      const text = await m.text();
      assert.ok(text.includes('freight_up 1'));
      assert.ok(text.includes('http_requests_total'));
      assert.ok(text.includes('security_events_total{type="auth_fail"}'));
      assert.ok(text.includes('db_pool_connections'));
    });

    it('收到 SIGTERM 后优雅停机（POSIX 校验 exitCode=0，Windows 校验进程被终止退出）', async () => {
      const outcome = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`SIGTERM 停机超时:\n${stderr}`)), 10000);
        proc.once('exit', (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal });
        });
        proc.kill('SIGTERM');
      });
      if (process.platform === 'win32') {
        assert.ok(
          outcome.code === 0 || outcome.signal === 'SIGTERM',
          `期望 code=0 或 signal=SIGTERM，实际 ${JSON.stringify(outcome)}\n${stderr}`
        );
      } else {
        assert.equal(outcome.code, 0, `期望 exitCode=0，实际 ${outcome.code}\n${stderr}`);
      }
    });
  });
});
