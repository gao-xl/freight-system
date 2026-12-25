'use strict';

const crypto = require('crypto');
const { VatApiClient } = require('../models');
const { decryptSecret } = require('../utils/crypto');

const MAX_SKEW_SECONDS = 300; // ±5 分钟防重放窗口

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function computeSignature(secret, { method, path, timestamp, body }) {
  const bodyStr = typeof body === 'string' ? body : JSON.stringify(body || {});
  const bodyHash = crypto.createHash('sha256').update(bodyStr, 'utf8').digest('hex');
  const canonical = `${String(method || 'GET').toUpperCase()}\n${path}\n${timestamp}\n${bodyHash}`;
  return crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
}

function verifyClientRequest(client, secret, req) {
  const sig = req.headers['x-signature'];
  const ts = req.headers['x-timestamp'];
  if (sig && ts) {
    const tsNum = Number(ts);
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > MAX_SKEW_SECONDS) {
      return { ok: false, message: '请求时间戳已过期（允许偏差 ±5 分钟）' };
    }
    const expected = computeSignature(secret, {
      method: req.method,
      path: req.originalUrl.split('?')[0],
      timestamp: String(ts),
      body: req.method === 'GET' ? '' : req.body,
    });
    if (!safeEqual(sig, expected)) {
      return { ok: false, message: 'OpenAPI HMAC-SHA256 签名校验失败' };
    }
    return { ok: true };
  }

  // 兼容简单集成模式：X-API-Key + X-API-Secret 常量时间比对
  const providedSecret = req.headers['x-api-secret'];
  if (providedSecret && safeEqual(providedSecret, secret)) {
    return { ok: true };
  }

  return { ok: false, message: '缺少有效的 X-Signature/X-Timestamp 或 X-API-Secret 鉴权头' };
}

async function openApiAuth(req, res, next) {
  try {
    const apiKey = String(req.headers['x-api-key'] || '').trim();
    if (!apiKey) {
      return res.status(401).json({ code: 401, message: '缺少 X-API-Key 请求头' });
    }
    const client = await VatApiClient.findOne({ where: { apiKey, status: 'active' } });
    if (!client) {
      return res.status(401).json({ code: 401, message: 'API Key 无效或已停用' });
    }

    if (client.allowedIps && String(client.allowedIps).trim()) {
      const allowed = String(client.allowedIps)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const clientIp = (req.ip || '').replace(/^::ffff:/, '');
      if (allowed.length && !allowed.includes(clientIp)) {
        return res.status(403).json({ code: 403, message: `来源 IP ${clientIp} 不在白名单内` });
      }
    }

    const secret = decryptSecret(client.apiSecretEnc);
    if (!secret) {
      return res.status(500).json({ code: 500, message: '服务端 API 密钥解密失败' });
    }

    const verified = verifyClientRequest(client, secret, req);
    if (!verified.ok) {
      return res.status(401).json({ code: 401, message: verified.message });
    }

    req.apiClient = client;
    client.update({ lastUsedAt: new Date() }).catch(() => {});
    return next();
  } catch (e) {
    return res.status(500).json({ code: 500, message: 'OpenAPI 鉴权异常' });
  }
}

module.exports = { openApiAuth, computeSignature, verifyClientRequest, safeEqual };
