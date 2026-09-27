// 只读预发布容量检查。必须显式确认目标环境；不打印令牌或响应内容。
import { performance } from 'node:perf_hooks';

function intEnv(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} 必须是 ${min}–${max} 之间的整数`);
  }
  return value;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil((p / 100) * sorted.length) - 1]);
}

async function main() {
  if (process.env.LOAD_ACK_STAGING !== '1') {
    throw new Error('仅限隔离预发布环境；确认后设置 LOAD_ACK_STAGING=1');
  }
  const rawBase = process.env.LOAD_BASE_URL;
  if (!rawBase) throw new Error('缺少 LOAD_BASE_URL');
  const base = new URL(rawBase);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('LOAD_BASE_URL 必须是不含账号密码的 HTTP(S) 地址');
  }
  const paths = (process.env.LOAD_PATHS || '/api/health')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (
    !paths.length ||
    paths.some((p) => !p.startsWith('/api/') || p.startsWith('//') || p.includes('..'))
  ) {
    throw new Error('LOAD_PATHS 只能包含 /api/ 下的只读路径');
  }

  const concurrency = intEnv('LOAD_CONCURRENCY', 5, 1, 20);
  const durationSeconds = intEnv('LOAD_DURATION_SECONDS', 30, 1, 120);
  const thinkMs = intEnv('LOAD_THINK_MS', 200, 0, 5000);
  const maxP95Ms = intEnv('LOAD_MAX_P95_MS', 2000, 1, 30000);
  const maxErrorPercent = intEnv('LOAD_MAX_ERROR_PERCENT', 1, 0, 100);
  const token = process.env.LOAD_TOKEN || '';
  const deadline = Date.now() + durationSeconds * 1000;
  const latencies = [];
  const counts = { requests: 0, ok: 0, error: 0, networkError: 0 };
  const perPath = Object.fromEntries(paths.map((path) => [path, { requests: 0, error: 0 }]));
  let nextPath = 0;

  async function worker() {
    while (Date.now() < deadline) {
      const path = paths[nextPath++ % paths.length];
      const started = performance.now();
      let ok = false;
      try {
        const response = await fetch(new URL(path, base), {
          method: 'GET',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(10000),
          cache: 'no-store',
          redirect: 'manual',
        });
        await response.arrayBuffer();
        ok = response.ok;
      } catch {
        counts.networkError += 1;
      }
      latencies.push(performance.now() - started);
      counts.requests += 1;
      perPath[path].requests += 1;
      if (ok) counts.ok += 1;
      else {
        counts.error += 1;
        perPath[path].error += 1;
      }
      if (thinkMs) await new Promise((resolve) => setTimeout(resolve, thinkMs));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const errorPercent = counts.requests ? (counts.error / counts.requests) * 100 : 100;
  const p95Ms = percentile(latencies, 95);
  const report = {
    base: base.origin,
    concurrency,
    durationSeconds,
    paths: perPath,
    ...counts,
    errorPercent: Math.round(errorPercent * 100) / 100,
    p50Ms: percentile(latencies, 50),
    p95Ms,
    thresholds: { maxErrorPercent, maxP95Ms },
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!counts.requests || errorPercent > maxErrorPercent || p95Ms > maxP95Ms) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
