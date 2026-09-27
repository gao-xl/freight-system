import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'load-check.mjs');

function run(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { env: { ...process.env, ...env } });
    let output = '';
    let error = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (error += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output, error }));
  });
}

test('容量工具只对显式确认的目标发送 GET，并输出汇总', async () => {
  let requests = 0;
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    requests += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"status":"up"}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const result = await run({
      LOAD_ACK_STAGING: '1',
      LOAD_BASE_URL: `http://127.0.0.1:${server.address().port}`,
      LOAD_PATHS: '/api/health',
      LOAD_CONCURRENCY: '2',
      LOAD_DURATION_SECONDS: '1',
      LOAD_THINK_MS: '50',
      LOAD_MAX_P95_MS: '30000',
    });
    assert.equal(result.code, 0, result.error);
    const report = JSON.parse(result.output);
    assert.ok(requests > 0);
    assert.equal(report.error, 0);
    assert.equal(report.concurrency, 2);
  } finally {
    server.close();
    await once(server, 'close');
  }
});

test('未确认预发布环境时拒绝执行', async () => {
  const result = await run({ LOAD_ACK_STAGING: '0', LOAD_BASE_URL: 'http://127.0.0.1:1' });
  assert.equal(result.code, 1);
  assert.match(result.error, /隔离预发布环境/);
});

test('登录重定向不能被误算作成功请求', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(302, { Location: '/login' });
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const result = await run({
      LOAD_ACK_STAGING: '1',
      LOAD_BASE_URL: `http://127.0.0.1:${server.address().port}`,
      LOAD_DURATION_SECONDS: '1',
      LOAD_THINK_MS: '50',
    });
    assert.equal(result.code, 1);
    const report = JSON.parse(result.output);
    assert.ok(report.error > 0);
    assert.equal(report.ok, 0);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
