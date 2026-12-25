'use strict';

const crypto = require('crypto');
const { BaseImProvider } = require('./baseProvider');

/**
 * 微信服务号适配器（备选通道；仅面向已绑定内部员工通过模板消息推送 + H5 OAuth2）
 */
class WechatMpProvider extends BaseImProvider {
  constructor() {
    super('wechat_mp');
    this.tokenCache = null;
  }

  buildAuthorizeUrl(cfg, state, redirectUri) {
    const appId = encodeURIComponent(cfg.appId || '');
    const cb = encodeURIComponent(redirectUri);
    const st = encodeURIComponent(state);
    return `https://open.weixin.qq.com/connect/oauth2/authorize?appid=${appId}&redirect_uri=${cb}&response_type=code&scope=snsapi_base&state=${st}#wechat_redirect`;
  }

  async exchangeCode(cfg, code) {
    const secret = cfg.secrets?.appSecret || '';
    if (!cfg.appId || !secret) throw new Error('微信服务号 appId 或 appSecret 未配置');
    const url = `https://api.weixin.qq.com/sns/oauth2/access_token?appid=${encodeURIComponent(cfg.appId)}&secret=${encodeURIComponent(secret)}&code=${encodeURIComponent(code)}&grant_type=authorization_code`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    if (!data || !data.openid) {
      throw new Error(`微信服务号身份换取失败: ${data?.errmsg || resp.status}`);
    }
    return {
      externalUserId: String(data.openid),
      externalUnionId: data.unionid ? String(data.unionid) : null,
      externalName: '',
    };
  }

  verifyCallback(cfg, req) {
    const token = cfg.secrets?.callbackToken || '';
    const { signature, timestamp, nonce, echostr } = req.query || {};
    if (!token || !signature || !timestamp || !nonce) {
      return { ok: false, reason: '缺少微信服务号签名参数' };
    }
    const tsMs = Number(timestamp) * 1000;
    if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 5 * 60 * 1000) {
      return { ok: false, reason: '回调时间戳超过 5 分钟' };
    }
    const expected = crypto
      .createHash('sha1')
      .update([token, timestamp, nonce].sort().join(''))
      .digest('hex');
    if (expected !== signature) return { ok: false, reason: '微信服务号签名不匹配' };
    return { ok: true, echostr };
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
    const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(cfg.appId)}&secret=${encodeURIComponent(secret)}`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const data = await resp.json();
    if (!data || !data.access_token)
      throw new Error(`微信服务号 token 获取失败: ${data?.errmsg || resp.status}`);
    this.tokenCache = {
      appId: cfg.appId,
      token: data.access_token,
      expiresAt: Date.now() + Math.max((data.expires_in || 7200) - 300, 60) * 1000,
    };
    return data.access_token;
  }

  async sendMarkdownMessage(cfg, targetUserIds, title, lines) {
    if (!targetUserIds?.length) return { ok: false, skipped: true, reason: '无已绑定服务号接收人' };
    const templateId = cfg.extraConfig?.templateId || '';
    if (!templateId) return { ok: false, skipped: true, reason: '未配置微信服务号模板 ID' };
    const token = await this.getAccessToken(cfg);
    const results = [];
    for (const openid of targetUserIds) {
      const resp = await fetch(
        `https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${encodeURIComponent(token)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            touser: openid,
            template_id: templateId,
            data: {
              first: { value: title },
              remark: { value: (lines || []).join('；').slice(0, 180) },
            },
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      results.push(await resp.json());
    }
    return { ok: results.every((r) => r && r.errcode === 0), response: results };
  }
}

module.exports = { WechatMpProvider };
