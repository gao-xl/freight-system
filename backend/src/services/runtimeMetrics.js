'use strict';

// 零依赖运行时可观测性与 Prometheus 指标输出
const { monitorEventLoopDelay } = require('perf_hooks');
const { getAllBreakerStates } = require('../core/circuitBreaker');

const DURATION_BUCKETS_MS = [50, 200, 500, 1000, 5000];

let inflightRequests = 0;
let eventLoopHistogram = null;
const requestTotals = new Map(); // `${method}|${statusClass}` -> count
const durationBucketCounts = DURATION_BUCKETS_MS.map(() => 0);
let durationCount = 0;
let durationSumSec = 0;

const securityEvents = {
  auth_fail: 0,
  auth_forbidden: 0,
  rate_limited: 0,
};

const unhandledErrors = {
  unhandledRejection: 0,
  uncaughtException: 0,
  dbTransient503: 0,
};

function startEventLoopMonitor() {
  if (eventLoopHistogram) return eventLoopHistogram;
  try {
    eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
    eventLoopHistogram.enable();
  } catch {
    eventLoopHistogram = null;
  }
  return eventLoopHistogram;
}

function stopEventLoopMonitor() {
  if (!eventLoopHistogram) return;
  try {
    eventLoopHistogram.disable();
  } catch {
    /* ignore */
  }
  eventLoopHistogram = null;
}

function incInflight() {
  inflightRequests += 1;
}

function decInflight() {
  if (inflightRequests > 0) inflightRequests -= 1;
}

function getInflight() {
  return inflightRequests;
}

function recordHttpRequest(method, status, durationMs) {
  const m = String(method || 'GET').toUpperCase();
  const s = Number(status) || 0;
  const statusClass = s >= 100 ? `${Math.floor(s / 100)}xx` : 'other';
  const key = `${m}|${statusClass}`;
  requestTotals.set(key, (requestTotals.get(key) || 0) + 1);

  const ms = Math.max(0, Number(durationMs) || 0);
  durationCount += 1;
  durationSumSec += ms / 1000;
  for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
    if (ms <= DURATION_BUCKETS_MS[i]) {
      durationBucketCounts[i] += 1;
    }
  }
}

function recordSecurityEvent(type) {
  if (Object.prototype.hasOwnProperty.call(securityEvents, type)) {
    securityEvents[type] += 1;
  }
}

function recordUnhandledError(type) {
  if (Object.prototype.hasOwnProperty.call(unhandledErrors, type)) {
    unhandledErrors[type] += 1;
  }
}

function getDbPoolStats(sequelize) {
  const pool = sequelize?.connectionManager?.pool;
  if (!pool) return null;
  return {
    size: Number(pool.size) || 0,
    available: Number(pool.available) || 0,
    using: Number(pool.using) || 0,
    waiting: Number(pool.waiting) || 0,
  };
}

function getEventLoopLagMs() {
  if (!eventLoopHistogram) {
    return { mean: 0, p99: 0, max: 0 };
  }
  const toMs = (ns) => Math.round((Number(ns) / 1e6) * 100) / 100;
  return {
    mean: toMs(eventLoopHistogram.mean || 0),
    p99: toMs(eventLoopHistogram.percentile(99) || 0),
    max: toMs(eventLoopHistogram.max || 0),
  };
}

function getRuntimeSnapshot(sequelize) {
  const mem = process.memoryUsage();
  const toMb = (b) => Math.round((b / 1024 / 1024) * 10) / 10;
  return {
    uptimeSec: Math.round(process.uptime()),
    inflight: inflightRequests,
    memoryMb: {
      rss: toMb(mem.rss),
      heapUsed: toMb(mem.heapUsed),
      heapTotal: toMb(mem.heapTotal),
    },
    eventLoopLagMs: getEventLoopLagMs(),
    dbPool: getDbPoolStats(sequelize),
    errors: { ...unhandledErrors },
  };
}

function renderPrometheusMetrics(sequelize) {
  const mem = process.memoryUsage();
  const lag = getEventLoopLagMs();
  const pool = getDbPoolStats(sequelize);
  const lines = [
    '# HELP freight_up Service process up indicator',
    '# TYPE freight_up gauge',
    'freight_up 1',
    '# HELP process_uptime_seconds Node.js process uptime in seconds',
    '# TYPE process_uptime_seconds gauge',
    `process_uptime_seconds ${Math.round(process.uptime())}`,
    '# HELP process_resident_memory_bytes Resident memory size in bytes',
    '# TYPE process_resident_memory_bytes gauge',
    `process_resident_memory_bytes ${mem.rss}`,
    '# HELP nodejs_heap_size_used_bytes Used heap size in bytes',
    '# TYPE nodejs_heap_size_used_bytes gauge',
    `nodejs_heap_size_used_bytes ${mem.heapUsed}`,
    '# HELP nodejs_heap_size_total_bytes Total heap size in bytes',
    '# TYPE nodejs_heap_size_total_bytes gauge',
    `nodejs_heap_size_total_bytes ${mem.heapTotal}`,
    '# HELP nodejs_eventloop_lag_p99_seconds Event loop delay p99 in seconds',
    '# TYPE nodejs_eventloop_lag_p99_seconds gauge',
    `nodejs_eventloop_lag_p99_seconds ${(lag.p99 / 1000).toFixed(6)}`,
    '# HELP http_requests_in_flight Current in-flight HTTP requests',
    '# TYPE http_requests_in_flight gauge',
    `http_requests_in_flight ${inflightRequests}`,
    '# HELP http_requests_total Total HTTP requests by method and status class',
    '# TYPE http_requests_total counter',
  ];

  for (const [key, count] of requestTotals.entries()) {
    const [method, statusClass] = key.split('|');
    lines.push(`http_requests_total{method="${method}",status_class="${statusClass}"} ${count}`);
  }

  lines.push(
    '# HELP http_request_duration_seconds HTTP request duration histogram in seconds',
    '# TYPE http_request_duration_seconds histogram'
  );
  for (let i = 0; i < DURATION_BUCKETS_MS.length; i += 1) {
    lines.push(
      `http_request_duration_seconds_bucket{le="${(DURATION_BUCKETS_MS[i] / 1000).toFixed(2)}"} ${durationBucketCounts[i]}`
    );
  }
  lines.push(`http_request_duration_seconds_bucket{le="+Inf"} ${durationCount}`);
  lines.push(`http_request_duration_seconds_sum ${durationSumSec.toFixed(6)}`);
  lines.push(`http_request_duration_seconds_count ${durationCount}`);

  lines.push(
    '# HELP security_events_total Security-related HTTP event counters',
    '# TYPE security_events_total counter'
  );
  for (const [type, count] of Object.entries(securityEvents)) {
    lines.push(`security_events_total{type="${type}"} ${count}`);
  }

  lines.push(
    '# HELP process_unhandled_errors_total Process crash and transient DB error counters',
    '# TYPE process_unhandled_errors_total counter'
  );
  for (const [type, count] of Object.entries(unhandledErrors)) {
    lines.push(`process_unhandled_errors_total{type="${type}"} ${count}`);
  }

  if (pool) {
    lines.push(
      '# HELP db_pool_connections Sequelize PostgreSQL pool connection counts',
      '# TYPE db_pool_connections gauge',
      `db_pool_connections{state="size"} ${pool.size}`,
      `db_pool_connections{state="available"} ${pool.available}`,
      `db_pool_connections{state="using"} ${pool.using}`,
      `db_pool_connections{state="waiting"} ${pool.waiting}`
    );
  }

  const breakers = getAllBreakerStates();
  if (breakers.length) {
    lines.push(
      '# HELP circuit_breaker_state External dependency circuit breaker state (0=closed,1=half_open,2=open)',
      '# TYPE circuit_breaker_state gauge'
    );
    for (const b of breakers) {
      const safeName = String(b.name).replace(/"/g, '\\"');
      lines.push(`circuit_breaker_state{name="${safeName}"} ${b.stateNum}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

module.exports = {
  startEventLoopMonitor,
  stopEventLoopMonitor,
  incInflight,
  decInflight,
  getInflight,
  recordHttpRequest,
  recordSecurityEvent,
  recordUnhandledError,
  getDbPoolStats,
  getRuntimeSnapshot,
  renderPrometheusMetrics,
};
