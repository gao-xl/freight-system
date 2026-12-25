'use strict';

// 零外部依赖断路器（closed=0 / half_open=1 / open=2）
// 防止外部服务（如 AI 大模型网关、三方接口）超时或故障导致本机并发槽位堆积与级联雪崩。

const STATE_NUM = {
  closed: 0,
  half_open: 1,
  open: 2,
};

class CircuitOpenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CircuitOpenError';
    this.code = 'CIRCUIT_OPEN';
    this.status = 503;
    this.retryable = true;
  }
}

function defaultIsFailure(err) {
  const status = err?.response?.status;
  if (!status) return true;
  return status >= 500 || status === 429;
}

class CircuitBreaker {
  constructor({
    name = 'default',
    failureThreshold = 5,
    resetTimeoutMs = 30000,
    isFailure = defaultIsFailure,
  } = {}) {
    this.name = name;
    this.failureThreshold = Math.max(1, Number(failureThreshold) || 5);
    this.resetTimeoutMs = Math.max(100, Number(resetTimeoutMs) || 30000);
    this.isFailure = isFailure;
    this.state = 'closed';
    this.failures = 0;
    this.openedAt = null;
  }

  async execute(fn) {
    if (this.state === 'open') {
      if (Date.now() - this.openedAt >= this.resetTimeoutMs) {
        this.state = 'half_open';
      } else {
        throw new CircuitOpenError(`外部服务「${this.name}」熔断保护中，请稍后重试`);
      }
    }

    try {
      const result = await fn();
      this.reset();
      return result;
    } catch (err) {
      if (this.isFailure(err)) {
        this.failures += 1;
        if (this.state === 'half_open' || this.failures >= this.failureThreshold) {
          this.state = 'open';
          this.openedAt = Date.now();
        }
      }
      throw err;
    }
  }

  getState() {
    return {
      name: this.name,
      state: this.state,
      stateNum: STATE_NUM[this.state] ?? 0,
      failures: this.failures,
      openedAt: this.openedAt,
      failureThreshold: this.failureThreshold,
      resetTimeoutMs: this.resetTimeoutMs,
    };
  }

  reset() {
    this.state = 'closed';
    this.failures = 0;
    this.openedAt = null;
  }
}

const registry = new Map();

function getCircuitBreaker(name, opts = {}) {
  let breaker = registry.get(name);
  if (!breaker) {
    breaker = new CircuitBreaker({ name, ...opts });
    registry.set(name, breaker);
  }
  return breaker;
}

function getAllBreakerStates() {
  return [...registry.values()].map((b) => b.getState());
}

function resetAllBreakers() {
  for (const b of registry.values()) b.reset();
  registry.clear();
}

module.exports = {
  CircuitBreaker,
  CircuitOpenError,
  defaultIsFailure,
  getCircuitBreaker,
  getAllBreakerStates,
  resetAllBreakers,
};
