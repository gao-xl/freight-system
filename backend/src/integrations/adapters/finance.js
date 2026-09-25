// 财务/ERP系统对接适配器
// 负责应收应付、开票、对账等财务数据同步。真实环境对接金蝶/用友/资金系统。
const axios = require('axios');

const code = 'finance';

async function call(cfg, payload, action) {
  if (!cfg.baseUrl) {
    // 优雅降级：模拟成功并打印日志
    console.log(
      `\n=== 财务系统凭证推流 (Mock ${action}) ===\n[Payload]:`,
      JSON.stringify(payload, null, 2),
      '\n============================================\n'
    );
    return { success: true, mock: true, message: 'Simulated success because baseUrl is empty' };
  }
  const url = `${cfg.baseUrl}/api/${action}`;
  const headers = { ...(cfg.gatewayHeaders || {}) };
  if (!headers['X-API-Key'] && cfg.apiKey) headers['X-API-Key'] = cfg.apiKey;
  const resp = await axios.post(url, payload, { headers, timeout: cfg.gatewayTimeout || 8000 });
  return resp.data;
}

async function send(cfg, payload) {
  return call(cfg, payload, 'voucher');
}

async function query(cfg, payload) {
  return call(cfg, payload, 'statement');
}

module.exports = { code, name: '财务系统', send, query };
