// Onboarding 全链路集成测试
// 空库启动 → 自动迁移 + Bootstrap(RBAC/流程节点/当月汇率) → setup-admin 密码策略与并发防护 →
// status/config 权威源 → 分步配置(company+默认收款账号 / finance-presets+港口/FCL模板) →
// 非管理员权限隔离(403) → complete(skipped/completed + usageMode) →
// FCL 示例数据全闭环(生成/幂等/409护栏/级联清理) → 兼容别名与系统健康/默认设置
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const BACKEND = path.resolve(__dirname, '..');
const PORT = '3060';
const BASE = `http://localhost:${PORT}`;

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET: 'onboarding-test-secret-' + Math.random().toString(36).slice(2),
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || '5432',
  DB_NAME: process.env.TEST_DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || 'freight',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || '',
  PORT,
  AUTO_MIGRATE: 'true',
  ALLOW_DEMO_DATA: 'true',
  PORT_SVC_URL: '',
  CUSTOMS_SVC_URL: '',
  FINANCE_SVC_URL: '',
};

let serverProc;
let serverStderr = '';
let token;
let refreshCookie;

async function waitForHealth(timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* 等待启动 */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`服务在 ${timeoutMs}ms 内未启动。server stderr:\n${serverStderr.slice(-2000)}`);
}

async function api(method, p, body, t) {
  const headers = { 'Content-Type': 'application/json' };
  if (t) headers.Authorization = `Bearer ${t}`;
  const r = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: body !== undefined && body !== null ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try {
    j = await r.json();
  } catch {
    /* 非 JSON 响应 */
  }
  return { status: r.status, body: j };
}

describe('Onboarding 开箱初始化全链路', () => {
  before(async () => {
    // 重置测试库 schema，验证真实空库启动与增量迁移 0001 -> 0002 -> 0003
    await new Promise((resolve, reject) => {
      let resetErr = '';
      const script =
        "const { Client } = require('pg'); (async () => { const c = new Client({ host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME }); await c.connect(); await c.query('DROP SCHEMA public CASCADE'); await c.query('CREATE SCHEMA public'); await c.query('GRANT ALL ON SCHEMA public TO public'); await c.end(); })().catch((e) => { console.error(e); process.exit(1); });";
      const reset = spawn(process.execPath, ['-e', script], { cwd: BACKEND, env });
      reset.stderr.on('data', (d) => {
        resetErr += d.toString();
      });
      reset.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('重置空库失败 code=' + code + ' err=' + resetErr))
      );
    });

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();
  });

  after(async () => {
    if (serverProc) {
      try {
        serverProc.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
  });

  test('空库 init-status 返回 needsSetup=true，弱密码拒绝，setup-admin 成功后端点锁定', async () => {
    const beforeInit = await api('GET', '/api/system/init-status');
    assert.equal(beforeInit.status, 200);
    assert.deepEqual(beforeInit.body.data, { needsSetup: true, hasAdmin: false });

    const weak = await api('POST', '/api/system/setup-admin', {
      username: 'admin',
      password: '123',
      name: '测试管理员',
    });
    assert.equal(weak.status, 400, '弱密码应被拒绝');

    const r = await fetch(`${BASE}/api/system/setup-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'Admin123456', name: '测试管理员' }),
    });
    const raw = await r.text();
    assert.equal(r.status, 200, `setup-admin 应成功：${raw}`);
    const j = JSON.parse(raw);
    assert.equal(j.code, 0);
    token = j.data.token;
    assert.ok(token && token.length > 20, 'token 应为非空长串');
    assert.equal(j.data.refreshToken, undefined, 'refresh token 不得出现在 JSON 响应体');
    refreshCookie = r.headers.get('set-cookie')?.split(';')[0];
    assert.match(refreshCookie || '', /^ft_refresh=/, '应下发 HttpOnly refresh cookie');

    const afterInit = await api('GET', '/api/system/init-status');
    assert.deepEqual(afterInit.body.data, { needsSetup: false, hasAdmin: true });

    const duplicate = await api('POST', '/api/system/setup-admin', {
      username: 'admin2',
      password: 'Admin123456',
      name: '第二个管理员',
    });
    assert.equal(duplicate.status, 409, '已有管理员后再次调用 setup-admin 应返回 409');
  });

  test('未登录访问系统健康返回 401；初始化令牌可刷新会话', async () => {
    const unauth = await api('GET', '/api/system/health');
    assert.equal(unauth.status, 401);

    const me = await api('GET', '/api/auth/me', null, token);
    assert.equal(me.status, 200);

    const r = await fetch(`${BASE}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: refreshCookie },
      body: JSON.stringify({}),
    });
    const j = await r.json();
    assert.equal(r.status, 200, `Cookie 刷新应成功：${JSON.stringify(j)}`);
    assert.ok(j.data.token);
    token = j.data.token;
    refreshCookie = r.headers.get('set-cookie')?.split(';')[0] || refreshCookie;
  });

  test('初始 status 与 config 快照：含服务端开箱状态、当月汇率与参考字典基线', async () => {
    const st = await api('GET', '/api/onboarding/status', null, token);
    assert.equal(st.status, 200);
    const d = st.body.data;
    assert.equal(d.customers, 0);
    assert.equal(d.quotations, 0);
    assert.equal(d.orders, 0);
    assert.equal(d.bookings, 0);
    assert.equal(d.declarations, 0);
    assert.equal(d.financeRecords, 0);
    assert.equal(d.companyConfigured, false);
    assert.equal(d.onboardingStatus, 'pending');
    assert.equal(d.usageMode, 'personal');
    assert.equal(d.defaultCurrency, 'CNY');
    assert.equal(d.demoData.enabled, true);
    assert.equal(d.demoData.active, false);
    assert.equal(d.demoData.canGenerate, true);

    const cfg = await api('GET', '/api/onboarding/config', null, token);
    assert.equal(cfg.status, 200);
    assert.equal(cfg.body.data.profile.onboardingStatus, 'pending');
    assert.ok(Array.isArray(cfg.body.data.rates) && cfg.body.data.rates.length >= 5);
    assert.ok(cfg.body.data.rates.every((item) => item.isCurrent === true));
    assert.equal(cfg.body.data.presets.defaultPortsTotal, 14);
    assert.equal(cfg.body.data.presets.defaultFeeTemplatesTotal, 2);
  });

  test('Step 2 & Step 3 分步保存与幂等补齐：公司主体+默认收款账号、币种+当月汇率+港口/FCL模板', async () => {
    const missingName = await api('PUT', '/api/onboarding/company', { companyName: '   ' }, token);
    assert.equal(missingName.status, 400);

    const comp = await api(
      'PUT',
      '/api/onboarding/company',
      {
        companyName: '青岛海通达国际货运代理有限公司',
        shortName: '海通达物流',
        enName: 'QINGDAO HAITONGDA LOGISTICS CO., LTD.',
        taxNo: '91370200MA0000001X',
        phone: '0532-88886666',
        address: '青岛市市南区香港中路100号',
        email: 'service@haitongda.com',
        account: {
          accountName: '青岛海通达国际货运代理有限公司',
          accountNo: '622202100100000888',
          bankName: '中国银行青岛分行',
          currency: 'USD',
        },
      },
      token
    );
    assert.equal(comp.status, 200);
    assert.equal(comp.body.data.profile.companyName, '青岛海通达国际货运代理有限公司');
    assert.equal(comp.body.data.account.isDefault, true);
    assert.equal(comp.body.data.account.currency, 'USD');

    const fp1 = await api(
      'PUT',
      '/api/onboarding/finance-presets',
      {
        defaultCurrency: 'USD',
        rates: [
          { baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.25 },
          { baseCurrency: 'EUR', targetCurrency: 'CNY', rate: 7.85 },
        ],
        seedPorts: true,
        seedFeeTemplates: true,
      },
      token
    );
    assert.equal(fp1.status, 200);
    assert.equal(fp1.body.data.defaultCurrency, 'USD');
    assert.equal(fp1.body.data.ratesUpdated, 2);
    assert.equal(fp1.body.data.ports.total, 14);
    assert.equal(fp1.body.data.feeTemplates.total, 2);

    // 重复调用应保持完全幂等
    const fp2 = await api(
      'PUT',
      '/api/onboarding/finance-presets',
      {
        defaultCurrency: 'USD',
        rates: [{ baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.25 }],
        seedPorts: true,
        seedFeeTemplates: true,
      },
      token
    );
    assert.equal(fp2.status, 200);
    assert.equal(fp2.body.data.ports.added, 0);
    assert.equal(fp2.body.data.ports.total, 14);
    assert.equal(fp2.body.data.feeTemplates.added, 0);
    assert.equal(fp2.body.data.feeTemplates.total, 2);

    const cfgAfter = await api('GET', '/api/onboarding/config', null, token);
    assert.equal(cfgAfter.body.data.profile.companyName, '青岛海通达国际货运代理有限公司');
    assert.equal(cfgAfter.body.data.defaultAccount.accountNo, '622202100100000888');
    const usdRate = cfgAfter.body.data.rates.find((r) => r.baseCurrency === 'USD');
    assert.equal(usdRate.rate, 7.25);
  });

  test('非管理员权限隔离：普通操作员访问配置/完成/示例数据接口均返回 403', async () => {
    const createOp = await api(
      'POST',
      '/api/users',
      {
        username: 'op_onboard_test',
        name: '普通操作员',
        password: 'Operator123',
        role: 'operator',
      },
      token
    );
    assert.equal(createOp.status, 200, `创建操作员失败: ${JSON.stringify(createOp.body)}`);

    const loginOp = await api('POST', '/api/auth/login', {
      username: 'op_onboard_test',
      password: 'Operator123',
    });
    assert.equal(loginOp.status, 200);
    const opToken = loginOp.body.data.token;

    const rCfg = await api('GET', '/api/onboarding/config', null, opToken);
    assert.equal(rCfg.status, 403);
    const rComp = await api('PUT', '/api/onboarding/company', { companyName: '越权修改' }, opToken);
    assert.equal(rComp.status, 403);
    const rFin = await api(
      'PUT',
      '/api/onboarding/finance-presets',
      { defaultCurrency: 'CNY' },
      opToken
    );
    assert.equal(rFin.status, 403);
    const rComplete = await api(
      'POST',
      '/api/onboarding/complete',
      { status: 'completed' },
      opToken
    );
    assert.equal(rComplete.status, 403);
    const rDemo = await api('POST', '/api/onboarding/demo-data', null, opToken);
    assert.equal(rDemo.status, 403);
  });

  test('complete 持久化 skipped / completed 与 usageMode', async () => {
    const skipped = await api(
      'POST',
      '/api/onboarding/complete',
      { status: 'skipped', usageMode: 'personal' },
      token
    );
    assert.equal(skipped.status, 200);
    assert.equal(skipped.body.data.onboardingStatus, 'skipped');

    const completed = await api(
      'POST',
      '/api/onboarding/complete',
      { status: 'completed', usageMode: 'team' },
      token
    );
    assert.equal(completed.status, 200);
    assert.equal(completed.body.data.onboardingStatus, 'completed');
    assert.equal(completed.body.data.usageMode, 'team');
    assert.ok(completed.body.data.onboardingCompletedAt);

    const st = await api('GET', '/api/onboarding/status', null, token);
    assert.equal(st.body.data.onboardingStatus, 'completed');
    assert.equal(st.body.data.usageMode, 'team');
    assert.equal(st.body.data.companyConfigured, true);
  });

  test('FCL 示例数据：生成全闭环样单、幂等重放、真实数据 409 拦截、级联清空保留真实数据', async () => {
    const r1 = await api('POST', '/api/onboarding/demo-data', null, token);
    assert.equal(r1.status, 200, `生成 FCL 示例数据失败: ${JSON.stringify(r1.body)}`);
    assert.match(r1.body.data.batchId, /^demo-\d{8}-\d{6}-\d{3}$/);
    assert.deepEqual(r1.body.data.counts, {
      customers: 3,
      suppliers: 2,
      quotations: 2,
      orders: 2,
      containers: 3,
      bookings: 1,
      declarations: 1,
      billsOfLading: 1,
      financeRecords: 4,
      paymentReceipts: 1,
      releaseRecords: 1,
    });

    const stActive = await api('GET', '/api/onboarding/status', null, token);
    assert.equal(stActive.body.data.customers, 3);
    assert.equal(stActive.body.data.orders, 2);
    assert.equal(stActive.body.data.demoData.active, true);
    assert.equal(stActive.body.data.demoData.batchId, r1.body.data.batchId);

    // 重复生成幂等（先清后建）
    const r2 = await api('POST', '/api/onboarding/demo-data', null, token);
    assert.equal(r2.status, 200);
    assert.notEqual(r2.body.data.batchId, r1.body.data.batchId);
    assert.deepEqual(r2.body.data.counts, r1.body.data.counts);

    // 录入真实客户后，再生成必须 409 拒绝
    const created = await api(
      'POST',
      '/api/customers',
      { code: 'REAL-C-001', name: '真实客户测试', type: 'exporter', phone: '13900000000' },
      token
    );
    assert.equal(created.status, 200);
    const realId = created.body.data.id;

    const blocked = await api('POST', '/api/onboarding/demo-data', null, token);
    assert.equal(blocked.status, 409);

    // 清空仅删除演示主子表，真实客户完好保留
    const cleared = await api('DELETE', '/api/onboarding/demo-data', null, token);
    assert.equal(cleared.status, 200);
    assert.ok(Number(cleared.body.data.deleted) >= 15);

    const after = await api('GET', '/api/onboarding/status', null, token);
    assert.equal(after.body.data.customers, 1);
    assert.equal(after.body.data.quotations, 0);
    assert.equal(after.body.data.orders, 0);
    assert.equal(after.body.data.bookings, 0);
    assert.equal(after.body.data.declarations, 0);
    assert.equal(after.body.data.financeRecords, 0);
    assert.equal(after.body.data.demoData.active, false);
    assert.equal(after.body.data.demoData.canGenerate, false);

    const real = await api('GET', `/api/customers/${realId}`, null, token);
    assert.equal(real.status, 200);
    assert.equal(real.body.data.name, '真实客户测试');
  });

  test('系统健康检查：六项三态 + 不泄露敏感路径', async () => {
    const r = await api('GET', '/api/system/health', null, token);
    assert.equal(r.status, 200);
    const { checks, summary } = r.body.data;
    assert.ok(Array.isArray(checks) && checks.length >= 6);
    assert.ok(['ok', 'warn', 'fail'].includes(summary));
    for (const c of checks) {
      const text = `${c.detail || ''} ${c.fix || ''}`;
      assert.ok(!/[A-Za-z]:[\\/]/.test(text));
      assert.ok(!text.includes('\\'));
      assert.ok(!text.includes('.db'));
    }
  });

  test('默认设置与兼容别名：/api/system/defaults、/api/onboarding/wizard/done、/api/system/demo-data', async () => {
    const updated = await api('PUT', '/api/system/defaults', { defaultCurrency: 'eur' }, token);
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.defaultCurrency, 'EUR');

    const bad = await api('PUT', '/api/system/defaults', { defaultCurrency: 'CN' }, token);
    assert.equal(bad.status, 400);

    const doneAlias = await api(
      'POST',
      '/api/onboarding/wizard/done',
      { status: 'completed' },
      token
    );
    assert.equal(doneAlias.status, 200);
    assert.equal(doneAlias.body.data.ok, true);

    const demoAlias = await api('POST', '/api/system/demo-data', null, token);
    assert.equal(demoAlias.status, 409);
  });
});
