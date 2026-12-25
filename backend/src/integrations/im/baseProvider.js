'use strict';

/**
 * 协同平台适配器基类：统一 OAuth2 授权 URL、code 换身份、消息/审批卡片推送与回调验签契约。
 * 严禁任何平台在无签名校验或无绑定关系时执行自动创号或审批操作。
 */
class BaseImProvider {
  constructor(platform) {
    this.platform = platform;
  }

  buildAuthorizeUrl(_config, _state, _redirectUri) {
    throw new Error(`${this.platform} 未实现 buildAuthorizeUrl`);
  }

  async exchangeCode(_config, _code, _redirectUri) {
    throw new Error(`${this.platform} 未实现 exchangeCode`);
  }

  verifyCallback(_config, _req) {
    return { ok: false, reason: '未实现验签' };
  }

  parseCallbackEvent(_config, _req) {
    return { type: 'unknown' };
  }

  async sendMarkdownMessage(_config, _targetUserIds, _title, _lines) {
    return { ok: false, skipped: true, reason: '未启用推送通道' };
  }

  async sendApprovalCard(_config, _targetUserIds, _card) {
    return { ok: false, skipped: true, reason: '未启用审批卡片通道' };
  }
}

module.exports = { BaseImProvider };
