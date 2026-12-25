'use strict';

const crypto = require('crypto');
const { BaseImProvider } = require('./baseProvider');

/**
 * 飞书自建应用适配器（支持 Challenge 校验、SHA-256 签名验签与 5 分钟防重放窗口）
 */
class FeishuProvider extends BaseImProvider {
  constructor() {
    super('feishu');
    this.tokenCache = null;
  }

  buildAuthorizeUrl(cfg, state, redirectUri) {
    const appId = encodeURIComponent(cfg.appId || '');
    const cb = encodeURIComponent(redirectUri);
    const st = encodeURIComponent(state);
    return `https://open.feishu.cn/open-apis/authen/v1/authorize?app_id=${appId}&redirect_uri=${cb}&state=${st}`;
  }

  async getTenantToken(cfg) {
    if (
      this.tokenCache &&
      this.tokenCache.expiresAt > Date.now() &&
      this.tokenCache.appId === cfg.appId
    ) {
      return this.tokenCache.token;
    }
    const secret = cfg.secrets?.appSecret || '';
    if (!cfg.appId || !secret) throw new Error('飞书 appId 或 appSecret 未配置');
    const resp = await fetch(
      'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ app_id: cfg.appId, app_secret: secret }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const data = await resp.json();
    if (!data || data.code !== 0) {
      throw new Error(`飞书获取 token 失败: ${data?.msg || resp.status}`);
    }
    this.tokenCache = {
      appId: cfg.appId,
      token: data.tenant_access_token,
      expiresAt: Date.now() + Math.max((data.expire || 7200) - 300, 60) * 1000,
    };
    return data.tenant_access_token;
  }

  async exchangeCode(cfg, code) {
    const tenantToken = await this.getTenantToken(cfg);
    const resp = await fetch('https://open.feishu.cn/open-apis/authen/v1/oidc/access_token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantToken}`,
      },
      body: JSON.stringify({ grant_type: 'authorization_code', code }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await resp.json();
    const user = data?.data;
    if (!user || (!user.open_id && !user.user_id)) {
      throw new Error(`飞书身份换取失败: ${data?.msg || resp.status}`);
    }
    return {
      externalUserId: String(user.open_id || user.user_id),
      externalUnionId: user.union_id ? String(user.union_id) : null,
      externalName: user.name || '',
    };
  }

  verifyCallback(cfg, req) {
    const body = req.body || {};
    if (body.type === 'url_verification' && body.challenge) {
      const vt = cfg.secrets?.callbackToken || '';
      if (vt && body.token !== vt) return { ok: false, reason: '飞书 verification token 不匹配' };
      return { ok: true, challenge: body.challenge };
    }
    const encryptKey = cfg.secrets?.encodingAesKey || cfg.secrets?.callbackToken || '';
    const ts = req.headers['x-lark-request-timestamp'];
    const nonce = req.headers['x-lark-request-nonce'];
    const sig = req.headers['x-lark-signature'];
    if (!encryptKey || !ts || !nonce || !sig) {
      return { ok: false, reason: '缺少飞书回调签名头' };
    }
    const tsMs = Number(ts) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { ok: false, reason: '飞书回调时间戳超过 5 分钟' };
    }
    const raw = typeof req.rawBody === 'string' ? req.rawBody : JSON.stringify(body);
    const expected = crypto
      .createHash('sha256')
      .update(`${ts}${nonce}${encryptKey}${raw}`)
      .digest('hex');
    if (expected !== sig) return { ok: false, reason: '飞书回调签名不匹配' };
    return { ok: true };
  }

  parseCallbackEvent(_cfg, req) {
    const body = req.body || {};
    const action = body.action || body.event?.action;
    if (action && action.value) {
      return {
        type: 'approval_action',
        eventId: String(
          body.header?.event_id || body.uuid || `${body.open_id || ''}:${Date.now()}`
        ),
        externalUserId: String(body.open_id || body.event?.operator?.open_id || ''),
        recordId: Number(action.value.recordId || 0),
        approve: action.value.approve === true || action.value.action === 'approve',
        remark: String(action.value.remark || '飞书卡片审批'),
      };
    }
    return { type: 'unknown' };
  }

  async sendMarkdownMessage(cfg, targetUserIds, title, lines) {
    if (cfg.webhookUrl) {
      const resp = await fetch(cfg.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msg_type: 'interactive',
          card: {
            header: { title: { tag: 'plain_text', content: title } },
            elements: [{ tag: 'markdown', content: (lines || []).join('\n') }],
          },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const data = await resp.json();
      return { ok: data && (data.code === 0 || data.StatusCode === 0), response: data };
    }
    const token = await this.getTenantToken(cfg);
    const results = [];
    for (const uid of targetUserIds || []) {
      const resp = await fetch(
        'https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=open_id',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            receive_id: uid,
            msg_type: 'interactive',
            content: JSON.stringify({
              header: { title: { tag: 'plain_text', content: title } },
              elements: [{ tag: 'markdown', content: (lines || []).join('\n') }],
            }),
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      results.push(await resp.json());
    }
    return { ok: results.every((r) => r && r.code === 0), response: results };
  }

  async sendApprovalCard(cfg, targetUserIds, card) {
    const lines = [
      `**订单号：** ${card.orderNo}`,
      `**放单方式：** ${card.releaseType}`,
      `**申请人：** ${card.operatorName || '-'}`,
      `**应收余额：** ${card.receivableBalance}`,
      card.detailUrl ? `[打开移动审批台处理](${card.detailUrl})` : '',
    ].filter(Boolean);
    return this.sendMarkdownMessage(cfg, targetUserIds, `【放单待审批】${card.orderNo}`, lines);
  }
}

module.exports = { FeishuProvider };
