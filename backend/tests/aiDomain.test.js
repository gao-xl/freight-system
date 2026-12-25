'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ExcelJS = require('exceljs');

const { assertSafeUrl } = require('../src/utils/ssrf');
const { allowedTables } = require('../src/services/backupModules');
const { buildPermissions, buildRolePermissionMap } = require('../src/seedData/rbac');
const {
  computeSha256,
  buildCacheKey,
  stripBoilerplatePages,
  extractLocalAnchors,
  tryLocalRuleExtraction,
  parseExcelWithAliasHeaders,
} = require('../src/domains/ai/aiPreprocessor');
const {
  compareDualOutputs,
  computeModifiedFields,
} = require('../src/domains/ai/consensusComparator');
const { renderLocalCommTemplate } = require('../src/domains/ai/localEngines');
const { parseJsonResponse } = require('../src/domains/ai/aiGateway');

test('SSRF: allowPrivate=true 放行局域网自建模型但永久封禁云元数据 169.254.169.254', async () => {
  await assert.rejects(
    () => assertSafeUrl('http://169.254.169.254/latest/meta-data', { allowPrivate: true }),
    /云元数据/
  );
  await assert.rejects(
    () =>
      assertSafeUrl('http://metadata.google.internal/computeMetadata/v1', { allowPrivate: true }),
    /云元数据/
  );
  await assert.rejects(
    () => assertSafeUrl('http://192.168.1.50:11434/v1', { allowPrivate: false }),
    /内网/
  );
  const okLan = await assertSafeUrl('http://192.168.1.50:11434/v1', { allowPrivate: true });
  assert.equal(okLan, true);
});

test('L1 省 Token：剥离提单背面免责条款废页并保留含业务要素主页', () => {
  const pages = [
    'BILL OF LADING MBL NO: COSU1234567890 CONTAINER: CSQU3054383 FREIGHT USD 2,400.00',
    'TERMS AND CONDITIONS: CLAUSE PARAMOUNT. HAGUE-VISBY RULES. CARRIER LIABILITY AND GENERAL AVERAGE.',
  ];
  const res = stripBoilerplatePages(pages);
  assert.equal(res.strippedCount, 1);
  assert.equal(res.pages.length, 1);
  assert.match(res.pages[0], /CSQU3054383/);
});

test('L1 指纹缓存键：按模块与双模型开关区分', () => {
  const h = computeSha256('sample-doc');
  const k1 = buildCacheKey({
    sha256: h,
    moduleCode: 'order_booking_extract',
    dualVerifyEnabled: false,
  });
  const k2 = buildCacheKey({
    sha256: h,
    moduleCode: 'order_booking_extract',
    dualVerifyEnabled: true,
  });
  assert.notEqual(k1, k2);
});

test('L2 本地锚点与电子水单 0 Token 直解（含 ISO 6346 箱号校验位过滤）', () => {
  const sample = [
    '银行电子回单',
    '付款人: 青岛海尔海外电器有限公司',
    '交易参考号: BNK20261220001',
    '金额: USD 3,250.50',
    '日期: 2026-12-20',
    '备注箱号: CSQU3054383 / BADU0000000',
  ].join('\n');
  const anchors = extractLocalAnchors(sample);
  assert.deepEqual(anchors.containerNos, ['CSQU3054383']);
  assert.equal(anchors.currency, 'USD');
  assert.equal(anchors.amount, 3250.5);

  const local = tryLocalRuleExtraction('finance_receipt_extract', sample);
  assert.equal(local.matched, true);
  assert.equal(local.draft.totalAmount, 3250.5);
  assert.equal(local.draft.bankRef, 'BNK20261220001');
});

test('L2 Excel 表头别名字典 0 Token 直解供应商对账单', async () => {
  const tmpFile = path.join(os.tmpdir(), `ai-ap-test-${Date.now()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('AP');
  ws.addRow(['提单号', '箱号', '费用项目', '币种', '应付金额']);
  ws.addRow(['MBL2026001', 'CSQU3054383', '拖车费', 'CNY', '1,800.00']);
  await wb.xlsx.writeFile(tmpFile);
  try {
    const parsed = await parseExcelWithAliasHeaders(tmpFile);
    assert.equal(parsed.fullyMappedLocally, true);
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].blNo, 'MBL2026001');
    assert.equal(parsed.rows[0].amount, 1800);
    assert.equal(parsed.rows[0].category, 'transport_fee');
  } finally {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
  }
});

test('双模型并行盲审：归一化消噪 + 分歧检测 + ISO 6346 校验位智能推荐 + 人工修改 Diff', () => {
  const modelA = {
    totalAmount: 'USD 1,250.00',
    receivedDate: '2026/12/25',
    containerNo: 'CSQU3054383', // 合法 ISO 6346
    shipper: 'QINGDAO DEMO CO., LTD.',
  };
  const modelB = {
    totalAmount: 1250,
    receivedDate: '2026-12-25',
    containerNo: 'CSQU3054389', // 非法校验位
    shipper: 'QINGDAO DEMO CO LTD',
  };
  const diff = compareDualOutputs(modelA, modelB);
  assert.equal(diff.conflicts.length, 1);
  assert.equal(diff.conflicts[0].field, 'containerNo');
  assert.equal(diff.conflicts[0].hint, 'primary_valid_iso6346');
  assert.ok(diff.consensusFields.includes('totalAmount'));
  assert.ok(diff.consensusFields.includes('receivedDate'));

  const mods = computeModifiedFields(diff.mergedDraft, {
    ...diff.mergedDraft,
    totalAmount: 1300,
  });
  assert.equal(mods.length, 1);
  assert.equal(mods[0].field, 'totalAmount');
});

test('L4 本地双语通知模板 0 Token 渲染 + JSON 围栏解析 + 备份白名单与 RBAC 权限', () => {
  const tpl = renderLocalCommTemplate({
    kind: 'si_cutoff',
    ctx: { orderNo: 'FCL2026001', blNo: 'MBL888', deadline: '2026-12-22 12:00' },
  });
  assert.equal(tpl.mode, 'local_template');
  assert.match(tpl.subjectZh, /MBL888/);
  assert.match(tpl.bodyEn, /FCL2026001/);

  const parsed = parseJsonResponse('```json\n{"ok":true,"count":2}\n```');
  assert.deepEqual(parsed, { ok: true, count: 2 });

  const tables = allowedTables();
  for (const t of [
    'AiProviders',
    'AiModuleConfigs',
    'AiTasks',
    'AiAliasMappings',
    'AiUsageLogs',
    'AiResultCaches',
  ]) {
    assert.ok(tables.has(t), `备份白名单应包含 ${t}`);
  }

  const perms = buildPermissions();
  const map = buildRolePermissionMap(perms);
  assert.ok(map.admin.includes('ai:manage'));
  assert.ok(map.operator.includes('ai:use'));
  assert.ok(!map.operator.includes('ai:manage'));
  assert.ok(map.finance.includes('ai:use'));
  assert.ok(!map.viewer.includes('ai:use'));
});
