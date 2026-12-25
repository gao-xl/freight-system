'use strict';

/**
 * 全路由畸形参数 Fuzzing × 零信任脱敏全矩阵 × sales self 隔离测试（v1.2）
 * 覆盖：
 *   1. 扫描 33 个控制器代表接口（非法 ID / SQLi 字符 / 类型混淆 body），断言零 500 崩溃
 *   2. 全面验证本轮新加固的报价/对账/对账单/发票/收付款/水单/账期接口脱敏（零 AR/毛利泄漏）
 *   3. 验证 sales 角色 self 数据隔离（无法读取/修改/转化他人报价与统计全量）
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

const PORT = '3072';
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'extreme-fuzz-matrix-secret-0123456789abcdef0123456789abcdef';

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET,
  TEST_SEED_MUST_CHANGE_PASSWORD: 'false',
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || '5433',
  DB_NAME: process.env.TEST_DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || 'freight',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || '',
  PORT,
  TEAM_MODE: 'multi',
  PORT_SVC_URL: '',
  CUSTOMS_SVC_URL: '',
  FINANCE_SVC_URL: '',
  BACKUP_AUTO: 'off',
};

Object.assign(process.env, env);

let serverProc;
let serverStderr = '';
let models;
let adminToken;
let operatorToken;
let sales1Token;
let sales2Token;
let baseCustomer;
let adminUser;

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`服务启动超时:\n${serverStderr.slice(-2000)}`);
}

async function reqJson(method, urlPath, token, body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: r.status, headers: r.headers, json, text };
}

async function login(username, password) {
  const r = await reqJson('POST', '/api/auth/login', null, { username, password });
  assert.equal(r.status, 200, `登录 ${username} 失败: ${r.text}`);
  return r.json.data.token;
}

describe('全路由畸形参数 Fuzzing × 零信任脱敏全矩阵 × sales 隔离', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'pipe' });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`seed 失败: ${err}`))));
    });

    models = require('../src/models');
    adminUser = await models.User.findOne({ where: { username: 'admin' } });
    baseCustomer = await models.Customer.findOne();
    const salesRole = await models.Role.findOne({ where: { code: 'sales' } });
    const pwd = await bcrypt.hash('123456', 10);

    for (const uname of ['sales_a', 'sales_b']) {
      const [u] = await models.User.findOrCreate({
        where: { username: uname },
        defaults: {
          username: uname,
          name: uname,
          role: 'sales',
          password: pwd,
          status: 'active',
          mustChangePassword: false,
        },
      });
      await models.UserRole.findOrCreate({
        where: { userId: u.id, roleId: salesRole.id },
        defaults: { userId: u.id, roleId: salesRole.id },
      });
    }

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('admin', '123456');
    operatorToken = await login('operator', '123456');
    sales1Token = await login('sales_a', '123456');
    sales2Token = await login('sales_b', '123456');
  });

  after(async () => {
    if (serverProc) serverProc.kill('SIGTERM');
    if (models) await models.sequelize.close().catch(() => {});
  });

  it('全控制器畸形 ID / 查询参数 / 类型混淆 Body Fuzz 扫描：零 500 崩溃', async () => {
    const getEndpoints = [
      '/api/orders',
      '/api/orders/abc',
      '/api/orders/-1',
      '/api/orders/2147483647',
      '/api/orders/abc/flow',
      '/api/orders/abc/timeline',
      '/api/orders/abc/profit',
      '/api/customers',
      '/api/customers/abc',
      '/api/suppliers',
      '/api/suppliers/abc',
      '/api/bookings',
      '/api/bookings/abc',
      '/api/customs',
      '/api/customs/abc',
      '/api/documents',
      '/api/documents/abc',
      '/api/quotations',
      '/api/quotations/abc',
      '/api/quotations/stats',
      '/api/quotation-templates',
      '/api/fee-templates',
      '/api/finance',
      '/api/finance/abc',
      '/api/finance/summary',
      '/api/finance/currency-summary?base=INVALID',
      '/api/finance/monthly-trend?year=abc',
      '/api/finance/profit-compare?type=xyz',
      '/api/finance/aging',
      '/api/finance/statement?month=bad-month',
      '/api/finance/reconcile?orderId=abc&customerId=xyz',
      '/api/finance/invoices',
      '/api/finance/payments',
      '/api/finance/receipts',
      '/api/finance/periods?year=abc',
      '/api/debit-notes',
      '/api/debit-notes/abc',
      '/api/bills-of-lading',
      '/api/bills-of-lading/abc',
      '/api/containers',
      '/api/release',
      '/api/exchange-rates',
      '/api/ports',
      '/api/dashboard',
      '/api/dashboard/metrics',
      '/api/dashboard/aging',
      '/api/dashboard/sales-performance',
      '/api/dashboard/team-workload',
      '/api/search?keyword=%25_%27%22',
      '/api/workbench/sales',
      '/api/workbench/operator',
      '/api/workbench/finance',
      '/api/workbench/manager',
      '/api/workbench/nonexistent',
      '/api/system/ui-config',
      '/api/system/health',
      '/api/system/security-check',
      '/api/users',
      '/api/roles',
      '/api/groups',
      '/api/ai/tasks',
      '/api/ai/providers',
      '/api/ai/modules',
      '/api/automation/rules',
      '/api/import/templates/unknown_biz',
    ];

    const failures500 = [];
    for (const ep of getEndpoints) {
      const r = await reqJson('GET', ep, adminToken);
      if (r.status >= 500) {
        failures500.push({ method: 'GET', ep, status: r.status, body: r.text.slice(0, 200) });
      }
    }

    const postEndpoints = [
      ['/api/orders/batch-delete', { ids: 'not-an-array' }],
      ['/api/orders/batch-advance', { ids: null, node: 'booked' }],
      ['/api/orders/batch-status', { ids: [1], status: 'invalid' }],
      ['/api/finance/batch', { orderId: 'abc', items: null }],
      ['/api/finance/batch-writeoff', { ids: 'bad', amount: -1 }],
      ['/api/release/batch-approve', { ids: 'bad' }],
      ['/api/exchange-rates/convert', { amount: 'NaN', from: 'XXX', to: 'YYY' }],
    ];
    for (const [ep, body] of postEndpoints) {
      const r = await reqJson('POST', ep, adminToken, body);
      if (r.status >= 500) {
        failures500.push({ method: 'POST', ep, status: r.status, body: r.text.slice(0, 200) });
      }
    }

    assert.equal(
      failures500.length,
      0,
      `发现 ${failures500.length} 个 500 崩溃端点:\n${JSON.stringify(failures500, null, 2)}`
    );
  });

  it('全矩阵脱敏扫描：报价/对账/对账单/发票/收付款/水单/账期在 operator 下零 AR/毛利泄漏', async () => {
    const q = await models.Quotation.findOne({
      include: [{ model: models.QuotationItem, as: 'items' }],
    });
    assert.ok(q, '需存在种子报价单');
    const arRec = await models.FinanceRecord.findOne({ where: { direction: 'receivable' } });
    assert.ok(arRec);
    await models.Invoice.create({
      invoiceNo: `INV-AR-MASK-${Date.now()}`,
      invoiceType: 'receivable',
      orderId: arRec.orderId,
      customerId: baseCustomer.id,
      amount: 5500,
      taxAmount: 0,
      totalAmount: 5500,
      currency: 'USD',
      status: 'issued',
    });
    const rcpt = await models.PaymentReceipt.create({
      receiptNo: `RCPT-MASK-${Date.now()}`,
      customerId: baseCustomer.id,
      currency: 'USD',
      totalAmount: 3000,
      allocatedAmount: 1000,
      receivedDate: '2026-12-22',
    });
    await models.PaymentRecord.create({
      code: `REC-MASK-${Date.now()}`,
      direction: 'received',
      customerId: baseCustomer.id,
      currency: 'USD',
      amount: 3000,
      appliedAmount: 1000,
    });

    // admin 切 operator 视角验证全部脱敏端点
    const hdr = { 'X-Active-Role': 'operator' };

    const qList = await reqJson('GET', '/api/quotations', adminToken, undefined, hdr);
    assert.equal(qList.status, 200);
    assert.ok(
      qList.json.data.list.every((row) => row._profitMasked === true && row.totalAmount === null)
    );

    const qDetail = await reqJson('GET', `/api/quotations/${q.id}`, adminToken, undefined, hdr);
    assert.equal(qDetail.status, 200);
    assert.equal(qDetail.json.data.totalAmount, null);
    assert.equal(qDetail.json.data.profitAmount, null);
    for (const it of qDetail.json.data.items || []) {
      if (it.direction === 'revenue') assert.equal(it.amount, null);
    }

    const qStats = await reqJson('GET', '/api/quotations/stats', adminToken, undefined, hdr);
    assert.equal(qStats.status, 200);
    assert.equal(qStats.json.data.totalAmount, null);

    const rec = await reqJson('GET', '/api/finance/reconcile', adminToken, undefined, hdr);
    assert.equal(rec.status, 200);
    assert.equal(rec.json.data._profitMasked, true);
    assert.equal(rec.json.data.receivable, null);

    const curRec = await reqJson(
      'GET',
      '/api/finance/currency-reconcile?base=USD',
      adminToken,
      undefined,
      hdr
    );
    assert.equal(curRec.status, 200);
    assert.equal(curRec.json.data._profitMasked, true);

    assert.equal(
      (await reqJson('GET', '/api/finance/reconcile/receivable', adminToken, undefined, hdr)).json
        .data._profitMasked,
      true
    );
    assert.equal(
      (await reqJson('GET', '/api/finance/reconcile/per-shipment', adminToken, undefined, hdr)).json
        .data._profitMasked,
      true
    );
    assert.equal(
      (await reqJson('GET', '/api/finance/reconcile/export?type=ar', adminToken, undefined, hdr))
        .status,
      403
    );
    assert.equal(
      (await reqJson('GET', '/api/finance/reconcile/export?type=ap', adminToken, undefined, hdr))
        .status,
      200
    );

    const stmt = await reqJson(
      'GET',
      `/api/finance/statement?month=${new Date().toISOString().slice(0, 7)}`,
      adminToken,
      undefined,
      hdr
    );
    assert.equal(stmt.status, 200);
    assert.ok(stmt.json.data.list.every((g) => g.receivable === null && g.balance === null));

    const inv = await reqJson('GET', '/api/finance/invoices', adminToken, undefined, hdr);
    assert.equal(inv.status, 200);
    for (const row of inv.json.data.list) {
      if (row.invoiceType === 'receivable') assert.equal(row.amount, null);
    }

    const pay = await reqJson('GET', '/api/finance/payments', adminToken, undefined, hdr);
    assert.equal(pay.status, 200);
    for (const row of pay.json.data.list) {
      if (row.direction === 'received') assert.equal(row.amount, null);
    }

    const rcpts = await reqJson('GET', '/api/finance/receipts', adminToken, undefined, hdr);
    assert.equal(rcpts.status, 200);
    assert.equal(rcpts.json.data._profitMasked, true);
    assert.ok(rcpts.json.data.list.every((r) => r.totalAmount === null));

    const rcptOne = await reqJson(
      'GET',
      `/api/finance/receipts/${rcpt.id}`,
      adminToken,
      undefined,
      hdr
    );
    assert.equal(rcptOne.status, 200);
    assert.equal(rcptOne.json.data.totalAmount, null);

    // operator 自身（非 admin）同样无法通过报价接口读到卖价与毛利
    const opQ = await reqJson('GET', '/api/quotations', operatorToken);
    assert.equal(opQ.status, 200);
    assert.ok(
      opQ.json.data.list.every((row) => row._profitMasked === true && row.totalAmount === null)
    );

    const periods = await reqJson(
      'GET',
      '/api/finance/periods?year=2026',
      adminToken,
      undefined,
      hdr
    );
    assert.equal(periods.status, 200);
    assert.ok(periods.json.data.every((p) => p._profitMasked === true && p.receivable === null));

    void adminUser;
  });

  it('sales self 数据隔离：sales_b 无法读/改/转化 sales_a 的报价单且 stats 仅统计本人', async () => {
    const q1 = await reqJson('POST', '/api/quotations', sales1Token, {
      customerId: baseCustomer.id,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      currency: 'USD',
      items: [
        {
          name: '海运费',
          category: 'ocean_freight',
          direction: 'revenue',
          quantity: 1,
          unitPrice: 1800,
          currency: 'USD',
        },
      ],
    });
    assert.equal(q1.status, 200, q1.text);
    const qId = q1.json.data.id;

    // sales_b 访问 sales_a 的报价必须 404
    assert.equal((await reqJson('GET', `/api/quotations/${qId}`, sales2Token)).status, 404);
    assert.equal(
      (await reqJson('PUT', `/api/quotations/${qId}`, sales2Token, { remark: '越权修改' })).status,
      404
    );
    assert.equal(
      (await reqJson('POST', `/api/quotations/${qId}/convert-order`, sales2Token, {})).status,
      404
    );

    // stats 按 self 范围隔离：sales_b 不得看到 sales_a 的报价
    const s1 = await reqJson('GET', '/api/quotations/stats', sales1Token);
    const s2 = await reqJson('GET', '/api/quotations/stats', sales2Token);
    assert.equal(s1.status, 200);
    assert.equal(s2.status, 200);
    assert.ok(s1.json.data.total >= 1);
    assert.equal(s2.json.data.total, 0);
  });
});
