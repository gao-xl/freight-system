import { describe, test, expect } from 'vitest';
import { shouldRetryRequest, computeRetryDelayMs } from '@/api/retryPolicy';

describe('retryPolicy 幂等请求重试策略', () => {
  test('仅对 GET/HEAD/OPTIONS 在 502/503/504 或无响应网络错误时重试', () => {
    for (const method of ['get', 'head', 'options', 'GET']) {
      expect(
        shouldRetryRequest({ config: { method, _retryCount: 0 }, response: { status: 502 } })
      ).toBe(true);
      expect(
        shouldRetryRequest({ config: { method, _retryCount: 0 }, response: { status: 503 } })
      ).toBe(true);
      expect(
        shouldRetryRequest({ config: { method, _retryCount: 0 }, response: { status: 504 } })
      ).toBe(true);
      expect(shouldRetryRequest({ config: { method, _retryCount: 0 } })).toBe(true);
    }
  });

  test('非幂等写请求绝不自动重试', () => {
    for (const method of ['post', 'put', 'patch', 'delete']) {
      expect(
        shouldRetryRequest({ config: { method, _retryCount: 0 }, response: { status: 503 } })
      ).toBe(false);
      expect(shouldRetryRequest({ config: { method, _retryCount: 0 } })).toBe(false);
    }
  });

  test('业务错误、取消、禁用重试与超限次数不重试', () => {
    for (const status of [400, 401, 403, 404, 500]) {
      expect(
        shouldRetryRequest({ config: { method: 'get', _retryCount: 0 }, response: { status } })
      ).toBe(false);
    }
    expect(
      shouldRetryRequest({ config: { method: 'get', _retryCount: 0 }, code: 'ERR_CANCELED' })
    ).toBe(false);
    expect(
      shouldRetryRequest({ config: { method: 'get', noRetry: true }, response: { status: 503 } })
    ).toBe(false);
    expect(
      shouldRetryRequest({ config: { method: 'get', _retryCount: 2 }, response: { status: 503 } })
    ).toBe(false);
  });

  test('退避延迟计算符合预期', () => {
    expect(computeRetryDelayMs(0, 50)).toBe(450);
    expect(computeRetryDelayMs(1, 20)).toBe(1020);
    expect(computeRetryDelayMs(0, 0)).toBe(400);
  });
});
