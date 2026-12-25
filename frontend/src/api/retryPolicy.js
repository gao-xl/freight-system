// 前端幂等请求自动重试策略（纯函数，无 DOM/Pinia 依赖）
const IDEMPOTENT_METHODS = new Set(['get', 'head', 'options']);
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const MAX_RETRIES = 2;

export function shouldRetryRequest(error) {
  const config = error?.config;
  if (!config || config.noRetry) return false;
  const method = String(config.method || 'get').toLowerCase();
  if (!IDEMPOTENT_METHODS.has(method)) return false;
  if (error.code === 'ERR_CANCELED') return false;
  const count = Number(config._retryCount || 0);
  if (count >= MAX_RETRIES) return false;

  const status = error.response?.status;
  if (!error.response) return true;
  return RETRYABLE_STATUSES.has(status);
}

export function computeRetryDelayMs(attempt = 0, jitterMs = Math.floor(Math.random() * 150)) {
  const base = attempt <= 0 ? 400 : 1000;
  return base + Math.max(0, Number(jitterMs) || 0);
}
