'use strict';

const crypto = require('crypto');
const { BaseImProvider } = require('./baseProvider');

/**
 * 企业微信自建应用适配器（天然兼容「微信插件」在个人微信消息列表中免下载直接收消息与打开 /m/* H5）
 */
class WecomProvider extends BaseImProvider {
  constructor() {
    super('wecom');
    this.tokenCache = null;
  }

  buildAuthorizeUrl(cfg, state, redirectUri) {
    const corpId = encodeURIComponent(cfg.corpId || '');
    const agentId = encodeURIComponent(cfg.agentId || '');
    const cb = encodeURIComponent(redirectUri);
    const st = encodeURIComponent(state);
    return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${corpId}&redirect_uri=${cb}&response_type=code&scope=snsapi_base&agentid=${agentId}&state=${st}#wechat_redirect`;
  }

  async getAccessToken(cfg) {
    if (
      this.tokenCache &&
      this.tokenCache.expiresAt > Date.now() &&
      this.tokenCache.corpId === cfg.corpId
    ) {
      return this.tokenCache.token;
    }
    const secret = cfg.secrets?.appSecret || '';
    if (!cfg.corpId || !secret) throw new Error('企业微信 corpId 或 appSecret 未配置');
    const url = `https://qyapi.weixin.qq.com/cgi-bin/gettoken?corpid=${encodeURIComponent(cfg.corpId)}&corpsecret=${encodeURIComponent(secret)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    if (!data || data.errcode !== 0) {
      throw new Error(`企业微信获取 token 失败: ${data?.errmsg || resp.status}`);
    }
    this.tokenCache = {
      corpId: cfg.corpId,
      token: data.access_token,
      expiresAt: Date.now() + Math.max((data.expires_in || 7200) - 300, 60) * 1000,
    };
    return data.access_token;
  }

  async exchangeCode(cfg, code) {
    const token = await this.getAccessToken(cfg);
    const url = `https://qyapi.weixin.qq.com/cgi-bin/auth/getuserinfo?access_token=${encodeURIComponent(token)}&code=${encodeURIComponent(code)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    if (!data || data.errcode !== 0 || !data.userid) {
      throw new Error(`企业微信身份换取失败: ${data?.errmsg || '未获取到成员 UserId'}`);
    }
    return { externalUserId: String(data.userid), externalName: data.userid };
  }

  verifyCallback(cfg, req) {
    const token = cfg.secrets?.callbackToken || '';
    const { msg_signature: sig, timestamp, nonce, echostr } = req.query || {};
    if (!token || !sig || !timestamp || !nonce)
      return { ok: false, reason: '缺少企业微信回调签名参数' };
    const tsMs = Number(timestamp) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { ok: false, reason: '回调时间戳已超过 5 分钟有效期' };
    }
    const payload = [token, timestamp, nonce, echostr || (req.rawBody ? String(req.rawBody) : '')]
      .sort()
      .join('');
    const expected = crypto.createHash('sha1').update(payload).digest('hex');
    if (expected !== sig) return { ok: false, reason: '企业微信签名不匹配' };
    return { ok: true, echostr };
  }

  parseCallbackEvent(_cfg, req) {
    const body = req.body || {};
    if (body.Event === 'template_card_event' || body.event === 'approval_action') {
      return {
        type: 'approval_action',
        eventId: String(
          body.MsgId || body.eventId || `${body.FromUserName || ''}:${body.CreateTime || ''}`
        ),
        externalUserId: String(body.FromUserName || body.externalUserId || ''),
        recordId: Number(body.recordId || body.TaskId || 0),
        approve: body.EventKey === 'approve' || body.approve === true,
        remark: String(body.remark || '企业微信卡片审批'),
      };
    }
    return { type: 'unknown' };
  }

  async sendMarkdownMessage(cfg, targetUserIds, title, lines) {
    const token = await this.getAccessToken(cfg);
    const touser = targetUserIds && targetUserIds.length ? targetUserIds.join('|') : '@all';
    const content = `**${title}**\n${(lines || []).join('\n')}`;
    const resp = await fetch(
      `https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          touser,
          msgtype: 'markdown',
          agentid: Number(cfg.agentId) || undefined,
          markdown: { content },
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const data = await resp.json();
    return { ok: data && data.errcode === 0, response: data };
  }

  async sendApprovalCard(cfg, targetUserIds, card) {
    const lines = [
      `订单号：${card.orderNo}`,
      `放单方式：${card.releaseType}`,
      `申请人：${card.operatorName || '-'}`,
      `应收余额：${card.receivableBalance}`,
      card.detailUrl ? `[点击进入移动审批台处理](${card.detailUrl})` : '',
    ].filter(Boolean);
    return this.sendMarkdownMessage(cfg, targetUserIds, `【放单待审批】${card.orderNo}`, lines);
  }
}

module.exports = { WecomProvider };
