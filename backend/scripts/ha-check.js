#!/usr/bin/env node
'use strict';

/**
 * 一键高可用就绪审计工具（ha:check）
 * 检查维度：
 *   1. PostgreSQL 参数（max_connections / idle_in_transaction_session_timeout / synchronous_commit / full_page_writes / autovacuum）
 *   2. PostgreSQL 分布式 advisory lock 往返验证
 *   3. PostgreSQL LISTEN/NOTIFY 跨副本消息总线延迟
 *   4. 后端健康探针（/api/health/live 与 /api/health/ready，未启动时记为 warn）
 *   5. 备份新鲜度与磁盘剩余空间
 *   6. Compose / Nginx / Caddy 高可用配置指令完整性
 */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { latestVerifiedFullBackup } = require('./backup');

const BACKEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(BACKEND_ROOT, '..');

function loadEnvFallback() {
  const dotenv = require('dotenv');
  for (const p of [path.join(BACKEND_ROOT, '.env'), path.join(REPO_ROOT, '.env')]) {
    if (fs.existsSync(p)) dotenv.config({ path: p, quiet: true });
  }
}

function parseCliArgs(argv) {
  const opts = {
    json: argv.includes('--json'),
    replicas: 2,
    healthUrl: process.env.OPS_HEALTH_URL || `http://127.0.0.1:${process.env.PORT || 3000}`,
  };
  for (const a of argv) {
    if (a.startsWith('--replicas=')) {
      opts.replicas = Math.max(1, parseInt(a.split('=')[1], 10) || 2);
    } else if (a.startsWith('--health-url=')) {
      opts.healthUrl = a.slice('--health-url='.length).replace(/\/+$/, '');
    }
  }
  return opts;
}

function buildPgClient() {
  const cfg = {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 5432,
    database: process.env.DB_NAME || 'freight',
    user: process.env.DB_USER || 'freight',
    password: process.env.DB_PASSWORD || '',
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  };
  if (process.env.DB_SSL === 'true') {
    cfg.ssl = { require: true, rejectUnauthorized: false };
  }
  return new Client(cfg);
}

function result(id, status, detail, extra = {}) {
  return { id, status, detail, ...extra };
}

async function checkPgParams(client, replicas) {
  const poolMax = parseInt(process.env.DB_POOL_MAX, 10) || 20;
  const required = poolMax * replicas + 20;
  const rows = {};
  for (const key of [
    'max_connections',
    'idle_in_transaction_session_timeout',
    'synchronous_commit',
    'full_page_writes',
    'autovacuum',
  ]) {
    const r = await client.query(`SHOW ${key}`);
    rows[key] = r.rows[0]?.[key];
  }
  const maxConn = parseInt(rows.max_connections, 10) || 0;
  const issues = [];
  if (maxConn < required) {
    issues.push(`max_connections(${maxConn}) < 建议值 ${required} (${poolMax}*${replicas}+20)`);
  }
  if (rows.synchronous_commit === 'off') issues.push('synchronous_commit=off 存在丢数据风险');
  if (rows.autovacuum !== 'on') issues.push('autovacuum 未开启');
  if (rows.full_page_writes !== 'on') issues.push('full_page_writes 未开启');

  return result(
    'pgParams',
    issues.length ? 'warn' : 'ok',
    issues.length
      ? issues.join('；')
      : `PG 参数满足 ${replicas} 副本 HA 基线（max_connections=${maxConn}）`,
    { values: rows, requiredConnections: required }
  );
}

async function checkAdvisoryLock(client) {
  const k1 = 19740101;
  const k2 = 42;
  const lockRes = await client.query('SELECT pg_try_advisory_lock($1, $2) AS locked', [k1, k2]);
  const locked = Boolean(lockRes.rows[0]?.locked);
  if (locked) {
    await client.query('SELECT pg_advisory_unlock($1, $2)', [k1, k2]);
  }
  return result(
    'advisoryLock',
    locked ? 'ok' : 'fail',
    locked ? 'PG 分布式选主锁获取/释放正常' : '无法获取 PG advisory lock'
  );
}

async function checkListenNotify() {
  const ch = `freight_ha_check_${Date.now()}`;
  const listener = buildPgClient();
  const sender = buildPgClient();
  await listener.connect();
  await sender.connect();
  try {
    await listener.query(`LISTEN "${ch}"`);
    const started = Date.now();
    const got = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 2000);
      listener.once('notification', (n) => {
        clearTimeout(timer);
        resolve(n && n.channel === ch && n.payload === 'ping');
      });
      sender.query('SELECT pg_notify($1, $2)', [ch, 'ping']).catch(() => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    const latencyMs = Date.now() - started;
    if (!got) return result('listenNotify', 'fail', 'LISTEN/NOTIFY 消息总线超时未收到通知');
    return result(
      'listenNotify',
      latencyMs < 500 ? 'ok' : 'warn',
      `LISTEN/NOTIFY 往返延迟 ${latencyMs}ms`,
      { latencyMs }
    );
  } finally {
    await listener.end().catch(() => {});
    await sender.end().catch(() => {});
  }
}

async function checkBackendProbes(baseUrl) {
  const clean = baseUrl.replace(/\/api\/health(\/.*)?$/, '').replace(/\/+$/, '');
  const urls = {
    live: `${clean}/api/health/live`,
    ready: `${clean}/api/health/ready`,
  };
  const details = {};
  let liveOk = false;
  let readyOk = false;
  try {
    const r = await fetch(urls.live, { signal: AbortSignal.timeout(3000) });
    liveOk = r.ok;
    details.liveStatus = r.status;
  } catch (e) {
    details.liveError = e.message;
  }
  try {
    const r = await fetch(urls.ready, { signal: AbortSignal.timeout(3000) });
    readyOk = r.ok;
    details.readyStatus = r.status;
  } catch (e) {
    details.readyError = e.message;
  }
  const ok = liveOk && readyOk;
  return result(
    'backendProbes',
    ok ? 'ok' : 'warn',
    ok
      ? `探针可达（${clean}）`
      : `探针未全部就绪（live=${liveOk}, ready=${readyOk}，如未启动可忽略）`,
    details
  );
}

function checkBackupAndDisk() {
  const dir = process.env.BACKUP_DIR || path.join(BACKEND_ROOT, 'backups');
  let diskOk = true;
  let diskDetail = '磁盘空间未知';
  try {
    if (typeof fs.statfsSync === 'function') {
      const target = fs.existsSync(dir) ? dir : BACKEND_ROOT;
      const st = fs.statfsSync(target);
      const total = Number(st.blocks) * Number(st.bsize);
      const free = Number(st.bavail) * Number(st.bsize);
      const freePct = total ? (free / total) * 100 : 100;
      diskOk = freePct >= 15;
      diskDetail = `可用空间 ${freePct.toFixed(1)}%`;
    }
  } catch (e) {
    diskDetail = `空间检测跳过(${e.message})`;
  }
  const latest = latestVerifiedFullBackup(dir);
  const ageHours = latest ? (Date.now() - new Date(latest.createdAt).getTime()) / 3600000 : null;
  const backupDetail =
    ageHours === null ? '尚无已验证完整数据库备份' : `最近备份距今 ${ageHours.toFixed(1)}h`;
  const status = !diskOk || ageHours === null || ageHours > 24 ? 'warn' : 'ok';
  return result('backupAndDisk', status, `${diskDetail}；${backupDetail}`, {
    ageHours: ageHours === null ? null : Number(ageHours.toFixed(1)),
  });
}

function checkComposeAndProxy() {
  const rules = [
    ['docker-compose.yml', ['stop_grace_period', '/api/health/ready', 'CLUSTER_SYNC']],
    ['docker-compose.ha.yml', ['backend-1', 'backend-2', 'OPS_HEALTH_URLS', 'stop_grace_period']],
    ['frontend/nginx.conf', ['max_fails=', 'proxy_next_upstream']],
    ['frontend/nginx.ha.conf', ['least_conn', 'backend-1', 'backend-2', 'proxy_next_upstream']],
    ['frontend/Caddyfile', ['health_uri /api/health/ready', 'BACKEND_UPSTREAMS']],
  ];
  const missing = [];
  for (const [rel, needles] of rules) {
    const abs = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(abs)) {
      missing.push(`${rel}(缺失)`);
      continue;
    }
    const content = fs.readFileSync(abs, 'utf8');
    for (const needle of needles) {
      if (!content.includes(needle)) missing.push(`${rel}(缺:${needle})`);
    }
  }
  return result(
    'composeHa',
    missing.length ? 'fail' : 'ok',
    missing.length ? `HA 配置不完整: ${missing.join(', ')}` : 'Compose/Nginx/Caddy HA 配置齐全'
  );
}

async function runHaCheck(opts = {}) {
  const checks = [];
  const client = buildPgClient();
  let dbConnected = false;
  try {
    await client.connect();
    dbConnected = true;
    checks.push(await checkPgParams(client, opts.replicas || 2));
    checks.push(await checkAdvisoryLock(client));
    checks.push(await checkListenNotify());
  } catch (e) {
    checks.push(result('pgConnect', 'fail', `PostgreSQL 连接失败: ${e.message}`));
  } finally {
    if (dbConnected) await client.end().catch(() => {});
  }
  checks.push(await checkBackendProbes(opts.healthUrl || 'http://127.0.0.1:3000'));
  checks.push(checkBackupAndDisk());
  checks.push(checkComposeAndProxy());

  const hasFail = checks.some((c) => c.status === 'fail');
  const hasWarn = checks.some((c) => c.status === 'warn');
  const verdict = hasFail ? 'FAIL' : hasWarn ? 'WARN' : 'PASS';
  return { verdict, checkedAt: new Date().toISOString(), checks };
}

async function main() {
  loadEnvFallback();
  const opts = parseCliArgs(process.argv.slice(2));
  const report = await runHaCheck(opts);
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[HA-CHECK] 结论: ${report.verdict}`);
    for (const c of report.checks) {
      const mark = c.status === 'ok' ? '✔' : c.status === 'warn' ? '!' : '✖';
      console.log(`  ${mark} ${c.id}: ${c.detail}`);
    }
  }
  process.exit(report.verdict === 'PASS' ? 0 : report.verdict === 'WARN' ? 2 : 1);
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[HA-CHECK] 异常: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { runHaCheck, checkComposeAndProxy };
