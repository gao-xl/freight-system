'use strict';

/**
 * 极端边界、并发竞态、零信任旁路攻击与故障注入模拟测试（v1.2）
 * 覆盖 5 大极端场景：
 *   1. 零信任脱敏旁路探测、Excel 二进制导出脱敏、请求头伪造与原型污染
 *   2. 10 并发水单超额核销风暴、8 并发重复放单申请、自审拦截、6 并发放单审批竞态
 *   3. 金融精度/畸形输入、差 1 分钱不解锁边界、放单后篡改拦截、锁账期拦截
 *   4. 订单状态机越级/重复/非法节点、流程中途停用 bl_customs、ui-config 畸形 fuzz 与多模块 403 拦截
 *   5. 伪造 JWT、令牌版本号即时吊销、SQLi/XSS/极端分页参数
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs');
const bcrypt = require('bcryptjs');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

const PORT = '3068';
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'extreme-chaos-test-secret-0123456789abcdef0123456789abcdef';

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
let managerToken;
let operatorToken;
let financeToken;
let adminUser;
let operatorUser;
let baseCustomer;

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

async function reqBinary(urlPath, token, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  const r = await fetch(`${BASE}${urlPath}`, { headers });
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, buf };
}

async function login(username, password) {
  const r = await reqJson('POST', '/api/auth/login', null, { username, password });
  assert.equal(r.status, 200, `登录 ${username} 失败: ${r.text}`);
  return r.json.data.token;
}

describe('极端边界、并发竞态、零信任旁路攻击与故障注入模拟测试', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'pipe' });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`seed 失败: ${err}`))));
    });

    models = require('../src/models');
    adminUser = await models.User.findOne({ where: { username: 'admin' } });
    operatorUser = await models.User.findOne({ where: { username: 'operator' } });
    baseCustomer = await models.Customer.findOne();
    assert.ok(adminUser && operatorUser && baseCustomer);

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('admin', '123456');
    managerToken = await login('manager', '123456');
    operatorToken = await login('operator', '123456');
    financeToken = await login('finance', '123456');
  });

  after(async () => {
    if (serverProc) serverProc.kill('SIGTERM');
    if (models) await models.sequelize.close().catch(() => {});
  });

  // =========================================================================
  // Suite 1: Zero-Trust Desensitization Side-Channel & Bypass Attacks
  // =========================================================================
  describe('Suite 1 — 零信任脱敏旁路探测、Excel 二进制校验与权限逃逸防护', () => {
    let arRec;
    let apRec;
    let sampleOrder;

    before(async () => {
      sampleOrder = await models.Order.create({
        orderNo: `CH-MASK-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        totalAmount: 9800,
        ownerId: operatorUser.id,
      });
      arRec = await models.FinanceRecord.create({
        orderId: sampleOrder.id,
        counterpartyId: baseCustomer.id,
        direction: 'receivable',
        category: 'ocean_freight',
        description: '敏感海运应收',
        currency: 'USD',
        amount: 9800,
        exchangeRate: 7.2,
        exchangeRateMode: 'locked',
        localAmount: 70560,
        paidAmount: 0,
        status: 'unpaid',
        dueDate: '2026-12-01',
        settleMonth: '2026-12-01',
        ownerId: operatorUser.id,
      });
      apRec = await models.FinanceRecord.create({
        orderId: sampleOrder.id,
        direction: 'payable',
        category: 'ocean_freight',
        description: '船司应付成本',
        currency: 'USD',
        amount: 6100,
        exchangeRate: 7.2,
        exchangeRateMode: 'locked',
        localAmount: 43920,
        paidAmount: 0,
        status: 'unpaid',
        dueDate: '2026-12-01',
        settleMonth: '2026-12-01',
        ownerId: operatorUser.id,
      });
    });

    it('operator 枚举单条费用与冲销关联时 AR 严格脱敏、AP 完整保留', async () => {
      const arRes = await reqJson('GET', `/api/finance/${arRec.id}`, operatorToken);
      assert.equal(arRes.status, 200, arRes.text);
      assert.equal(arRes.json.data._profitMasked, true);
      assert.equal(arRes.json.data.amount, null);
      assert.equal(arRes.json.data.localAmount, null);

      const apRes = await reqJson('GET', `/api/finance/${apRec.id}`, operatorToken);
      assert.equal(apRes.status, 200, apRes.text);
      assert.equal(Number(apRes.json.data.amount), 6100);

      const revRes = await reqJson('GET', `/api/finance/${arRec.id}/reversals`, operatorToken);
      assert.equal(revRes.status, 200, revRes.text);
      assert.ok(Array.isArray(revRes.json.data.reversals));
    });

    it('脱敏视角下 POST /api/finance/batch 禁止批量写入应收(403)，放行应付(200)', async () => {
      const blocked = await reqJson(
        'POST',
        '/api/finance/batch',
        adminToken,
        {
          orderId: sampleOrder.id,
          items: [
            {
              direction: 'receivable',
              description: '偷写应收',
              amount: 100,
              currency: 'USD',
              exchangeRate: 7.2,
            },
          ],
        },
        { 'X-Active-Role': 'operator' }
      );
      assert.equal(blocked.status, 403, blocked.text);

      const allowed = await reqJson(
        'POST',
        '/api/finance/batch',
        adminToken,
        {
          orderId: sampleOrder.id,
          items: [
            {
              direction: 'payable',
              description: '操作录成本',
              amount: 200,
              currency: 'USD',
              exchangeRate: 7.2,
            },
          ],
        },
        { 'X-Active-Role': 'operator' }
      );
      assert.equal(allowed.status, 200, allowed.text);
    });

    it('所有聚合与看板旁路接口均严格脱敏且无 AR/毛利泄漏', async () => {
      const trend = await reqJson('GET', '/api/finance/monthly-trend?year=2026', operatorToken);
      assert.equal(trend.status, 200, trend.text);
      assert.ok(
        trend.json.data.every(
          (m) => m.receivable === null && m.profit === null && m._profitMasked === true
        )
      );

      const curSum = await reqJson('GET', '/api/finance/currency-summary?base=USD', operatorToken);
      assert.equal(curSum.status, 200, curSum.text);
      assert.equal(curSum.json.data._profitMasked, true);
      assert.equal(curSum.json.data.total.receivable, null);
      assert.ok(
        curSum.json.data.list.every((r) => r.receivable === null && r.receivableBase === null)
      );

      const finAging = await reqJson('GET', '/api/finance/aging', operatorToken);
      assert.equal(finAging.status, 200, finAging.text);
      assert.equal(finAging.json.data._profitMasked, true);

      const ordProfit = await reqJson('GET', `/api/orders/${sampleOrder.id}/profit`, operatorToken);
      assert.equal(ordProfit.status, 200, ordProfit.text);
      assert.equal(ordProfit.json.data._profitMasked, true);
      assert.equal(ordProfit.json.data.profit, null);
      assert.equal(ordProfit.json.data.receivable, null);

      const profSum = await reqJson(
        'GET',
        '/api/orders/profit-summary?groupBy=customer',
        operatorToken
      );
      assert.equal(profSum.status, 200, profSum.text);
      assert.equal(profSum.json.data._profitMasked, true);
      assert.ok(profSum.json.data.list.every((x) => x.profit === null && x.receivable === null));

      const recent = await reqJson('GET', '/api/dashboard/recent-orders?limit=5', operatorToken);
      assert.equal(recent.status, 200, recent.text);
      assert.ok(recent.json.data.every((o) => o._profitMasked === true && o.totalAmount === null));

      const dashAging = await reqJson('GET', '/api/dashboard/aging', operatorToken);
      assert.equal(dashAging.status, 200, dashAging.text);
      assert.equal(dashAging.json.data._profitMasked, true);
      assert.equal(dashAging.json.data.totalUnpaid, null);

      const salesPerf = await reqJson('GET', '/api/dashboard/sales-performance', operatorToken);
      assert.equal(salesPerf.status, 200, salesPerf.text);
      assert.equal(salesPerf.json.data._profitMasked, true);
      assert.ok(salesPerf.json.data.list.every((x) => x.margin === null));
    });

    it('Excel 二进制导出校验：orders.xlsx 不含「金额」列，finance.xlsx 不含「应收」行', async () => {
      const ordXlsx = await reqBinary('/api/orders/export', operatorToken);
      assert.equal(ordXlsx.status, 200);
      const wb1 = new ExcelJS.Workbook();
      await wb1.xlsx.load(ordXlsx.buf);
      const headers1 = wb1.worksheets[0].getRow(1).values.filter(Boolean).map(String);
      assert.equal(
        headers1.includes('金额'),
        false,
        `orders.xlsx 不应包含金额列: ${headers1.join(',')}`
      );

      const finXlsx = await reqBinary('/api/finance/export', operatorToken);
      assert.equal(finXlsx.status, 200);
      const wb2 = new ExcelJS.Workbook();
      await wb2.xlsx.load(finXlsx.buf);
      const ws2 = wb2.worksheets[0];
      const headers2 = ws2.getRow(1).values.map((v) => String(v || ''));
      const dirCol = headers2.indexOf('方向');
      assert.ok(dirCol > 0);
      for (let i = 2; i <= ws2.rowCount; i += 1) {
        assert.notEqual(String(ws2.getRow(i).getCell(dirCol).value || ''), '应收');
      }
    });

    it('恶意 X-Active-Role 请求头注入及非管理员篡改装配接口全部被拦截', async () => {
      for (const evil of ['admin', 'manager', '__proto__', 'constructor', "' OR 1=1;--"]) {
        const r = await reqJson('GET', `/api/orders/${sampleOrder.id}`, operatorToken, undefined, {
          'X-Active-Role': evil,
        });
        assert.equal(r.status, 200, `header=${evil} status=${r.status}`);
        assert.equal(r.json.data._profitMasked, true, `header=${evil} 不得越权解除脱敏`);
        assert.equal(r.json.data.totalAmount, null);
      }
      assert.equal(
        (
          await reqJson('PUT', '/api/system/ui-config/modules', operatorToken, {
            quotations: false,
          })
        ).status,
        403
      );
      assert.equal(
        (
          await reqJson('PUT', '/api/system/ui-config/roles/operator', operatorToken, {
            hideProfit: false,
          })
        ).status,
        403
      );
      assert.equal(
        (await reqJson('POST', '/api/system/ui-config/reset', operatorToken)).status,
        403
      );
      assert.equal(
        (await reqJson('PUT', '/api/system/ui-config/modules', financeToken, { quotations: false }))
          .status,
        403
      );
    });
  });

  // =========================================================================
  // Suite 2: Extreme Concurrency & Race Condition Storms
  // =========================================================================
  describe('Suite 2 — 极端并发竞态与行锁风暴 (Promise.all)', () => {
    it('10 并发水单超额核销风暴：仅 1 笔成功，9 笔拦截，零 500 且绝不超核', async () => {
      const order = await models.Order.create({
        orderNo: `CH-RACE-RCPT-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        ownerId: adminUser.id,
      });
      const arFee = await models.FinanceRecord.create({
        orderId: order.id,
        counterpartyId: baseCustomer.id,
        direction: 'receivable',
        category: 'ocean_freight',
        description: '并发核销测试应收',
        currency: 'USD',
        amount: 1000,
        exchangeRate: 7.2,
        exchangeRateMode: 'locked',
        localAmount: 7200,
        paidAmount: 0,
        status: 'unpaid',
        settleMonth: '2026-12-01',
        ownerId: adminUser.id,
      });
      const rcptRes = await reqJson('POST', '/api/finance/receipts', adminToken, {
        customerId: baseCustomer.id,
        currency: 'USD',
        totalAmount: 1000,
        receivedDate: '2026-12-22',
        bankRef: `RACE-BANK-${Date.now()}`,
      });
      assert.equal(rcptRes.status, 200, rcptRes.text);
      const rcptId = rcptRes.json.data.id;

      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          reqJson('POST', `/api/finance/receipts/${rcptId}/allocate`, adminToken, {
            allocations: [{ financeRecordId: arFee.id, amount: 600 }],
          })
        )
      );
      const okCount = results.filter((r) => r.status === 200).length;
      const err500Count = results.filter((r) => r.status >= 500).length;
      assert.equal(
        err500Count,
        0,
        `不应出现 500 错误: ${JSON.stringify(results.map((r) => r.status))}`
      );
      assert.equal(okCount, 1, `10 并发 $600 核销 $1000 水单必须仅 1 笔成功，实际 ${okCount}`);

      const rcptDb = await models.PaymentReceipt.findByPk(rcptId);
      const feeDb = await models.FinanceRecord.findByPk(arFee.id);
      assert.equal(Number(rcptDb.allocatedAmount), 600);
      assert.equal(Number(feeDb.paidAmount), 600);
    });

    it('8 并发重复放单申请 + 申请人自审拦截 + 6 并发审批竞态', async () => {
      const order1 = await models.Order.create({
        orderNo: `CH-RACE-REL1-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        releaseStatus: 'none',
        ownerId: operatorUser.id,
      });

      const applyStorm = await Promise.all(
        Array.from({ length: 8 }, () =>
          reqJson('POST', `/api/orders/${order1.id}/release`, operatorToken, {
            releaseType: 'telex',
            remark: '并发申请压测',
          })
        )
      );
      assert.equal(applyStorm.filter((r) => r.status >= 500).length, 0);
      assert.equal(applyStorm.filter((r) => r.status === 200).length, 1);
      const pendingRows = await models.ReleaseRecord.findAll({
        where: { orderId: order1.id, approvalStatus: 'pending' },
      });
      assert.equal(pendingRows.length, 1);
      const relId = pendingRows[0].id;

      // 6 并发审批风暴：仅 1 次成功
      const approveStorm = await Promise.all(
        Array.from({ length: 6 }, () =>
          reqJson('POST', `/api/release/${relId}/approve`, managerToken, {
            approve: true,
            remark: '并发审批核验',
          })
        )
      );
      assert.equal(approveStorm.filter((r) => r.status >= 500).length, 0);
      assert.equal(approveStorm.filter((r) => r.status === 200).length, 1);

      // 自审拦截：manager 申请的放单自己审批必须返回 403
      const order2 = await models.Order.create({
        orderNo: `CH-SELF-APP-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        releaseStatus: 'none',
        ownerId: adminUser.id,
      });
      const selfApply = await reqJson('POST', `/api/orders/${order2.id}/release`, managerToken, {
        releaseType: 'original',
        remark: '经理自己申请',
      });
      assert.equal(selfApply.status, 200, selfApply.text);
      const selfRel = await models.ReleaseRecord.findOne({
        where: { orderId: order2.id, approvalStatus: 'pending' },
      });
      assert.ok(selfRel);
      const selfApprove = await reqJson(
        'POST',
        `/api/release/${selfRel.id}/approve`,
        managerToken,
        {
          approve: true,
          remark: '试图自审',
        }
      );
      assert.equal(selfApprove.status, 403, selfApprove.text);
    });
  });

  // =========================================================================
  // Suite 3: Financial Precision, 1-Cent Boundary, Release Lock & Locked Period
  // =========================================================================
  describe('Suite 3 — 金融精度边界、差 1 分钱防解锁、放单锁与锁账期拦截', () => {
    it('畸形金额/小数超位/异币种/空核销全部拒绝且零 500', async () => {
      const badReceipts = [
        { totalAmount: 0 },
        { totalAmount: -50 },
        { totalAmount: 'NaN' },
        { totalAmount: 10.999 },
        { totalAmount: 1e25 },
      ];
      for (const patch of badReceipts) {
        const r = await reqJson('POST', '/api/finance/receipts', adminToken, {
          customerId: baseCustomer.id,
          currency: 'USD',
          receivedDate: '2026-12-22',
          ...patch,
        });
        assert.ok(r.status >= 400 && r.status < 500, `期望 4xx，实际 ${r.status}: ${r.text}`);
      }

      const cnyRcpt = await reqJson('POST', '/api/finance/receipts', adminToken, {
        customerId: baseCustomer.id,
        currency: 'CNY',
        totalAmount: 5000,
        receivedDate: '2026-12-22',
      });
      assert.equal(cnyRcpt.status, 200);
      const rid = cnyRcpt.json.data.id;

      const emptyAlloc = await reqJson(
        'POST',
        `/api/finance/receipts/${rid}/allocate`,
        adminToken,
        {
          allocations: [],
        }
      );
      assert.ok(emptyAlloc.status >= 400 && emptyAlloc.status < 500);

      const nonExistFee = await reqJson(
        'POST',
        `/api/finance/receipts/${rid}/allocate`,
        adminToken,
        {
          allocations: [{ financeRecordId: 9999999, amount: 100 }],
        }
      );
      assert.ok(nonExistFee.status >= 400 && nonExistFee.status < 500);

      const order = await models.Order.create({
        orderNo: `CH-CUR-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        ownerId: adminUser.id,
      });
      const usdFee = await models.FinanceRecord.create({
        orderId: order.id,
        direction: 'receivable',
        category: 'ocean_freight',
        description: 'USD 应收',
        currency: 'USD',
        amount: 500,
        exchangeRate: 7.2,
        exchangeRateMode: 'locked',
        localAmount: 3600,
        paidAmount: 0,
        status: 'unpaid',
        settleMonth: '2026-12-01',
        ownerId: adminUser.id,
      });
      const crossCur = await reqJson('POST', `/api/finance/receipts/${rid}/allocate`, adminToken, {
        allocations: [{ financeRecordId: usdFee.id, amount: 100 }],
      });
      assert.equal(crossCur.status, 400, crossCur.text);
    });

    it('差 1 分钱边界：$999.99 不解锁，补齐 $0.01 后自动解锁；解锁后严禁篡改/删除/冲销应收', async () => {
      const order = await models.Order.create({
        orderNo: `CH-CENT-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        releaseStatus: 'pending',
        ownerId: adminUser.id,
      });
      const arFee = await models.FinanceRecord.create({
        orderId: order.id,
        counterpartyId: baseCustomer.id,
        direction: 'receivable',
        category: 'ocean_freight',
        description: '1分钱边界测试',
        currency: 'USD',
        amount: 1000,
        exchangeRate: 7.2,
        exchangeRateMode: 'locked',
        localAmount: 7200,
        paidAmount: 0,
        status: 'unpaid',
        settleMonth: '2026-12-01',
        ownerId: adminUser.id,
      });
      const rel = await models.ReleaseRecord.create({
        orderId: order.id,
        releaseType: 'telex',
        operatorId: operatorUser.id,
        operatorName: operatorUser.name,
        approvalStatus: 'pending',
      });
      const rcpt = await reqJson('POST', '/api/finance/receipts', adminToken, {
        customerId: baseCustomer.id,
        currency: 'USD',
        totalAmount: 1000,
        receivedDate: '2026-12-22',
      });
      const rcptId = rcpt.json.data.id;

      // 核销 999.99（仍差 0.01）
      const a1 = await reqJson('POST', `/api/finance/receipts/${rcptId}/allocate`, adminToken, {
        allocations: [{ financeRecordId: arFee.id, amount: 999.99 }],
      });
      assert.equal(a1.status, 200, a1.text);
      assert.equal((await models.ReleaseRecord.findByPk(rel.id)).approvalStatus, 'pending');

      // 补齐 0.01 -> 自动解锁批准
      const a2 = await reqJson('POST', `/api/finance/receipts/${rcptId}/allocate`, adminToken, {
        allocations: [{ financeRecordId: arFee.id, amount: 0.01 }],
      });
      assert.equal(a2.status, 200, a2.text);
      assert.equal((await models.ReleaseRecord.findByPk(rel.id)).approvalStatus, 'approved');
      assert.equal((await models.Order.findByPk(order.id)).releaseStatus, 'approved');

      // 放单批准后：新增/调增/冲销/删除应收全部必须被拦截
      const addAr = await reqJson('POST', '/api/finance', adminToken, {
        orderId: order.id,
        direction: 'receivable',
        category: 'local_charge',
        description: '偷补应收',
        amount: 500,
        currency: 'USD',
        exchangeRate: 7.2,
        settleMonth: '2026-12-01',
      });
      assert.ok(addAr.status >= 400 && addAr.status < 500, addAr.text);

      const updAr = await reqJson('PUT', `/api/finance/${arFee.id}`, adminToken, { amount: 2000 });
      assert.ok(updAr.status >= 400 && updAr.status < 500, updAr.text);

      const revAr = await reqJson('POST', `/api/finance/${arFee.id}/reverse`, adminToken, {
        reason: '偷冲销',
      });
      assert.ok(revAr.status >= 400 && revAr.status < 500, revAr.text);

      const delAr = await reqJson('DELETE', `/api/finance/${arFee.id}`, adminToken);
      assert.ok(delAr.status >= 400 && delAr.status < 500, delAr.text);
    });

    it('已锁账期间(2026-11)拦截新增费用与水单登记', async () => {
      await models.AccountingPeriod.findOrCreate({
        where: { periodCode: '2026-11' },
        defaults: {
          periodCode: '2026-11',
          year: 2026,
          month: 11,
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          status: 'locked',
        },
      });
      await models.AccountingPeriod.update(
        { status: 'locked' },
        { where: { periodCode: '2026-11' } }
      );

      const order = await models.Order.create({
        orderNo: `CH-LOCK-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'in_progress',
        ownerId: adminUser.id,
      });
      const finBlocked = await reqJson('POST', '/api/finance', adminToken, {
        orderId: order.id,
        direction: 'payable',
        category: 'other',
        description: '锁账期写费用',
        amount: 100,
        currency: 'USD',
        exchangeRate: 7.2,
        settleMonth: '2026-11-15',
      });
      assert.ok(finBlocked.status >= 400 && finBlocked.status < 500, finBlocked.text);

      const rcptBlocked = await reqJson('POST', '/api/finance/receipts', adminToken, {
        customerId: baseCustomer.id,
        currency: 'USD',
        totalAmount: 500,
        receivedDate: '2026-11-15',
      });
      assert.ok(rcptBlocked.status >= 400 && rcptBlocked.status < 500, rcptBlocked.text);
    });
  });

  // =========================================================================
  // Suite 4: Order State Machine Violations, Mid-Flight Module Toggle & Fuzz
  // =========================================================================
  describe('Suite 4 — 订单状态机防呆、运行中热停用模块与配置 Fuzzing', () => {
    it('禁止越级跳节点、禁止重复推进、禁止非法节点名；停用 bl_customs 后可跳过报关完结订单', async () => {
      const order = await models.Order.create({
        orderNo: `CH-FLOW-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'draft',
        ownerId: adminUser.id,
      });

      assert.equal(
        (await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, { node: 'loaded' }))
          .status,
        400
      );
      assert.equal(
        (
          await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
            node: 'delivered',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
            node: '__invalid__',
          })
        ).status,
        400
      );

      assert.equal(
        (await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, { node: 'booked' }))
          .status,
        200
      );
      assert.equal(
        (await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, { node: 'booked' }))
          .status,
        400
      );
      assert.equal(
        (await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, { node: 'gate_in' }))
          .status,
        200
      );

      // 运行中热停用 bl_customs
      const off = await reqJson('PUT', '/api/system/ui-config/modules', adminToken, {
        bl_customs: false,
      });
      assert.equal(off.status, 200);

      // 跳过报关节点直接推进 loaded -> shipped -> arrived -> delivered -> completed
      const rLoaded = await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
        node: 'loaded',
      });
      assert.equal(rLoaded.status, 200, rLoaded.text);
      const rShipped = await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
        node: 'shipped',
      });
      if (rShipped.status === 200) {
        assert.equal(
          (
            await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
              node: 'arrived',
            })
          ).status,
          200
        );
      } else {
        // 如果 export 节点序列不含 shipped，则直接推进 arrived
        assert.equal(
          (
            await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
              node: 'arrived',
            })
          ).status,
          200
        );
      }
      const rDone = await reqJson('POST', `/api/orders/${order.id}/advance`, adminToken, {
        node: 'delivered',
      });
      assert.equal(rDone.status, 200, rDone.text);
      assert.equal((await models.Order.findByPk(order.id)).status, 'completed');

      await reqJson('PUT', '/api/system/ui-config/modules', adminToken, { bl_customs: true });
    });

    it('ui-config 畸形参数 fuzzing 免疫原型污染，且 4 大可扩展模块关闭均返回 403 MODULE_DISABLED', async () => {
      const fuzzMod = await reqJson('PUT', '/api/system/ui-config/modules', adminToken, {
        orders_core: false,
        crm_suppliers: false,
        fake_mod: false,
        __proto__: { polluted: true },
      });
      assert.equal(fuzzMod.status, 200);
      assert.equal(fuzzMod.json.data.modules.orders_core, true);
      assert.equal(fuzzMod.json.data.modules.crm_suppliers, true);
      assert.equal({}.polluted, undefined);

      assert.equal(
        (
          await reqJson('PUT', '/api/system/ui-config/roles/unknown_xyz', adminToken, {
            hideProfit: false,
          })
        ).status,
        404
      );

      const fuzzRole = await reqJson('PUT', '/api/system/ui-config/roles/sales', adminToken, {
        homeRoute: 'javascript:alert(1)',
        widgets: ['evil_widget'],
        menus: ['evil_menu'],
      });
      assert.equal(fuzzRole.status, 200);
      assert.equal(fuzzRole.json.data.roleConfig.homeRoute, '/workbench/sales');
      assert.deepEqual(fuzzRole.json.data.roleConfig.widgets, []);
      assert.deepEqual(fuzzRole.json.data.roleConfig.menus, []);

      // 批量停用 4 大模块并验证接口级 403 MODULE_DISABLED
      const disableAll = await reqJson('PUT', '/api/system/ui-config/modules', adminToken, {
        release_lock: false,
        forceDisableReleaseLock: true,
        bl_customs: false,
        advanced_finance: false,
        ai_copilot: false,
      });
      assert.equal(disableAll.status, 200);

      const ord = await models.Order.create({
        orderNo: `CH-MOD-${Date.now()}`,
        type: 'export',
        customerId: baseCustomer.id,
        status: 'draft',
        ownerId: adminUser.id,
      });
      const rRel = await reqJson('POST', `/api/orders/${ord.id}/release`, adminToken, {
        releaseType: 'telex',
      });
      assert.equal(rRel.status, 403);
      assert.equal(rRel.json.errorCode, 'MODULE_DISABLED');

      const rBl = await reqJson('POST', '/api/bills-of-lading', adminToken, {
        orderId: ord.id,
        blType: 'house',
      });
      assert.equal(rBl.status, 403);
      assert.equal(rBl.json.errorCode, 'MODULE_DISABLED');

      const rInv = await reqJson('POST', '/api/finance/invoices', adminToken, {
        invoiceType: 'receivable',
      });
      assert.equal(rInv.status, 403);
      assert.equal(rInv.json.errorCode, 'MODULE_DISABLED');

      const rAi = await reqJson('POST', '/api/ai/extract', adminToken, {});
      assert.equal(rAi.status, 403);
      assert.equal(rAi.json.errorCode, 'MODULE_DISABLED');

      assert.equal((await reqJson('POST', '/api/system/ui-config/reset', adminToken)).status, 200);
    });
  });

  // =========================================================================
  // Suite 5: Auth Forgery, Instant Token Revocation & SQLi/XSS/Pagination Fuzz
  // =========================================================================
  describe('Suite 5 — JWT 伪造拦截、即时吊销与 SQLi/XSS/极端分页 fuzzing', () => {
    it('伪造算法/错误密钥/错误签发方/畸形 Bearer Token 一律返回 401', async () => {
      const badTokens = [
        'not-a-jwt',
        jwt.sign({ id: adminUser.id, role: 'admin' }, 'wrong-secret', {
          issuer: 'freight-system',
          audience: 'freight-web',
        }),
        jwt.sign({ id: adminUser.id, role: 'admin' }, JWT_SECRET, {
          issuer: 'evil-issuer',
          audience: 'freight-web',
        }),
        `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${Buffer.from(
          JSON.stringify({ id: adminUser.id, role: 'admin' })
        ).toString('base64url')}.`,
      ];
      for (const tok of badTokens) {
        const r = await reqJson('GET', '/api/orders', tok);
        assert.equal(r.status, 401, `坏 token 应返回 401，实际 ${r.status}`);
      }
    });

    it('禁用账号/递增 tokenVersion 后旧 JWT 立即失效返回 401', async () => {
      const pwd = await bcrypt.hash('TempPass123!', 10);
      const [tempUser] = await models.User.findOrCreate({
        where: { username: 'chaos_revoke_user' },
        defaults: {
          username: 'chaos_revoke_user',
          name: '吊销测试用户',
          role: 'operator',
          password: pwd,
          status: 'active',
          mustChangePassword: false,
        },
      });
      await tempUser.update({ status: 'active', tokenVersion: 0, password: pwd });
      const opRole = await models.Role.findOne({ where: { code: 'operator' } });
      await models.UserRole.findOrCreate({
        where: { userId: tempUser.id, roleId: opRole.id },
        defaults: { userId: tempUser.id, roleId: opRole.id },
      });

      const tok = await login('chaos_revoke_user', 'TempPass123!');
      assert.equal((await reqJson('GET', '/api/orders', tok)).status, 200);

      // 管理员禁用账号（应触发 tokenVersion/authCache 失效）
      const disableRes = await reqJson('PUT', `/api/users/${tempUser.id}`, adminToken, {
        status: 'disabled',
      });
      assert.equal(disableRes.status, 200, disableRes.text);
      assert.equal((await reqJson('GET', '/api/orders', tok)).status, 401);
    });

    it('SQLi / XSS / 极端分页参数不崩溃且正确钳制分页边界', async () => {
      const sqli = await reqJson(
        'GET',
        `/api/orders?keyword=${encodeURIComponent("' OR 1=1;--")}&page=-50&pageSize=9999999`,
        adminToken
      );
      assert.equal(sqli.status, 200, sqli.text);
      assert.equal(sqli.json.data.page, 1);
      assert.ok(sqli.json.data.pageSize <= 500);

      const xss = await reqJson(
        'GET',
        `/api/search?keyword=${encodeURIComponent('%_\'"<script>alert(1)</script>')}&limit=99999`,
        adminToken
      );
      assert.equal(xss.status, 200, xss.text);
      assert.ok(Array.isArray(xss.json.data.orders));
    });
  });
});
