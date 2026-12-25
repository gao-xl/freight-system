'use strict';

// 业务自动化中心 API 控制器：规则开关/Cron配置、手动试跑预览、执行历史与渠道设置
const cron = require('node-cron');
const { Op } = require('sequelize');
const { AutomationRule, AutomationRunLog } = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { encryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const auditService = require('../../core/auditService');
const {
  AUTOMATION_CHANNELS_CODE,
  DEFAULT_CHANNELS_CONFIG,
  AUTOMATION_RULES,
  AUTOMATION_RULE_MAP,
} = require('./automationConstants');
const { executeRule, reloadSchedules } = require('./automationEngine');
const { loadChannelsConfig, testNotificationChannel } = require('./automationNotifier');

const listRules = asyncHandler(async (req, res) => {
  const rows = await AutomationRule.findAll({ raw: true });
  const byCode = Object.fromEntries(rows.map((r) => [r.ruleCode, r]));
  const since = new Date(Date.now() - 24 * 3600 * 1000);

  const [runs24h, failed24h] = await Promise.all([
    AutomationRunLog.count({ where: { createdAt: { [Op.gte]: since } } }),
    AutomationRunLog.count({ where: { createdAt: { [Op.gte]: since }, status: 'failed' } }),
  ]);

  const rules = AUTOMATION_RULES.map((meta) => {
    const db = byCode[meta.ruleCode] || {};
    return {
      ...meta,
      enabled: Boolean(db.enabled),
      cronExpr: db.cronExpr || meta.defaultCron || null,
      eventName: db.eventName || meta.eventName || null,
      configJson: { ...(meta.defaultConfig || {}), ...(db.configJson || {}) },
      lastRunAt: db.lastRunAt || null,
      lastStatus: db.lastStatus || null,
      lastSummary: db.lastSummary || '',
    };
  });

  ok(res, {
    rules,
    stats: {
      totalRules: rules.length,
      enabledCount: rules.filter((r) => r.enabled).length,
      runs24h,
      failed24h,
    },
  });
});

const updateRule = asyncHandler(async (req, res) => {
  const ruleCode = req.params.code;
  const meta = AUTOMATION_RULE_MAP[ruleCode];
  if (!meta) return fail(res, `未知自动化规则：${ruleCode}`, 1, 404);

  const b = req.body || {};
  if (meta.category === 'scheduled' && b.cronExpr !== undefined && b.cronExpr !== null) {
    const expr = String(b.cronExpr).trim();
    if (!expr || !cron.validate(expr)) {
      return fail(res, `Cron 表达式不合法：${expr}`, 1, 400);
    }
  }

  const [row] = await AutomationRule.findOrCreate({
    where: { ruleCode },
    defaults: {
      ruleCode,
      name: meta.name,
      category: meta.category,
      enabled: false,
      cronExpr: meta.defaultCron || null,
      eventName: meta.eventName || null,
      configJson: { ...(meta.defaultConfig || {}) },
    },
  });

  const nextCfg = {
    ...(meta.defaultConfig || {}),
    ...(row.configJson || {}),
    ...(b.configJson && typeof b.configJson === 'object' ? b.configJson : {}),
  };

  await row.update({
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : row.enabled,
    cronExpr:
      meta.category === 'scheduled' && b.cronExpr !== undefined
        ? String(b.cronExpr).trim()
        : row.cronExpr,
    configJson: nextCfg,
  });

  if (meta.category === 'scheduled') {
    await reloadSchedules();
  }

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'automation',
    action: 'update',
    method: 'PUT',
    targetId: ruleCode,
    summary: `更新自动化规则「${meta.name}」：enabled=${row.enabled}`,
    path: req.originalUrl,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
  });

  ok(res, {
    ruleCode,
    enabled: row.enabled,
    cronExpr: row.cronExpr,
    configJson: nextCfg,
  });
});

const runRuleNow = asyncHandler(async (req, res) => {
  const ruleCode = req.params.code;
  const dryRun = Boolean(req.body?.dryRun);
  const result = await executeRule(ruleCode, {
    triggerType: 'manual',
    dryRun,
    userId: req.user?.id || null,
  });
  ok(res, result);
});

const listLogs = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.ruleCode) where.ruleCode = String(req.query.ruleCode);
  if (req.query.status) where.status = String(req.query.status);
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

  const { rows, count } = await AutomationRunLog.findAndCountAll({
    where,
    order: [['createdAt', 'DESC']],
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  ok(res, { list: rows, total: count, page, pageSize });
});

const getChannels = asyncHandler(async (req, res) => {
  const cfg = await loadChannelsConfig();
  ok(res, {
    useImManager: cfg.useImManager,
    webhookEnabled: cfg.webhookEnabled,
    webhookType: cfg.webhookType,
    webhookUrlSet: cfg.webhookUrlSet,
    allowPrivateNetwork: cfg.allowPrivateNetwork,
    emailEnabled: cfg.emailEnabled,
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser,
    smtpPassSet: cfg.smtpPassSet,
    mailFrom: cfg.mailFrom,
    mailTo: cfg.mailTo,
  });
});

const saveChannels = asyncHandler(async (req, res) => {
  const b = req.body || {};
  const [row] = await AutomationRule.findOrCreate({
    where: { ruleCode: AUTOMATION_CHANNELS_CODE },
    defaults: {
      ruleCode: AUTOMATION_CHANNELS_CODE,
      name: '全局推送渠道配置',
      category: 'scheduled',
      enabled: true,
      configJson: { ...DEFAULT_CHANNELS_CONFIG },
    },
  });
  const current = { ...DEFAULT_CHANNELS_CONFIG, ...(row.configJson || {}) };

  const allowPrivate =
    b.allowPrivateNetwork !== undefined
      ? Boolean(b.allowPrivateNetwork)
      : current.allowPrivateNetwork;
  if (b.webhookUrl && String(b.webhookUrl).trim()) {
    try {
      await assertSafeUrl(String(b.webhookUrl).trim(), { allowPrivate });
    } catch (e) {
      return fail(res, `Webhook 地址校验失败：${e.message}`, 1, 400);
    }
  }

  const next = {
    ...current,
    useImManager: b.useImManager !== undefined ? Boolean(b.useImManager) : current.useImManager,
    webhookEnabled:
      b.webhookEnabled !== undefined ? Boolean(b.webhookEnabled) : current.webhookEnabled,
    webhookType: b.webhookType || current.webhookType || 'wecom',
    allowPrivateNetwork: allowPrivate,
    emailEnabled: b.emailEnabled !== undefined ? Boolean(b.emailEnabled) : current.emailEnabled,
    smtpHost: b.smtpHost !== undefined ? String(b.smtpHost || '').trim() : current.smtpHost,
    smtpPort: b.smtpPort !== undefined ? Number(b.smtpPort) || 465 : current.smtpPort,
    smtpSecure: b.smtpSecure !== undefined ? Boolean(b.smtpSecure) : current.smtpSecure,
    smtpUser: b.smtpUser !== undefined ? String(b.smtpUser || '').trim() : current.smtpUser,
    mailFrom: b.mailFrom !== undefined ? String(b.mailFrom || '').trim() : current.mailFrom,
    mailTo: b.mailTo !== undefined ? String(b.mailTo || '').trim() : current.mailTo,
  };
  if (b.webhookUrl && String(b.webhookUrl).trim()) {
    next.webhookUrlEnc = encryptSecret(String(b.webhookUrl).trim());
  }
  if (b.smtpPass && String(b.smtpPass).trim()) {
    next.smtpPassEnc = encryptSecret(String(b.smtpPass).trim());
  }

  await row.update({ configJson: next });
  ok(res, { saved: true });
});

const testChannels = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (b.webhookUrl && String(b.webhookUrl).trim()) {
    try {
      await assertSafeUrl(String(b.webhookUrl).trim(), {
        allowPrivate: Boolean(b.allowPrivateNetwork),
      });
    } catch (e) {
      return fail(res, `Webhook 地址校验失败：${e.message}`, 1, 400);
    }
  }
  const result = await testNotificationChannel(b);
  ok(res, result);
});

module.exports = {
  listRules,
  updateRule,
  runRuleNow,
  listLogs,
  getChannels,
  saveChannels,
  testChannels,
};
