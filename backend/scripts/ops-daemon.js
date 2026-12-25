#!/usr/bin/env node
'use strict';

/**
 * 独立运维容器守护进程（freight-ops）
 * 职责：
 *   1. 按 OPS_HEALTH_INTERVAL_MS（默认 60s）探活后端就绪端点（支持多副本 OPS_HEALTH_URLS）
 *   2. 检测备份目录所在磁盘可用空间，低于 15% 告警
 *   3. 写入心跳文件（OPS_HEARTBEAT_FILE），供 Docker HEALTHCHECK 判定守护进程存活
 *   4. 每日 02:00（可由 OPS_BACKUP_CRON 覆盖）调度 scripts/ops-daily.js 执行加密备份与异地 S3 同步
 *   5. 优雅响应 SIGTERM / SIGINT 与未捕获异常
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const cron = require('node-cron');
const { notify } = require('./lib/notify');

const rawHealthUrls = String(process.env.OPS_HEALTH_URLS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const HEALTH_URLS = rawHealthUrls.length
  ? rawHealthUrls
  : [process.env.OPS_HEALTH_URL || 'http://backend:3000/api/health/ready'];
const BACKUP_DIR = process.env.BACKUP_DIR || path.resolve(__dirname, '../backups');
const BACKUP_CRON = process.env.OPS_BACKUP_CRON || '0 2 * * *';
const DRILL_CRON = process.env.OPS_DRILL_CRON || '0 4 * * 0';
const CHECK_INTERVAL_MS = Math.max(
  10000,
  parseInt(process.env.OPS_HEALTH_INTERVAL_MS, 10) || 60 * 1000
);
const HEARTBEAT_FILE =
  process.env.OPS_HEARTBEAT_FILE || path.join(os.tmpdir(), 'ops-daemon.heartbeat');

const failsByUrl = new Map(HEALTH_URLS.map((u) => [u, 0]));
let lastDiskAlertAt = 0;
let runningBackup = null;
let runningDrill = null;
let cronTask = null;
let drillTask = null;
let healthTimer = null;
let stopping = false;

function writeHeartbeat(status = 'ok') {
  try {
    const dir = path.dirname(HEARTBEAT_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      HEARTBEAT_FILE,
      JSON.stringify({
        status,
        pid: process.pid,
        targets: HEALTH_URLS,
        updatedAt: new Date().toISOString(),
        ts: Date.now(),
      })
    );
  } catch (e) {
    console.warn(`[OPS] 心跳写入失败: ${e.message}`);
  }
}

async function checkTargetHealth(url) {
  try {
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const prevFails = failsByUrl.get(url) || 0;
    if (prevFails >= 2) {
      await notify({
        eventType: 'ops.health.recovered',
        title: '后端服务已恢复健康',
        message: `此前连续失败 ${prevFails} 次，当前 ${url} 已恢复 200`,
      });
    }
    failsByUrl.set(url, 0);
  } catch (e) {
    const nextFails = (failsByUrl.get(url) || 0) + 1;
    failsByUrl.set(url, nextFails);
    console.warn(`[OPS] 健康检查失败 (${nextFails}) [${url}]: ${e.message}`);
    if (nextFails === 2 || nextFails % 12 === 0) {
      await notify({
        eventType: 'ops.health.down',
        title: `后端服务健康检查告警（连续失败 ${nextFails} 次）`,
        message: `探活目标：${url}\n错误：${e.message}`,
      });
    }
  }
}

async function checkHealth() {
  await Promise.all(HEALTH_URLS.map((u) => checkTargetHealth(u)));
}

async function checkDisk() {
  try {
    if (typeof fs.statfsSync !== 'function') return;
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const st = fs.statfsSync(BACKUP_DIR);
    const total = Number(st.blocks) * Number(st.bsize);
    const free = Number(st.bavail) * Number(st.bsize);
    if (!total) return;
    const freePct = (free / total) * 100;
    if (freePct < 15 && Date.now() - lastDiskAlertAt > 6 * 3600 * 1000) {
      lastDiskAlertAt = Date.now();
      await notify({
        eventType: 'ops.disk.low',
        title: `服务器磁盘空间不足预警（剩余 ${freePct.toFixed(1)}%）`,
        message: `目录 ${BACKUP_DIR} 可用空间低于 15% 阈值，请及时清理旧备份或扩容。`,
      });
    }
  } catch (e) {
    console.warn(`[OPS] 磁盘检测跳过: ${e.message}`);
  }
}

async function runTick() {
  await checkHealth();
  await checkDisk();
  writeHeartbeat('ok');
}

function triggerDailyBackup() {
  if (runningBackup || stopping) {
    console.log('[OPS] 上一次备份任务仍在运行或守护进程正在退出，跳过本次触发');
    return;
  }
  const scriptPath = path.join(__dirname, 'ops-daily.js');
  console.log(`[OPS] 开始执行每日加密备份: ${scriptPath}`);
  runningBackup = spawn(process.execPath, [scriptPath], { stdio: 'inherit', env: process.env });
  runningBackup.on('close', (code) => {
    console.log(`[OPS] 每日备份任务结束 (exit=${code})`);
    runningBackup = null;
  });
}

function triggerWeeklyDrill() {
  if (runningDrill || runningBackup || stopping) {
    console.log('[OPS] 当前存在运行中的备份/演练任务，跳过本次回滚演练');
    return;
  }
  const hasBackups =
    fs.existsSync(BACKUP_DIR) &&
    fs.readdirSync(BACKUP_DIR).some((f) => /\.tar\.gz(\.enc)?$/.test(f));
  if (!hasBackups) {
    console.log('[OPS] 备份目录尚无可用归档，跳过本次定时回滚演练');
    return;
  }
  const drillPath = path.join(__dirname, 'rollback-drill.js');
  console.log(`[OPS] 开始执行每周无破坏回滚演练: ${drillPath}`);
  runningDrill = spawn(process.execPath, [drillPath, '--notify'], {
    stdio: 'inherit',
    env: process.env,
  });
  runningDrill.on('close', (code) => {
    console.log(`[OPS] 每周回滚演练结束 (exit=${code})`);
    runningDrill = null;
  });
}

function shutdown(signal, exitCode = 0) {
  if (stopping) return;
  stopping = true;
  console.log(`[OPS] 收到 ${signal}，正在优雅退出...`);
  if (cronTask) cronTask.stop();
  if (drillTask) drillTask.stop();
  if (healthTimer) clearInterval(healthTimer);
  writeHeartbeat('stopping');
  if (runningDrill) {
    runningDrill.kill('SIGTERM');
  }
  if (runningBackup) {
    const forceTimer = setTimeout(() => process.exit(exitCode || 1), 25000);
    if (typeof forceTimer.unref === 'function') forceTimer.unref();
    runningBackup.once('close', () => {
      clearTimeout(forceTimer);
      process.exit(exitCode);
    });
    runningBackup.kill('SIGTERM');
  } else {
    process.exit(exitCode);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('unhandledRejection', (reason) => {
  console.error('[OPS] 未捕获 Promise 拒绝:', reason?.message || reason);
});
process.on('uncaughtException', (err) => {
  console.error('[OPS] 未捕获异常:', err?.message || err);
  shutdown('uncaughtException', 1);
});

console.log(
  `[OPS] 守护进程启动：targets=${HEALTH_URLS.join(',')}，interval=${CHECK_INTERVAL_MS}ms，cron="${BACKUP_CRON}"，backupDir=${BACKUP_DIR}，heartbeat=${HEARTBEAT_FILE}`
);
writeHeartbeat('starting');
runTick().catch((e) => console.warn(`[OPS] 首次巡检异常: ${e.message}`));
healthTimer = setInterval(() => {
  runTick().catch((e) => console.warn(`[OPS] 定时巡检异常: ${e.message}`));
}, CHECK_INTERVAL_MS);
cronTask = cron.schedule(BACKUP_CRON, triggerDailyBackup);
if (DRILL_CRON && DRILL_CRON.toLowerCase() !== 'off' && cron.validate(DRILL_CRON)) {
  drillTask = cron.schedule(DRILL_CRON, triggerWeeklyDrill);
  console.log(`[OPS] 每周回滚演练已注册：cron="${DRILL_CRON}"`);
}
