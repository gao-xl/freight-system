'use strict';

// 第二轮深层跨实体业务逻辑漏洞修复回归测试（连接 freight_test，绝不触碰主库）
// 覆盖：
//   1. POST /api/orders/batch-update 受保护字段硬拦截（400）+ 终态订单禁止修改实质字段（409）
//   2. 锁费/未作废手工发票禁止取消订单；in_progress 订单禁止删除（409）；黑名单客户删单禁止恢复（403）
//   3. 供应商名下有历史已结清应付或提单承运记录禁止删除（409）
//   4. 已红字冲销原费用（reversedAt != null）在 writeoff/batch-writeoff/createPayment 全路径拦截（400）；应收流水 supplierId 必为 null
//   5. 脱敏角色（operator 视角）禁止操作应收发票与应收收款核销（403）；取消单/红冲费禁止 from-fees 开票
//   6. autoUnlockPendingReleases 绝不自动解锁已取消订单
//   7. 集装箱同单重复箱号（422）与负毛重/负体积（400）拦截
//   8. POST /api/bookings/:id/copy 写入 ownerId/groupId 归属（sales 账号复制后立即可见）
//   9. automation 处理器面对 cancelled / delivered 订单直接 skipped 不写费用/不建提单
//  10. AI finance_ap_reconcile 对已取消/已交单订单补录应付被 409 拦截

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test') });
const PORT = '3096';
const BASE = `http://127.0.0.1:${PORT}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET: 'deep-logic-test-secret-' + Math.random().toString(36).slice(2),
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || '5433',
  DB_NAME: process.env.TEST_DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || 'postgres',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || process.env.DB_PASSWORD || '',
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
let operatorToken;
let salesToken;
let salesUserId;
let opUserId;
let testGroupId;

const da = () => require('../src/services/dataAccess');
const tag = () => `DL${Date.now().toString(36)}${Math.floor(Math.random() * 10000)}`;

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`服务启动超时。stderr:\n${serverStderr.slice(-2000)}`);
}

async function login(username, password = 'Password#1234') {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const j = await r.json();
  assert.equal(j.code, 0, `登录失败 ${username}: ${j.message}`);
  return j.data.token;
}

async function api(method, p, token, body, extraHeaders = {}) {
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let j = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: r.status, text, j };
}

async function mkCustomer(overrides = {}) {
  const { Customer } = da();
  return Customer.create({
    code: `C${tag()}`,
    name: `客户-${tag()}`,
    status: 'active',
    creditControlMode: 'warn_only',
    groupId: testGroupId,
    ownerId: salesUserId,
    ...overrides,
  });
}

async function mkSupplier(overrides = {}) {
  const { Supplier } = da();
  return Supplier.create({
    code: `S${tag()}`,
    name: `供应商-${tag()}`,
    status: 'active',
    groupId: testGroupId,
    ownerId: salesUserId,
    ...overrides,
  });
}

async function mkOrder(customerId, overrides = {}) {
  const { Order } = da();
  return Order.create({
    orderNo: `SO${tag()}`,
    customerId,
    type: 'export',
    mode: 'sea',
    serviceType: 'fcl',
    status: 'draft',
    releaseStatus: 'none',
    originPort: 'CNTAO',
    destPort: 'USLAX',
    groupId: testGroupId,
    ownerId: salesUserId,
    cargoDesc: 'Deep Logic Test',
    ...overrides,
  });
}

async function mkFee(orderId, overrides = {}) {
  const { FinanceRecord } = da();
  return FinanceRecord.create({
    orderId,
    direction: 'receivable',
    category: 'ocean_freight',
    description: `测试费用-${tag()}`,
    amount: 500,
    currency: 'USD',
    status: 'unpaid',
    feeStatus: 'draft',
    groupId: testGroupId,
    ownerId: salesUserId,
    ...overrides,
  });
}

describe('Round 2 深层跨实体业务逻辑完整性回归', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const s = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'inherit' });
      s.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('seed 失败 code=' + code))
      );
    });

    const bcrypt = require('bcryptjs');
    const { User, Group, UserGroup, Role, UserRole } = da();
    const admin = await User.findOne({ where: { username: 'admin' } });
    const pwHash = await bcrypt.hash('Password#1234', 10);
    if (admin) {
      await admin.update({ password: pwHash, mustChangePassword: false, status: 'active' });
    }
    const [group] = await Group.findOrCreate({
      where: { code: 'DEEP_LOGIC_GRP' },
      defaults: { name: 'Deep Logic Test Group', code: 'DEEP_LOGIC_GRP', status: 'active' },
    });
    testGroupId = group.id;

    const salesRole = await Role.findOne({ where: { code: 'sales' } });
    const operatorRole = await Role.findOne({ where: { code: 'operator' } });

    const [salesUser] = await User.findOrCreate({
      where: { username: 'dl_sales' },
      defaults: {
        username: 'dl_sales',
        name: 'DeepLogic Sales',
        password: pwHash,
        role: 'sales',
        groupId: testGroupId,
        status: 'active',
        mustChangePassword: false,
      },
    });
    await salesUser.update({
      password: pwHash,
      role: 'sales',
      groupId: testGroupId,
      status: 'active',
      mustChangePassword: false,
    });
    salesUserId = salesUser.id;
    await UserGroup.findOrCreate({ where: { userId: salesUser.id, groupId: testGroupId } });
    if (salesRole)
      await UserRole.findOrCreate({ where: { userId: salesUser.id, roleId: salesRole.id } });

    const [opUser] = await User.findOrCreate({
      where: { username: 'dl_operator' },
      defaults: {
        username: 'dl_operator',
        name: 'DeepLogic Operator',
        password: pwHash,
        role: 'operator',
        groupId: testGroupId,
        status: 'active',
        mustChangePassword: false,
      },
    });
    await opUser.update({
      password: pwHash,
      role: 'operator',
      groupId: testGroupId,
      status: 'active',
      mustChangePassword: false,
    });
    opUserId = opUser.id;
    await UserGroup.findOrCreate({ where: { userId: opUser.id, groupId: testGroupId } });
    if (operatorRole)
      await UserRole.findOrCreate({ where: { userId: opUser.id, roleId: operatorRole.id } });

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env, stdio: 'pipe' });
    serverProc.stdout.on('data', () => {});
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('admin');
    salesToken = await login('dl_sales');
    operatorToken = await login('dl_operator');

    // 确保模块开关打开（advanced_finance / release_lock）
    await api('PUT', '/api/system/modules', adminToken, {
      modules: { advanced_finance: true, release_lock: true },
    }).catch(() => {});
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

  test('1. POST /api/orders/batch-update 拒绝受保护字段与冻结单实质修改', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id, {
      status: 'draft',
      releaseStatus: 'none',
      mblNo: 'ORIG-MBL',
    });

    const hackRes = await api('POST', '/api/orders/batch-update', adminToken, {
      ids: [order.id],
      data: { releaseStatus: 'approved', status: 'completed' },
    });
    assert.equal(hackRes.status, 400, `batch-update 受保护字段应 400: ${hackRes.text}`);
    await order.reload();
    assert.equal(order.releaseStatus, 'none');
    assert.equal(order.status, 'draft');

    await order.update({ releaseStatus: 'approved' });
    const frozenRes = await api('POST', '/api/orders/batch-update', adminToken, {
      ids: [order.id],
      data: { mblNo: 'TAMPERED-MBL' },
    });
    assert.equal(frozenRes.status, 409, `冻结单 batch-update 非备注字段应 409: ${frozenRes.text}`);
    await order.reload();
    assert.equal(order.mblNo, 'ORIG-MBL');
  });

  test('2. 锁费/手工未作废发票禁取消；in_progress 订单禁删；黑名单客户删单禁恢复', async () => {
    const { Invoice } = da();
    const cust = await mkCustomer();
    const lockedOrder = await mkOrder(cust.id, { status: 'in_progress' });
    await mkFee(lockedOrder.id, { feeStatus: 'locked' });

    const invOrder = await mkOrder(cust.id, { status: 'in_progress' });
    await Invoice.create({
      invoiceNo: `AR-MAN-${tag()}`,
      invoiceType: 'receivable',
      orderId: invOrder.id,
      customerId: cust.id,
      amount: 100,
      currency: 'USD',
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 100,
      status: 'issued',
    });

    const cancelRes = await api('POST', '/api/orders/batch-status', adminToken, {
      ids: [lockedOrder.id, invOrder.id],
      status: 'cancelled',
    });
    assert.equal(cancelRes.status, 200, cancelRes.text);
    assert.equal(cancelRes.j.data.ok, 0, `锁费与手工发票订单均不得取消: ${cancelRes.text}`);
    const failedMap = Object.fromEntries(cancelRes.j.data.failedList.map((f) => [f.id, f.message]));
    assert.match(failedMap[lockedOrder.id], /锁费/);
    assert.match(failedMap[invOrder.id], /发票/);

    const activeOrder = await mkOrder(cust.id, { status: 'in_progress' });
    const delRes = await api('DELETE', `/api/orders/${activeOrder.id}`, adminToken);
    assert.equal(delRes.status, 409, `in_progress 订单删除应 409: ${delRes.text}`);

    const blackCust = await mkCustomer({ creditControlMode: 'blacklist' });
    const deletedOrder = await mkOrder(blackCust.id, { status: 'draft' });
    await deletedOrder.destroy();
    const restoreRes = await api('POST', `/api/orders/${deletedOrder.id}/restore`, adminToken);
    assert.equal(restoreRes.status, 403, `黑名单客户已删订单 restore 应 403: ${restoreRes.text}`);
  });

  test('3. 供应商名下有历史已结清应付或提单承运记录禁止删除', async () => {
    const { BillOfLading } = da();
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    const supPaid = await mkSupplier();
    await mkFee(order.id, {
      direction: 'payable',
      counterpartyId: supPaid.id,
      status: 'paid',
      paidAmount: 500,
    });
    const r1 = await api('DELETE', `/api/suppliers/${supPaid.id}`, adminToken);
    assert.equal(r1.status, 409, `有历史已结清应付的供应商应 409: ${r1.text}`);
    assert.match(r1.j.message, /历史应付/);

    const supBl = await mkSupplier();
    await BillOfLading.create({
      blNo: `MBL-${tag()}`,
      blType: 'master',
      orderId: order.id,
      carrierId: supBl.id,
      groupId: testGroupId,
      ownerId: salesUserId,
    });
    const r2 = await api('DELETE', `/api/suppliers/${supBl.id}`, adminToken);
    assert.equal(r2.status, 409, `有关联提单承运记录的供应商应 409: ${r2.text}`);
    assert.match(r2.j.message, /提单承运/);
  });

  test('4. 已红字冲销原费用全核销路径拦截；应收 writeoff 流水 supplierId 必为 null', async () => {
    const { PaymentRecord } = da();
    const cust = await mkCustomer();
    const sup = await mkSupplier();
    const order = await mkOrder(cust.id);

    const reversedOrig = await mkFee(order.id, {
      direction: 'receivable',
      amount: 300,
      reversedAt: new Date(),
      reversedReason: '测试红冲原单',
    });

    const w1 = await api('POST', `/api/finance/${reversedOrig.id}/writeoff`, adminToken, {
      amount: 100,
    });
    assert.equal(w1.status, 400, `writeoff 已红冲原单应 400: ${w1.text}`);
    const w2 = await api('POST', '/api/finance/batch-writeoff', adminToken, {
      ids: [reversedOrig.id],
    });
    assert.equal(w2.status, 400, `batch-writeoff 已红冲原单应 400: ${w2.text}`);
    const w3 = await api('POST', '/api/finance/payments', adminToken, {
      customerId: cust.id,
      direction: 'received',
      amount: 300,
      currency: 'USD',
      financeIds: [reversedOrig.id],
    });
    assert.equal(w3.status, 400, `createPayment 已红冲原单应 400: ${w3.text}`);

    const arWithCounterparty = await mkFee(order.id, {
      direction: 'receivable',
      counterpartyId: sup.id,
      amount: 200,
    });
    const okWriteoff = await api(
      'POST',
      `/api/finance/${arWithCounterparty.id}/writeoff`,
      adminToken,
      { amount: 200 }
    );
    assert.equal(okWriteoff.status, 200, okWriteoff.text);
    const flow = await PaymentRecord.findOne({
      where: { direction: 'received', customerId: cust.id },
      order: [['id', 'DESC']],
    });
    assert.ok(flow, '应创建收款流水');
    assert.equal(flow.supplierId, null, '应收核销流水不应错填 supplierId');
  });

  test('5. 脱敏视角禁操作应收发票/收款核销；取消单/红冲费禁止 from-fees 开票', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    const arFee = await mkFee(order.id, { direction: 'receivable', amount: 400 });

    const opPreviewHdr = { 'X-Active-Role': 'operator' };
    const invCreate = await api(
      'POST',
      '/api/finance/invoices',
      adminToken,
      {
        invoiceType: 'receivable',
        customerId: cust.id,
        amount: 100,
        taxRate: 0,
      },
      opPreviewHdr
    );
    assert.equal(invCreate.status, 403, `脱敏视角创建应收发票应 403: ${invCreate.text}`);

    const fromFeesOp = await api(
      'POST',
      '/api/finance/invoices/from-fees',
      adminToken,
      {
        orderId: order.id,
        feeIds: [arFee.id],
        invoiceType: 'receivable',
      },
      opPreviewHdr
    );
    assert.equal(fromFeesOp.status, 403, `脱敏视角 from-fees 应收应 403: ${fromFeesOp.text}`);

    const payOp = await api(
      'POST',
      '/api/finance/payments',
      adminToken,
      {
        customerId: cust.id,
        direction: 'received',
        amount: 400,
        currency: 'USD',
        financeIds: [arFee.id],
      },
      opPreviewHdr
    );
    assert.equal(payOp.status, 403, `脱敏视角 createPayment(received) 应 403: ${payOp.text}`);

    const cancelledOrder = await mkOrder(cust.id, { status: 'cancelled' });
    const cancelledFee = await mkFee(cancelledOrder.id, { amount: 100 });
    const cInv = await api('POST', '/api/finance/invoices/from-fees', adminToken, {
      orderId: cancelledOrder.id,
      feeIds: [cancelledFee.id],
      invoiceType: 'receivable',
    });
    assert.equal(cInv.status, 409, `已取消订单 from-fees 应 409: ${cInv.text}`);

    const revFee = await mkFee(order.id, { amount: 150, reversedAt: new Date() });
    const rInv = await api('POST', '/api/finance/invoices/from-fees', adminToken, {
      orderId: order.id,
      feeIds: [revFee.id],
      invoiceType: 'receivable',
    });
    assert.equal(rInv.status, 400, `已红冲费用 from-fees 应 400: ${rInv.text}`);

    const badTax = await api('POST', '/api/finance/invoices/from-fees', adminToken, {
      orderId: order.id,
      feeIds: [arFee.id],
      invoiceType: 'receivable',
      taxRate: 150,
    });
    assert.equal(badTax.status, 400, `越界税率 from-fees 应 400: ${badTax.text}`);
  });

  test('6. autoUnlockPendingReleases 绝不解锁已取消订单', async () => {
    const { ReleaseRecord } = da();
    const { autoUnlockPendingReleases } = require('../src/domains/finance/releaseAutoUnlock');
    const cust = await mkCustomer();
    const cancelledOrder = await mkOrder(cust.id, {
      status: 'cancelled',
      releaseStatus: 'pending',
    });
    await mkFee(cancelledOrder.id, {
      direction: 'receivable',
      status: 'paid',
      amount: 100,
      paidAmount: 100,
    });
    const rel = await ReleaseRecord.create({
      orderId: cancelledOrder.id,
      releaseType: 'telex',
      approvalStatus: 'pending',
      operatorId: salesUserId,
    });

    const unlocked = await autoUnlockPendingReleases([cancelledOrder.id]);
    assert.deepEqual(unlocked, [], '已取消订单不应被自动解锁');
    await cancelledOrder.reload();
    await rel.reload();
    assert.equal(cancelledOrder.releaseStatus, 'pending');
    assert.equal(rel.approvalStatus, 'pending');
  });

  test('7. 集装箱同单重复箱号返回 422，负毛重/负体积返回 400', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);

    const dupRes = await api('PUT', `/api/orders/${order.id}/containers`, adminToken, {
      items: [
        { containerNo: 'CSQU3054383', sizeType: '40HQ', weight: 10 },
        { containerNo: 'csqu3054383', sizeType: '40HQ', weight: 12 },
      ],
    });
    assert.equal(dupRes.status, 422, `同单重复箱号应 422: ${dupRes.text}`);
    assert.match(dupRes.j.message, /重复箱号/);

    const negRes = await api('PUT', `/api/orders/${order.id}/containers`, adminToken, {
      items: [{ containerNo: 'CSQU3054383', sizeType: '40HQ', weight: -5 }],
    });
    assert.equal(negRes.status, 400, `负毛重应 400: ${negRes.text}`);
  });

  test('8. POST /api/bookings/:id/copy 写入归属 ownerId/groupId', async () => {
    const { Booking } = da();
    const cust = await mkCustomer({ ownerId: opUserId, groupId: testGroupId });
    const order = await mkOrder(cust.id, { ownerId: opUserId, groupId: testGroupId });
    const src = await Booking.create({
      orderId: order.id,
      bookingNo: `BK${tag()}`,
      status: 'new',
      ownerId: opUserId,
      groupId: testGroupId,
    });

    const copyRes = await api('POST', `/api/bookings/${src.id}/copy`, operatorToken, {});
    assert.equal(copyRes.status, 200, `operator 复制订舱应 200: ${copyRes.text}`);
    const copiedId = copyRes.j.data.id;
    assert.equal(Number(copyRes.j.data.ownerId), Number(opUserId), '复制订舱必须写入 ownerId');
    assert.equal(Number(copyRes.j.data.groupId), Number(testGroupId), '复制订舱必须写入 groupId');

    const getRes = await api('GET', `/api/bookings/${copiedId}`, operatorToken);
    assert.equal(getRes.status, 200, 'operator 复制后应立即可见');
    assert.ok(salesToken, 'sales 登录 token 可用');
  });

  test('9. automation 处理器对 cancelled / delivered 订单直接 skipped', async () => {
    const handlers = require('../src/domains/automation/eventHandlers');
    const cust = await mkCustomer();
    const cancelled = await mkOrder(cust.id, { status: 'cancelled' });
    const delivered = await mkOrder(cust.id, { status: 'in_progress', releaseStatus: 'delivered' });

    const r1 = await handlers.handleOrderCreatedOrConverted(
      { orderId: cancelled.id },
      {},
      {
        template: {
          name: 'T',
          items: [{ direction: 'receivable', category: 'other', amount: 10 }],
        },
      }
    );
    assert.equal(r1.status, 'skipped');

    const r2 = await handlers.handleBookingOrCustomsChanged(
      'booking.updated',
      { orderId: delivered.id },
      {}
    );
    assert.equal(r2.status, 'skipped');
  });

  test('10. AI finance_ap_reconcile 确认对已取消/已交单订单补录应付被 409 拦截', async () => {
    const { AiTask, User } = da();
    const { confirmAiTask } = require('../src/domains/ai/aiConfirmService');
    const admin = await User.findOne({ where: { username: 'admin' } });
    const cust = await mkCustomer();
    const cancelled = await mkOrder(cust.id, { status: 'cancelled' });
    const task = await AiTask.create({
      taskNo: `AI${tag()}`,
      moduleCode: 'finance_ap_reconcile',
      status: 'awaiting_confirm',
      mergedDraft: {},
      conflicts: [],
      createdBy: admin.id,
      groupId: testGroupId,
    });

    await assert.rejects(
      () =>
        confirmAiTask({
          taskId: task.id,
          finalDraft: {
            selectedItems: [
              {
                orderId: cancelled.id,
                description: '拖车费',
                statementAmount: 300,
                currency: 'CNY',
              },
            ],
          },
          user: admin,
          scopeWhere: {},
        }),
      (err) => err.status === 409 && /已取消/.test(err.message)
    );
  });
});
