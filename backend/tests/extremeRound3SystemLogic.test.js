'use strict';

// Round 3 系统级深层业务逻辑缺陷修复回归测试（连接 freight_test，绝不触碰主库）
// 覆盖 10 处 P0/P1：
//   1. VAT from-fees-vat 跨组 IDOR（404）、脱敏视角（403）、取消单（409）、已红冲费用（400）
//   2. VAT red-flush 5 并发同时全额红冲同一蓝票，仅 1 笔成功，总红冲不超原蓝票总额
//   3. POST /api/finance/allocations/:id/reverse 跨组 IDOR（404）与脱敏反核销应收（403）
//   4. releaseAutoUnlock 传默认模型依然走事务行锁（不会跳过取消单）
//   5. autoCreateReceivable 对已有应收订单绝不生成双倍重复应收
//   6. FeeChangeOrder 拦取消单（409）、已红冲原单（400）、单内重复引用（400）、脱敏审批（403）
//   7. openPeriod 拒向已封账年度新开账期（409）；lockPeriod 拒跳月锁账（400）；年末 AR 不含供应商返佣
//   8. getCustomerCreditSummary 忽略取消单与已红冲原单；finance/batch 拦取消单（409）与 commission（400）
//   9. DebitNote 拦跨组订单（404）、冻结单（409）、非正金额（400）、已付款改删（409）
//  10. Commission 拦脱敏写敏感基数（403）、自审确认（403）、已交付单入总账（409）；PUT /api/flow-nodes/:id 禁普通操作员（403）

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test') });
const PORT = '3097';
const BASE = `http://127.0.0.1:${PORT}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET: 'round3-logic-test-secret-' + Math.random().toString(36).slice(2),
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
let managerToken;
let operatorToken;
let otherFinToken;
let adminUserId;
let otherFinUserId;
let groupAId;
let groupBId;

const da = () => require('../src/services/dataAccess');
const tag = () => `R3${Date.now().toString(36)}${Math.floor(Math.random() * 10000)}`;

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
  return da().Customer.create({
    code: `C${tag()}`,
    name: `R3客户-${tag()}`,
    taxNo: '91370200MA3TEST01X',
    status: 'active',
    creditControlMode: 'warn_only',
    groupId: groupAId,
    ownerId: adminUserId,
    ...overrides,
  });
}

async function mkSupplier(overrides = {}) {
  return da().Supplier.create({
    code: `S${tag()}`,
    name: `R3供应商-${tag()}`,
    status: 'active',
    groupId: groupAId,
    ownerId: adminUserId,
    ...overrides,
  });
}

async function mkOrder(customerId, overrides = {}) {
  return da().Order.create({
    orderNo: `SO${tag()}`,
    customerId,
    type: 'export',
    mode: 'sea',
    serviceType: 'fcl',
    status: 'in_progress',
    releaseStatus: 'none',
    originPort: 'CNTAO',
    destPort: 'USLAX',
    groupId: groupAId,
    ownerId: adminUserId,
    cargoDesc: 'Round 3 Test',
    ...overrides,
  });
}

async function mkFee(orderId, overrides = {}) {
  return da().FinanceRecord.create({
    orderId,
    direction: 'receivable',
    category: 'local_charge',
    description: `R3费用-${tag()}`,
    amount: 1000,
    currency: 'CNY',
    status: 'unpaid',
    feeStatus: 'draft',
    groupId: groupAId,
    ownerId: adminUserId,
    ...overrides,
  });
}

describe('Round 3 系统级深层业务逻辑修复回归', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const s = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'inherit' });
      s.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('seed 失败 code=' + code))
      );
    });

    const bcrypt = require('bcryptjs');
    const { User, Group, UserGroup, Role, UserRole, VatProviderConfig } = da();
    const pwHash = await bcrypt.hash('Password#1234', 10);

    const [gA] = await Group.findOrCreate({
      where: { code: 'R3_GRP_A' },
      defaults: { name: 'R3 Group A', code: 'R3_GRP_A', status: 'active' },
    });
    const [gB] = await Group.findOrCreate({
      where: { code: 'R3_GRP_B' },
      defaults: { name: 'R3 Group B', code: 'R3_GRP_B', status: 'active' },
    });
    groupAId = gA.id;
    groupBId = gB.id;

    const admin = await User.findOne({ where: { username: 'admin' } });
    await admin.update({ password: pwHash, mustChangePassword: false, status: 'active' });
    adminUserId = admin.id;

    const manager = await User.findOne({ where: { username: 'manager' } });
    if (manager)
      await manager.update({ password: pwHash, mustChangePassword: false, status: 'active' });

    const op = await User.findOne({ where: { username: 'operator' } });
    if (op)
      await op.update({
        password: pwHash,
        mustChangePassword: false,
        status: 'active',
        groupId: groupAId,
      });

    const finRole = await Role.findOne({ where: { code: 'finance' } });
    const [scopedFinRole] = await Role.findOrCreate({
      where: { code: 'r3_fin_group' },
      defaults: {
        code: 'r3_fin_group',
        name: 'R3 Scoped Finance',
        dataScope: 'self',
      },
    });
    await scopedFinRole.update({ dataScope: 'self' });
    if (finRole) {
      const { RolePermission } = da();
      const perms = await RolePermission.findAll({ where: { roleId: finRole.id }, raw: true });
      for (const p of perms) {
        await RolePermission.findOrCreate({
          where: { roleId: scopedFinRole.id, permissionId: p.permissionId },
          defaults: { roleId: scopedFinRole.id, permissionId: p.permissionId },
        });
      }
    }
    const [otherFin] = await User.findOrCreate({
      where: { username: 'r3_fin_b' },
      defaults: {
        username: 'r3_fin_b',
        name: 'R3 Finance B',
        password: pwHash,
        role: 'finance',
        groupId: groupBId,
        status: 'active',
        mustChangePassword: false,
      },
    });
    await otherFin.update({
      password: pwHash,
      role: 'finance',
      groupId: groupBId,
      status: 'active',
      mustChangePassword: false,
    });
    otherFinUserId = otherFin.id;
    await UserGroup.findOrCreate({ where: { userId: otherFin.id, groupId: groupBId } });
    await UserRole.destroy({ where: { userId: otherFin.id } });
    await UserRole.findOrCreate({ where: { userId: otherFin.id, roleId: scopedFinRole.id } });

    // 确保 mock 数电票通道启用且设为默认
    await VatProviderConfig.update({ isActive: false }, { where: {} }).catch(() => {});
    const [mockCfg] = await VatProviderConfig.findOrCreate({
      where: { providerCode: 'mock' },
      defaults: {
        providerCode: 'mock',
        displayName: 'Mock',
        isActive: true,
        autoIssueMaxAmount: 500000,
      },
    });
    await mockCfg.update({ isActive: true, autoIssueMaxAmount: 500000 });

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env, stdio: 'pipe' });
    serverProc.stdout.on('data', () => {});
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('admin');
    managerToken = await login('manager');
    operatorToken = await login('operator');
    otherFinToken = await login('r3_fin_b');

    await api('PUT', '/api/system/modules', adminToken, {
      advanced_finance: true,
      release_lock: true,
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

  test('1. VAT from-fees-vat 拦截跨组 IDOR(404)、脱敏(403)、取消单(409)与已红冲费用(400)', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    const fee = await mkFee(order.id);

    const idorRes = await api('POST', '/api/finance/invoices/from-fees-vat', otherFinToken, {
      feeIds: [fee.id],
      dryRun: true,
    });
    assert.equal(idorRes.status, 404, `跨组 IDOR 应 404: ${idorRes.text}`);

    const maskedRes = await api(
      'POST',
      '/api/finance/invoices/from-fees-vat',
      adminToken,
      { feeIds: [fee.id], dryRun: true },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(maskedRes.status, 403, `脱敏视角应 403: ${maskedRes.text}`);

    const cancelledOrder = await mkOrder(cust.id, { status: 'cancelled' });
    const cancelledFee = await mkFee(cancelledOrder.id);
    const cRes = await api('POST', '/api/finance/invoices/from-fees-vat', adminToken, {
      feeIds: [cancelledFee.id],
      dryRun: true,
    });
    assert.equal(cRes.status, 409, `取消单应 409: ${cRes.text}`);

    const revFee = await mkFee(order.id, { reversedAt: new Date() });
    const rRes = await api('POST', '/api/finance/invoices/from-fees-vat', adminToken, {
      feeIds: [revFee.id],
      dryRun: true,
    });
    assert.equal(rRes.status, 400, `已红冲费用应 400: ${rRes.text}`);
  });

  test('2. VAT red-flush 5 并发同时全额红冲同一蓝票：仅 1 笔成功，绝不超额双冲', async () => {
    const { Invoice } = da();
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    const inv = await Invoice.create({
      invoiceNo: `VAT-${tag()}`,
      invoiceType: 'receivable',
      vatInvoiceType: 'vat_normal',
      invoiceKind: 'blue',
      vatStatus: 'issued',
      taxInvoiceNo: `2537${Math.floor(10000000 + Math.random() * 89999999)}`,
      orderId: order.id,
      customerId: cust.id,
      amount: 1000,
      currency: 'CNY',
      taxRate: 6,
      taxAmount: 60,
      totalAmount: 1060,
      status: 'issued',
      providerCode: 'mock',
      buyerName: cust.name,
      buyerTaxNo: cust.taxNo,
      items: JSON.stringify([
        { description: '代理费', netAmount: 1000, taxRate: 6, taxAmount: 60, totalAmount: 1060 },
      ]),
      groupId: groupAId,
      ownerId: adminUserId,
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        api('POST', `/api/finance/invoices/${inv.id}/red-flush`, adminToken, {
          redType: 'full',
          redReasonCode: '01',
        })
      )
    );
    const okCount = results.filter((r) => r.status === 200).length;
    assert.equal(okCount, 1, `5 并发全额红冲只能成功 1 次，实际=${okCount}`);
    await inv.reload();
    assert.equal(Number(inv.redFlushedAmount), 1060);
    const redCount = await Invoice.count({
      where: { originalInvoiceId: inv.id, invoiceKind: 'red' },
    });
    assert.equal(redCount, 1, '只能生成 1 张红字发票');
  });

  test('3. POST /api/finance/allocations/:id/reverse 拦截跨组 IDOR(404) 与脱敏(403)', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    const fee = await mkFee(order.id, { amount: 500 });
    const payRes = await api('POST', `/api/finance/${fee.id}/writeoff`, adminToken, {
      amount: 500,
    });
    assert.equal(payRes.status, 200, payRes.text);
    const alloc = await da().PaymentAllocation.findOne({
      where: { financeRecordId: fee.id, status: 'active' },
      order: [['id', 'DESC']],
    });
    assert.ok(alloc, '应存在活跃核销明细');

    const idor = await api('POST', `/api/finance/allocations/${alloc.id}/reverse`, otherFinToken, {
      reason: 'cross-group',
    });
    assert.equal(idor.status, 404, `跨组反核销应 404: ${idor.text}`);

    const masked = await api(
      'POST',
      `/api/finance/allocations/${alloc.id}/reverse`,
      adminToken,
      { reason: 'masked-op' },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(masked.status, 403, `脱敏视角反核销应收应 403: ${masked.text}`);
  });

  test('4. autoUnlockPendingReleases 传入真实默认模型时依然启用行锁且不解锁取消单', async () => {
    const { ReleaseRecord, FinanceRecord, Order } = da();
    const { autoUnlockPendingReleases } = require('../src/domains/finance/releaseAutoUnlock');
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id, { status: 'cancelled', releaseStatus: 'pending' });
    await mkFee(order.id, { status: 'paid', paidAmount: 1000 });
    await ReleaseRecord.create({
      orderId: order.id,
      releaseType: 'telex',
      approvalStatus: 'pending',
      operatorId: adminUserId,
    });
    const unlocked = await autoUnlockPendingReleases(
      [order.id],
      {},
      { FinanceRecord, Order, ReleaseRecord }
    );
    assert.deepEqual(unlocked, []);
  });

  test('5. autoCreateReceivable 对已有任意客户应收的订单不生成双倍重复应收', async () => {
    const { FinanceRecord } = da();
    const { autoCreateReceivable } = require('../src/domains/finance/financeService');
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id, {
      status: 'confirmed',
      totalAmount: 2000,
      currency: 'USD',
    });
    await mkFee(order.id, { description: '报价转单应收', amount: 2000, currency: 'USD' });
    await autoCreateReceivable();
    const count = await FinanceRecord.count({
      where: { orderId: order.id, direction: 'receivable' },
    });
    assert.equal(count, 1, '不应重复生成第二条 #auto 应收');
  });

  test('6. FeeChangeOrder 拦取消单(409)、已红冲原单(400)、单内重复引用(400)与脱敏审批(403)', async () => {
    const cust = await mkCustomer();
    const cancelled = await mkOrder(cust.id, { status: 'cancelled' });
    const cRes = await api('POST', '/api/finance/change-orders', adminToken, {
      orderId: cancelled.id,
      reason: 'test',
      items: [
        { action: 'add', direction: 'payable', amount: 100, targetAmount: 100, currency: 'CNY' },
      ],
    });
    assert.equal(cRes.status, 409, `取消单提交更改单应 409: ${cRes.text}`);

    const order = await mkOrder(cust.id);
    const revFee = await mkFee(order.id, { reversedAt: new Date() });
    const revRes = await api('POST', '/api/finance/change-orders', adminToken, {
      orderId: order.id,
      reason: 'test',
      items: [{ action: 'decrease', originalFinanceRecordId: revFee.id, targetAmount: 100 }],
    });
    assert.equal(revRes.status, 400, `已红冲原单提交更改单应 400: ${revRes.text}`);

    const normalFee = await mkFee(order.id, { amount: 800 });
    const dupRes = await api('POST', '/api/finance/change-orders', adminToken, {
      orderId: order.id,
      reason: 'dup',
      items: [
        { action: 'decrease', originalFinanceRecordId: normalFee.id, targetAmount: 600 },
        { action: 'decrease', originalFinanceRecordId: normalFee.id, targetAmount: 500 },
      ],
    });
    assert.equal(dupRes.status, 400, `单内重复引用原费用应 400: ${dupRes.text}`);

    const okCo = await api('POST', '/api/finance/change-orders', managerToken, {
      orderId: order.id,
      reason: 'valid-ar',
      items: [{ action: 'increase', originalFinanceRecordId: normalFee.id, targetAmount: 900 }],
    });
    assert.equal(okCo.status, 200, okCo.text);
    const coId = okCo.j.data.id;
    const maskedApprove = await api(
      'POST',
      `/api/finance/change-orders/${coId}/approve`,
      adminToken,
      { remark: 'nope' },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(maskedApprove.status, 403, `脱敏视角审批应收更改单应 403: ${maskedApprove.text}`);
  });

  test('7. openPeriod 拒封账年度(409)、lockPeriod 拒跳月(400)、年末快照剔除供应商返佣', async () => {
    const { FiscalYear, AccountingPeriod } = da();
    const { computeArApBalanceSnapshot } = require('../src/domains/finance/fiscalYearService');

    await FiscalYear.findOrCreate({
      where: { year: 2022 },
      defaults: { year: 2022, status: 'locked' },
    });
    const openRes = await api('POST', '/api/finance/periods/2022-05/open', adminToken, {});
    assert.equal(openRes.status, 409, `已封账年度新开账期应 409: ${openRes.text}`);

    await AccountingPeriod.findOrCreate({
      where: { periodCode: '2023-01' },
      defaults: { periodCode: '2023-01', year: 2023, month: 1, status: 'open' },
    });
    const skipLock = await api('POST', '/api/finance/periods/2023-03/lock', adminToken, {});
    assert.equal(skipLock.status, 400, `跳月锁账应 400: ${skipLock.text}`);

    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);
    await mkFee(order.id, {
      direction: 'receivable',
      category: 'commission',
      amount: 777,
      currency: 'CNY',
      settleMonth: '2024-06-01',
    });
    const snap = await computeArApBalanceSnapshot('2025-01-01');
    const rebateInCustomerAr = snap.receivables.some(
      (r) => Number(r.customerId) === Number(cust.id) && Number(r.openAmount) >= 777
    );
    assert.equal(rebateInCustomerAr, false, '供应商返佣不应计入客户年末 AR 快照');
    assert.ok(snap.supplierRebates.length >= 1, '返佣应单独落在 supplierRebates 中');
  });

  test('8. getCustomerCreditSummary 忽略取消单/红冲原单；finance/batch 拦取消单与 commission', async () => {
    const { getCustomerCreditSummary } = require('../src/services/currencyService');
    const cust = await mkCustomer();
    const cancelled = await mkOrder(cust.id, { status: 'cancelled' });
    await mkFee(cancelled.id, { amount: 900, dueDate: '2020-01-01' });

    const activeOrder = await mkOrder(cust.id);
    await mkFee(activeOrder.id, { amount: 800, dueDate: '2020-01-01', reversedAt: new Date() });

    const summary = await getCustomerCreditSummary(cust.id);
    assert.equal(summary.overdueCount, 0, '取消单与已红冲原单不应计入 overdueCount');

    const b1 = await api('POST', '/api/finance/batch', adminToken, {
      orderId: cancelled.id,
      items: [{ direction: 'payable', amount: 100, currency: 'CNY' }],
    });
    assert.equal(b1.status, 409, `finance/batch 取消单应 409: ${b1.text}`);

    const b2 = await api('POST', '/api/finance/batch', adminToken, {
      orderId: activeOrder.id,
      items: [{ direction: 'receivable', category: 'commission', amount: 100, currency: 'CNY' }],
    });
    assert.equal(b2.status, 400, `finance/batch commission 应 400: ${b2.text}`);
  });

  test('9. DebitNote 拦跨组订单(404)、冻结单(409)、非正金额(400)与已付款改删(409)', async () => {
    const cust = await mkCustomer();
    const sup = await mkSupplier();
    const order = await mkOrder(cust.id);

    const idor = await api('POST', '/api/debit-notes', otherFinToken, {
      orderId: order.id,
      supplierId: sup.id,
      amount: 100,
    });
    assert.equal(idor.status, 404, `跨组订单新建借记单应 404: ${idor.text}`);

    const badAmt = await api('POST', '/api/debit-notes', adminToken, {
      orderId: order.id,
      supplierId: sup.id,
      amount: -50,
    });
    assert.equal(badAmt.status, 400, `负金额借记单应 400: ${badAmt.text}`);

    const frozen = await mkOrder(cust.id, { releaseStatus: 'delivered' });
    const fRes = await api('POST', '/api/debit-notes', adminToken, {
      orderId: frozen.id,
      supplierId: sup.id,
      amount: 100,
    });
    assert.equal(fRes.status, 409, `已交付冻结单新建借记单应 409: ${fRes.text}`);

    const paidDn = await da().DebitNote.create({
      debitNoteNo: `DN${tag()}`,
      orderId: order.id,
      supplierId: sup.id,
      amount: 100,
      status: 'paid',
      groupId: groupAId,
      ownerId: adminUserId,
    });
    const delPaid = await api('DELETE', `/api/debit-notes/${paidDn.id}`, adminToken);
    assert.equal(delPaid.status, 409, `已付款借记单删除应 409: ${delPaid.text}`);
  });

  test('10. Commission 拦脱敏敏感基数(403)、自审(403)、已交付单(409)；flow-nodes 禁普通操作员(403)', async () => {
    const cust = await mkCustomer();
    const order = await mkOrder(cust.id);

    const maskedComm = await api(
      'POST',
      '/api/commissions',
      adminToken,
      { direction: 'bonus', orderId: order.id, baseType: 'profit', currency: 'CNY', amount: 100 },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(maskedComm.status, 403, `脱敏视角登记毛利基数佣金应 403: ${maskedComm.text}`);

    const selfBonus = await api('POST', '/api/commissions', adminToken, {
      direction: 'bonus',
      orderId: order.id,
      currency: 'CNY',
      amount: 100,
    });
    assert.equal(selfBonus.status, 200, selfBonus.text);
    const selfConfirm = await api(
      'POST',
      `/api/commissions/${selfBonus.j.data.id}/confirm`,
      adminToken,
      {}
    );
    assert.equal(selfConfirm.status, 403, `自审确认佣金应 403: ${selfConfirm.text}`);

    const deliveredOrder = await mkOrder(cust.id, { releaseStatus: 'delivered' });
    const sup = await mkSupplier();
    const reb = await api('POST', '/api/commissions', adminToken, {
      direction: 'rebate',
      orderId: deliveredOrder.id,
      counterpartyId: sup.id,
      currency: 'CNY',
      amount: 50,
    });
    assert.equal(reb.status, 200, reb.text);
    const confirmDeliv = await api(
      'POST',
      `/api/commissions/${reb.j.data.id}/confirm`,
      managerToken,
      {}
    );
    assert.equal(confirmDeliv.status, 409, `已交付单确认入总账应 409: ${confirmDeliv.text}`);

    const listNodes = await api('GET', '/api/flow-nodes?bizType=export', adminToken);
    assert.equal(listNodes.status, 200);
    const nodeId = listNodes.j.data[0].id;
    const opTamper = await api('PUT', `/api/flow-nodes/${nodeId}`, operatorToken, {
      required: false,
    });
    assert.equal(opTamper.status, 403, `普通操作员篡改全局流程模板应 403: ${opTamper.text}`);
    assert.ok(otherFinUserId, 'otherFinUser 已创建');
  });
});
