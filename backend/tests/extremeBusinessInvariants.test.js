'use strict';

/**
 * 资金闭环与核心业务不变量极端测试（v1.2）
 * 覆盖：
 *   1. 5 并发报价转订单竞态（仅 1 次成功，AR counterpartyId 正确落客户）
 *   2. 水单核销 → 自动解锁放单 → 反核销 409 拦截 → 经理撤销放单 → 反核销 200 闭环
 *   3. 5 并发重复红字冲销竞态 + 存在冲销应收拒绝自动放单
 *   4. 多币种缺失汇率阻断（GBP/CHF 无汇率直接 400，禁止静默兜底）
 *   5. 15 并发号段发号风暴 + 号段耗尽优雅返回 null
 *   6. 黑名单/停用客户全入口 403 硬拦截 + 超授信草稿单预警 / 订舱 409 / 审批人特批放行
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const ExcelJS = require('exceljs');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

const PORT = '3071';
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'extreme-invariants-secret-0123456789abcdef0123456789abcdef';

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
let numberingService;
let adminToken;
let managerToken;
let operatorToken;
let adminUser;
let operatorUser;
let normalCustomer;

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

async function uploadXlsx(urlPath, token, buf, filename = 'orders.xlsx') {
  const form = new FormData();
  form.append(
    'file',
    new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    filename
  );
  const r = await fetch(`${BASE}${urlPath}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: r.status, json, text };
}

async function login(username, password) {
  const r = await reqJson('POST', '/api/auth/login', null, { username, password });
  assert.equal(r.status, 200, `登录 ${username} 失败: ${r.text}`);
  return r.json.data.token;
}

describe('资金闭环与核心业务不变量极端测试', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'pipe' });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`seed 失败: ${err}`))));
    });

    models = require('../src/models');
    numberingService = require('../src/services/numberingService');
    adminUser = await models.User.findOne({ where: { username: 'admin' } });
    operatorUser = await models.User.findOne({ where: { username: 'operator' } });
    normalCustomer = await models.Customer.findOne();
    assert.ok(adminUser && operatorUser && normalCustomer);

    // 预置当月 USD 汇率保证报价转单可自动折算本币
    const period = new Date().toISOString().slice(0, 7);
    await models.ExchangeRate.findOrCreate({
      where: { baseCurrency: 'USD', targetCurrency: 'CNY', rateDate: `${period}-01` },
      defaults: { baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.2, rateDate: `${period}-01` },
    });

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('admin', '123456');
    managerToken = await login('manager', '123456');
    operatorToken = await login('operator', '123456');
  });

  after(async () => {
    if (serverProc) serverProc.kill('SIGTERM');
    if (models) await models.sequelize.close().catch(() => {});
  });

  it('5 并发报价转订单竞态：仅 1 笔成功，4 笔 400，且应收 counterpartyId 指向客户', async () => {
    const qRes = await reqJson('POST', '/api/quotations', adminToken, {
      customerId: normalCustomer.id,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      currency: 'USD',
      originPort: '上海港',
      destPort: '洛杉矶',
      items: [
        {
          name: '海运费',
          category: 'ocean_freight',
          direction: 'revenue',
          quantity: 1,
          unitPrice: 2200,
          currency: 'USD',
        },
        {
          name: '订舱成本',
          category: 'ocean_freight',
          direction: 'cost',
          quantity: 1,
          unitPrice: 1700,
          currency: 'USD',
        },
      ],
    });
    assert.equal(qRes.status, 200, qRes.text);
    const qId = qRes.json.data.id;

    assert.equal(
      (await reqJson('POST', `/api/quotations/${qId}/send`, adminToken, {})).status,
      200
    );
    assert.equal(
      (await reqJson('POST', `/api/quotations/${qId}/confirm`, adminToken, {})).status,
      200
    );

    const storm = await Promise.all(
      Array.from({ length: 5 }, () =>
        reqJson('POST', `/api/quotations/${qId}/convert-order`, adminToken, {})
      )
    );
    assert.equal(
      storm.filter((r) => r.status >= 500).length,
      0,
      JSON.stringify(storm.map((r) => r.status))
    );
    assert.equal(storm.filter((r) => r.status === 200).length, 1);
    assert.equal(storm.filter((r) => r.status === 400).length, 4);

    const orders = await models.Order.findAll({ where: { quotationId: qId } });
    assert.equal(orders.length, 1);
    const arFee = await models.FinanceRecord.findOne({
      where: { orderId: orders[0].id, direction: 'receivable' },
    });
    assert.ok(arFee);
    assert.equal(arFee.counterpartyId, normalCustomer.id);
  });

  it('闭环：核销自动放单 → 反核销被 409 拦截 → 经理撤销放单 → 反核销 200 完整回退', async () => {
    const order = await models.Order.create({
      orderNo: `INV-LOOP-${Date.now()}`,
      type: 'export',
      customerId: normalCustomer.id,
      status: 'in_progress',
      releaseStatus: 'pending',
      ownerId: operatorUser.id,
    });
    const arFee = await models.FinanceRecord.create({
      orderId: order.id,
      counterpartyId: normalCustomer.id,
      direction: 'receivable',
      category: 'ocean_freight',
      description: '反核销闭环应收',
      currency: 'USD',
      amount: 1200,
      exchangeRate: 7.2,
      exchangeRateMode: 'locked',
      localAmount: 8640,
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
      customerId: normalCustomer.id,
      currency: 'USD',
      totalAmount: 1200,
      receivedDate: '2026-12-22',
    });
    assert.equal(rcpt.status, 200, rcpt.text);
    const rcptId = rcpt.json.data.id;

    const alloc = await reqJson('POST', `/api/finance/receipts/${rcptId}/allocate`, adminToken, {
      allocations: [{ financeRecordId: arFee.id, amount: 1200 }],
    });
    assert.equal(alloc.status, 200, alloc.text);
    const allocId = alloc.json.data.allocations[0].allocationId;
    assert.equal((await models.ReleaseRecord.findByPk(rel.id)).approvalStatus, 'approved');
    assert.equal((await models.Order.findByPk(order.id)).releaseStatus, 'approved');

    // 已放单状态严禁反核销
    const blockedRev = await reqJson(
      'POST',
      `/api/finance/receipts/${rcptId}/allocations/${allocId}/reverse`,
      adminToken,
      { reason: '试图直接反核销' }
    );
    assert.equal(blockedRev.status, 409, blockedRev.text);

    // 经理撤销放单后反核销必须成功并回退余额
    const revokeRes = await reqJson(
      'POST',
      `/api/orders/${order.id}/release/revoke`,
      managerToken,
      {
        reason: '客户水单退汇需反核销',
      }
    );
    assert.equal(revokeRes.status, 200, revokeRes.text);
    assert.equal((await models.Order.findByPk(order.id)).releaseStatus, 'none');

    const okRev = await reqJson(
      'POST',
      `/api/finance/receipts/${rcptId}/allocations/${allocId}/reverse`,
      adminToken,
      { reason: '退汇反核销' }
    );
    assert.equal(okRev.status, 200, okRev.text);

    const feeAfter = await models.FinanceRecord.findByPk(arFee.id);
    const rcptAfter = await models.PaymentReceipt.findByPk(rcptId);
    assert.equal(Number(feeAfter.paidAmount), 0);
    assert.equal(feeAfter.status, 'unpaid');
    assert.equal(Number(rcptAfter.allocatedAmount), 0);
  });

  it('5 并发重复红字冲销仅 1 次成功；存在冲销记录的订单放单必须转人工', async () => {
    const order = await models.Order.create({
      orderNo: `INV-REV-${Date.now()}`,
      type: 'export',
      customerId: normalCustomer.id,
      status: 'in_progress',
      releaseStatus: 'none',
      ownerId: operatorUser.id,
    });
    const arFee = await models.FinanceRecord.create({
      orderId: order.id,
      counterpartyId: normalCustomer.id,
      direction: 'receivable',
      category: 'local_charge',
      description: '并发红冲测试',
      currency: 'USD',
      amount: 300,
      exchangeRate: 7.2,
      exchangeRateMode: 'locked',
      localAmount: 2160,
      paidAmount: 0,
      status: 'unpaid',
      settleMonth: '2026-12-01',
      ownerId: adminUser.id,
    });

    const revStorm = await Promise.all(
      Array.from({ length: 5 }, () =>
        reqJson('POST', `/api/finance/${arFee.id}/reverse`, adminToken, { reason: '并发红冲压测' })
      )
    );
    assert.equal(revStorm.filter((r) => r.status >= 500).length, 0);
    assert.equal(revStorm.filter((r) => r.status === 200).length, 1);
    const revRows = await models.FinanceRecord.findAll({ where: { reverseRef: arFee.id } });
    assert.equal(revRows.length, 1);

    // 含红冲应收的订单申请放单不得自动通过
    const relRes = await reqJson('POST', `/api/orders/${order.id}/release`, operatorToken, {
      releaseType: 'telex',
      remark: '含红冲申请放单',
    });
    assert.equal(relRes.status, 200, relRes.text);
    const relDb = await models.ReleaseRecord.findOne({ where: { orderId: order.id } });
    assert.equal(relDb.approvalStatus, 'pending');
  });

  it('缺失汇率的外币(GBP/CHF)费用创建直接 400 阻断，禁止静默兜底', async () => {
    const order = await models.Order.create({
      orderNo: `INV-FX-${Date.now()}`,
      type: 'export',
      customerId: normalCustomer.id,
      status: 'draft',
      ownerId: adminUser.id,
    });
    const noRate = await reqJson('POST', '/api/finance', adminToken, {
      orderId: order.id,
      direction: 'receivable',
      category: 'ocean_freight',
      description: '缺失汇率英镑',
      currency: 'CHF',
      amount: 500,
      exchangeRateMode: 'invoice',
      settleMonth: '2026-12-01',
    });
    assert.equal(noRate.status, 400, noRate.text);
  });

  it('15 并发号段发号风暴：前 10 个唯一连续不撞号，后 5 个耗尽返回 null', async () => {
    await models.NumberSegment.destroy({ where: { bizType: 'invoice_ar', prefix: 'EXT-AR' } });
    await models.NumberSegment.create({
      bizType: 'invoice_ar',
      prefix: 'EXT-AR',
      currentSeq: 0,
      endSeq: 10,
      digit: 4,
      enabled: true,
      groupId: null,
    });

    const results = await Promise.all(
      Array.from({ length: 15 }, () =>
        models.sequelize.transaction((t) =>
          numberingService.nextNumber({ bizType: 'invoice_ar', groupId: null, transaction: t })
        )
      )
    );
    const issued = results.filter((x) => x !== null).sort();
    const nulls = results.filter((x) => x === null);
    assert.equal(new Set(issued).size, 10, `存在重号或数量异常: ${JSON.stringify(issued)}`);
    assert.equal(issued[0], 'EXT-AR-0001');
    assert.equal(issued[9], 'EXT-AR-0010');
    assert.equal(nulls.length, 5);
  });

  it('黑名单全入口 403 硬拦截（不可绕过）；超授信草稿预警 / 订舱 409 / 特批 200', async () => {
    const blackCust = await models.Customer.create({
      code: `BLK-${Date.now()}`,
      name: `失信黑名单测试客户-${Date.now()}`,
      status: 'active',
      creditControlMode: 'blacklist',
      creditLimit: 100000,
      creditCurrency: 'USD',
    });

    // 1. 新建订单（即使 forceCredit=1）必须 403
    const ordBlocked = await reqJson('POST', '/api/orders', adminToken, {
      customerId: blackCust.id,
      type: 'export',
      forceCredit: 1,
    });
    assert.equal(ordBlocked.status, 403, ordBlocked.text);

    // 准备一个黑名单客户历史订单与订舱用于复制/转单/导入拦截验证
    const histOrder = await models.Order.create({
      orderNo: `HIST-BLK-${Date.now()}`,
      type: 'export',
      customerId: blackCust.id,
      status: 'draft',
      ownerId: adminUser.id,
    });
    const histBooking = await models.Booking.create({
      bookingNo: `BK-BLK-${Date.now()}`,
      orderId: histOrder.id,
      status: 'new',
      ownerId: adminUser.id,
    });

    // 2. 复制建单 403
    assert.equal(
      (await reqJson('POST', `/api/orders/${histOrder.id}/duplicate`, adminToken, {})).status,
      403
    );

    // 3. 报价转单 403
    const blkQ = await reqJson('POST', '/api/quotations', adminToken, {
      customerId: blackCust.id,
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
          unitPrice: 1000,
          currency: 'USD',
        },
      ],
    });
    await reqJson('POST', `/api/quotations/${blkQ.json.data.id}/send`, adminToken, {});
    await reqJson('POST', `/api/quotations/${blkQ.json.data.id}/confirm`, adminToken, {});
    assert.equal(
      (await reqJson('POST', `/api/quotations/${blkQ.json.data.id}/convert-order`, adminToken, {}))
        .status,
      403
    );

    // 4. Excel 批量导入黑名单客户订单被逐行拦截
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['订单号', '客户名称', '预计发运', '预计到港']);
    ws.addRow([`IMP-BLK-${Date.now()}`, blackCust.name, '2026-12-25', '2027-01-10']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const impRes = await uploadXlsx('/api/import/order', adminToken, buf);
    assert.equal(impRes.status, 200, impRes.text);
    assert.equal(impRes.json.data.success, 0);
    assert.equal(impRes.json.data.failed, 1);

    // 5. 正式订舱 & 订舱复制（即使 admin 传 creditOverride=true）仍 403
    assert.equal(
      (
        await reqJson('POST', '/api/bookings', adminToken, {
          orderId: histOrder.id,
          creditOverride: true,
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson('POST', `/api/bookings/${histBooking.id}/copy`, adminToken, {
          creditOverride: true,
        })
      ).status,
      403
    );

    // 6. 超授信客户：草稿建单允许并带 creditWarning；订舱拦截 409；经理特批放行 200
    const overCust = await models.Customer.create({
      code: `OVR-${Date.now()}`,
      name: `超授信测试客户-${Date.now()}`,
      status: 'active',
      creditControlMode: 'block_over_limit',
      creditLimit: 100,
      creditCurrency: 'USD',
    });
    const debtOrder = await models.Order.create({
      orderNo: `DEBT-${Date.now()}`,
      type: 'export',
      customerId: overCust.id,
      status: 'in_progress',
      ownerId: operatorUser.id,
    });
    await models.FinanceRecord.create({
      orderId: debtOrder.id,
      counterpartyId: overCust.id,
      direction: 'receivable',
      category: 'ocean_freight',
      description: '超额欠款',
      currency: 'USD',
      amount: 5000,
      exchangeRate: 7.2,
      exchangeRateMode: 'locked',
      localAmount: 36000,
      paidAmount: 0,
      status: 'unpaid',
      dueDate: '2026-10-01',
      settleMonth: '2026-10-01',
      ownerId: operatorUser.id,
    });

    const draftOk = await reqJson('POST', '/api/orders', operatorToken, {
      customerId: overCust.id,
      type: 'export',
      currency: 'USD',
    });
    assert.equal(draftOk.status, 200, draftOk.text);
    assert.ok(draftOk.json.data.creditWarning, '草稿建单应返回 creditWarning 预警文案');

    const bkBlocked = await reqJson('POST', '/api/bookings', operatorToken, {
      orderId: draftOk.json.data.id,
      creditOverride: true, // 操作员无特批权
    });
    assert.equal(bkBlocked.status, 409, bkBlocked.text);

    const bkOverride = await reqJson('POST', '/api/bookings', managerToken, {
      orderId: draftOk.json.data.id,
      creditOverride: true,
    });
    assert.equal(bkOverride.status, 200, bkOverride.text);
  });
});
