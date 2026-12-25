'use strict';

/**
 * 统一协同平台管理器（企业微信+微信插件 / 钉钉 / 飞书 / 微信服务号）
 * - 密钥全量经 src/utils/crypto.js AES-256-GCM 加密入库
 * - 5 分钟一次性 bind token（TtlCache）将内部账号与外部 IM 账号一对一绑定，严禁陌生人自动创号
 * - 回调强验签 + 5 分钟防重放 + AlertDispatchLog 幂等去重 + 大额放单强制 TOTP 跳 /m/approvals 复核
 * - 订阅 eventBus 安全事件自动推送管理员
 */
const crypto = require('crypto');
const config = require('../../config');
const {
  ImChannelConfig,
  UserImBinding,
  AlertDispatchLog,
  User,
  Order,
  ReleaseRecord,
  FinanceRecord,
} = require('../../models');
const { withTransaction } = require('../../services/transaction');
const { scopedWhere, resolveDataScope } = require('../../middleware/dataScope');
const { hasPermission } = require('../../services/permissionService');
const { createReleaseService } = require('../../domains/order/releaseService');
const { encryptSecret, decryptSecret } = require('../../utils/crypto');
const { TtlCache } = require('../../core/ttlCache');
const { logger } = require('../../utils/logger');
const events = require('../../services/eventBus');
const clusterSync = require('../../services/clusterSync');
const { WecomProvider } = require('./wecomProvider');
const { DingtalkProvider } = require('./dingtalkProvider');
const { FeishuProvider } = require('./feishuProvider');
const { WechatMpProvider } = require('./wechatMpProvider');

const PLATFORMS = ['wecom', 'dingtalk', 'feishu', 'wechat_mp'];
const PROVIDERS = {
  wecom: new WecomProvider(),
  dingtalk: new DingtalkProvider(),
  feishu: new FeishuProvider(),
  wechat_mp: new WechatMpProvider(),
};

const bindTokenCache = new TtlCache({ defaultTtlMs: 5 * 60 * 1000, maxEntries: 500 });
const oauthStateCache = new TtlCache({ defaultTtlMs: 5 * 60 * 1000, maxEntries: 500 });

const releaseService = createReleaseService({
  Order,
  ReleaseRecord,
  FinanceRecord,
  withTransaction,
  scopedWhere,
});

function getProvider(platform) {
  const p = PROVIDERS[platform];
  if (!p) throw Object.assign(new Error(`不支持的协同平台: ${platform}`), { status: 400 });
  return p;
}

function hydrateChannel(row) {
  if (!row) return null;
  let secrets = {};
  if (row.encryptedSecrets) {
    const plain = decryptSecret(row.encryptedSecrets);
    if (plain) {
      try {
        secrets = JSON.parse(plain);
      } catch {
        secrets = {};
      }
    }
  }
  const webhookUrl = row.webhookUrlEnc ? decryptSecret(row.webhookUrlEnc) || '' : '';
  return {
    id: row.id,
    platform: row.platform,
    enabled: !!row.enabled,
    corpId: row.corpId || '',
    appId: row.appId || '',
    agentId: row.agentId || '',
    reportCron: row.reportCron || '0 9 * * 1',
    largeApprovalThresholdUsd: Number(row.largeApprovalThresholdUsd || 5000),
    extraConfig: row.extraConfig || {},
    secrets,
    webhookUrl,
  };
}

function sanitizeChannel(row) {
  const h = hydrateChannel(row);
  if (!h) return null;
  return {
    id: h.id,
    platform: h.platform,
    enabled: h.enabled,
    corpId: h.corpId,
    appId: h.appId,
    agentId: h.agentId,
    reportCron: h.reportCron,
    largeApprovalThresholdUsd: h.largeApprovalThresholdUsd,
    extraConfig: h.extraConfig,
    secretsConfigured: {
      appSecret: !!h.secrets.appSecret,
      callbackToken: !!h.secrets.callbackToken,
      encodingAesKey: !!h.secrets.encodingAesKey,
      webhookSecret: !!h.secrets.webhookSecret,
    },
    webhookConfigured: !!h.webhookUrl,
  };
}

const IM_TEMP_TTL_MS = 5 * 60 * 1000;

function createBindToken(userId, platform) {
  const token = crypto.randomBytes(18).toString('hex');
  const entry = { userId, platform, createdAt: Date.now() };
  bindTokenCache.set(token, entry, IM_TEMP_TTL_MS);
  clusterSync.publish('im.bind.set', { token, entry }).catch(() => {});
  return { bindToken: token, expiresIn: 300 };
}

function consumeBindToken(token, platform) {
  if (!token) return null;
  const entry = bindTokenCache.get(token);
  if (!entry || (platform && entry.platform !== platform)) return null;
  bindTokenCache.delete(token);
  clusterSync.publish('im.bind.del', { token }).catch(() => {});
  return entry;
}

function createOauthState(platform, bindToken = null) {
  const state = crypto.randomBytes(16).toString('hex');
  const entry = { platform, bindToken, createdAt: Date.now() };
  oauthStateCache.set(state, entry, IM_TEMP_TTL_MS);
  clusterSync.publish('im.oauth.set', { state, entry }).catch(() => {});
  return state;
}

function consumeOauthState(state, platform) {
  if (!state) return null;
  const entry = oauthStateCache.get(state);
  if (!entry || entry.platform !== platform) return null;
  oauthStateCache.delete(state);
  clusterSync.publish('im.oauth.del', { state }).catch(() => {});
  return entry;
}

clusterSync.subscribe('im.bind.set', (payload) => {
  if (!payload?.token || !payload?.entry) return;
  const remaining = IM_TEMP_TTL_MS - (Date.now() - (payload.entry.createdAt || Date.now()));
  if (remaining > 0) bindTokenCache.set(payload.token, payload.entry, remaining);
});
clusterSync.subscribe('im.bind.del', (payload) => {
  if (payload?.token) bindTokenCache.delete(payload.token);
});
clusterSync.subscribe('im.oauth.set', (payload) => {
  if (!payload?.state || !payload?.entry) return;
  const remaining = IM_TEMP_TTL_MS - (Date.now() - (payload.entry.createdAt || Date.now()));
  if (remaining > 0) oauthStateCache.set(payload.state, payload.entry, remaining);
});
clusterSync.subscribe('im.oauth.del', (payload) => {
  if (payload?.state) oauthStateCache.delete(payload.state);
});

async function listChannels() {
  const rows = await ImChannelConfig.findAll({ order: [['id', 'ASC']] });
  const map = new Map(rows.map((r) => [r.platform, sanitizeChannel(r)]));
  return PLATFORMS.map(
    (p) =>
      map.get(p) || {
        platform: p,
        enabled: false,
        corpId: '',
        appId: '',
        agentId: '',
        reportCron: '0 9 * * 1',
        largeApprovalThresholdUsd: 5000,
        extraConfig: {},
        secretsConfigured: {
          appSecret: false,
          callbackToken: false,
          encodingAesKey: false,
          webhookSecret: false,
        },
        webhookConfigured: false,
      }
  );
}

async function saveChannel(platform, input = {}) {
  getProvider(platform);
  const existing = await ImChannelConfig.findOne({ where: { platform } });
  const currentSecrets = existing ? hydrateChannel(existing).secrets : {};
  const nextSecrets = { ...currentSecrets };
  if (input.secrets && typeof input.secrets === 'object') {
    for (const k of ['appSecret', 'callbackToken', 'encodingAesKey', 'webhookSecret']) {
      if (typeof input.secrets[k] === 'string' && input.secrets[k].trim()) {
        nextSecrets[k] = input.secrets[k].trim();
      }
    }
  }
  const encryptedSecrets = Object.keys(nextSecrets).length
    ? encryptSecret(JSON.stringify(nextSecrets))
    : null;

  let webhookUrlEnc = existing ? existing.webhookUrlEnc : null;
  if (typeof input.webhookUrl === 'string' && input.webhookUrl.trim()) {
    const { assertSafeUrl } = require('../../utils/ssrf');
    await assertSafeUrl(input.webhookUrl.trim());
    webhookUrlEnc = encryptSecret(input.webhookUrl.trim());
  } else if (input.clearWebhook) {
    webhookUrlEnc = null;
  }

  const payload = {
    platform,
    enabled: input.enabled !== undefined ? !!input.enabled : existing ? existing.enabled : false,
    corpId: input.corpId !== undefined ? String(input.corpId || '').trim() : existing?.corpId,
    appId: input.appId !== undefined ? String(input.appId || '').trim() : existing?.appId,
    agentId: input.agentId !== undefined ? String(input.agentId || '').trim() : existing?.agentId,
    reportCron:
      input.reportCron !== undefined
        ? String(input.reportCron || '').trim()
        : existing?.reportCron || '0 9 * * 1',
    largeApprovalThresholdUsd:
      input.largeApprovalThresholdUsd !== undefined
        ? Math.max(Number(input.largeApprovalThresholdUsd) || 0, 0)
        : existing?.largeApprovalThresholdUsd || 5000,
    extraConfig:
      input.extraConfig !== undefined ? input.extraConfig : existing?.extraConfig || null,
    encryptedSecrets,
    webhookUrlEnc,
  };

  const row = existing ? await existing.update(payload) : await ImChannelConfig.create(payload);
  return sanitizeChannel(row);
}

async function getEnabledHydratedChannels() {
  const rows = await ImChannelConfig.findAll({ where: { enabled: true } });
  return rows.map(hydrateChannel).filter(Boolean);
}

async function broadcastMarkdownAlert({ title, lines, category = 'alert' }) {
  const channels = await getEnabledHydratedChannels();
  const results = [];
  for (const ch of channels) {
    try {
      const provider = getProvider(ch.platform);
      const bindings = await UserImBinding.findAll({ where: { platform: ch.platform } });
      const targets = bindings.map((b) => b.externalUserId).filter(Boolean);
      const r = await provider.sendMarkdownMessage(ch, targets, title, lines);
      results.push({ platform: ch.platform, ok: !!r.ok, category });
    } catch (e) {
      logger.warn(`[IM] 推送 ${ch.platform} 失败: ${e.message}`);
      results.push({ platform: ch.platform, ok: false, error: e.message });
    }
  }
  return results;
}

async function dispatchApprovalCard({ record, order, assessment }) {
  if (!record || record.approvalStatus !== 'pending') return { skipped: true };
  const channels = await getEnabledHydratedChannels();
  if (!channels.length) return { skipped: true };

  const baseUrl = (config.publicBaseUrl || '').replace(/\/+$/, '');
  const card = {
    recordId: record.id,
    orderId: order?.id || record.orderId,
    orderNo: order?.orderNo || `#${record.orderId}`,
    releaseType: record.releaseType,
    operatorName: record.operatorName,
    receivableBalance: Number(record.receivableBalance ?? assessment?.receivableBalance ?? 0),
    detailUrl: baseUrl ? `${baseUrl}/m/approvals?recordId=${record.id}` : '/m/approvals',
  };

  const results = [];
  for (const ch of channels) {
    try {
      const provider = getProvider(ch.platform);
      const bindings = await UserImBinding.findAll({ where: { platform: ch.platform } });
      const targets = bindings.map((b) => b.externalUserId).filter(Boolean);
      const r = await provider.sendApprovalCard(ch, targets, card);
      results.push({ platform: ch.platform, ok: !!r.ok });
    } catch (e) {
      logger.warn(`[IM] 发送放单审批卡(${ch.platform})失败: ${e.message}`);
      results.push({ platform: ch.platform, ok: false, error: e.message });
    }
  }
  return { skipped: false, results };
}

/**
 * 回调幂等 + 审批逻辑（可注入 deps 便于无 DB 单元测试）
 */
async function handleInteractiveCallback(platform, req, deps = {}) {
  const provider = deps.provider || getProvider(platform);
  const channel =
    deps.channel || hydrateChannel(await ImChannelConfig.findOne({ where: { platform } }));
  if (!channel || !channel.enabled) {
    return { status: 404, body: { code: 404, message: '协同平台未启用' } };
  }

  const verified = provider.verifyCallback(channel, req);
  if (!verified || !verified.ok) {
    return { status: 403, body: { code: 403, message: verified?.reason || '签名校验失败' } };
  }
  if (verified.challenge) return { status: 200, body: { challenge: verified.challenge } };
  if (verified.echostr && req.method === 'GET') return { status: 200, rawText: verified.echostr };

  const ev = provider.parseCallbackEvent(channel, req);
  if (!ev || ev.type !== 'approval_action' || !ev.recordId) {
    return { status: 200, body: { code: 0, message: '事件已忽略' } };
  }

  const dedupKey = `im_cb:${platform}:${ev.eventId}`;
  const findOrCreateLog =
    deps.findOrCreateLog ||
    (async (key) => {
      const [, created] = await AlertDispatchLog.findOrCreate({
        where: { dedupKey: key },
        defaults: {
          dedupKey: key,
          category: 'im_callback',
          targetId: String(ev.recordId),
          channel: platform,
          payloadSummary: `action=${ev.approve ? 'approve' : 'reject'} ext=${ev.externalUserId}`,
          sentAt: new Date(),
        },
      });
      return created;
    });

  const isFirst = await findOrCreateLog(dedupKey);
  if (!isFirst) {
    return { status: 200, body: { code: 0, message: '重复回调已忽略' } };
  }

  const findBinding =
    deps.findBinding ||
    (async (plat, extId) =>
      UserImBinding.findOne({
        where: { platform: plat, externalUserId: extId },
        include: [
          { model: User, as: 'user', attributes: ['id', 'username', 'name', 'role', 'status'] },
        ],
      }));
  const binding = await findBinding(platform, ev.externalUserId);
  if (!binding || !binding.user || binding.user.status !== 'active') {
    return { status: 403, body: { code: 403, message: '该外部账号未绑定有效内部员工' } };
  }

  const checkPermission =
    deps.checkPermission ||
    (deps.decide ? async () => true : (userId, mod, act) => hasPermission(userId, mod, act));
  if (!(await checkPermission(binding.user.id, 'release', 'approve'))) {
    return { status: 403, body: { code: 403, message: '该绑定员工无放单审批权限' } };
  }

  const findRecord = deps.findRecord || ((id) => ReleaseRecord.findByPk(id));
  const record = await findRecord(ev.recordId);
  if (!record) return { status: 404, body: { code: 404, message: '放单记录不存在' } };

  const threshold = Number(channel.largeApprovalThresholdUsd || 5000);
  const rawBalance = record.receivableBalance;
  const requiresTotpByBalance =
    rawBalance == null || Number.isNaN(Number(rawBalance)) || Number(rawBalance) >= threshold;
  if (ev.approve && requiresTotpByBalance) {
    return {
      status: 200,
      body: {
        code: 0,
        requireTotp: true,
        message: `大额或多币种放单（应收余额未折算或 >= ${threshold}）请打开移动审批台完成 TOTP 复核`,
        redirectUrl: `/m/approvals?recordId=${record.id}`,
      },
    };
  }

  const resolveScopeFn =
    deps.resolveDataScope ||
    (deps.decide ? async () => ({ scope: 'self', groupIds: [] }) : resolveDataScope);
  const realScope = await resolveScopeFn(binding.user.id);
  const decideFn = deps.decide || releaseService.decide;
  const fakeReq = { user: binding.user, dataScope: realScope, networkZone: 'public' };
  const updated = await decideFn(fakeReq, ev.recordId, {
    approve: !!ev.approve,
    remark: ev.remark || `${platform} 快捷审批`,
  });
  return { status: 200, body: { code: 0, message: '审批处理成功', data: { id: updated.id } } };
}

// 订阅系统安全告警事件并异步推送到已启用协同平台
let subscribed = false;
function initSecurityEventAlerts() {
  if (subscribed) return;
  subscribed = true;
  const securityEvents = [
    ['security.password_spray_blocked', '密码喷洒封禁告警'],
    ['security.refresh_reuse_detected', '刷新令牌重放盗用告警'],
    ['security.new_ip_login', '异地新网段登录提醒'],
    ['security.bank_account_changed', '公司银行账号变更告警'],
    ['security.alert_test', '预警通道测试'],
  ];
  for (const [evName, label] of securityEvents) {
    events.onAsync(evName, async (env) => {
      const p = env.payload || {};
      const lines = Object.entries(p)
        .slice(0, 6)
        .map(([k, v]) => `• ${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`);
      await broadcastMarkdownAlert({
        title: `【安全告警】${label}`,
        lines,
        category: evName,
      });
    });
  }
}

initSecurityEventAlerts();

module.exports = {
  PLATFORMS,
  getProvider,
  hydrateChannel,
  sanitizeChannel,
  listChannels,
  saveChannel,
  createBindToken,
  consumeBindToken,
  createOauthState,
  consumeOauthState,
  broadcastMarkdownAlert,
  dispatchApprovalCard,
  handleInteractiveCallback,
};
