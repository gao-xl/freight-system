'use strict';

const crypto = require('crypto');
const { BaseImProvider } = require('./baseProvider');

/**
 * 钉钉企业内部应用适配器（HMAC-SHA256 回调验签 + 5 分钟防重放窗口）
 */
class DingtalkProvider extends BaseImProvider {
  constructor() {
    super('dingtalk');
    this.tokenCache = null;
  }

  buildAuthorizeUrl(cfg, state, redirectUri) {
    const appKey = encodeURIComponent(cfg.appId || '');
    const cb = encodeURIComponent(redirectUri);
    const st = encodeURIComponent(state);
    return `https://login.dingtalk.com/oauth2/auth?redirect_uri=${cb}&response_type=code&client_id=${appKey}&scope=openid&state=${st}&prompt=consent`;
  }

  async getAccessToken(cfg) {
    if (
      this.tokenCache &&
      this.tokenCache.expiresAt > Date.now() &&
      this.tokenCache.appId === cfg.appId
    ) {
      return this.tokenCache.token;
    }
    const secret = cfg.secrets?.appSecret || '';
    if (!cfg.appId || !secret) throw new Error('钉钉 appId 或 appSecret 未配置');
    const resp = await fetch('https://api.dingtalk.com/v1.0/oauth2/accessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appKey: cfg.appId, appSecret: secret }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await resp.json();
    if (!data || !data.accessToken) {
      throw new Error(`钉钉获取 token 失败: ${data?.message || resp.status}`);
    }
    this.tokenCache = {
      appId: cfg.appId,
      token: data.accessToken,
      expiresAt: Date.now() + Math.max((data.expireIn || 7200) - 300, 60) * 1000,
    };
    return data.accessToken;
  }

  async exchangeCode(cfg, code) {
    const resp = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: cfg.appId,
        clientSecret: cfg.secrets?.appSecret || '',
        code,
        grantType: 'authorization_code',
      }),
      signal: AbortSignal.timeout(8000),
    });
    const tokenData = await resp.json();
    if (!tokenData || !tokenData.accessToken) {
      throw new Error(`钉钉授权码交换失败: ${tokenData?.message || resp.status}`);
    }
    const meResp = await fetch('https://api.dingtalk.com/v1.0/contact/users/me', {
      headers: { 'x-acs-dingtalk-access-token': tokenData.accessToken },
      signal: AbortSignal.timeout(8000),
    });
    const me = await meResp.json();
    if (!me || !me.unionId) throw new Error('钉钉获取用户信息失败');
    return {
      externalUserId: String(me.openId || me.unionId),
      externalUnionId: String(me.unionId),
      externalName: me.nick || '',
    };
  }

  verifyCallback(cfg, req) {
    const secret = cfg.secrets?.callbackToken || cfg.secrets?.webhookSecret || '';
    const timestamp = req.headers['timestamp'] || req.query?.timestamp;
    const sign = req.headers['sign'] || req.query?.sign;
    if (!secret || !timestamp || !sign) return { ok: false, reason: '缺少钉钉回调签名参数' };
    const tsMs = Number(timestamp);
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { ok: false, reason: '钉钉回调时间戳超过 5 分钟' };
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(`${timestamp}\n${secret}`)
      .digest('base64');
    if (expected !== sign) return { ok: false, reason: '钉钉回调签名不匹配' };
    return { ok: true };
  }

  parseCallbackEvent(_cfg, req) {
    const body = req.body || {};
    if (body.action === 'approval_action' || body.eventType === 'card_action') {
      return {
        type: 'approval_action',
        eventId: String(body.eventId || body.outTrackId || `${body.userId || ''}:${Date.now()}`),
        externalUserId: String(body.userId || body.externalUserId || ''),
        recordId: Number(body.recordId || 0),
        approve: body.approve === true || body.value === 'approve',
        remark: String(body.remark || '钉钉卡片审批'),
      };
    }
    return { type: 'unknown' };
  }

  async sendMarkdownMessage(cfg, targetUserIds, title, lines) {
    const webhook = cfg.webhookUrl || '';
    if (!webhook) return { ok: false, skipped: true, reason: '钉钉 Webhook 未配置' };
    const resp = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        msgtype: 'markdown',
        markdown: {
          title,
          text: `### ${title}\n${(lines || []).map((l) => `- ${l}`).join('\n')}`,
        },
        at: targetUserIds?.length ? { atUserIds: targetUserIds } : undefined,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await resp.json();
    return { ok: data && data.errcode === 0, response: data };
  }

  async sendApprovalCard(cfg, targetUserIds, card) {
    const lines = [
      `订单号：${card.orderNo}`,
      `放单方式：${card.releaseType}`,
      `申请人：${card.operatorName || '-'}`,
      `应收余额：${card.receivableBalance}`,
      card.detailUrl ? `[打开移动审批台](${card.detailUrl})` : '',
    ].filter(Boolean);
    return this.sendMarkdownMessage(cfg, targetUserIds, `【放单待审批】${card.orderNo}`, lines);
  }
}

module.exports = { DingtalkProvider };
