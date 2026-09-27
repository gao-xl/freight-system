// 财务/ERP系统对接适配器
// 负责应收应付、开票、对账等财务数据同步。真实环境对接金蝶/用友/资金系统。
const axios = require('axios');

const code = 'finance';

async function call(cfg, payload, action) {
  if (!cfg.baseUrl) {
    throw new Error('财务系统未配置服务地址，未向外部系统发送数据');
  }
  const url = `${cfg.baseUrl}/api/${action}`;
  const headers = { ...(cfg.gatewayHeaders || {}) };
  if (!headers['X-API-Key'] && cfg.apiKey) headers['X-API-Key'] = cfg.apiKey;
  const resp = await axios.post(url, payload, { headers, timeout: cfg.gatewayTimeout || 8000 });
  if (
    resp.data?.success === false ||
    resp.data?.ok === false ||
    resp.data?.mock ||
    resp.data?.simulated
  ) {
    throw new Error('财务系统未确认真实接收，请检查对接配置和上游响应');
  }
  return resp.data;
}

async function send(cfg, payload) {
  return call(cfg, payload, 'voucher');
}

async function query(cfg, payload) {
  return call(cfg, payload, 'statement');
}

module.exports = { code, name: '财务系统', send, query };
