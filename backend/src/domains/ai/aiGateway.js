'use strict';

// 标准 OpenAI 兼容多端点网关：模型池路由、SSRF 防护、密钥解密、预算熔断、并发信号量与调用计量
const axios = require('axios');
const { Op } = require('sequelize');
const { AiProvider, AiModuleConfig, AiUsageLog } = require('../../services/dataAccess');
const { decryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const { Semaphore } = require('../../utils/semaphore');
const { getCircuitBreaker } = require('../../core/circuitBreaker');
const { logger } = require('../../utils/logger');
const { GLOBAL_CONFIG_CODE, DEFAULT_GLOBAL_POLICY } = require('./aiConstants');

// 限制单机外发大模型并发，防止 1G 内存主机突发请求堆积
const aiCallSemaphore = new Semaphore(Number(process.env.AI_MAX_CONCURRENCY || 4));

function normalizeBaseUrl(raw) {
  const s = String(raw || '')
    .trim()
    .replace(/\/+$/, '');
  return s.endsWith('/chat/completions') ? s.slice(0, -'/chat/completions'.length) : s;
}

async function getGlobalPolicy() {
  const row = await AiModuleConfig.findOne({
    where: { moduleCode: GLOBAL_CONFIG_CODE },
    raw: true,
  });
  return { ...DEFAULT_GLOBAL_POLICY, ...((row && row.configJson) || {}) };
}

// 检查全局日/月 Token 与次数预算，以及模块日次数上限
async function assertWithinBudget(moduleCode, moduleCfg) {
  const policy = await getGlobalPolicy();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [dailyReqCount, dailyTokens, monthlyTokens, moduleDailyCount] = await Promise.all([
    AiUsageLog.count({
      where: { createdAt: { [Op.gte]: dayStart }, success: true, role: { [Op.ne]: 'test' } },
    }),
    AiUsageLog.sum('totalTokens', {
      where: { createdAt: { [Op.gte]: dayStart }, success: true, role: { [Op.ne]: 'test' } },
    }),
    AiUsageLog.sum('totalTokens', {
      where: { createdAt: { [Op.gte]: monthStart }, success: true, role: { [Op.ne]: 'test' } },
    }),
    moduleCfg && moduleCfg.dailyLimit > 0
      ? AiUsageLog.count({
          where: {
            moduleCode,
            createdAt: { [Op.gte]: dayStart },
            success: true,
            role: { [Op.ne]: 'test' },
          },
        })
      : Promise.resolve(0),
  ]);

  const dailyReq = Number(dailyReqCount) || 0;
  const dailyTok = Number(dailyTokens) || 0;
  const monthTok = Number(monthlyTokens) || 0;

  if (policy.dailyRequestLimit > 0 && dailyReq >= policy.dailyRequestLimit) {
    const err = new Error(
      `已触发全局日调用次数熔断（${dailyReq}/${policy.dailyRequestLimit}），本地引擎仍可正常使用`
    );
    err.code = 'AI_BUDGET_EXCEEDED';
    err.status = 429;
    throw err;
  }
  if (policy.dailyTokenLimit > 0 && dailyTok >= policy.dailyTokenLimit) {
    const err = new Error(`已触发全局日 Token 预算熔断（${dailyTok}/${policy.dailyTokenLimit}）`);
    err.code = 'AI_BUDGET_EXCEEDED';
    err.status = 429;
    throw err;
  }
  if (policy.monthlyTokenLimit > 0 && monthTok >= policy.monthlyTokenLimit) {
    const err = new Error(`已触发全局月 Token 预算熔断（${monthTok}/${policy.monthlyTokenLimit}）`);
    err.code = 'AI_BUDGET_EXCEEDED';
    err.status = 429;
    throw err;
  }
  if (moduleCfg && moduleCfg.dailyLimit > 0 && moduleDailyCount >= moduleCfg.dailyLimit) {
    const err = new Error(
      `模块 ${moduleCode} 今日调用已达上限（${moduleDailyCount}/${moduleCfg.dailyLimit}）`
    );
    err.code = 'AI_MODULE_LIMIT_EXCEEDED';
    err.status = 429;
    throw err;
  }
}

// 按模块绑定 → 全局默认文本/视觉槽位解析最终供应商与模型
async function resolveEndpoint({ moduleCfg, role = 'primary', needsVision = false }) {
  const providerId =
    role === 'secondary' ? moduleCfg?.secondaryProviderId : moduleCfg?.primaryProviderId;
  const customModel = role === 'secondary' ? moduleCfg?.secondaryModel : moduleCfg?.primaryModel;

  let provider = null;
  if (providerId) {
    provider = await AiProvider.findOne({ where: { id: providerId, enabled: true }, raw: true });
  }
  if (!provider) {
    const slotWhere = needsVision
      ? { enabled: true, isDefaultVision: true }
      : { enabled: true, isDefaultText: true };
    provider = await AiProvider.findOne({
      where: slotWhere,
      order: [['priority', 'ASC']],
      raw: true,
    });
  }
  if (!provider && needsVision) {
    provider = await AiProvider.findOne({
      where: { enabled: true, supportsVision: true },
      order: [['priority', 'ASC']],
      raw: true,
    });
  }
  if (!provider) {
    provider = await AiProvider.findOne({
      where: { enabled: true },
      order: [['priority', 'ASC']],
      raw: true,
    });
  }
  if (!provider) {
    const err = new Error('尚未配置已启用的 OpenAI 兼容模型端点，请先在系统设置中配置');
    err.code = 'AI_NO_PROVIDER';
    err.status = 400;
    throw err;
  }
  if (needsVision && !provider.supportsVision) {
    const err = new Error(
      `当前绑定端点「${provider.name}」不支持视觉识图，请切换支持 Vision 的模型端点`
    );
    err.code = 'AI_VISION_UNSUPPORTED';
    err.status = 400;
    throw err;
  }
  return {
    provider,
    model: String(customModel || provider.defaultModel || '').trim(),
  };
}

// 统一调用标准 OpenAI /v1/chat/completions
async function invokeOpenAiChat({
  provider,
  model,
  system,
  userContent,
  temperature = 0.2,
  maxTokens = 2048,
  jsonMode = true,
  moduleCode = 'system',
  role = 'primary',
  taskId = null,
  userId = null,
  skipLog = false,
}) {
  const baseUrl = normalizeBaseUrl(provider.baseUrl);
  const allowPrivate =
    Boolean(provider.allowPrivateNetwork) || process.env.AI_ALLOW_PRIVATE_BASE_URL === 'true';
  await assertSafeUrl(baseUrl, { allowPrivate });

  const apiKey = decryptSecret(provider.apiKey) || '';
  const url = `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const body = {
    model: model || provider.defaultModel,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: userContent },
    ],
    temperature,
    max_tokens: maxTokens,
  };
  if (jsonMode) body.response_format = { type: 'json_object' };

  const breaker = getCircuitBreaker(`ai:${provider.id || baseUrl}`, {
    failureThreshold: Number(process.env.AI_CB_FAILURE_THRESHOLD) || 5,
    resetTimeoutMs: Number(process.env.AI_CB_RESET_MS) || 30000,
  });
  const startedAt = Date.now();
  try {
    const resp = await breaker.execute(() =>
      aiCallSemaphore.run(() =>
        axios.post(url, body, {
          headers,
          timeout: Math.max(5000, Number(provider.timeoutMs) || 45000),
        })
      )
    );
    const latencyMs = Date.now() - startedAt;
    const data = resp.data || {};
    const choice = Array.isArray(data.choices) ? data.choices[0] : null;
    const content = choice?.message?.content || '';
    const usage = data.usage || {};
    const promptTokens = Number(usage.prompt_tokens) || 0;
    const completionTokens = Number(usage.completion_tokens) || 0;
    const totalTokens = Number(usage.total_tokens) || promptTokens + completionTokens;

    if (!skipLog) {
      await AiUsageLog.create({
        taskId,
        moduleCode,
        providerId: provider.id || null,
        model: data.model || body.model,
        role,
        promptTokens,
        completionTokens,
        totalTokens,
        latencyMs,
        success: true,
        userId,
      }).catch((e) => logger.warn('[AI] 记录调用台账失败', { message: e.message }));
    }

    return {
      content: typeof content === 'string' ? content : JSON.stringify(content),
      model: data.model || body.model,
      providerId: provider.id || null,
      providerName: provider.name || '',
      usage: { promptTokens, completionTokens, totalTokens },
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - startedAt;
    const status = err.response?.status;
    const remoteMsg = err.response?.data?.error?.message || err.message || 'OpenAI 接口调用失败';
    // 部分兼容网关不支持 response_format=json_object 时自动回退重试一次
    if (jsonMode && status === 400 && /response_format|json_object/i.test(String(remoteMsg))) {
      return invokeOpenAiChat({
        provider,
        model,
        system,
        userContent,
        temperature,
        maxTokens,
        jsonMode: false,
        moduleCode,
        role,
        taskId,
        userId,
        skipLog,
      });
    }
    if (!skipLog) {
      await AiUsageLog.create({
        taskId,
        moduleCode,
        providerId: provider.id || null,
        model: body.model,
        role,
        latencyMs,
        success: false,
        errorCode: String(status || err.code || 'UPSTREAM_ERROR').slice(0, 80),
        userId,
      }).catch(() => {});
    }
    if (err && err.code === 'CIRCUIT_OPEN') {
      if (!skipLog) {
        await AiUsageLog.create({
          taskId,
          moduleCode,
          providerId: provider.id || null,
          model: body.model,
          role,
          latencyMs,
          success: false,
          errorCode: 'CIRCUIT_OPEN',
          userId,
        }).catch(() => {});
      }
      err.status = 503;
      throw err;
    }
    const wrapped = new Error(`AI 端点「${provider.name || baseUrl}」调用失败：${remoteMsg}`);
    wrapped.code = err.code || 'AI_UPSTREAM_ERROR';
    wrapped.status = status && status >= 400 && status < 500 ? 502 : 502;
    throw wrapped;
  }
}

// 解析模型输出的 JSON（自动清理 ```json 包裹）
function parseJsonResponse(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('模型未返回合法 JSON 结构');
  }
}

// 连通性测试（支持用未落库参数直测）
async function testProviderConnection({
  baseUrl,
  apiKey,
  defaultModel,
  allowPrivateNetwork,
  timeoutMs,
}) {
  const res = await invokeOpenAiChat({
    provider: {
      name: 'connectivity-test',
      baseUrl,
      apiKey,
      defaultModel,
      allowPrivateNetwork: Boolean(allowPrivateNetwork),
      timeoutMs: timeoutMs || 20000,
    },
    model: defaultModel,
    system: '你是货代系统连通性测试助手，请返回 JSON: {"ok":true,"reply":"连接成功"}',
    userContent: '连通性测试',
    temperature: 0,
    maxTokens: 64,
    jsonMode: false,
    moduleCode: 'system',
    role: 'test',
  });
  return {
    ok: true,
    model: res.model,
    latencyMs: res.latencyMs,
    reply: res.content.slice(0, 120),
    usage: res.usage,
  };
}

module.exports = {
  normalizeBaseUrl,
  getGlobalPolicy,
  assertWithinBudget,
  resolveEndpoint,
  invokeOpenAiChat,
  parseJsonResponse,
  testProviderConnection,
};
