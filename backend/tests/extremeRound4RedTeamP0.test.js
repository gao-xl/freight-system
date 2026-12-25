'use strict';

// Round 4 红队审计 13 项 P0 漏洞修复回归测试（连接 freight_test，绝不触碰主库）

const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test') });
const PORT = '3098';
const BASE = `http://127.0.0.1:${PORT}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  TEAM_MODE: 'single',
  JWT_SECRET: 'round4-redteam-test-secret-' + Math.random().toString(36).slice(2),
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
process.env.JWT_SECRET = env.JWT_SECRET;
process.env.TEAM_MODE = env.TEAM_MODE;

let serverProc;
let serverStderr = '';
let adminToken;
let roleMgrToken;
let userMgrToken;
let mustChangeToken;
let adminUserId;
let roleMgrUserId;
let userMgrUserId;
let groupAId;
let groupBId;
let adminRole;
let tempDocPath;

const da = () => require('../src/services/dataAccess');
const tag = () => `R4${Date.now().toString(36)}${Math.floor(Math.random() * 10000)}`;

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
  return { status: r.status, headers: r.headers, text, j };
}

function hmacHex(secret, body) {
  return crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(body || {}))
    .digest('hex');
}

describe('Round 4 红队 P0 漏洞修复回归测试', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const s = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'inherit' });
      s.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('seed 失败 code=' + code))
      );
    });

    const models = da();
    await models.sequelize.authenticate();

    const gA = await models.Group.create({ name: 'R4测试A组', code: `R4GA_${tag()}` });
    const gB = await models.Group.create({ name: 'R4测试B组', code: `R4GB_${tag()}` });
    groupAId = gA.id;
    groupBId = gB.id;

    adminRole = await models.Role.findOne({ where: { code: 'admin' } });
    if (!adminRole) {
      adminRole = await models.Role.create({
        code: 'admin',
        name: '管理员',
        dataScope: 'all',
        isSystem: true,
      });
    }
    const ensurePerm = async (code, mod, act, name) => {
      const [p] = await models.Permission.findOrCreate({
        where: { code },
        defaults: { code, module: mod, action: act, name },
      });
      return p;
    };
    const pSysAll = await ensurePerm('system:*', 'system', '*', '系统全部');
    const pSysRole = await ensurePerm('system:role', 'system', 'role', '角色管理');
    const pSysUser = await ensurePerm('system:user', 'system', 'user', '用户管理');
    const pOrderRead = await ensurePerm('order:read', 'order', 'read', '订单读取');
    const pDocRead = await ensurePerm('document:read', 'document', 'read', '单证读取');
    const pFinRead = await ensurePerm('finance:read', 'finance', 'read', '财务读取');
    const pFinWrite = await ensurePerm('finance:update', 'finance', 'update', '财务更新');

    await models.RolePermission.findOrCreate({
      where: { roleId: adminRole.id, permissionId: pSysAll.id },
    });

    const roleMgrRole = await models.Role.create({
      code: `rolemgr_${tag()}`,
      name: '非管理员角色维护员',
      dataScope: 'self',
    });
    await models.RolePermission.create({ roleId: roleMgrRole.id, permissionId: pSysRole.id });

    const userMgrRole = await models.Role.create({
      code: `usermgr_${tag()}`,
      name: '非管理员用户维护员',
      dataScope: 'self',
    });
    await models.RolePermission.create({ roleId: userMgrRole.id, permissionId: pSysUser.id });

    const opRole =
      (await models.Role.findOne({ where: { code: 'operator' } })) ||
      (await models.Role.create({ code: 'operator', name: '操作', dataScope: 'self' }));
    for (const p of [pOrderRead, pDocRead, pFinRead, pFinWrite]) {
      await models.RolePermission.findOrCreate({
        where: { roleId: opRole.id, permissionId: p.id },
      });
    }

    const hash = bcrypt.hashSync('Password#1234', 10);
    const admin = await models.User.create({
      username: 'r4_admin',
      name: 'R4管理员',
      password: hash,
      role: 'admin',
      status: 'active',
      groupId: groupAId,
    });
    adminUserId = admin.id;
    await models.UserRole.create({ userId: admin.id, roleId: adminRole.id });
    await models.UserRole.create({ userId: admin.id, roleId: opRole.id });

    const roleMgr = await models.User.create({
      username: 'r4_rolemgr',
      name: 'R4角色员',
      password: hash,
      role: 'operator',
      status: 'active',
      groupId: groupAId,
    });
    roleMgrUserId = roleMgr.id;
    await models.UserRole.create({ userId: roleMgr.id, roleId: roleMgrRole.id });

    const userMgr = await models.User.create({
      username: 'r4_usermgr',
      name: 'R4用户员',
      password: hash,
      role: 'operator',
      status: 'active',
      groupId: groupAId,
    });
    userMgrUserId = userMgr.id;
    await models.UserRole.create({ userId: userMgr.id, roleId: userMgrRole.id });

    const mustChange = await models.User.create({
      username: 'r4_mustchange',
      name: 'R4首登改密用户',
      password: hash,
      role: 'operator',
      status: 'active',
      mustChangePassword: true,
      groupId: groupAId,
    });
    await models.UserRole.create({ userId: mustChange.id, roleId: opRole.id });

    await models.CompanyProfile.findOrCreate({
      where: { id: 1 },
      defaults: {
        id: 1,
        companyName: 'R4测试货代',
        onboardingStatus: 'completed',
        defaultCurrency: 'USD',
      },
    });

    serverProc = spawn(process.execPath, ['src/server.js'], {
      cwd: BACKEND,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    adminToken = await login('r4_admin');
    roleMgrToken = await login('r4_rolemgr');
    userMgrToken = await login('r4_usermgr');
    mustChangeToken = await login('r4_mustchange');
  });

  after(async () => {
    if (tempDocPath && fs.existsSync(tempDocPath)) fs.unlinkSync(tempDocPath);
    if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM');
    await da()
      .sequelize.close()
      .catch(() => {});
  });

  test('P0-1: VAT 三个通道 webhook 均 fail-closed HMAC-SHA256 验签', () => {
    const MockVatProvider = require('../src/domains/vat/providers/mockProvider');
    const NuonuoVatProvider = require('../src/domains/vat/providers/nuonuoProvider');
    const BaiwangVatProvider = require('../src/domains/vat/providers/baiwangProvider');

    const body = { serialNo: 'SER-001', invoiceNo: '26372000000000000001' };

    const mock = new MockVatProvider({ appSecret: 'mock-sec' });
    assert.equal(mock.verifyWebhook({ headers: {}, body }).ok, false);
    assert.equal(mock.verifyWebhook({ headers: { 'x-mock-signature': 'bad' }, body }).ok, false);
    assert.equal(
      mock.verifyWebhook({ headers: { 'x-mock-signature': hmacHex('mock-sec', body) }, body }).ok,
      true
    );

    const nnNoSec = new NuonuoVatProvider({});
    assert.equal(nnNoSec.verifyWebhook({ headers: {}, body }).ok, false);
    const nn = new NuonuoVatProvider({ appSecret: 'nn-sec' });
    assert.equal(nn.verifyWebhook({ headers: {}, body }).ok, false);
    assert.equal(nn.verifyWebhook({ headers: { 'x-nuonuo-sign': 'bad' }, body }).ok, false);
    assert.equal(
      nn.verifyWebhook({ headers: { 'x-nuonuo-sign': hmacHex('nn-sec', body) }, body }).ok,
      true
    );

    const bwNoSec = new BaiwangVatProvider({});
    assert.equal(bwNoSec.verifyWebhook({ headers: {}, body }).ok, false);
    const bw = new BaiwangVatProvider({ appSecret: 'bw-sec' });
    assert.equal(bw.verifyWebhook({ headers: {}, body }).ok, false);
    assert.equal(bw.verifyWebhook({ headers: { 'x-baiwang-sign': 'bad' }, body }).ok, false);
    assert.equal(
      bw.verifyWebhook({ headers: { 'x-baiwang-sign': hmacHex('bw-sec', body) }, body }).ok,
      true
    );
  });

  test('P0-2: 非管理员禁改内置 admin 角色、禁授 system:* 或自身未拥有权限；管理员禁清空自身 system:*', async () => {
    const models = da();
    const pSysAll = await models.Permission.findOne({ where: { code: 'system:*' } });
    const pOrderRead = await models.Permission.findOne({ where: { code: 'order:read' } });
    const targetRole = await models.Role.create({
      code: `t_${tag()}`,
      name: '普通角色',
      dataScope: 'self',
    });

    const r1 = await api('PUT', `/api/roles/${adminRole.id}/permissions`, roleMgrToken, {
      permissionIds: [],
    });
    assert.equal(r1.status, 403);

    const r2 = await api('PUT', `/api/roles/${targetRole.id}/permissions`, roleMgrToken, {
      permissionIds: [pSysAll.id],
    });
    assert.equal(r2.status, 403);

    const r3 = await api('PUT', `/api/roles/${targetRole.id}/permissions`, roleMgrToken, {
      permissionIds: [pOrderRead.id],
    });
    assert.equal(r3.status, 403);

    const r4 = await api('PUT', `/api/roles/${adminRole.id}/permissions`, adminToken, {
      permissionIds: [pOrderRead.id],
    });
    assert.equal(r4.status, 400);
  });

  test('P0-3: 非管理员禁改/删/重分配管理员账号；用户接口不泄露密码哈希与 2FA 密钥', async () => {
    const r1 = await api('PUT', `/api/users/${adminUserId}`, userMgrToken, {
      password: 'Hacked#1234',
      twoFactorEnabled: false,
    });
    assert.equal(r1.status, 403);

    const r2 = await api('DELETE', `/api/users/${adminUserId}`, userMgrToken);
    assert.equal(r2.status, 403);

    const r3 = await api('PUT', `/api/users/${adminUserId}/roles`, userMgrToken, { roleIds: [] });
    assert.equal(r3.status, 403);

    const r4 = await api('POST', '/api/users', adminToken, {
      username: `r4_clean_${tag()}`,
      name: 'Clean User',
      password: 'Password#1234',
      role: 'operator',
    });
    assert.equal(r4.status, 200);
    assert.equal(r4.j.data.password, undefined);
    assert.equal(r4.j.data.totpSecretEnc, undefined);
    assert.equal(r4.j.data.backupCodesEnc, undefined);

    const r5 = await api('PUT', `/api/users/${r4.j.data.id}`, adminToken, { name: 'Clean User 2' });
    assert.equal(r5.status, 200);
    assert.equal(r5.j.data.password, undefined);
    assert.equal(r5.j.data.totpSecretEnc, undefined);
    assert.equal(r5.j.data.backupCodesEnc, undefined);

    const r6 = await api('GET', '/api/users', adminToken);
    assert.equal(r6.status, 200);
    for (const u of r6.j.data) {
      assert.equal(u.password, undefined);
      assert.equal(u.totpSecretEnc, undefined);
      assert.equal(u.backupCodesEnc, undefined);
    }
  });

  test('P0-4: IM 快捷审批校验 release:approve 权限，且 null 应收余额强制 TOTP', async () => {
    const imManager = require('../src/integrations/im/imManager');
    let decided = 0;
    const baseDeps = {
      provider: {
        verifyCallback: () => ({ ok: true }),
        parseCallbackEvent: (_cfg, req) => req.body,
      },
      channel: { platform: 'wecom', enabled: true, largeApprovalThresholdUsd: 5000 },
      findOrCreateLog: async () => true,
      findBinding: async () => ({
        user: {
          id: roleMgrUserId,
          username: 'r4_rolemgr',
          name: 'NoPerm',
          role: 'operator',
          status: 'active',
        },
      }),
      findRecord: async () => ({ id: 99, receivableBalance: 100 }),
      decide: async () => {
        decided += 1;
        return { id: 99 };
      },
    };

    const denyRes = await imManager.handleInteractiveCallback(
      'wecom',
      {
        method: 'POST',
        headers: {},
        body: {
          type: 'approval_action',
          eventId: 'r4-ev-1',
          externalUserId: 'ext1',
          recordId: 99,
          approve: true,
        },
      },
      { ...baseDeps, checkPermission: async () => false }
    );
    assert.equal(denyRes.status, 403);
    assert.equal(decided, 0);

    const nullBalRes = await imManager.handleInteractiveCallback(
      'wecom',
      {
        method: 'POST',
        headers: {},
        body: {
          type: 'approval_action',
          eventId: 'r4-ev-2',
          externalUserId: 'ext2',
          recordId: 99,
          approve: true,
        },
      },
      {
        ...baseDeps,
        checkPermission: async () => true,
        findRecord: async () => ({ id: 99, receivableBalance: null }),
      }
    );
    assert.equal(nullBalRes.status, 200);
    assert.equal(nullBalRes.body.requireTotp, true);
    assert.equal(decided, 0);
  });

  test('P0-5: 脱敏岗位禁导应收账单/对账单 PDF；单证预览带 nosniff 且危险 MIME 强制附件下载', async () => {
    const models = da();
    const cust = await models.Customer.create({
      code: `C${tag()}`,
      name: 'R4客户',
      status: 'active',
      groupId: groupAId,
      ownerId: adminUserId,
    });
    const order = await models.Order.create({
      orderNo: `O${tag()}`,
      customerId: cust.id,
      status: 'in_progress',
      groupId: groupAId,
      ownerId: adminUserId,
    });

    const dnPdf = await api(
      'GET',
      `/api/documents/pdf/debit-note/${order.id}`,
      adminToken,
      undefined,
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(dnPdf.status, 403);

    const stmtPdf = await api(
      'GET',
      `/api/documents/pdf/statement?customerId=${cust.id}`,
      adminToken,
      undefined,
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(stmtPdf.status, 403);

    // 写入 uploads 目录内临时 html 文件验证 nosniff + attachment
    const uploadDir = path.join(BACKEND, 'uploads');
    fs.mkdirSync(uploadDir, { recursive: true });
    const fileName = `r4-xss-${tag()}.html`;
    tempDocPath = path.join(uploadDir, fileName);
    fs.writeFileSync(tempDocPath, '<script>alert(1)</script>', 'utf8');
    const doc = await models.Document.create({
      docNo: `D${tag()}`,
      docType: 'other',
      title: 'XSS Test',
      orderId: order.id,
      filePath: fileName,
      originalName: 'evil.html',
      mimeType: 'text/html',
      status: 'draft',
      groupId: groupAId,
      ownerId: adminUserId,
    });

    const prevRes = await api('GET', `/api/documents/${doc.id}/file`, adminToken);
    assert.equal(prevRes.status, 200);
    assert.equal(prevRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(prevRes.headers.get('content-disposition') || ''), /^attachment;/i);
  });

  test('P0-6: OpenAPI 跨租户 idempotencyKey 冲突返回 409 且非正金额返回 400；eTax 导出/回导受数据范围约束', async () => {
    const models = da();
    const { encryptSecret } = require('../src/utils/crypto');
    const { computeSignature } = require('../src/middleware/openApiAuth');

    const secretA = `sk_${crypto.randomBytes(8).toString('hex')}`;
    const secretB = `sk_${crypto.randomBytes(8).toString('hex')}`;
    const clientA = await models.VatApiClient.create({
      name: 'ClientA',
      apiKey: `ak_a_${tag()}`,
      apiSecretEnc: encryptSecret(secretA),
      status: 'active',
    });
    const clientB = await models.VatApiClient.create({
      name: 'ClientB',
      apiKey: `ak_b_${tag()}`,
      apiSecretEnc: encryptSecret(secretB),
      status: 'active',
    });

    const sharedKey = `IDEMP-${tag()}`;
    await models.Invoice.create({
      invoiceNo: `INV-A-${tag()}`,
      invoiceType: 'receivable',
      amount: 1000,
      taxAmount: 60,
      totalAmount: 1060,
      idempotencyKey: sharedKey,
      apiClientId: clientA.id,
      status: 'draft',
      ownerId: adminUserId,
      groupId: groupAId,
    });

    const signHeaders = (apiKey, secret, p, body) => {
      const ts = String(Math.floor(Date.now() / 1000));
      return {
        'X-API-Key': apiKey,
        'X-Timestamp': ts,
        'X-Signature': computeSignature(secret, { method: 'POST', path: p, timestamp: ts, body }),
      };
    };

    const bodySteal = {
      idempotencyKey: sharedKey,
      buyerName: 'B公司',
      buyerTaxNo: '91370200MA3DEMO02X',
      vatInvoiceType: 'vat_normal',
      items: [{ description: '代理费', amount: 100, taxRate: 6 }],
    };
    const rSteal = await api(
      'POST',
      '/api/v1/open/vat-invoices',
      null,
      bodySteal,
      signHeaders(clientB.apiKey, secretB, '/api/v1/open/vat-invoices', bodySteal)
    );
    assert.equal(rSteal.status, 409);

    const bodyZero = {
      idempotencyKey: `IDEMP-Z-${tag()}`,
      buyerName: 'B公司',
      buyerTaxNo: '91370200MA3DEMO02X',
      vatInvoiceType: 'vat_normal',
      items: [{ description: '代理费', amount: 0, taxRate: 6 }],
    };
    const rZero = await api(
      'POST',
      '/api/v1/open/vat-invoices',
      null,
      bodyZero,
      signHeaders(clientB.apiKey, secretB, '/api/v1/open/vat-invoices', bodyZero)
    );
    assert.equal(rZero.status, 400);

    // eTax 导出隔离验证
    const otherInv = await models.Invoice.create({
      invoiceNo: `INV-OTHER-${tag()}`,
      invoiceType: 'receivable',
      vatStatus: 'not_submitted',
      amount: 500,
      taxAmount: 30,
      totalAmount: 530,
      status: 'draft',
      ownerId: roleMgrUserId,
      groupId: groupBId,
    });
    const vatSvc = require('../src/domains/vat/vatInvoiceService');
    const scopedReq = {
      user: { id: userMgrUserId, role: 'operator' },
      dataScope: { scope: 'self', groupIds: [] },
    };
    await assert.rejects(
      () => vatSvc.exportInvoicesToEtaxExcel(scopedReq, { ids: [otherInv.id] }),
      /没有可导出的/
    );
  });

  test('P0-7: forcePasswordChange 精确白名单，不再误放行 batch-status 与 documents/:id/status', async () => {
    const r1 = await api('POST', '/api/orders/batch-status', mustChangeToken, {
      ids: [1],
      status: 'cancelled',
    });
    assert.equal(r1.status, 403);
    assert.match(String(r1.j?.message || ''), /初始密码/);
    const r2 = await api('PUT', '/api/documents/1/status', mustChangeToken, { to: 'issued' });
    assert.equal(r2.status, 403);
    assert.match(String(r2.j?.message || ''), /初始密码/);
  });

  test('P0-8: 脱敏岗位无法通过 AI 任务队列读取/确认/驳回财务水单或执行对账', async () => {
    const models = da();
    const task = await models.AiTask.create({
      taskNo: `AI-${tag()}`,
      moduleCode: 'finance_receipt_extract',
      source: 'webhook',
      status: 'awaiting_confirm',
      ownerId: null,
      groupId: null,
      mergedDraft: { amount: 99999, payer: '秘密客户' },
    });

    const rList = await api(
      'GET',
      '/api/ai/tasks?moduleCode=finance_receipt_extract',
      adminToken,
      undefined,
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(rList.status, 403);

    const rGet = await api('GET', `/api/ai/tasks/${task.id}`, adminToken, undefined, {
      'X-Active-Role': 'operator',
    });
    assert.equal(rGet.status, 404);

    const rConfirm = await api(
      'POST',
      `/api/ai/tasks/${task.id}/confirm`,
      adminToken,
      {},
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(rConfirm.status, 404);

    const rReject = await api(
      'POST',
      `/api/ai/tasks/${task.id}/reject`,
      adminToken,
      { reason: 'x' },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(rReject.status, 404);

    const rAp = await api(
      'POST',
      '/api/ai/finance/reconcile-ap',
      adminToken,
      { text: 'test' },
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(rAp.status, 403);
  });

  test('P0-9: VAT downloadFile 拦截不安全远程重定向（HTTP / 内网地址）', async () => {
    const models = da();
    const invHttp = await models.Invoice.create({
      invoiceNo: `INV-SSRF1-${tag()}`,
      invoiceType: 'receivable',
      amount: 100,
      taxAmount: 6,
      totalAmount: 106,
      pdfUrl: 'http://169.254.169.254/latest/meta-data/',
      status: 'issued',
      ownerId: adminUserId,
      groupId: groupAId,
    });
    const r1 = await fetch(`${BASE}/api/finance/invoices/${invHttp.id}/files/pdf`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      redirect: 'manual',
    });
    assert.equal(r1.status, 404);
    const j1 = await r1.json();
    assert.match(String(j1.message || ''), /协议不受信任|安全校验/);

    const invLocalHttps = await models.Invoice.create({
      invoiceNo: `INV-SSRF2-${tag()}`,
      invoiceType: 'receivable',
      amount: 100,
      taxAmount: 6,
      totalAmount: 106,
      pdfUrl: 'https://127.0.0.1/evil.pdf',
      status: 'issued',
      ownerId: adminUserId,
      groupId: groupAId,
    });
    const r2 = await fetch(`${BASE}/api/finance/invoices/${invLocalHttps.id}/files/pdf`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      redirect: 'manual',
    });
    assert.equal(r2.status, 404);
    const j2 = await r2.json();
    assert.match(String(j2.message || ''), /安全校验|不可用/);
  });

  test('P0-10: customer 角色在 TEAM_MODE=single 下仍强制 customer 隔离', async () => {
    const models = da();
    const { resolveDataScope, scopedWhere } = require('../src/middleware/dataScope');
    const cust = await models.Customer.create({
      code: `C${tag()}`,
      name: 'Portal客户',
      status: 'active',
    });
    const custUser = await models.User.create({
      username: `r4_cust_${tag()}`,
      name: 'Portal User',
      password: bcrypt.hashSync('Password#1234', 10),
      role: 'customer',
      customerId: cust.id,
      status: 'active',
    });
    const scope = await resolveDataScope(custUser.id);
    assert.equal(scope.scope, 'customer');
    assert.equal(scope.customerId, cust.id);

    const wDefault = await scopedWhere({ user: { id: custUser.id }, dataScope: scope }, {});
    assert.equal(wDefault.id, -1);

    const wCust = await scopedWhere(
      { user: { id: custUser.id }, dataScope: scope },
      {},
      { customerCol: 'customerId' }
    );
    assert.equal(wCust.customerId, cust.id);
  });

  test('P0-11: IM OAuth2 exchange 缺少 state 参数返回 400（防 CSRF）', async () => {
    const r = await api('POST', '/api/im/oauth/wecom/exchange', null, { code: 'fake-code' });
    assert.equal(r.status, 400);
  });

  test('P0-12: PUT /api/company/profile 拦截受保护系统配置字段批量赋值', async () => {
    for (const payload of [
      { moduleConfig: { ai_copilot: true } },
      { security2faEnabled: false },
      { alertConfig: { enabled: false } },
      { onboardingStatus: 'completed' },
      { usageMode: 'team' },
    ]) {
      const r = await api('PUT', '/api/company/profile', adminToken, payload);
      assert.equal(r.status, 403, `预期拦截 payload: ${JSON.stringify(payload)}`);
    }
  });

  test('P0-13: autoMatchReconcile 在脱敏视角下不触碰应收费用', async () => {
    const models = da();
    const cust = await models.Customer.create({
      code: `C${tag()}`,
      name: 'R4对账客户',
      status: 'active',
      groupId: groupAId,
      ownerId: adminUserId,
    });
    const order = await models.Order.create({
      orderNo: `O${tag()}`,
      customerId: cust.id,
      status: 'in_progress',
      groupId: groupAId,
      ownerId: adminUserId,
    });
    const arFee = await models.FinanceRecord.create({
      orderId: order.id,
      direction: 'receivable',
      category: 'ocean_freight',
      amount: 1000,
      currency: 'USD',
      status: 'unpaid',
      feeStatus: 'confirmed',
      groupId: groupAId,
      ownerId: adminUserId,
    });
    await models.Invoice.create({
      invoiceNo: `INV-AR-${tag()}`,
      invoiceType: 'receivable',
      orderId: order.id,
      amount: 1000,
      totalAmount: 1000,
      currency: 'USD',
      status: 'issued',
      groupId: groupAId,
      ownerId: adminUserId,
    });

    const r = await api(
      'POST',
      '/api/finance/reconcile/auto-match',
      adminToken,
      {},
      { 'X-Active-Role': 'operator' }
    );
    assert.equal(r.status, 200);
    await arFee.reload();
    assert.equal(arFee.invoiceNo, null);
  });
});
