'use strict';

// 青岛港场站动态三轨连接器（Mock 演示 / 标准 HTTP API / 云港通或陆海通人工会话 / Webhook 验签）
// 安全红线：
//  1. 所有出站 URL 必须经过 utils/ssrf.js assertSafeUrl 校验，永久封禁云元数据地址。
//  2. 所有敏感凭据（API Key、会话 Cookie、Webhook 密钥）使用 utils/crypto.js AES-256-GCM 加密。
//  3. 会话连接器严禁破解或绕过验证码；遇到登录失效/验证码立即返回 AUTH_OR_CAPTCHA_REQUIRED。
const crypto = require('crypto');
const axios = require('axios');
const { decryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const { normalizeDepotRecord } = require('./depotFieldParser');

const CHAR_MAP = {
  A: 10,
  B: 12,
  C: 13,
  D: 14,
  E: 15,
  F: 16,
  G: 17,
  H: 18,
  I: 19,
  J: 20,
  K: 21,
  L: 23,
  M: 24,
  N: 25,
  O: 26,
  P: 27,
  Q: 28,
  R: 29,
  S: 30,
  T: 31,
  U: 32,
  V: 34,
  W: 35,
  X: 36,
  Y: 37,
  Z: 38,
};

const CAPTCHA_OR_LOGIN_RE =
  /captcha|验证码|滑块验证|人机验证|请先登录|用户登录|login\s*required|session\s*expired|sso\/login|geetest|turnstile/i;

function computeIso6346CheckDigit(prefix10) {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = prefix10[i];
    const val = c >= '0' && c <= '9' ? Number(c) : CHAR_MAP[c];
    sum += val * Math.pow(2, i);
  }
  return (sum % 11) % 10;
}

function makeMockContainerNo(seed, idx) {
  const hash = crypto.createHash('sha256').update(`${seed}:${idx}`).digest('hex');
  const digits = String(parseInt(hash.slice(0, 8), 16) % 1000000).padStart(6, '0');
  const prefix = idx % 2 === 0 ? 'COSU' : 'MSKU';
  const base10 = `${prefix}${digits}`;
  return `${base10}${computeIso6346CheckDigit(base10)}`;
}

function buildMockPullRecords(query = {}) {
  const ref = String(query.blNo || query.bookingNo || query.containerNo || 'COSU630001')
    .trim()
    .toUpperCase();
  const singleContainer = String(query.containerNo || '')
    .trim()
    .toUpperCase();
  const now = new Date();
  const gateIn1 = new Date(now.getTime() - 4 * 3600 * 1000).toISOString();
  const gateIn2 = new Date(now.getTime() - 2 * 3600 * 1000).toISOString();

  const rows = [
    {
      提单号: query.blNo || ref,
      订舱号: query.bookingNo || `SO-${ref.slice(-6)}`,
      箱号: singleContainer || makeMockContainerNo(ref, 0),
      封号: `QD${ref.slice(-4)}01`,
      箱型: '40HQ',
      货重: 18.4,
      皮重: 3.9,
      VGM: 22.3,
      件数: 820,
      体积: 58.6,
      场站: '捷丰场站',
      码头: 'QQCT',
      车牌号: '鲁B·8G321',
      关区: '4218 前湾港 4218',
      进港时间: gateIn1,
      箱状态: '已进港',
      海关状态: '已放行',
      备注: '演示数据（来自青岛港仿真连接器）',
    },
  ];
  if (!singleContainer) {
    rows.push({
      提单号: query.blNo || ref,
      订舱号: query.bookingNo || `SO-${ref.slice(-6)}`,
      箱号: makeMockContainerNo(ref, 1),
      封号: `QD${ref.slice(-4)}02`,
      箱型: '40HQ',
      货重: 17.6,
      皮重: 3.9,
      VGM: 21.5,
      件数: 760,
      体积: 55.2,
      场站: '港联捷场站',
      码头: 'QQCTN',
      车牌号: '鲁B·9H612',
      关区: '4218 前湾港 4218',
      进港时间: gateIn2,
      箱状态: '已进港',
      海关状态: '已运抵',
      备注: '演示数据（来自青岛港仿真连接器）',
    });
  }
  return rows.map((r) => normalizeDepotRecord(r, 'yungangtong'));
}

function renderUrlTemplate(connector, query = {}) {
  const raw = String(connector.endpointTemplate || connector.baseUrl || '').trim();
  if (!raw) throw new Error('连接器未配置查询接口 URL（endpointTemplate）');
  const vars = {
    blNo: encodeURIComponent(String(query.blNo || '').trim()),
    bookingNo: encodeURIComponent(String(query.bookingNo || '').trim()),
    containerNo: encodeURIComponent(String(query.containerNo || '').trim()),
  };
  return raw
    .replace(/\{\{\s*blNo\s*\}\}/g, vars.blNo)
    .replace(/\{\{\s*bookingNo\s*\}\}/g, vars.bookingNo)
    .replace(/\{\{\s*containerNo\s*\}\}/g, vars.containerNo);
}

function extractRecordArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['items', 'list', 'rows', 'containers', 'records']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  if (payload.data) {
    if (Array.isArray(payload.data)) return payload.data;
    return extractRecordArray(payload.data);
  }
  return [payload];
}

function buildAuthHeaders(connector) {
  const headers = { Accept: 'application/json, text/plain, */*' };
  const apiKey = decryptSecret(connector.apiKeyEnc);
  const cookie = decryptSecret(connector.cookieEnc);
  if (connector.authType === 'bearer' && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  } else if (connector.authType === 'api_key_header' && apiKey) {
    headers[connector.authHeaderName || 'X-API-Key'] = apiKey;
  } else if (connector.authType === 'cookie_session' && cookie) {
    headers.Cookie = cookie;
  }
  return headers;
}

function isAuthOrCaptchaResponse(resp) {
  if (!resp) return false;
  if (resp.status === 401 || resp.status === 403) return true;
  const text = typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data || '');
  return CAPTCHA_OR_LOGIN_RE.test(text);
}

async function executeHttpConnector(connector, query, opts = {}) {
  const httpClient = opts.httpClient || axios;
  const url = renderUrlTemplate(connector, query);
  await assertSafeUrl(url, { allowPrivate: !!connector.allowPrivateNetwork });
  const isSession =
    connector.providerType === 'yungangtong_session' ||
    connector.providerType === 'luhaitong_session';

  if (isSession && !decryptSecret(connector.cookieEnc)) {
    return {
      ok: false,
      code: 'AUTH_OR_CAPTCHA_REQUIRED',
      message: '尚未配置会话 Cookie，请先在本地可见浏览器完成人工登录后导入 Cookie',
      records: [],
    };
  }

  const method = String(connector.httpMethod || 'GET').toUpperCase();
  const headers = buildAuthHeaders(connector);
  const reqCfg = {
    url,
    method,
    headers,
    timeout: opts.timeoutMs || 15000,
    maxRedirects: 2,
    validateStatus: () => true,
  };
  if (method === 'POST') reqCfg.data = query;

  const resp = await httpClient.request(reqCfg);
  if (isSession && isAuthOrCaptchaResponse(resp)) {
    return {
      ok: false,
      code: 'AUTH_OR_CAPTCHA_REQUIRED',
      message:
        '云港通/陆海通会话已失效或触发验证码验证，请通过本地可见浏览器重新人工登录并更新 Cookie',
      records: [],
    };
  }
  if (resp.status < 200 || resp.status >= 300) {
    return {
      ok: false,
      code: `HTTP_${resp.status}`,
      message: `远端接口返回 HTTP ${resp.status}`,
      records: [],
    };
  }
  const rawList = extractRecordArray(resp.data);
  const mapping =
    connector.fieldMapping && typeof connector.fieldMapping === 'object'
      ? connector.fieldMapping
      : null;
  const records = rawList
    .map((r) => normalizeDepotRecord(r, connector.parserPreset || 'auto', mapping))
    .filter((r) => r.containerNo || r.mblNo || r.bookingNo);
  return { ok: true, code: 'OK', message: `成功拉取 ${records.length} 条记录`, records };
}

async function executeConnectorPull(connector, query = {}, opts = {}) {
  if (!connector) {
    return { ok: false, code: 'NOT_FOUND', message: '连接器不存在', records: [] };
  }
  if (!connector.enabled && !opts.allowDisabled) {
    return {
      ok: false,
      code: 'DISABLED',
      message: `连接器「${connector.name}」未启用`,
      records: [],
    };
  }
  if (connector.providerType === 'mock') {
    if (process.env.NODE_ENV === 'production') {
      return {
        ok: false,
        code: 'MOCK_DISABLED_IN_PROD',
        message: '生产环境已禁用仿真场站连接器，请配置真实 HTTP API / Webhook 或会话连接器',
        records: [],
      };
    }
    const records = buildMockPullRecords(query);
    return { ok: true, code: 'OK', message: `仿真拉取 ${records.length} 条港口场站动态`, records };
  }
  if (connector.providerType === 'webhook_push') {
    return {
      ok: false,
      code: 'PUSH_ONLY',
      message: 'Webhook 连接器仅支持入站推送，不支持主动拉取',
      records: [],
    };
  }
  return executeHttpConnector(connector, query, opts);
}

function safeEqualText(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyWebhookAuth(connector, headers = {}, rawBody = '') {
  const secret = decryptSecret(connector?.webhookSecretEnc);
  if (!secret) {
    return { ok: false, message: '连接器未配置 Webhook 密钥，拒绝入站请求' };
  }
  const lowerHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    lowerHeaders[k.toLowerCase()] = Array.isArray(v) ? v[0] : String(v || '');
  }
  const authHeader = lowerHeaders.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (safeEqualText(token, secret)) return { ok: true, mode: 'bearer' };
    return { ok: false, message: 'Bearer 鉴权密钥不匹配' };
  }
  const sigHeaderName = String(connector.authHeaderName || 'X-Depot-Signature').toLowerCase();
  const providedSig = (lowerHeaders[sigHeaderName] || '').trim().replace(/^sha256=/i, '');
  if (!providedSig) {
    return { ok: false, message: `缺少签名头 ${connector.authHeaderName || 'X-Depot-Signature'}` };
  }
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(String(rawBody || ''), 'utf8')
    .digest('hex');
  if (safeEqualText(providedSig.toLowerCase(), expectedSig.toLowerCase())) {
    return { ok: true, mode: 'hmac_sha256' };
  }
  return { ok: false, message: 'HMAC-SHA256 签名校验失败' };
}

function maskConnector(row) {
  const plain = row && typeof row.toJSON === 'function' ? row.toJSON() : { ...(row || {}) };
  const hasApiKey = !!plain.apiKeyEnc;
  const hasCookie = !!plain.cookieEnc;
  const hasWebhookSecret = !!plain.webhookSecretEnc;
  delete plain.apiKeyEnc;
  delete plain.cookieEnc;
  delete plain.webhookSecretEnc;
  return {
    ...plain,
    hasApiKey,
    hasCookie,
    hasWebhookSecret,
    webhookPath:
      plain.providerType === 'webhook_push' ? `/api/depot-sync/webhook/${plain.code}` : null,
  };
}

module.exports = {
  executeConnectorPull,
  verifyWebhookAuth,
  maskConnector,
  buildMockPullRecords,
  computeIso6346CheckDigit,
};
