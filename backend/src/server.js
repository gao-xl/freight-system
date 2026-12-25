'use strict';

const crypto = require('crypto');
const path = require('path');

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');
const config = require('./config');
const routes = require('./routes');
const { sequelize } = require('./models');
const { audit } = require('./middleware/audit');
const { authRequired, requirePermission } = require('./middleware/auth');
const { networkZoneMiddleware } = require('./middleware/networkZone');
const { licenseReadOnlyGuard } = require('./middleware/licenseGuard');
const { observability } = require('./middleware/observability');
const { logger } = require('./utils/logger');
const { swaggerSpec } = require('./config/swagger');
const { startDataRetention, stopDataRetention } = require('./services/dataRetention');
const { startBackupScheduler, stopBackupScheduler } = require('./services/backupScheduler');
const { startFclAlertScheduler, stopFclAlertScheduler } = require('./services/fclAlertScheduler');
const {
  startAutomationEngine,
  stopAutomationEngine,
} = require('./domains/automation/automationEngine');
const { startVatSyncScheduler, stopVatSyncScheduler } = require('./domains/vat/vatSyncScheduler');
// Onboarding 地基：启动自动迁移 + 启动自检（bootstrap）
const { runMigrations } = require('./services/migrateRunner');
const { ensureBootstrap } = require('./services/bootstrapService');
const { waitForDatabase } = require('./services/dbResilience');
const clusterSync = require('./services/clusterSync');
const runtimeMetrics = require('./services/runtimeMetrics');

const app = express();
let server = null;
let shuttingDown = false;

// 信任一级反向代理（可通过 TRUST_PROXY 环境变量调整；生产环境经 Caddy/Nginx 转发）
const trustProxyVal = process.env.TRUST_PROXY;
app.set(
  'trust proxy',
  trustProxyVal === undefined || trustProxyVal === ''
    ? 1
    : trustProxyVal === 'true'
      ? true
      : trustProxyVal === 'false'
        ? false
        : /^\d+$/.test(trustProxyVal)
          ? Number(trustProxyVal)
          : trustProxyVal
);

// 双区网络判定（必须置于解析器/限流器之前；严格剔除 Docker 桥接网段防止内网误判）
app.use(networkZoneMiddleware);

// 安全头
app.use(helmet());
// CORS 白名单
if (config.corsOrigins && config.corsOrigins.length) {
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true,
      exposedHeaders: ['X-UI-Config-Version'],
    })
  );
} else {
  app.use(cors({ origin: false }));
}

app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      if (req.originalUrl && req.originalUrl.includes('webhook')) {
        req.rawBody = buf.toString('utf8');
      }
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// 可观测性：请求关联 ID + RED 指标 + 慢请求日志（在所有业务/鉴权之前，串联全链路）
app.use(observability);

// M2/M3 修复：生产环境对监控与文档端点做鉴权，收敛公网暴露面。
// adminOnlyInProd：开发环境放行便于本地调试；生产环境无论公网/内网均要求 admin（system:*）登录会话。
function adminOnlyInProd(req, res, next) {
  if (!config.isProd) return next();
  return authRequired(req, res, () => requirePermission('system', '*')(req, res, next));
}

function safeTokenEquals(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function metricsAuth(req, res, next) {
  if (config.metricsToken) {
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const custom = String(req.headers['x-metrics-token'] || '').trim();
    if (
      safeTokenEquals(bearer, config.metricsToken) ||
      safeTokenEquals(custom, config.metricsToken)
    ) {
      return next();
    }
  }
  return adminOnlyInProd(req, res, next);
}

// 存活探针：仅确认进程响应，不查库、不限流、不记审计
app.get('/api/health/live', (req, res) => {
  res.status(200).json({
    status: 'alive',
    uptimeSec: Math.round(process.uptime()),
    time: new Date().toISOString(),
  });
});

// 就绪探针与综合健康检查：置于全局限流与审计之前，保证高压/限流期负载均衡与 Docker 探活不受影响
async function handleReadiness(req, res) {
  if (shuttingDown) {
    return res.status(503).json({
      status: 'draining',
      ready: false,
      db: 'draining',
      time: new Date().toISOString(),
      env: config.env,
    });
  }
  const dbStart = Date.now();
  let timer;
  const dbOk = await Promise.race([
    sequelize
      .query('SELECT 1')
      .then(() => true)
      .catch(() => false),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), 5000);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
  const snap = runtimeMetrics.getRuntimeSnapshot(sequelize);
  const body = {
    status: dbOk ? 'up' : 'degraded',
    ready: dbOk,
    db: dbOk ? 'up' : 'down',
    dbLatencyMs: Date.now() - dbStart,
    uptimeSec: snap.uptimeSec,
    inflight: snap.inflight,
    memoryMb: snap.memoryMb,
    dbPool: snap.dbPool,
    time: new Date().toISOString(),
    env: config.env,
  };
  return res.status(dbOk ? 200 : 503).json(body);
}
app.get('/api/health/ready', handleReadiness);
app.get('/api/health', handleReadiness);

// Prometheus 指标抓取端点（不受 /api 全局限流影响）
app.get('/api/metrics', metricsAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(runtimeMetrics.renderPrometheusMetrics(sequelize));
});

// 全局限流（内网可信区自动放宽至 10 倍）
const globalLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: (req) => (req.networkZone === 'intranet' ? config.rateLimit.max * 10 : config.rateLimit.max),
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: '请求过于频繁，请稍后再试' },
});
app.use('/api', globalLimiter);
// 登录特殊限流（内网放宽至 10 倍）
const loginLimiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: (req) =>
    req.networkZone === 'intranet' ? config.rateLimit.loginMax * 10 : config.rateLimit.loginMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: '登录请求过于频繁，请稍后再试' },
});
app.use(['/api/auth/login', '/api/v1/auth/login'], loginLimiter);

// 操作审计（记录写操作）
app.use(audit);

// 接口文档（Swagger UI + 原始 OpenAPI JSON）
// 挂在 /api-docs 而非 /api/*，不占用业务命名空间，也不受 /api 全局限流影响
// M3 修复：生产环境仅 admin 可访问，避免接口契约与鉴权方式公网泄露
app.use(
  '/api-docs',
  adminOnlyInProd,
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    customSiteTitle: '货运代理管理系统 接口文档',
    swaggerOptions: { persistAuthorization: true },
  })
);
app.get('/openapi.json', adminOnlyInProd, (req, res) => res.json(swaggerSpec));

// 开发文档（VitePress 构建产物）
// 与 /api-docs 一样挂在业务命名空间之外，不占独立端口。
// M3 修复：生产环境仅 admin 可访问。
// 产物由 docs-site 构建直接输出到 backend/public/docs（见 docs-site 配置 outDir）。
function mountDocs() {
  const fs = require('fs');
  const docsRoot = path.resolve(__dirname, '..', 'public', 'docs');
  if (!fs.existsSync(docsRoot)) {
    logger.warn('[DOCS] 未找到文档构建产物，/docs 不可用。请先在 docs-site 执行 npm run build');
    return;
  }
  // 静态资源（assets/*.js|css、favicon 等）直接命中
  app.use('/docs', adminOnlyInProd, express.static(docsRoot, { index: false }));
  // 漂亮 URL 回退：/docs/dev/index → /docs/dev/index.html，/docs/ → index.html
  app.get('/docs/*', adminOnlyInProd, (req, res) => {
    const clean = req.path.replace(/\/+$/, '').replace(/^\/docs\/?/, '');
    // 防御性校验：拒绝包含路径穿越的请求
    if (clean.includes('..')) return res.status(400).send('非法路径');
    const candidates = [clean || 'index.html', `${clean}.html`, path.join(clean, 'index.html')];
    for (const c of candidates) {
      const f = path.join(docsRoot, c);
      if (fs.existsSync(f) && fs.statSync(f).isFile()) return res.sendFile(f);
    }
    res.status(404).send('文档页面不存在');
  });
  logger.info('[DOCS] 开发文档已挂载: /docs');
}
mountDocs();

// 业务路由
// 对外契约入口为版本化前缀 /api/v1（稳定性承诺：破坏性变更走新版本前缀，不破坏已接入方）；
// 保留 /api 作为兼容别名，使内部存量前端与既有脚本无需改动即可继续使用。
app.use('/api/v1', licenseReadOnlyGuard, routes);
app.use('/api', licenseReadOnlyGuard, routes);

// 404
app.use((req, res) => res.status(404).json({ code: 404, message: '接口不存在' }));

const TRANSIENT_DB_ERROR_NAMES = new Set([
  'SequelizeConnectionError',
  'SequelizeConnectionRefusedError',
  'SequelizeConnectionAcquireTimeoutError',
  'SequelizeConnectionTimedOutError',
  'SequelizeHostNotFoundError',
  'SequelizeHostNotReachableError',
  'SequelizeTimeoutError',
]);
const TRANSIENT_PG_CODES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '53300',
  '08000',
  '08003',
  '08006',
  '57014',
  '40P01',
  '40001',
]);

// 错误处理
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  // 业务错误（带 status 的业务异常）：按业务状态码返回，不记 500
  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ code: 1, message: err.message || '操作失败', data: null });
  }
  // PostgreSQL 参数语法错误（如非法整型 ID / UUID）归类为 400，避免触发 500
  const pgCode = err?.parent?.code || err?.original?.code;
  if (pgCode === '22P02' || pgCode === '22003') {
    return res.status(400).json({ code: 1, message: '请求参数格式或数值范围无效', data: null });
  }
  // 瞬态数据库断连/连接池饱和/重启中/死锁：返回 503 + Retry-After 便于网关与客户端安全重试
  if (
    (err && TRANSIENT_DB_ERROR_NAMES.has(err.name)) ||
    (pgCode && TRANSIENT_PG_CODES.has(String(pgCode)))
  ) {
    runtimeMetrics.recordUnhandledError('dbTransient503');
    logger.warn('[DB-TRANSIENT] 瞬态数据库异常，返回 503', {
      url: req.originalUrl,
      name: err?.name,
      pgCode,
      message: err?.message,
    });
    res.setHeader('Retry-After', '3');
    return res.status(503).json({
      code: 503,
      retryable: true,
      message: '服务暂时繁忙或数据库正在恢复，请稍后重试',
    });
  }
  logger.error('Unhandled error', { url: req.originalUrl, message: err.message, stack: err.stack });
  // 不向客户端泄露内部错误详情（SQL/路径/第三方接口信息），仅返回通用文案
  res.status(500).json({ code: 500, message: '服务器内部错误，请联系管理员' });
});

// ---- 优雅停机 ----
// 收到 SIGTERM/SIGINT（docker stop / Ctrl+C）时：立即让就绪探针返回 503 → 停止定时任务与集群同步 →
// 停止接收新请求 → 等待在途请求与在途备份完成 → 关闭数据库连接池 → 退出。
const SHUTDOWN_TIMEOUT_MS = 15000;

async function closeDb() {
  try {
    await sequelize.close();
    logger.info('[SHUTDOWN] 数据库连接池已关闭');
  } catch (e) {
    logger.error('[SHUTDOWN] 关闭数据库连接失败', { message: e.message });
  }
}

function shutdown(signal, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(
    `[SHUTDOWN] 收到 ${signal}，开始优雅停机（等待在途请求完成，上限 ${SHUTDOWN_TIMEOUT_MS / 1000}s）...`
  );
  stopDataRetention();
  stopFclAlertScheduler();
  stopAutomationEngine();
  stopVatSyncScheduler();
  runtimeMetrics.stopEventLoopMonitor();
  const clusterStop = clusterSync.stopClusterSync().catch(() => {});
  const backupDrain = stopBackupScheduler();
  if (!server) {
    Promise.allSettled([clusterStop, backupDrain])
      .then(() => closeDb())
      .finally(() => process.exit(exitCode));
    return;
  }
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
  const forceTimer = setTimeout(() => {
    logger.warn('[SHUTDOWN] 超时，强制退出（在途请求未在时限内完成）');
    closeDb().finally(() => process.exit(1));
  }, SHUTDOWN_TIMEOUT_MS);
  forceTimer.unref();
  server.close(async () => {
    if (forceTimer) clearTimeout(forceTimer);
    await Promise.allSettled([clusterStop, backupDrain]);
    await closeDb();
    logger.info('[SHUTDOWN] 已安全退出');
    process.exit(exitCode);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM', 0));
process.on('SIGINT', () => shutdown('SIGINT', 0));
process.on('unhandledRejection', (reason) => {
  runtimeMetrics.recordUnhandledError('unhandledRejection');
  logger.error('[PROCESS] Unhandled Promise Rejection', {
    message: reason?.message || String(reason),
    stack: reason?.stack,
  });
});
process.on('uncaughtException', (err) => {
  runtimeMetrics.recordUnhandledError('uncaughtException');
  logger.error('[PROCESS] Uncaught Exception，触发优雅停机', {
    message: err?.message || String(err),
    stack: err?.stack,
  });
  shutdown('uncaughtException', 1);
});

async function start() {
  runtimeMetrics.startEventLoopMonitor();
  await waitForDatabase(sequelize, {
    maxAttempts: config.env === 'test' ? 3 : config.db.bootMaxRetries,
    baseDelayMs: config.env === 'test' ? 200 : config.db.bootRetryDelayMs,
  });
  // Onboarding 地基：开发/测试用 sync 快速建表；生产环境禁止 sync（schema 完全由 migration 管理），
  // 避免意外的 schema 漂移/破坏。所有模型表均有对应迁移（initial + more-tables 等），migrateRunner
  // 幂等容错「already exists」，存量 sync 建的库也能原地补齐。
  if (config.isProd) {
    logger.info('[DB] 生产环境：跳过 sequelize.sync()，表结构由 migration 全量管理');
  } else {
    try {
      await sequelize.sync();
      logger.info('[DB] 数据库同步完成（开发/测试）');
    } catch (e) {
      // sync 幂等容错：非 force 模式下，模型 indexes 里的唯一索引在存量库已存在时会抛 42P07
      // （Sequelize 对唯一索引不加 IF NOT EXISTS）。表与其余索引已由 sync 创建，此处应容忍并继续，
      // 使「seed 后启动服务」「存量 sync 库原地补齐」均不因重复索引而启动失败。
      if (e && e.original && e.original.code === '42P07') {
        logger.warn(
          `[DB] sync 跳过已存在的对象（${e.original.routine || 'index'}）：${String(e.original.sql || '').slice(0, 200)}`
        );
      } else {
        throw e;
      }
    }
  }
  if (config.autoMigrate) {
    const applied = await runMigrations();
    if (applied.length) logger.info(`[DB] 自动迁移完成：新增 ${applied.length} 个迁移`);
  }
  const boot = await ensureBootstrap();
  if (boot.needsSetup) {
    logger.info('[BOOT] 系统待初始化：访问 /onboarding 创建首个管理员');
  }
  if (config.clusterSync && config.env !== 'test') {
    await clusterSync.startClusterSync();
  }
  // 数据保留：每日清理过期审计日志（默认关闭，AUDIT_RETENTION_DAYS>0 启用）
  startDataRetention();
  // 备份守护：强制月度自动备份 + 超期提醒/补备（默认强制开启，BACKUP_AUTO=off 关闭）
  startBackupScheduler();
  // 业务自动化中心（定时巡检 + 事件驱动连锁作业）
  startAutomationEngine();
  // FCL 截关/VGM/免箱期预警调度器已收敛至 automationEngine；仅在关闭自动化引擎或显式启用 legacy 时运行
  if (process.env.AUTOMATION_AUTO === 'off' || process.env.FCL_ALERT_LEGACY === 'on') {
    startFclAlertScheduler();
  }
  // 数电票状态同步与 OpenAPI Webhook 重试调度器
  startVatSyncScheduler();

  server = app.listen(config.port, () => {
    logger.info(`[SERVER] 货运代理管理系统后端已启动: http://localhost:${config.port}`);
  });
  // 与 Nginx keepalive_timeout(60s) 对齐，杜绝 Node 率先断连引发的间歇性 502
  server.keepAliveTimeout = parseInt(process.env.HTTP_KEEPALIVE_TIMEOUT_MS, 10) || 65000;
  server.headersTimeout = parseInt(process.env.HTTP_HEADERS_TIMEOUT_MS, 10) || 66000;
  server.requestTimeout = parseInt(process.env.HTTP_REQUEST_TIMEOUT_MS, 10) || 620000;
}

start().catch((e) => {
  console.error('[BOOT] 启动失败:', e);
  process.exit(1);
});
