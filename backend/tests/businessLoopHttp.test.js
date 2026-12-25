'use strict';

// 跨实体业务闭环漏洞修复回归测试（HTTP 集成，需连 PostgreSQL 测试库）
// 覆盖五类深层业务漏洞修复后的真实接口行为：
//   1 孤儿账务：有费用/已放单的订单不可删除；已放单/已收付的订单不可直接取消；名下有订单的客户不可删除
//   2 核销：跨币种 1:1 核销被拒绝；直接核销登记收付款流水
//   3 发票：作废发票释放费用发票号（解除“已开票”死锁）
//   4 事后篡改：终态订单的订单要素、提单、报关单不可改写；分单不能自环
//   5 第二轮：批量订舱门禁与归属 / 费用通用编辑禁写结算字段 / 红字冲销拦截部分核销 /
//     信用字段限财务修改 / 节点接口防呆 / 已取消订单不可推进
// 运行：node --test tests/businessLoopHttp.test.js
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test') });
const PORT = '3067';
const BASE = `http://localhost:${PORT}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET: 'test-secret-do-not-use-in-prod-' + Math.random().toString(36).slice(2),
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || '5432',
  DB_NAME: process.env.TEST_DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || 'freight',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || '',
  PORT,
  PORT_SVC_URL: '',
  CUSTOMS_SVC_URL: '',
  FINANCE_SVC_URL: '',
};
for (const k of ['DB_DIALECT', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']) {
  process.env[k] = env[k];
}

let serverProc;
let serverStderr = '';
let adminToken;

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* 未就绪 */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`服务在 ${timeoutMs}ms 内未启动。stderr:\n${serverStderr.slice(-2000)}`);
}

async function login(username) {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: '123456' }),
  });
  const j = await r.json();
  assert.equal(j.code, 0, `登录失败 ${username}: ${j.message}`);
  return j.data.token;
}

async function api(method, p, token, body) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let j = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* 非 JSON */
  }
  return { status: r.status, text, j };
}

const da = () => require('../src/services/dataAccess');
const tag = () => `BL${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;

async function mkOrder(overrides = {}) {
  const { Order, Customer } = da();
  const customer = await Customer.findOne({ order: [['id', 'ASC']] });
  return Order.create({
    orderNo: tag(),
    customerId: customer.id,
    type: 'export',
    mode: 'sea',
    serviceType: 'fcl',
    status: 'draft',
    releaseStatus: 'none',
    groupId: null,
    ownerId: null,
    cargoDesc: '业务闭环回归',
    ...overrides,
  });
}

async function mkFee(orderId, extra = {}) {
  const { FinanceRecord } = da();
  return FinanceRecord.create({
    orderId,
    direction: 'receivable',
    category: 'other',
    description: `闭环回归费用 ${tag()}`,
    amount: 1000,
    currency: 'USD',
    status: 'unpaid',
    groupId: null,
    ownerId: null,
    ...extra,
  });
}

describe('跨实体业务闭环漏洞修复回归', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const s = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'inherit' });
      s.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('seed 失败 code=' + code))
      );
    });
    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env, stdio: 'pipe' });
    serverProc.stdout.on('data', () => {});
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();
    adminToken = await login('admin');
    const { User } = da();
    const adminUser = await User.findOne({ where: { username: 'admin' } });
    if (adminUser) await adminUser.update({ mustChangePassword: false });
    adminToken = await login('admin');
  });

  after(async () => {
    if (serverProc) {
      try {
        serverProc.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
    try {
      await require('../src/models').sequelize.close();
    } catch {
      /* ignore */
    }
  });

  test('1.1 有费用记录的订单不可单删/批删，干净订单可删除', async () => {
    const billed = await mkOrder();
    await mkFee(billed.id);
    const single = await api('DELETE', `/api/orders/${billed.id}`, adminToken);
    assert.equal(single.status, 409, `单删应 409：${single.text}`);
    assert.match(single.j.message, /费用记录 1 条/);
    const batch = await api('POST', '/api/orders/batch-delete', adminToken, { ids: [billed.id] });
    assert.equal(batch.status, 409, `批删应 409：${batch.text}`);
    assert.ok(await da().Order.findByPk(billed.id), '订单不应被删除');

    const clean = await mkOrder();
    const okDel = await api('POST', '/api/orders/batch-delete', adminToken, { ids: [clean.id] });
    assert.equal(okDel.status, 200, `干净订单批删应 200：${okDel.text}`);
    assert.equal(okDel.j.data.deleted, 1);
  });

  test('1.2 已批准放单、已有实收的订单不可批量置为取消', async () => {
    const released = await mkOrder({ status: 'in_progress', releaseStatus: 'approved' });
    const paid = await mkOrder({ status: 'in_progress' });
    await mkFee(paid.id, { paidAmount: 400, status: 'partial' });
    const clean = await mkOrder({ status: 'in_progress' });
    const res = await api('POST', '/api/orders/batch-status', adminToken, {
      ids: [released.id, paid.id, clean.id],
      status: 'cancelled',
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.j.data.ok, 1, `仅干净订单可取消：${res.text}`);
    const failed = Object.fromEntries(res.j.data.failedList.map((f) => [f.id, f.message]));
    assert.match(failed[released.id], /放单/);
    assert.match(failed[paid.id], /实收\/实付/);
    await released.reload();
    await paid.reload();
    assert.notEqual(released.status, 'cancelled');
    assert.notEqual(paid.status, 'cancelled');
  });

  test('1.3 名下仍有订单的客户不可删除', async () => {
    const { Customer } = da();
    const order = await mkOrder();
    const customer = await Customer.findByPk(order.customerId);
    const res = await api('DELETE', `/api/customers/${customer.id}`, adminToken);
    assert.equal(res.status, 409, `应 409：${res.text}`);
    assert.match(res.j.message, /订单/);
    assert.ok(await Customer.findByPk(customer.id), '客户不应被删除');
  });

  test('2.1 到账 CNY 不能核销 USD 应收（禁止跨币种 1:1 错核）', async () => {
    const order = await mkOrder();
    const fee = await mkFee(order.id);
    const bad = await api('POST', '/api/finance/payments', adminToken, {
      customerId: order.customerId,
      direction: 'received',
      amount: 1000,
      currency: 'CNY',
      financeIds: [fee.id],
    });
    assert.equal(bad.status, 400, `跨币种应 400：${bad.text}`);
    await fee.reload();
    assert.equal(Number(fee.paidAmount), 0, '跨币种核销不得改写已收金额');
    assert.equal(fee.status, 'unpaid');

    const good = await api('POST', '/api/finance/payments', adminToken, {
      customerId: order.customerId,
      direction: 'received',
      amount: 1000,
      currency: 'USD',
      financeIds: [fee.id],
    });
    assert.equal(good.status, 200, `同币种应 200：${good.text}`);
    await fee.reload();
    assert.equal(fee.status, 'paid');
    assert.equal(good.j.data.payment.currency, 'USD');
  });

  test('2.2 直接核销与批量核销均登记收付款流水', async () => {
    const { PaymentRecord } = da();
    const order = await mkOrder();
    const [feeA, feeB] = [await mkFee(order.id), await mkFee(order.id)];
    const beforeCount = await PaymentRecord.count();

    const single = await api('POST', `/api/finance/${feeA.id}/writeoff`, adminToken, {
      amount: 1000,
    });
    assert.equal(single.status, 200, single.text);
    const batch = await api('POST', '/api/finance/batch-writeoff', adminToken, { ids: [feeB.id] });
    assert.equal(batch.status, 200, batch.text);
    assert.equal(batch.j.data.done, 1);

    const afterCount = await PaymentRecord.count();
    assert.equal(afterCount - beforeCount, 2, '两笔核销各应登记一条收付款流水');
  });

  test('3.1 作废发票后释放费用发票号，原费用可重新开票', async () => {
    const { Invoice, FinanceRecord } = da();
    const order = await mkOrder();
    const invoiceNo = `AR-TEST-${tag()}`;
    const fee = await mkFee(order.id, { invoiceNo });
    const inv = await Invoice.create({
      invoiceNo,
      invoiceType: 'receivable',
      orderId: order.id,
      customerId: order.customerId,
      amount: 1000,
      currency: 'USD',
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 1000,
      items: JSON.stringify([{ financeId: fee.id, amount: 1000 }]),
      status: 'issued',
    });
    const res = await api('POST', `/api/finance/invoices/${inv.id}/cancel`, adminToken);
    assert.equal(res.status, 200, `作废应 200：${res.text}`);
    await inv.reload();
    assert.equal(inv.status, 'cancelled');
    const fresh = await FinanceRecord.findByPk(fee.id);
    assert.equal(fresh.invoiceNo, null, '作废后费用发票号必须清空');
    const again = await api('POST', '/api/finance/invoices/cancel', adminToken);
    assert.ok(again.status === 404 || again.status === 405, '静态路由不应误作废其他发票');
  });

  test('3.2 手工开票拒绝非正金额与越界税率', async () => {
    const zero = await api('POST', '/api/finance/invoices', adminToken, {
      invoiceType: 'receivable',
      customerId: 1,
      amount: 0,
      taxRate: 0,
    });
    assert.equal(zero.status, 400, `零金额应 400：${zero.text}`);
    const negTax = await api('POST', '/api/finance/invoices', adminToken, {
      invoiceType: 'receivable',
      customerId: 1,
      amount: 100,
      taxRate: -5,
    });
    assert.equal(negTax.status, 400, `负税率应 400：${negTax.text}`);
  });

  test('4.1 已完结订单不可改写 MBL/毛重，仅可改备注', async () => {
    const order = await mkOrder({ status: 'completed', mblNo: 'MBLORIG' });
    const tamper = await api('PUT', `/api/orders/${order.id}`, adminToken, {
      mblNo: 'MBLTAMPERED',
      cargoWeight: 999,
    });
    assert.equal(tamper.status, 409, `篡改应 409：${tamper.text}`);
    const remark = await api('PUT', `/api/orders/${order.id}`, adminToken, {
      remark: '完结后补充备注',
    });
    assert.equal(remark.status, 200, `改备注应 200：${remark.text}`);
    await order.reload();
    assert.equal(order.mblNo, 'MBLORIG');
  });

  test('4.2 终态订单的提单/箱信息不可改写，分单不能自环或跨订单挂载', async () => {
    const { BillOfLading } = da();
    const done = await mkOrder({ status: 'completed' });
    const blDone = await BillOfLading.create({ blNo: tag(), blType: 'master', orderId: done.id });
    const blRes = await api('PUT', `/api/bills-of-lading/${blDone.id}`, adminToken, {
      consigneeName: '篡改收货人',
    });
    assert.equal(blRes.status, 409, `终态订单提单改写应 409：${blRes.text}`);
    const boxRes = await api('PUT', `/api/orders/${done.id}/containers`, adminToken, {
      items: [{ containerNo: 'CSQU3054383', sizeType: '40HQ', weight: 10 }],
    });
    assert.equal(boxRes.status, 409, `终态订单箱信息改写应 409：${boxRes.text}`);

    const orderA = await mkOrder();
    const orderB = await mkOrder();
    const masterA = await BillOfLading.create({
      blNo: tag(),
      blType: 'master',
      orderId: orderA.id,
    });
    await BillOfLading.create({ blNo: tag(), blType: 'master', orderId: orderB.id });
    const selfLoop = await api('PUT', `/api/bills-of-lading/${masterA.id}`, adminToken, {
      masterBlId: masterA.id,
    });
    assert.equal(selfLoop.status, 400, `自环应 400：${selfLoop.text}`);
    const cross = await api('POST', '/api/bills-of-lading', adminToken, {
      blNo: tag(),
      blType: 'house',
      orderId: orderA.id,
      masterBlId: (await BillOfLading.findOne({ where: { orderId: orderB.id } })).id,
    });
    assert.equal(cross.status, 400, `跨订单挂载应 400：${cross.text}`);
  });

  test('4.3 报关单必须挂载到可见订单，终态订单不可新建/改写报关单', async () => {
    const orphan = await api('POST', '/api/customs', adminToken, {
      orderId: 999999999,
      declNo: tag(),
    });
    assert.equal(orphan.status, 404, `挂载不存在的订单应 404：${orphan.text}`);
    const done = await mkOrder({ status: 'cancelled' });
    const frozen = await api('POST', '/api/customs', adminToken, {
      orderId: done.id,
      declNo: tag(),
    });
    assert.equal(frozen.status, 409, `终态订单新建报关单应 409：${frozen.text}`);
  });

  test('5.1 批量订舱执行授信与冻结门禁，并写入归属', async () => {
    const { Customer, Booking } = da();
    // 超授信且启用硬拦截的客户
    const strict = await Customer.create({
      code: tag(),
      name: `硬拦截客户 ${tag()}`,
      status: 'active',
      creditLimit: 1,
      creditCurrency: 'CNY',
      creditControlMode: 'block_over_limit',
    });
    const overOrder = await mkOrder({ customerId: strict.id });
    await mkFee(overOrder.id, { currency: 'CNY', amount: 500 });
    const frozenOrder = await mkOrder({ status: 'completed' });
    const clean = await mkOrder();

    const blocked = await api('POST', '/api/batch/bookings', adminToken, {
      orderIds: [overOrder.id, frozenOrder.id, clean.id],
      vesselName: 'EVER TEST',
      voyageNo: '001E',
    });
    assert.equal(blocked.status, 409, `含超授信/终态订单应整批 409：${blocked.text}`);
    assert.match(blocked.j.message, /信用/);
    assert.match(blocked.j.message, /已完结/);
    assert.equal(
      await Booking.count({ where: { orderId: clean.id } }),
      0,
      '整批拒绝时不应生成任何订舱'
    );

    const okRes = await api('POST', '/api/batch/bookings', adminToken, { orderIds: [clean.id] });
    assert.equal(okRes.status, 200, `干净订单应 200：${okRes.text}`);
    const created = await Booking.findOne({ where: { orderId: clean.id } });
    assert.ok(created.ownerId != null, '批量订舱必须写入归属人');
  });

  test('5.2 费用记录不能经通用编辑直接改成已收/已开票/伪造冲销', async () => {
    const order = await mkOrder();
    const fee = await mkFee(order.id);
    const paid = await api('PUT', `/api/finance/${fee.id}`, adminToken, {
      paidAmount: 1000,
      status: 'paid',
    });
    assert.equal(paid.status, 400, `直写实收应 400：${paid.text}`);
    const invoiced = await api('PUT', `/api/finance/${fee.id}`, adminToken, {
      invoiceNo: 'AR-FAKE',
    });
    assert.equal(invoiced.status, 400, `直写发票号应 400：${invoiced.text}`);
    const fake = await api('POST', '/api/finance/batch-update', adminToken, {
      ids: [fee.id],
      data: { reversedAt: new Date().toISOString() },
    });
    assert.equal(fake.status, 400, `批量伪造冲销标记应 400：${fake.text}`);
    const direct = await api('POST', '/api/finance', adminToken, {
      orderId: order.id,
      direction: 'receivable',
      category: 'other',
      amount: 50,
      status: 'paid',
    });
    assert.equal(direct.status, 400, `新建即已结清应 400：${direct.text}`);

    const echo = await api('PUT', `/api/finance/${fee.id}`, adminToken, {
      description: '仅改说明',
      status: 'unpaid',
      paidAmount: 0,
    });
    assert.equal(echo.status, 200, `原值回传应 200：${echo.text}`);
    await fee.reload();
    assert.equal(Number(fee.paidAmount), 0);
    assert.equal(fee.invoiceNo, null);
  });

  test('5.3 红字冲销：部分核销记录被拒绝；未核销记录可冲销且冲销记录闭环', async () => {
    const order = await mkOrder();
    const partial = await mkFee(order.id, { paidAmount: 300, status: 'partial' });
    const refused = await api('POST', `/api/finance/${partial.id}/reverse`, adminToken, {
      reason: '回归',
    });
    assert.equal(refused.status, 400, `部分核销记录冲销应 400：${refused.text}`);
    await partial.reload();
    assert.equal(Number(partial.paidAmount), 300, '被拒绝的冲销不得改写已收金额');

    const open = await mkFee(order.id);
    const done = await api('POST', `/api/finance/${open.id}/reverse`, adminToken, {
      reason: '回归冲销',
    });
    assert.equal(done.status, 200, `未核销记录冲销应 200：${done.text}`);
    assert.equal(
      Number(done.j.data.reversed.paidAmount),
      Number(done.j.data.reversed.amount),
      '冲销记录已付金额应等于其金额（同方向红字为负数）'
    );
    // 红字冲销为同方向负数记录：与原记录方向一致、金额为负
    assert.equal(done.j.data.reversed.direction, 'receivable');
    assert.ok(Number(done.j.data.reversed.amount) < 0, '冲销记录金额应为负数');
  });

  test('5.4 信用额度与管控模式仅具备财务编辑权限的角色可修改，操作员仍可改普通资料', async () => {
    const operatorToken = await login('operator');
    const managerToken = await login('manager');
    // 由操作员本人新建客户，确保该客户落在操作员的数据可见范围内；表单默认额度 0 应放行
    const newCustomer = await api('POST', '/api/customers', operatorToken, {
      code: tag(),
      name: `额度客户 ${tag()}`,
      creditLimit: 0,
    });
    assert.equal(newCustomer.status, 200, `操作员新建零额度客户应 200：${newCustomer.text}`);
    const granted = await api('POST', '/api/customers', operatorToken, {
      code: tag(),
      name: `额度客户 ${tag()}`,
      creditLimit: 8000,
    });
    assert.equal(granted.status, 403, `操作员新建时直接授予额度应 403：${granted.text}`);
    const customer = await da().Customer.findByPk(newCustomer.j.data.id);

    const bySales = await api('PUT', `/api/customers/${customer.id}`, operatorToken, {
      creditLimit: 999999,
    });
    assert.equal(bySales.status, 403, `操作员改额度应 403：${bySales.text}`);
    const bySalesMode = await api('PUT', `/api/customers/${customer.id}`, operatorToken, {
      creditControlMode: 'none',
    });
    assert.equal(bySalesMode.status, 403, `操作员改管控模式应 403：${bySalesMode.text}`);
    const salesContact = await api('PUT', `/api/customers/${customer.id}`, operatorToken, {
      contact: '操作员维护联系人',
    });
    assert.equal(salesContact.status, 200, `操作员改联系人应 200：${salesContact.text}`);

    const byFinance = await api('PUT', `/api/customers/${customer.id}`, managerToken, {
      creditLimit: 5000,
    });
    assert.equal(byFinance.status, 200, `财务改额度应 200：${byFinance.text}`);
    await customer.reload();
    assert.equal(Number(customer.creditLimit), 5000);
    assert.notEqual(customer.creditControlMode, 'none', '操作员不得关闭信用硬拦截');
  });

  test('5.6 供应商概览可用，客户信控模式可保存模型枚举值', async () => {
    const supplier = await da().Supplier.findOne();
    assert.ok(supplier, '种子数据应包含供应商');
    const ov = await api('GET', `/api/suppliers/${supplier.id}/overview`, adminToken);
    assert.equal(ov.status, 200, `供应商概览应 200：${ov.text}`);
    assert.ok(ov.j.data && 'payableByCurrency' in ov.j.data && 'aging' in ov.j.data);

    const customer = await da().Customer.findOne();
    for (const mode of ['blacklist', 'warn_only']) {
      const r = await api('PUT', `/api/customers/${customer.id}`, adminToken, {
        creditControlMode: mode,
      });
      assert.equal(r.status, 200, `管理员设置 ${mode} 应 200：${r.text}`);
      await customer.reload();
      assert.equal(customer.creditControlMode, mode);
    }
  });

  test('5.5 节点完成不能跳步，已取消订单不能推进节点', async () => {
    const order = await mkOrder();
    const skip = await api('PUT', `/api/orders/${order.id}/nodes/customs`, adminToken, {
      status: 'done',
    });
    assert.equal(skip.status, 400, `跳步应 400：${skip.text}`);
    const first = await api('PUT', `/api/orders/${order.id}/nodes/booked`, adminToken, {
      status: 'done',
    });
    assert.equal(first.status, 200, `首节点应 200：${first.text}`);
    const unknown = await api('PUT', `/api/orders/${order.id}/nodes/not_a_node`, adminToken, {
      status: 'blocked',
    });
    assert.equal(unknown.status, 400, `未知节点应 400：${unknown.text}`);
    // 回退已到达节点后订单状态须重新推导
    const regress = await api('PUT', `/api/orders/${order.id}/nodes/booked`, adminToken, {
      status: 'pending',
    });
    assert.equal(regress.status, 200, `回退节点应 200：${regress.text}`);
    await order.reload();
    assert.equal(order.status, 'draft', `回退后订单应回到草稿，实际 ${order.status}`);

    const cancelled = await mkOrder({ status: 'cancelled' });
    const advance = await api('POST', `/api/orders/${cancelled.id}/advance`, adminToken, {
      node: 'booked',
    });
    assert.equal(advance.status, 400, `已取消订单推进应 400：${advance.text}`);
    const viaNode = await api('PUT', `/api/orders/${cancelled.id}/nodes/booked`, adminToken, {
      status: 'done',
    });
    assert.equal(viaNode.status, 400, `已取消订单经节点接口推进应 400：${viaNode.text}`);
  });

  // ── 6. 佣金/返佣模块 ──
  async function mkCommissionSupplier(name) {
    const r = await api('POST', '/api/suppliers', adminToken, { code: tag(), name });
    assert.equal(r.status, 200, `新建供应商应 200：${r.text}`);
    return r.j.data.id;
  }

  async function mkCommissionRule(payload) {
    const r = await api('POST', '/api/commission-rules', adminToken, payload);
    assert.equal(r.status, 200, `新建佣金规则应 200：${r.text}`);
    return r.j.data.id;
  }

  async function addOrderFee(orderId, payload) {
    const r = await api('POST', '/api/finance', adminToken, {
      orderId,
      dueDate: '2027-01-31',
      ...payload,
    });
    assert.equal(r.status, 200, `新建费用应 200：${r.text}`);
    return r.j.data.id;
  }

  test('6.1 佣金按规则生成、调整需填原因、确认后进入财务总账且不计入客户应收', async () => {
    const { FinanceRecord, CommissionRecord } = da();
    const { getCustomerCreditSummary } = require('../src/services/currencyService');
    const managerToken = await login('manager');
    const order = await mkOrder({ ownerId: 3 }); // 提成按订单归属业务员生成
    const carrierId = await mkCommissionSupplier('佣金测试承运人');
    const brokerId = await mkCommissionSupplier('佣金测试经纪');
    await addOrderFee(order.id, {
      direction: 'receivable',
      category: 'ocean_freight',
      amount: 1000,
      currency: 'USD',
    });
    await addOrderFee(order.id, {
      direction: 'payable',
      category: 'ocean_freight',
      amount: 500,
      currency: 'USD',
      counterpartyId: carrierId,
    });

    // 应付佣金必须指定受佣供应商
    const invalid = await api('POST', '/api/commission-rules', adminToken, {
      name: '缺受佣方',
      direction: 'payable',
      calcType: 'percent',
      rate: 1,
    });
    assert.equal(invalid.status, 400, `缺受佣方的应付佣金规则应 400：${invalid.text}`);
    await mkCommissionRule({
      name: `承运人返佣 ${tag()}`,
      direction: 'rebate',
      supplierId: carrierId,
      calcType: 'percent',
      rate: 5,
    });
    await mkCommissionRule({
      name: `经纪佣金 ${tag()}`,
      direction: 'payable',
      supplierId: brokerId,
      baseType: 'revenue',
      calcType: 'percent',
      rate: 2,
    });
    await mkCommissionRule({
      name: `销售提成 ${tag()}`,
      direction: 'bonus',
      baseType: 'revenue',
      calcType: 'percent',
      rate: 10,
    });

    const gen = await api('POST', '/api/commissions/generate', adminToken, { orderId: order.id });
    assert.equal(gen.status, 200, `生成佣金应 200：${gen.text}`);
    assert.equal(gen.j.data.created, 3, `应生成返佣、应付佣金、提成各 1 条：${gen.text}`);
    const again = await api('POST', '/api/commissions/generate', adminToken, { orderId: order.id });
    assert.equal(again.j.data.created, 0, '重复生成不应产生重复记录');

    const rows = await CommissionRecord.findAll({ where: { orderId: order.id }, raw: true });
    const byDir = Object.fromEntries(rows.map((r) => [r.direction, r]));
    assert.equal(Number(byDir.rebate.amount), 25, '返佣 = 付给承运人的 500 × 5%');
    assert.equal(byDir.rebate.counterpartyId, carrierId);
    assert.equal(Number(byDir.payable.amount), 20, '应付佣金 = 应收 1000 × 2%');
    assert.equal(Number(byDir.bonus.amount), 100, '提成 = 应收 1000 × 10%');
    assert.ok(byDir.bonus.salesUserId, '提成应归属业务员');

    const noReason = await api('PUT', `/api/commissions/${byDir.rebate.id}`, adminToken, {
      amount: 30,
    });
    assert.equal(noReason.status, 400, `调整规则生成的佣金不填原因应 400：${noReason.text}`);
    const adjusted = await api('PUT', `/api/commissions/${byDir.rebate.id}`, adminToken, {
      amount: 30,
      adjustedReason: '按补充协议上调',
    });
    assert.equal(adjusted.status, 200, `填写原因后调整应 200：${adjusted.text}`);

    // 返佣确认后进入总账，但不占用客户授信
    const creditBefore = await getCustomerCreditSummary(order.customerId);
    const confirmed = await api(
      'POST',
      `/api/commissions/${byDir.rebate.id}/confirm`,
      managerToken,
      {}
    );
    assert.equal(confirmed.status, 200, `确认返佣应 200：${confirmed.text}`);
    const rebateFin = await FinanceRecord.findByPk(confirmed.j.data.financeRecord.id);
    assert.equal(rebateFin.direction, 'receivable');
    assert.equal(rebateFin.category, 'commission');
    assert.equal(Number(rebateFin.amount), 30);
    assert.equal(rebateFin.counterpartyId, carrierId);
    const creditAfter = await getCustomerCreditSummary(order.customerId);
    assert.equal(
      JSON.stringify(creditAfter.usedByCurrency),
      JSON.stringify(creditBefore.usedByCurrency),
      '返佣不应计入客户已用授信'
    );
    const reconfirm = await api(
      'POST',
      `/api/commissions/${byDir.rebate.id}/confirm`,
      managerToken,
      {}
    );
    assert.equal(reconfirm.status, 409, '已确认的佣金不能重复确认');

    // 客户到账不能核销供应商返佣
    const viaBatch = await api('POST', '/api/finance/payments', adminToken, {
      customerId: order.customerId,
      direction: 'received',
      amount: 30,
      currency: 'USD',
      financeIds: [rebateFin.id],
    });
    assert.equal(viaBatch.status, 400, `客户收款核销返佣应 400：${viaBatch.text}`);
    const viaSingle = await api('POST', `/api/finance/${rebateFin.id}/writeoff`, adminToken, {
      amount: 30,
    });
    assert.equal(viaSingle.status, 400, `直接核销返佣应 400：${viaSingle.text}`);
    const directEdit = await api('PUT', `/api/finance/${rebateFin.id}`, adminToken, { amount: 99 });
    assert.equal(directEdit.status, 400, `总账直接改返佣金额应 400：${directEdit.text}`);

    // 返佣到账登记
    const received = await api(
      'POST',
      `/api/commissions/${byDir.rebate.id}/receive`,
      managerToken,
      {}
    );
    assert.equal(received.status, 200, `登记返佣到账应 200：${received.text}`);
    await rebateFin.reload();
    assert.equal(rebateFin.status, 'paid', '登记到账后返佣费用应为已收');
    const receivedAgain = await api(
      'POST',
      `/api/commissions/${byDir.rebate.id}/receive`,
      managerToken,
      {}
    );
    assert.equal(receivedAgain.status, 409, '重复登记到账应 409');

    // 应付佣金生成应付费用；销售提成不生成财务费用
    const payable = await api(
      'POST',
      `/api/commissions/${byDir.payable.id}/confirm`,
      managerToken,
      {}
    );
    assert.equal(payable.status, 200, `确认应付佣金应 200：${payable.text}`);
    const payableFin = await FinanceRecord.findByPk(payable.j.data.financeRecord.id);
    assert.equal(payableFin.direction, 'payable');
    assert.equal(payableFin.category, 'commission');
    assert.equal(payableFin.counterpartyId, brokerId);
    const bonus = await api('POST', `/api/commissions/${byDir.bonus.id}/confirm`, managerToken, {});
    assert.equal(bonus.status, 200, `确认提成应 200：${bonus.text}`);
    assert.equal(bonus.j.data.financeRecord, null, '销售提成不生成财务费用');

    const listed = await api(
      'GET',
      `/api/commissions?orderId=${order.id}&direction=rebate`,
      adminToken
    );
    assert.equal(listed.status, 200);
    assert.equal(listed.j.data.total, 1);
    assert.ok(
      listed.j.data.summary[`rebate|confirmed|USD`] === 30,
      '列表应返回按方向/状态/币种的汇总'
    );
  });

  test('6.2 佣金操作受权限控制，作废需填原因，被引用的规则不能删除', async () => {
    const order = await mkOrder();
    const operatorToken = await login('operator');
    await addOrderFee(order.id, {
      direction: 'receivable',
      category: 'local_charge',
      amount: 200,
      currency: 'USD',
    });

    const bySales = await api('POST', '/api/commissions/generate', operatorToken, {
      orderId: order.id,
    });
    assert.equal(bySales.status, 200, `操作员可生成佣金：${bySales.text}`);
    assert.equal(bySales.j.data.created, 2, '无承运人应付时只生成应付佣金与提成');
    const manualByOperator = await api('POST', '/api/commissions', operatorToken, {
      direction: 'bonus',
      orderId: order.id,
      currency: 'USD',
      amount: 15,
    });
    assert.equal(manualByOperator.status, 200, `操作员可手工登记佣金：${manualByOperator.text}`);

    const { CommissionRecord } = da();
    const bonus = await CommissionRecord.findOne({
      where: { orderId: order.id, direction: 'bonus' },
    });
    const noConfirm = await api('POST', `/api/commissions/${bonus.id}/confirm`, operatorToken, {});
    assert.equal(noConfirm.status, 403, '操作员不能确认佣金');
    const noReason = await api('POST', `/api/commissions/${bonus.id}/cancel`, adminToken, {});
    assert.equal(noReason.status, 400, `作废不填原因应 400：${noReason.text}`);
    const cancelled = await api('POST', `/api/commissions/${bonus.id}/cancel`, adminToken, {
      reason: '重复计算',
    });
    assert.equal(cancelled.status, 200, `作废应 200：${cancelled.text}`);

    const delRule = await api('DELETE', `/api/commission-rules/${bonus.ruleId}`, adminToken);
    assert.equal(delRule.status, 409, `已生成佣金的规则不能删除：${delRule.text}`);
    const delOrder = await api('DELETE', `/api/orders/${order.id}`, adminToken);
    assert.equal(delOrder.status, 409, `有佣金记录的订单不能删除：${delOrder.text}`);
    assert.match(delOrder.text, /佣金/, '删除拦截原因应包含佣金记录');
  });
});
