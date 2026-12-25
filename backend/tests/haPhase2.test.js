'use strict';

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET =
  process.env.JWT_SECRET || 'ha-phase2-test-secret-0123456789abcdef0123456789abcdef';
process.env.DB_DIALECT = 'postgres';
process.env.DB_HOST = process.env.TEST_DB_HOST || process.env.DB_HOST || '127.0.0.1';
process.env.DB_PORT = process.env.TEST_DB_PORT || process.env.DB_PORT || '5433';
process.env.DB_NAME = process.env.TEST_DB_NAME || process.env.DB_NAME || 'freight_test';
process.env.DB_USER = process.env.TEST_DB_USER || process.env.DB_USER || 'freight';
process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD || '';

const {
  CircuitBreaker,
  CircuitOpenError,
  getCircuitBreaker,
  resetAllBreakers,
} = require('../src/core/circuitBreaker');
const { renderPrometheusMetrics } = require('../src/services/runtimeMetrics');
const { TtlCache } = require('../src/core/ttlCache');
const twoFactorService = require('../src/services/twoFactorService');
const imManager = require('../src/integrations/im/imManager');
const { encryptBackupFile } = require('../scripts/lib/backupCrypto');
const { packToGzip, extractGzip } = require('../scripts/lib/tar');
const { prepareArchiveForDrill } = require('../scripts/rollback-drill');
const sequelize = require('../src/db');

describe('Phase 2 高可用加固专项验证', () => {
  after(async () => {
    resetAllBreakers();
    await sequelize.close().catch(() => {});
  });

  it('CircuitBreaker: 忽略 4xx，对 5xx/网络错误熔断并在半开探测成功后恢复', async () => {
    resetAllBreakers();
    const cb = getCircuitBreaker('test-ai-gw', { failureThreshold: 2, resetTimeoutMs: 120 });

    // 4xx 客户端错误不触发熔断
    for (let i = 0; i < 3; i += 1) {
      await assert.rejects(
        () =>
          cb.execute(async () => {
            const err = new Error('bad request');
            err.response = { status: 400 };
            throw err;
          }),
        /bad request/
      );
    }
    assert.equal(cb.getState().state, 'closed');
    assert.equal(cb.getState().failures, 0);

    // 连续 2 次 500 -> 打开熔断
    for (let i = 0; i < 2; i += 1) {
      await assert.rejects(
        () =>
          cb.execute(async () => {
            const err = new Error('upstream 500');
            err.response = { status: 500 };
            throw err;
          }),
        /upstream 500/
      );
    }
    assert.equal(cb.getState().state, 'open');

    // 打开期间快速失败，返回 CircuitOpenError(503)
    await assert.rejects(
      () => cb.execute(async () => 'never'),
      (err) => err instanceof CircuitOpenError && err.status === 503 && err.code === 'CIRCUIT_OPEN'
    );

    // Prometheus 指标输出断路器状态
    const prom = renderPrometheusMetrics(sequelize);
    assert.ok(prom.includes('circuit_breaker_state{name="test-ai-gw"} 2'));

    // 冷却后进入 half_open，探测失败则重新打开
    await new Promise((r) => setTimeout(r, 150));
    await assert.rejects(
      () =>
        cb.execute(async () => {
          throw new Error('network down');
        }),
      /network down/
    );
    assert.equal(cb.getState().state, 'open');

    // 再次冷却后探测成功 -> 关闭恢复
    await new Promise((r) => setTimeout(r, 150));
    const res = await cb.execute(async () => 'ok');
    assert.equal(res, 'ok');
    assert.equal(cb.getState().state, 'closed');

    // 独立实例构造同样可用
    const solo = new CircuitBreaker({ name: 'solo', failureThreshold: 1, resetTimeoutMs: 100 });
    assert.equal(solo.getState().stateNum, 0);
  });

  it('twoFactorService.emailStore 使用有界 TtlCache 且兼容 set/get/delete', () => {
    assert.ok(twoFactorService.emailStore instanceof TtlCache);
    assert.equal(twoFactorService.emailStore.maxEntries, 2000);
    twoFactorService.emailStore.set(88801, {
      code: '123456',
      expiresAt: Date.now() + 60000,
      lastSentAt: Date.now() - 61000,
      attempts: 0,
    });
    assert.equal(twoFactorService.verifyEmailCode({ id: 88801 }, '000000'), false);
    assert.equal(twoFactorService.verifyEmailCode({ id: 88801 }, '123456'), true);
    assert.equal(twoFactorService.emailStore.get(88801), undefined);
  });

  it('imManager 一次性 bindToken 与 oauthState 严格单次消费', () => {
    const { bindToken } = imManager.createBindToken(7, 'wecom');
    const firstBind = imManager.consumeBindToken(bindToken, 'wecom');
    assert.equal(firstBind.userId, 7);
    assert.equal(imManager.consumeBindToken(bindToken, 'wecom'), null);

    const state = imManager.createOauthState('dingtalk', null);
    const firstState = imManager.consumeOauthState(state, 'dingtalk');
    assert.equal(firstState.platform, 'dingtalk');
    assert.equal(imManager.consumeOauthState(state, 'dingtalk'), null);
  });

  it('rollback-drill.js 支持 AES-256-GCM 加密备份归档解密与完整性校验', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'freight-drill-enc-test-'));
    const srcDir = path.join(tmp, 'src');
    const outDir = path.join(tmp, 'out');
    const stageDir = path.join(tmp, 'stage');
    const extractDir = path.join(tmp, 'extract');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(stageDir, { recursive: true });
    fs.mkdirSync(extractDir, { recursive: true });

    const manifestObj = { app: 'freight-system', createdAt: new Date().toISOString() };
    const manifestBuf = Buffer.from(JSON.stringify(manifestObj), 'utf8');
    const tarGz = path.join(outDir, 'sample.tar.gz');
    const encFile = path.join(outDir, 'sample.tar.gz.enc');
    const key = 'super-strong-test-backup-encrypt-key-0123456789';

    try {
      await packToGzip(
        [
          {
            name: 'manifest.json',
            type: 'file',
            size: manifestBuf.length,
            mode: 0o644,
            mtime: Date.now(),
            content: manifestBuf,
          },
        ],
        tarGz
      );
      await encryptBackupFile(tarGz, encFile, key);

      // 无密钥必须报错
      await assert.rejects(
        () => prepareArchiveForDrill(encFile, stageDir, ''),
        /BACKUP_ENCRYPT_KEY/
      );
      // 错误密钥必须失败
      await assert.rejects(() => prepareArchiveForDrill(encFile, stageDir, 'wrong-key'));

      // 正确密钥解密后可正常解压并读取 manifest.json
      const prep = await prepareArchiveForDrill(encFile, stageDir, key);
      assert.equal(prep.encrypted, true);
      assert.equal(prep.decryptedOk, true);
      await extractGzip(prep.tarPath, extractDir);
      const parsed = JSON.parse(fs.readFileSync(path.join(extractDir, 'manifest.json'), 'utf8'));
      assert.equal(parsed.app, 'freight-system');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('ha-check.js --json 在真实 PostgreSQL 下验证参数、选主锁、消息总线与 HA 配置', () => {
    let stdout;
    try {
      stdout = execFileSync(
        process.execPath,
        [path.join(BACKEND, 'scripts', 'ha-check.js'), '--json'],
        {
          cwd: BACKEND,
          env: process.env,
          encoding: 'utf8',
        }
      );
    } catch (e) {
      // 退出码 2（WARN，例如本地后端未启动）是正常结果；若为 1 则必须暴露失败细节
      assert.equal(e.status, 2, `ha-check 返回意外退出码 ${e.status}: ${e.stdout}\n${e.stderr}`);
      stdout = e.stdout;
    }
    const report = JSON.parse(stdout);
    const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
    assert.ok(byId.pgParams, '应包含 pgParams 检查');
    assert.equal(
      byId.advisoryLock?.status,
      'ok',
      `advisoryLock 异常: ${JSON.stringify(byId.advisoryLock)}`
    );
    assert.equal(
      byId.listenNotify?.status,
      'ok',
      `listenNotify 异常: ${JSON.stringify(byId.listenNotify)}`
    );
    assert.equal(byId.composeHa?.status, 'ok', `composeHa 异常: ${JSON.stringify(byId.composeHa)}`);
  });
});
