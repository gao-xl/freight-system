'use strict';

// AI 管理端控制器：多端点模型池、9 大模块独立开关、全局预算策略、效能看板与别名字典
const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  AiProvider,
  AiModuleConfig,
  AiTask,
  AiUsageLog,
  AiAliasMapping,
} = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { encryptSecret, decryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const {
  AI_MODULES,
  AI_MODULE_MAP,
  GLOBAL_CONFIG_CODE,
  DEFAULT_GLOBAL_POLICY,
} = require('./aiConstants');
const { testProviderConnection, getGlobalPolicy } = require('./aiGateway');
const { upsertAlias } = require('./aiAliasService');

function sanitizeProvider(row) {
  const plainKey = decryptSecret(row.apiKey) || '';
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    defaultModel: row.defaultModel,
    supportsVision: Boolean(row.supportsVision),
    allowPrivateNetwork: Boolean(row.allowPrivateNetwork),
    isDefaultText: Boolean(row.isDefaultText),
    isDefaultVision: Boolean(row.isDefaultVision),
    timeoutMs: row.timeoutMs,
    enabled: Boolean(row.enabled),
    priority: row.priority,
    apiKeySet: Boolean(plainKey),
    apiKeyTail: plainKey.length > 4 ? plainKey.slice(-4) : '',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const listProviders = asyncHandler(async (req, res) => {
  const rows = await AiProvider.findAll({
    order: [
      ['priority', 'ASC'],
      ['id', 'ASC'],
    ],
    raw: true,
  });
  ok(res, rows.map(sanitizeProvider));
});

const createProvider = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.baseUrl || !b.defaultModel) {
    return fail(res, '请填写端点名称、Base URL 与默认模型名', 1, 400);
  }
  try {
    await assertSafeUrl(b.baseUrl, { allowPrivate: Boolean(b.allowPrivateNetwork) });
  } catch (e) {
    return fail(res, `Base URL 校验失败：${e.message}`, 1, 400);
  }
  if (b.isDefaultText) await AiProvider.update({ isDefaultText: false }, { where: {} });
  if (b.isDefaultVision) await AiProvider.update({ isDefaultVision: false }, { where: {} });

  const created = await AiProvider.create({
    name: String(b.name).trim(),
    baseUrl: String(b.baseUrl).trim(),
    apiKey: b.apiKey ? encryptSecret(String(b.apiKey).trim()) : null,
    defaultModel: String(b.defaultModel).trim(),
    supportsVision: Boolean(b.supportsVision),
    allowPrivateNetwork: Boolean(b.allowPrivateNetwork),
    isDefaultText: Boolean(b.isDefaultText),
    isDefaultVision: Boolean(b.isDefaultVision),
    timeoutMs: Math.min(180000, Math.max(5000, Number(b.timeoutMs) || 45000)),
    enabled: b.enabled !== false,
    priority: Number(b.priority) || 100,
  });
  ok(res, sanitizeProvider(created.toJSON()));
});

const updateProvider = asyncHandler(async (req, res) => {
  const row = await AiProvider.findByPk(req.params.id);
  if (!row) return fail(res, '模型端点不存在', 1, 404);
  const b = req.body || {};
  const nextUrl = b.baseUrl !== undefined ? String(b.baseUrl).trim() : row.baseUrl;
  const allowPrivate =
    b.allowPrivateNetwork !== undefined ? Boolean(b.allowPrivateNetwork) : row.allowPrivateNetwork;
  try {
    await assertSafeUrl(nextUrl, { allowPrivate });
  } catch (e) {
    return fail(res, `Base URL 校验失败：${e.message}`, 1, 400);
  }
  if (b.isDefaultText) await AiProvider.update({ isDefaultText: false }, { where: {} });
  if (b.isDefaultVision) await AiProvider.update({ isDefaultVision: false }, { where: {} });

  const patch = {
    name: b.name !== undefined ? String(b.name).trim() : row.name,
    baseUrl: nextUrl,
    defaultModel: b.defaultModel !== undefined ? String(b.defaultModel).trim() : row.defaultModel,
    supportsVision: b.supportsVision !== undefined ? Boolean(b.supportsVision) : row.supportsVision,
    allowPrivateNetwork: allowPrivate,
    isDefaultText: b.isDefaultText !== undefined ? Boolean(b.isDefaultText) : row.isDefaultText,
    isDefaultVision:
      b.isDefaultVision !== undefined ? Boolean(b.isDefaultVision) : row.isDefaultVision,
    timeoutMs:
      b.timeoutMs !== undefined
        ? Math.min(180000, Math.max(5000, Number(b.timeoutMs) || 45000))
        : row.timeoutMs,
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : row.enabled,
    priority: b.priority !== undefined ? Number(b.priority) || 100 : row.priority,
  };
  if (b.apiKey && String(b.apiKey).trim()) {
    patch.apiKey = encryptSecret(String(b.apiKey).trim());
  }
  await row.update(patch);
  ok(res, sanitizeProvider(row.toJSON()));
});

const deleteProvider = asyncHandler(async (req, res) => {
  const row = await AiProvider.findByPk(req.params.id);
  if (!row) return fail(res, '模型端点不存在', 1, 404);
  await AiModuleConfig.update(
    { primaryProviderId: null },
    { where: { primaryProviderId: row.id } }
  );
  await AiModuleConfig.update(
    { secondaryProviderId: null },
    { where: { secondaryProviderId: row.id } }
  );
  await row.destroy();
  ok(res, { deleted: true });
});

const testProvider = asyncHandler(async (req, res) => {
  const b = req.body || {};
  let baseUrl = b.baseUrl;
  let apiKey = b.apiKey ? encryptSecret(String(b.apiKey).trim()) : '';
  let defaultModel = b.defaultModel;
  let allowPrivateNetwork = Boolean(b.allowPrivateNetwork);

  if (b.providerId) {
    const row = await AiProvider.findByPk(b.providerId, { raw: true });
    if (!row) return fail(res, '模型端点不存在', 1, 404);
    baseUrl = baseUrl || row.baseUrl;
    apiKey = apiKey || row.apiKey;
    defaultModel = defaultModel || row.defaultModel;
    allowPrivateNetwork =
      b.allowPrivateNetwork !== undefined
        ? Boolean(b.allowPrivateNetwork)
        : row.allowPrivateNetwork;
  }
  if (!baseUrl || !defaultModel) return fail(res, '缺少 Base URL 或模型名', 1, 400);
  try {
    const result = await testProviderConnection({
      baseUrl,
      apiKey,
      defaultModel,
      allowPrivateNetwork,
      timeoutMs: b.timeoutMs,
    });
    ok(res, result);
  } catch (e) {
    fail(res, e.message || '连通性测试失败', 1, 502);
  }
});

// 读取 9 大模块开关 + 全局预算策略
const listModules = asyncHandler(async (req, res) => {
  const rows = await AiModuleConfig.findAll({ raw: true });
  const byCode = Object.fromEntries(rows.map((r) => [r.moduleCode, r]));
  const globalPolicy = await getGlobalPolicy();

  const modules = AI_MODULES.map((meta) => {
    const cfg = byCode[meta.code] || {};
    const extra = { ...(cfg.configJson || {}) };
    if (meta.code === 'inbound_webhook' && extra.webhookSecret) {
      const plain = decryptSecret(extra.webhookSecret) || '';
      extra.webhookSecretSet = Boolean(plain);
      extra.webhookSecretTail = plain.length > 4 ? plain.slice(-4) : '';
      delete extra.webhookSecret;
    }
    return {
      ...meta,
      enabled: Boolean(cfg.enabled),
      primaryProviderId: cfg.primaryProviderId || null,
      primaryModel: cfg.primaryModel || '',
      dualVerifyEnabled: Boolean(cfg.dualVerifyEnabled),
      secondaryProviderId: cfg.secondaryProviderId || null,
      secondaryModel: cfg.secondaryModel || '',
      customPrompt: cfg.customPrompt || '',
      dailyLimit: cfg.dailyLimit ?? meta.defaultDailyLimit,
      configJson: extra,
    };
  });
  ok(res, { modules, globalPolicy });
});

const updateModule = asyncHandler(async (req, res) => {
  const code = req.params.code;
  const b = req.body || {};

  if (code === GLOBAL_CONFIG_CODE) {
    const nextPolicy = {
      ...DEFAULT_GLOBAL_POLICY,
      ...(await getGlobalPolicy()),
      ...(b.configJson || b),
    };
    const [row] = await AiModuleConfig.findOrCreate({
      where: { moduleCode: GLOBAL_CONFIG_CODE },
      defaults: { moduleCode: GLOBAL_CONFIG_CODE, enabled: true, configJson: nextPolicy },
    });
    await row.update({ configJson: nextPolicy });
    return ok(res, { moduleCode: GLOBAL_CONFIG_CODE, globalPolicy: nextPolicy });
  }

  if (!AI_MODULE_MAP[code]) return fail(res, `未知 AI 模块：${code}`, 1, 400);
  const [row] = await AiModuleConfig.findOrCreate({
    where: { moduleCode: code },
    defaults: { moduleCode: code, enabled: false },
  });

  const nextExtra = { ...(row.configJson || {}), ...(b.configJson || {}) };
  let generatedWebhookSecret = null;
  if (code === 'inbound_webhook') {
    if (b.rotateWebhookSecret) {
      generatedWebhookSecret = `whsec_${crypto.randomBytes(24).toString('hex')}`;
      nextExtra.webhookSecret = encryptSecret(generatedWebhookSecret);
    } else if (b.webhookSecret && String(b.webhookSecret).trim()) {
      nextExtra.webhookSecret = encryptSecret(String(b.webhookSecret).trim());
    }
  }

  await row.update({
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : row.enabled,
    primaryProviderId:
      b.primaryProviderId !== undefined ? b.primaryProviderId || null : row.primaryProviderId,
    primaryModel:
      b.primaryModel !== undefined ? String(b.primaryModel || '').trim() || null : row.primaryModel,
    dualVerifyEnabled:
      b.dualVerifyEnabled !== undefined ? Boolean(b.dualVerifyEnabled) : row.dualVerifyEnabled,
    secondaryProviderId:
      b.secondaryProviderId !== undefined ? b.secondaryProviderId || null : row.secondaryProviderId,
    secondaryModel:
      b.secondaryModel !== undefined
        ? String(b.secondaryModel || '').trim() || null
        : row.secondaryModel,
    customPrompt:
      b.customPrompt !== undefined ? String(b.customPrompt || '').slice(0, 4000) : row.customPrompt,
    dailyLimit:
      b.dailyLimit !== undefined
        ? b.dailyLimit === null
          ? null
          : Math.max(0, Number(b.dailyLimit) || 0)
        : row.dailyLimit,
    configJson: nextExtra,
  });

  ok(res, {
    moduleCode: code,
    enabled: row.enabled,
    dualVerifyEnabled: row.dualVerifyEnabled,
    generatedWebhookSecret,
  });
});

// 效能、预算与省 Token 审计看板
const getAnalytics = asyncHandler(async (req, res) => {
  const policy = await getGlobalPolicy();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [dailyLogs, monthTokens, totalTasks, localTasks, dualTasks, conflictTasks, confirmedTasks] =
    await Promise.all([
      AiUsageLog.findAll({
        where: { createdAt: { [Op.gte]: dayStart }, role: { [Op.ne]: 'test' } },
        attributes: ['totalTokens', 'success', 'latencyMs'],
        raw: true,
      }),
      AiUsageLog.sum('totalTokens', {
        where: { createdAt: { [Op.gte]: monthStart }, success: true, role: { [Op.ne]: 'test' } },
      }),
      AiTask.count(),
      AiTask.count({ where: { resolutionMode: { [Op.in]: ['local_rule', 'cache_hit'] } } }),
      AiTask.count({ where: { resolutionMode: 'dual_ai' } }),
      AiTask.findAll({
        where: { resolutionMode: 'dual_ai', conflicts: { [Op.ne]: null } },
        attributes: ['conflicts'],
        raw: true,
      }),
      AiTask.findAll({
        where: { status: 'confirmed' },
        attributes: ['modifiedFields'],
        limit: 500,
        order: [['confirmedAt', 'DESC']],
        raw: true,
      }),
    ]);

  const dailyTokens = dailyLogs.reduce((s, r) => s + (Number(r.totalTokens) || 0), 0);
  const conflictCount = conflictTasks.filter(
    (t) => Array.isArray(t.conflicts) && t.conflicts.length > 0
  ).length;
  const fieldCounter = {};
  for (const t of confirmedTasks) {
    for (const m of Array.isArray(t.modifiedFields) ? t.modifiedFields : []) {
      if (m && m.field) fieldCounter[m.field] = (fieldCounter[m.field] || 0) + 1;
    }
  }
  const topModifiedFields = Object.entries(fieldCounter)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([field, count]) => ({ field, count }));

  ok(res, {
    budget: {
      dailyRequests: dailyLogs.length,
      dailyRequestLimit: policy.dailyRequestLimit,
      dailyTokens,
      dailyTokenLimit: policy.dailyTokenLimit,
      monthlyTokens: Number(monthTokens) || 0,
      monthlyTokenLimit: policy.monthlyTokenLimit,
    },
    efficiency: {
      totalTasks,
      confirmedCount: confirmedTasks.length,
      localZeroTokenCount: localTasks,
      localZeroTokenRate: totalTasks ? Number(((localTasks / totalTasks) * 100).toFixed(1)) : 0,
      dualVerifyCount: dualTasks,
      dualConflictRate: dualTasks ? Number(((conflictCount / dualTasks) * 100).toFixed(1)) : 0,
      estimatedHoursSaved: Number(
        ((confirmedTasks.length * (policy.estimatedMinutesSavedPerTask || 6)) / 60).toFixed(1)
      ),
    },
    topModifiedFields,
  });
});

// 别名字典管理
const listAliases = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.scope) where.scope = req.query.scope;
  const rows = await AiAliasMapping.findAll({
    where,
    order: [
      ['hitCount', 'DESC'],
      ['updatedAt', 'DESC'],
    ],
    limit: 200,
    raw: true,
  });
  ok(res, rows);
});

const saveAlias = asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.scope || !b.aliasRaw) return fail(res, '缺少别名作用域或原文', 1, 400);
  const saved = await upsertAlias({
    scope: b.scope,
    aliasRaw: b.aliasRaw,
    targetId: b.targetId || null,
    targetCode: b.targetCode || null,
    targetLabel: b.targetLabel || null,
    userId: req.user?.id || null,
  });
  ok(res, saved);
});

const deleteAlias = asyncHandler(async (req, res) => {
  const row = await AiAliasMapping.findByPk(req.params.id);
  if (!row) return fail(res, '别名映射不存在', 1, 404);
  await row.destroy();
  ok(res, { deleted: true });
});

module.exports = {
  listProviders,
  createProvider,
  updateProvider,
  deleteProvider,
  testProvider,
  listModules,
  updateModule,
  getAnalytics,
  listAliases,
  saveAlias,
  deleteAlias,
};
