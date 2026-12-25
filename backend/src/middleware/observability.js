'use strict';

// 可观测性中间件：请求关联 ID + 在途请求追踪 + RED 指标 + 慢请求日志 + 安全事件计数
const crypto = require('crypto');

const { logger } = require('../utils/logger');
const {
  incInflight,
  decInflight,
  recordHttpRequest,
  recordSecurityEvent,
} = require('../services/runtimeMetrics');

// 慢请求阈值（ms），可经环境变量覆盖；默认 1000ms
const SLOW_THRESHOLD = parseInt(process.env.SLOW_REQUEST_MS, 10) || 1000;

function observability(req, res, next) {
  const inbound = req.get('x-request-id');
  req.id = inbound || crypto.randomBytes(8).toString('hex');
  res.setHeader('X-Request-Id', req.id);

  incInflight();
  let decremented = false;
  const releaseInflight = () => {
    if (!decremented) {
      decremented = true;
      decInflight();
    }
  };

  const start = process.hrtime.bigint();
  const urlPath = (req.originalUrl || req.url || '').split('?')[0];
  const routePath = req.route ? req.route.path : urlPath;

  res.on('finish', () => {
    releaseInflight();
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const status = res.statusCode;
    recordHttpRequest(req.method, status, durationMs);
    if (status === 401) recordSecurityEvent('auth_fail');
    else if (status === 403) recordSecurityEvent('auth_forbidden');
    else if (status === 429) recordSecurityEvent('rate_limited');

    const level = durationMs >= SLOW_THRESHOLD ? 'warn' : 'info';
    const severity = status >= 500 ? 'error' : level;

    logger.log(severity === 'error' ? 'error' : level, '[REQ]', {
      reqId: req.id,
      method: req.method,
      path: routePath,
      status,
      durationMs: Math.round(durationMs * 10) / 10,
      ip: req.ip,
    });
  });

  // 客户端提前断开连接时也必须释放 inflight 计数
  res.on('close', releaseInflight);

  next();
}

module.exports = { observability, SLOW_THRESHOLD };
