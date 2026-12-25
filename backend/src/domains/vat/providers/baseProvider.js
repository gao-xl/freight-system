'use strict';

// 数电票出站通道抽象基类
class BaseVatProvider {
  constructor(config = {}) {
    this.config = config;
    this.providerCode = config.providerCode || 'base';
  }

  async issueBlue() {
    throw new Error(`${this.providerCode}: 未实现 issueBlue`);
  }

  async queryStatus() {
    throw new Error(`${this.providerCode}: 未实现 queryStatus`);
  }

  async issueRed() {
    throw new Error(`${this.providerCode}: 未实现 issueRed`);
  }

  verifyWebhook() {
    return { ok: false, reason: '未实现回调验签' };
  }

  async testConnection() {
    return { ok: false, message: '未实现连通性测试' };
  }
}

module.exports = BaseVatProvider;
