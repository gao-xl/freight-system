'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const ExcelJS = require('exceljs');
const { encryptSecret } = require('../src/utils/crypto');
const {
  parseDepotText,
  parseDepotFileBuffer,
  normalizeDepotRecord,
  normalizeContainerSize,
  inferCustomsStatus,
} = require('../src/integrations/qingdao/depotFieldParser');
const {
  executeConnectorPull,
  verifyWebhookAuth,
  maskConnector,
  computeIso6346CheckDigit,
} = require('../src/integrations/qingdao/depotConnectors');

const VALID_CNT_1 = `COSU800123${computeIso6346CheckDigit('COSU800123')}`;
const BAD_CNT = `COSU800123${(computeIso6346CheckDigit('COSU800123') + 1) % 10}`;
const {
  matchAndPreviewRecords,
  applySyncItems,
  handleInboundWebhook,
  applyPendingLog,
} = require('../src/services/depotSyncService');
const { validateISO6346 } = require('../src/utils/containerValidator');

function makeRecordObj(data, onUpdate) {
  const obj = {
    ...data,
    toJSON() {
      return { ...this };
    },
    async update(patch) {
      Object.assign(this, patch);
      if (onUpdate) onUpdate(this, patch);
      return this;
    },
  };
  return obj;
}

function makeFakeDeps(initialOrders = [], initialConnectors = []) {
  let nextContainerId = 1;
  let nextLogId = 1;
  const orders = initialOrders.map((o) => makeRecordObj(o));
  const containers = [];
  const logs = [];
  const connectors = initialConnectors.map((c) => makeRecordObj(c));
  const advanced = [];

  const matchesWhere = (row, where = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v === undefined) return true;
      return row[k] === v;
    });

  return {
    state: { orders, containers, logs, connectors, advanced },
    Order: {
      async findOne({ where }) {
        return orders.find((o) => matchesWhere(o, where)) || null;
      },
    },
    OrderContainer: {
      async findOne({ where }) {
        return containers.find((c) => matchesWhere(c, where)) || null;
      },
      async findAll({ where }) {
        return containers.filter((c) => matchesWhere(c, where));
      },
      async create(data) {
        const rec = makeRecordObj({ id: nextContainerId++, ...data });
        containers.push(rec);
        return rec;
      },
    },
    DepotConnector: {
      async findOne({ where }) {
        return connectors.find((c) => matchesWhere(c, where)) || null;
      },
    },
    DepotSyncLog: {
      async create(data) {
        const rec = makeRecordObj({ id: nextLogId++, ...data });
        logs.push(rec);
        return rec;
      },
      async findByPk(id) {
        return logs.find((l) => l.id === id) || null;
      },
    },
    sequelize: {
      async transaction(fn) {
        return fn({});
      },
    },
    async advanceOne(order, nodeCode) {
      advanced.push({ orderId: order.id, nodeCode });
      return { ok: true, node: nodeCode };
    },
    events: { emit() {} },
  };
}

test('depotFieldParser: Tab 表格 / CSV / 键值块 / Excel 解析与公斤换算、ISO6346 校验', async () => {
  // Tab 网页复制表格
  const tsv = [
    '提单号\t订舱号\t箱号\t封号\t箱型\t货重\t皮重\t场站\t码头\t车牌号\t进港时间\t海关状态\t箱动态',
    `COSU100\tSO100\t${VALID_CNT_1}\tQD01\t40HC\t18500kg\t3900\t捷丰场站\tQQCT\t鲁B8G321\t2026-12-22 10:30\t已放行\t已进港`,
    `COSU100\tSO100\t${BAD_CNT}\tQD02\t20\t12.5\t2.2\t港联捷场站\tQQCTN\t鲁B9H612\t2026-12-22 11:00\t已运抵\t已装船`,
  ].join('\n');
  const tsvRecords = parseDepotText(tsv, 'yungangtong');
  assert.equal(tsvRecords.length, 2);
  assert.equal(tsvRecords[0].sizeType, '40HQ');
  assert.equal(tsvRecords[0].weight, 18.5);
  assert.equal(tsvRecords[0].tareWeight, 3.9);
  assert.equal(tsvRecords[0].vgmWeight, 22.4);
  assert.equal(tsvRecords[0].customsStatus, 'released');
  assert.equal(tsvRecords[0].status, 'gate_in');
  assert.equal(tsvRecords[0].iso6346.valid, true);
  assert.ok(tsvRecords[0].warnings.some((w) => w.includes('公斤')));
  assert.equal(tsvRecords[1].iso6346.valid, false);
  assert.equal(tsvRecords[1].sizeType, '20GP');
  assert.equal(tsvRecords[1].status, 'loaded');

  // CSV
  const csv = `提单号,箱号,堆场名称,海关状态\nMBL1,${VALID_CNT_1},捷丰场站,查验中`;
  const csvParsed = await parseDepotFileBuffer(Buffer.from(csv, 'utf8'), 'export.csv', 'jiefeng');
  assert.equal(csvParsed.sourceType, 'csv');
  assert.equal(csvParsed.records.length, 1);
  assert.equal(csvParsed.records[0].depotName, '捷丰场站');
  assert.equal(csvParsed.records[0].customsStatus, 'inspecting');

  // 键值块
  const kv = `提单号: MBL2\n箱号: ${VALID_CNT_1} 封号: SL88 场站: 克运场站 进港时间: 2026-12-22 08:20`;
  const kvRecords = parseDepotText(kv, 'keyun');
  assert.equal(kvRecords.length, 1);
  assert.equal(kvRecords[0].mblNo, 'MBL2');
  assert.equal(kvRecords[0].sealNo, 'SL88');
  assert.equal(kvRecords[0].depotName, '克运场站');

  // Excel .xlsx
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['提单号', '箱号', '箱型', '场站', '码头']);
  ws.addRow(['MBL-XLS', VALID_CNT_1, '40RF', '胜狮场站', 'QQCTN']);
  const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
  const xlsxParsed = await parseDepotFileBuffer(xlsxBuf, 'yard.xlsx', 'auto');
  assert.equal(xlsxParsed.sourceType, 'excel');
  assert.equal(xlsxParsed.records[0].sizeType, '40RF');

  assert.equal(normalizeContainerSize('45HC'), '45HQ');
  assert.equal(inferCustomsStatus('海关放行'), 'released');
});

test('depotConnectors: Mock 合法校验位、SSRF 防护、会话验证码阻断、Webhook 验签与脱敏', async () => {
  // Mock
  const mockRes = await executeConnectorPull(
    { code: 'qingdao_mock', name: 'Mock', providerType: 'mock', enabled: true },
    { blNo: 'COSU630001' }
  );
  assert.equal(mockRes.ok, true);
  assert.equal(mockRes.records.length, 2);
  for (const r of mockRes.records) {
    assert.equal(validateISO6346(r.containerNo).valid, true, `Mock 箱号应合法: ${r.containerNo}`);
  }

  // SSRF 永久拦截云元数据与私有内网
  await assert.rejects(
    () =>
      executeConnectorPull(
        {
          code: 'bad_api',
          name: 'Bad',
          providerType: 'http_api',
          enabled: true,
          endpointTemplate: 'http://169.254.169.254/latest/meta-data/?bl={{blNo}}',
          allowPrivateNetwork: true,
        },
        { blNo: 'X' }
      ),
    /云元数据/
  );
  await assert.rejects(
    () =>
      executeConnectorPull(
        {
          code: 'bad_priv',
          name: 'BadPriv',
          providerType: 'http_api',
          enabled: true,
          endpointTemplate: 'http://127.0.0.1:8080/api?bl={{blNo}}',
          allowPrivateNetwork: false,
        },
        { blNo: 'X' }
      ),
    /内网|私有|环回/
  );

  // 会话连接器遇验证码/登录页立即中止并返回 AUTH_OR_CAPTCHA_REQUIRED
  const sessionConn = {
    code: 'yungangtong',
    name: '云港通',
    providerType: 'yungangtong_session',
    enabled: true,
    endpointTemplate: 'https://93.184.216.34/query?bl={{blNo}}',
    authType: 'cookie_session',
    cookieEnc: encryptSecret('SID=abc'),
  };
  const captchaRes = await executeConnectorPull(
    sessionConn,
    { blNo: 'COSU1' },
    {
      httpClient: {
        async request() {
          return { status: 200, data: '<html>请先登录并完成滑块验证码</html>' };
        },
      },
    }
  );
  assert.equal(captchaRes.ok, false);
  assert.equal(captchaRes.code, 'AUTH_OR_CAPTCHA_REQUIRED');

  // Webhook 验签 & 脱敏
  const secret = 'qd-webhook-secret-2026';
  const hookConn = {
    code: 'depot_webhook',
    providerType: 'webhook_push',
    authHeaderName: 'X-Depot-Signature',
    webhookSecretEnc: encryptSecret(secret),
    apiKeyEnc: encryptSecret('api-secret'),
    cookieEnc: encryptSecret('cookie-secret'),
  };
  const rawBody = JSON.stringify({ mblNo: 'COSU1', containerNo: VALID_CNT_1 });
  const goodSig = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');

  assert.equal(
    verifyWebhookAuth(hookConn, { 'x-depot-signature': `sha256=${goodSig}` }, rawBody).ok,
    true
  );
  assert.equal(
    verifyWebhookAuth(hookConn, { 'x-depot-signature': 'sha256=deadbeef' }, rawBody).ok,
    false
  );
  assert.equal(
    verifyWebhookAuth(hookConn, { authorization: `Bearer ${secret}` }, rawBody).ok,
    true
  );
  assert.equal(verifyWebhookAuth(hookConn, { authorization: 'Bearer wrong' }, rawBody).ok, false);
  assert.equal(verifyWebhookAuth({ code: 'x' }, {}, rawBody).ok, false);

  const masked = maskConnector(hookConn);
  assert.equal(masked.apiKeyEnc, undefined);
  assert.equal(masked.cookieEnc, undefined);
  assert.equal(masked.webhookSecretEnc, undefined);
  assert.equal(masked.hasApiKey, true);
  assert.equal(masked.hasCookie, true);
  assert.equal(masked.hasWebhookSecret, true);
  assert.equal(masked.webhookPath, '/api/depot-sync/webhook/depot_webhook');
});

test('depotSyncService: 批量匹配、冻结拦截、幂等 upsert、节点推进与 Webhook 待审核闭环', async () => {
  const secret = 'hook-key';
  const deps = makeFakeDeps(
    [
      {
        id: 1,
        orderNo: 'SO-A',
        mblNo: 'MBL-A',
        bookingNo: 'BK-A',
        status: 'in_progress',
        releaseStatus: 'none',
      },
      {
        id: 2,
        orderNo: 'SO-FROZEN',
        mblNo: 'MBL-FROZEN',
        status: 'completed',
        releaseStatus: 'delivered',
      },
    ],
    [
      {
        id: 10,
        code: 'depot_webhook',
        providerType: 'webhook_push',
        authHeaderName: 'X-Depot-Signature',
        webhookSecretEnc: encryptSecret(secret),
        enabled: true,
        autoApplyWebhook: false,
        autoAdvanceNodes: true,
        parserPreset: 'auto',
      },
    ]
  );

  const recA = normalizeDepotRecord({
    提单号: 'MBL-A',
    箱号: VALID_CNT_1,
    封号: 'SL01',
    箱型: '40HQ',
    货重: 18,
    皮重: 3.9,
    场站: '捷丰场站',
    码头: 'QQCT',
    车牌号: '鲁B12345',
    进港时间: '2026-12-22 10:00',
    海关状态: '已放行',
  });
  const recFrozen = normalizeDepotRecord({
    提单号: 'MBL-FROZEN',
    箱号: VALID_CNT_1,
  });

  const preview = await matchAndPreviewRecords([recA, recFrozen], {}, deps);
  assert.equal(preview.items[0].canApply, true);
  assert.equal(preview.items[0].matchedOrder.orderNo, 'SO-A');
  assert.equal(preview.items[0].containerAction, 'create');
  assert.equal(preview.items[1].canApply, false);
  assert.equal(preview.items[1].matchedOrder.frozen, true);

  // 首次回写 + 二次幂等更新
  const first = await applySyncItems(
    [preview.items[0]],
    { autoAdvanceNodes: true, operatorName: '测试员' },
    deps
  );
  assert.equal(first.status, 'applied');
  assert.equal(first.appliedContainers, 1);
  assert.equal(deps.state.containers.length, 1);
  assert.equal(deps.state.orders[0].depot, '捷丰场站');
  assert.equal(deps.state.orders[0].terminal, 'QQCT');
  assert.equal(deps.state.orders[0].truckPlate, '鲁B12345');
  assert.deepEqual(
    deps.state.advanced.map((a) => a.nodeCode),
    ['gate_in', 'customs']
  );

  await applySyncItems([preview.items[0]], { autoAdvanceNodes: false }, deps);
  assert.equal(deps.state.containers.length, 1, '二次回写应幂等更新而非重复插入');

  // Webhook 待审核 → 人工审核应用
  const hookBody = {
    mblNo: 'MBL-A',
    containerNo: VALID_CNT_1,
    sealNo: 'SL02',
    depotName: '港联捷场站',
  };
  const rawHook = JSON.stringify(hookBody);
  const sig = crypto.createHmac('sha256', secret).update(rawHook, 'utf8').digest('hex');
  const hookRes = await handleInboundWebhook(
    'depot_webhook',
    { 'x-depot-signature': sig },
    rawHook,
    hookBody,
    deps
  );
  assert.equal(hookRes.ok, true);
  assert.equal(hookRes.mode, 'pending');

  const appliedLog = await applyPendingLog(hookRes.logId, { operatorName: '主管' }, deps);
  assert.equal(appliedLog.ok, true);
  assert.equal(appliedLog.status, 'applied');
  assert.equal(deps.state.containers[0].sealNo, 'SL02');
  assert.equal(deps.state.containers[0].depotName, '港联捷场站');
});
