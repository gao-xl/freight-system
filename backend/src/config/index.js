'use strict';

const crypto = require('crypto');

require('dotenv').config();

const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';

// 生产/测试环境强制 JWT_SECRET，防止默认密钥被伪造
// 生产环境必须设置环境变量 JWT_SECRET，缺失则拒绝启动
if (isProd && !process.env.JWT_SECRET) {
  throw new Error('生产环境必须设置环境变量 JWT_SECRET（高强度随机串）');
}
if (isTest && !process.env.JWT_SECRET) {
  throw new Error('测试环境必须设置环境变量 JWT_SECRET（高强度随机串）');
}

// JWT 密钥：生产/测试用环境变量；仅开发环境允许一次性随机生成（绝不写死）
const jwtSecret = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.JWT_SECRET && !isTest) {
  // eslint-disable-next-line no-console
  console.warn(
    '[CONFIG] 开发环境使用随机 JWT_SECRET（本次进程有效），生产环境请通过环境变量配置高强度密钥（参考 .env.example）'
  );
}

module.exports = {
  port: process.env.PORT || 3000,
  env: process.env.NODE_ENV || 'development',
  isProd,
  // 启动自动迁移：默认开启（OPC 零命令友好）；AUTO_MIGRATE=false 关闭（大客户/超大生产库自控锁表风险）
  autoMigrate: process.env.AUTO_MIGRATE !== 'false',
  // 无人值守部署备选：设置后 Bootstrap 直接创建 admin（mustChangePassword=true 强制首登改密）
  adminInitPassword: process.env.ADMIN_INIT_PASSWORD || '',
  // 开箱演示数据开关：默认允许首次试用，可通过 ALLOW_DEMO_DATA=false 显式禁用
  allowDemoData: process.env.ALLOW_DEMO_DATA !== 'false',
  jwtSecret,
  // M2 修复：监控抓取令牌（Prometheus/Grafana 用）。生产环境 /api/metrics 必须携带该令牌
  // 或持有 admin 权限的登录会话方可访问；未配置时生产环境仅允许 admin 会话访问。
  metricsToken: process.env.METRICS_TOKEN || '',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || (isProd ? '15m' : '12h'),
  intranetJwtExpiresIn: process.env.INTRANET_JWT_EXPIRES_IN || '8h',
  // M3 refresh token 有效期（默认 30 天），登录/刷新时签发 opaque token 存 Sessions 表
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  // 单团队简化协同模式（single 隐藏冗余多组复杂度，multi 保留完整多小组隔离）
  teamMode: (process.env.TEAM_MODE || 'single').toLowerCase() === 'multi' ? 'multi' : 'single',
  // 进程内鉴权与数据范围短效缓存（默认 30s，设为 0 可随时关闭退回逐请求查库）
  authCacheTtlMs:
    process.env.AUTH_CACHE_TTL_MS !== undefined
      ? parseInt(process.env.AUTH_CACHE_TTL_MS, 10)
      : 30000,
  // 多副本跨进程缓存失效同步（基于 PostgreSQL LISTEN/NOTIFY，设 off 可关闭）
  clusterSync: process.env.CLUSTER_SYNC !== 'off',
  // 内外网双区策略：显式可信办公内网 CIDR（严禁混入 Docker 网桥 172.16.0.0/12 以防反代流量被误判为内网）
  intranetCidrs: String(
    process.env.INTRANET_CIDRS || '192.168.0.0/16,10.0.0.0/8,100.64.0.0/10,127.0.0.0/8,::1'
  )
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s && !/^172\.(1[6-9]|2\d|3[0-1])\./.test(s)),
  intranetSkipLogin2fa: process.env.INTRANET_SKIP_LOGIN_2FA !== 'false',
  // 公网强制启用 2FA 的高权限角色列表
  force2faRoles: String(process.env.FORCE_2FA_ROLES || 'admin,finance,manager')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
  db: {
    dialect: process.env.DB_DIALECT || 'postgres',
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 5432,
    name: process.env.DB_NAME || 'freight',
    user: process.env.DB_USER || 'freight',
    password: process.env.DB_PASSWORD || '',
    ssl: process.env.DB_SSL === 'true',
    // 单条 SQL 超时（ms）：防止慢查询/失控查询占死连接池，默认 10s
    statementTimeout: parseInt(process.env.DB_STATEMENT_TIMEOUT, 10) || 10000,
    // 事务空闲超时（ms）：防止挂死事务长期占住行锁或耗尽连接池，默认 30s
    idleInTxTimeout: parseInt(process.env.DB_IDLE_IN_TX_TIMEOUT, 10) || 30000,
    // 启动探活重试次数与退避基数
    bootMaxRetries: parseInt(process.env.DB_BOOT_MAX_RETRIES, 10) || 10,
    bootRetryDelayMs: parseInt(process.env.DB_BOOT_RETRY_DELAY_MS, 10) || 1000,
    // 连接池：默认 20（严格小于 PG max_connections 留足运维/备份余量），acquire 15s 快速失败防 60s 假死
    pool: {
      max: parseInt(process.env.DB_POOL_MAX, 10) || 20,
      min: 0,
      idle: 10000,
      evict: parseInt(process.env.DB_POOL_EVICT_MS, 10) || 5000,
      acquire: parseInt(process.env.DB_POOL_ACQUIRE_MS, 10) || 15000,
    },
    logging: false,
  },
  // AuditLog 保留天数：0 表示关闭自动清理（默认关闭，避免意外删审计）；>0 启用每日清理
  auditRetentionDays: parseInt(process.env.AUDIT_RETENTION_DAYS) || 0,
  // CORS 白名单（逗号分隔），生产必填
  // D5 修复：过滤空串/纯空格项，避免 CORS_ORIGIN="" 时白名单混入空字符串
  corsOrigins: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : ['http://localhost:5173', 'http://127.0.0.1:5173'],
  // 限流参数
  rateLimit: {
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 分钟
    max: parseInt(process.env.RATE_LIMIT_MAX) || 300, // 全局限流
    loginMax: parseInt(process.env.RATE_LIMIT_LOGIN_MAX) || 20, // 登录次数
  },
  // S3 登录锁定：连续失败 maxFails 次锁定 lockoutMinutes 分钟（防撞库爆破）
  loginLock: {
    maxFails: parseInt(process.env.LOGIN_LOCK_MAX_FAILS) || 5,
    lockoutMinutes: parseInt(process.env.LOGIN_LOCK_MINUTES) || 15,
  },
  // S4 二次认证(2FA)：pending/reauth 短效 token 与邮箱验证码的时效/限频参数
  twoFactor: {
    pendingTtl: process.env.TWO_FACTOR_PENDING_TTL || '5m', // 登录 2FA 暂态 token 有效期
    reauthTtl: process.env.TWO_FACTOR_REAUTH_TTL || '3m', // 敏感操作复核 token 有效期
    codeTtlMs: parseInt(process.env.TWO_FACTOR_CODE_TTL_MS) || 300000, // 邮箱验证码有效期(5 分钟)
    resendWindowMs: parseInt(process.env.TWO_FACTOR_RESEND_WINDOW_MS) || 60000, // 重发最小间隔(60s)
    maxAttempts: parseInt(process.env.TWO_FACTOR_MAX_ATTEMPTS) || 5, // 单次暂态期最多校验次数
  },
  // v1.0 邮件发送统一由 CompanyProfile SMTP 配置驱动
  notification: {
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: parseInt(process.env.SMTP_PORT) || 465,
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    smtpFrom: process.env.SMTP_FROM || '',
    emailTo: process.env.NOTIFY_EMAIL_TO || '',
    smtpEnabled: process.env.NOTIFY_EMAIL !== 'off', // NOTIFY_EMAIL=off 关闭邮件渠道
    wechatWebhook: process.env.WECHAT_WEBHOOK || '',
    wechatEnabled: process.env.NOTIFY_WECHAT !== 'off', // NOTIFY_WECHAT=off 关闭企微渠道
    webhookUrl: process.env.WEBHOOK_URL || '',
    webhookEnabled: process.env.NOTIFY_WEBHOOK !== 'off', // NOTIFY_WEBHOOK=off 关闭通用渠道
    // P2-4 客户通知渠道：微信订阅号模板消息（公众号）。WECHAT_MP_OPENIDS 为接收模板消息的 openid 列表（逗号分隔）
    wechatMpAppId: process.env.WECHAT_MP_APPID || '',
    wechatMpSecret: process.env.WECHAT_MP_SECRET || '',
    wechatMpTemplate: process.env.WECHAT_MP_TEMPLATE || '',
    wechatMpOpenIds: String(process.env.WECHAT_MP_OPENIDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    wechatMpEnabled: process.env.NOTIFY_WECHAT_MP !== 'off', // NOTIFY_WECHAT_MP=off 关闭客户微信渠道
    // 可选订阅的关键业务事件（逗号分隔），默认只推送预警；如 order.created,order.transitioned
    businessEvents: process.env.NOTIFY_BUSINESS_EVENTS || '',
  },
  // F7 缓存：REDIS_URL 已设置时启用 Redis 共享缓存，否则退回进程内内存缓存（单实例）
  cache: {
    redisUrl: process.env.REDIS_URL || '',
    // 方案 A：高频只读接口读缓存 TTL（秒）。看板类短 TTL（容忍 30s 短暂过期），
    // 运价类参考数据给较长 TTL + 写事件失效（见 freight-rate 模块订阅）。
    dashboardTtl: parseInt(process.env.CACHE_DASHBOARD_TTL) || 30,
    rateTtl: parseInt(process.env.CACHE_RATE_TTL) || 300,
  },
  // PDF 渲染：默认使用轻量纯 pdfkit，不依赖无头浏览器(Chromium)
  //   PDF_RENDERER=pdfkit（默认）   轻量渲染，几乎不占内存
  //   PDF_RENDERER=chromium（可选） 无头浏览器渲染，峰值内存高
  //   PDF_RENDERER=off              关闭 PDF 生成（单证仍保留 HTML 预览/打印能力）
  pdf: {
    renderer: process.env.PDF_RENDERER || 'pdfkit',
    // 并发渲染上限：低配服务器务必设 1，防止多用户同时打印时 Chromium 内存叠加导致 OOM。
    // 超过该值的打印请求排队等待（信号量），不阻塞其它普通接口。
    maxConcurrency: parseInt(process.env.PDF_MAX_CONCURRENCY) || 1,
    // 渲染结果缓存 TTL（秒）：同一单据重复打印时复用上次结果，显著降低渲染与查库压力。
    // 0 或缺失表示关闭缓存（数据极其敏感、每次都要最新时设为 0）。
    cacheTtl: parseInt(process.env.PDF_CACHE_TTL) || 60,
  },
  // F7 OCR 单据识别：默认关闭（与 OPERATIONS.md 对齐），显式设 OCR_ENABLED=true 时启用
  ocr: {
    enabled: process.env.OCR_ENABLED === 'true',
    lang: process.env.OCR_LANG || 'chi_sim+eng',
    timeoutMs: parseInt(process.env.OCR_TIMEOUT_MS) || 60000,
    // 可选：本地 traineddata 目录，设置后不再运行时从 CDN 拉取语言包
    langPath: process.env.TESSERACT_LANG_PATH || '',
  },
  // A4 可插拔认证框架：provider 决定登录入口的认证源（local/ldap/oidc），配置驱动、运行期选择
  auth: {
    provider: process.env.AUTH_PROVIDER || 'local',
    // 在哪些端点开放 OIDC 重定向登录入口（逗号分隔的前端路径），未命中则不启用
    oidcEnabled: process.env.AUTH_OIDC_ENABLED === 'true',
    ldap: {
      url: process.env.LDAP_URL || '',
      bindDn: process.env.LDAP_BIND_DN || '',
      bindPassword: process.env.LDAP_BIND_PASSWORD || '',
      searchBase: process.env.LDAP_SEARCH_BASE || 'ou=users,dc=example,dc=com',
      searchFilter: process.env.LDAP_SEARCH_FILTER || '',
      usernameField: process.env.LDAP_USERNAME_FIELD || 'uid',
      emailField: process.env.LDAP_EMAIL_FIELD || 'mail',
      displayNameField: process.env.LDAP_DISPLAY_NAME_FIELD || 'cn',
      autoProvision: process.env.LDAP_AUTO_PROVISION === 'true',
      defaultRole: process.env.LDAP_DEFAULT_ROLE || 'operator',
    },
    oidc: {
      issuer: process.env.OIDC_ISSUER || '',
      clientId: process.env.OIDC_CLIENT_ID || '',
      clientSecret: process.env.OIDC_CLIENT_SECRET || '',
      redirectUri: process.env.OIDC_REDIRECT_URI || '',
      scope: process.env.OIDC_SCOPE || 'openid email profile',
      usernameField: process.env.OIDC_USERNAME_FIELD || 'preferred_username',
      emailField: process.env.OIDC_EMAIL_FIELD || 'email',
      displayNameField: process.env.OIDC_DISPLAY_NAME_FIELD || 'name',
      frontendRedirect: process.env.OIDC_FRONTEND_REDIRECT || '/',
      autoProvision: process.env.OIDC_AUTO_PROVISION === 'true',
      defaultRole: process.env.OIDC_DEFAULT_ROLE || 'operator',
    },
  },
  // 备份调度（强制月度备份 + 超期提醒/补备）
  // 默认强制开启（fail-closed）：BACKUP_AUTO=off 才整体关闭（仅特殊场景，如外部 cron 已接管）
  backup: {
    auto: process.env.BACKUP_AUTO !== 'off',
    // 月度自动备份 cron：默认每月 1 号 03:30
    schedule: process.env.BACKUP_CRON || '30 3 1 * *',
    // 每日超期检查 cron：默认每日 09:00
    freshnessCron: process.env.BACKUP_FRESHNESS_CRON || '0 9 * * *',
    // 超期阈值（天）：距上次备份超过该值则提醒并（强制时）补备
    maxAgeDays: parseInt(process.env.BACKUP_MAX_AGE_DAYS) || 35,
    // 保留份数
    keep: parseInt(process.env.BACKUP_KEEP) || 7,
    // 备份输出目录（默认 backend/backups）
    dir: process.env.BACKUP_DIR || '',
  },
};
