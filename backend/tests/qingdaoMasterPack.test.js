'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { DEFAULT_PORTS } = require('../src/seedData/referenceData');
const {
  QINGDAO_PACK_META,
  QINGDAO_PORTS,
  QINGDAO_TERMINALS,
  QINGDAO_DEPOTS,
  QINGDAO_CUSTOMS_DISTRICTS,
  QINGDAO_ALL_FACILITIES,
  QINGDAO_CARRIERS,
  QINGDAO_FEE_TEMPLATES,
} = require('../src/seedData/qingdaoPresetPack');
const {
  BIZ_CONFIG,
  normalizeRow,
  buildTemplateBuffer,
} = require('../src/services/importBizService');
const { parseExcel } = require('../src/services/importService');
const {
  getQingdaoPresetSummary,
  importQingdaoPresetPack,
  exportQingdaoPackWorkbook,
  exportQingdaoSplitBuffers,
  buildQingdaoPackJson,
} = require('../src/services/qingdaoPresetService');

function makeFakeModel(initialRows = []) {
  const rows = initialRows.map((r) => ({ ...r }));
  return {
    rows,
    async findAll() {
      return rows.map((r) => ({ ...r }));
    },
    async bulkCreate(items) {
      items.forEach((it) => rows.push({ ...it }));
      return items;
    },
  };
}

function makeCtx() {
  return {
    groupId: 1,
    ownerId: 9,
    seen: new Set(),
    seenCodes: new Set(),
    existingCodes: new Set(),
    customerMap: null,
    blacklistedCustomers: new Set(),
  };
}

test('qingdaoPresetPack: 数据完整性、唯一性、与 DEFAULT_PORTS 对齐且不含假电话', () => {
  assert.equal(QINGDAO_PACK_META.portCode, 'CNTAO');

  const portCodes = QINGDAO_PORTS.map((p) => p.code);
  const portNames = QINGDAO_PORTS.map((p) => p.name);
  assert.equal(new Set(portCodes).size, portCodes.length, '港口编码不可重复');
  assert.equal(new Set(portNames).size, portNames.length, '港口名称不可重复');
  for (const p of QINGDAO_PORTS) {
    assert.match(p.code, /^[A-Z]{5}$/, `UN/LOCODE 格式非法: ${p.code}`);
  }
  for (const base of DEFAULT_PORTS) {
    assert.ok(portCodes.includes(base.code), `缺少内置港口编码: ${base.code}`);
  }

  const facilityCodes = QINGDAO_ALL_FACILITIES.map((f) => f.code);
  assert.equal(new Set(facilityCodes).size, facilityCodes.length, '设施编码不可重复');
  for (const f of QINGDAO_ALL_FACILITIES) {
    assert.equal(f.phone, null, `不应预置易失真电话号码: ${f.code}`);
    assert.equal(f.contact, null, `不应预置易失真联系人: ${f.code}`);
  }

  assert.ok(QINGDAO_TERMINALS.some((t) => t.code === 'QQCTN'));
  assert.ok(QINGDAO_DEPOTS.some((d) => d.code === 'QD-JIEFENG'));
  const qgd4218 = QINGDAO_CUSTOMS_DISTRICTS.find((c) => c.code === '4218');
  const qgd4258 = QINGDAO_CUSTOMS_DISTRICTS.find((c) => c.code === '4258');
  assert.equal(qgd4218?.enabled, true);
  assert.equal(qgd4258?.enabled, false);

  const carrierCodes = QINGDAO_CARRIERS.map((c) => c.code);
  assert.equal(new Set(carrierCodes).size, carrierCodes.length, '船公司 SCAC 不可重复');
  for (const c of QINGDAO_CARRIERS) {
    assert.match(c.code, /^[A-Z]{4}$/, `SCAC 格式非法: ${c.code}`);
  }

  assert.equal(QINGDAO_FEE_TEMPLATES.length, 3);
  for (const t of QINGDAO_FEE_TEMPLATES) {
    assert.ok(Array.isArray(t.items) && t.items.length > 0);
  }
});

test('importBizService: port / facility / supplier 增强校验与模板往返解析', async () => {
  for (const biz of ['port', 'facility', 'supplier']) {
    const cfg = BIZ_CONFIG[biz];
    assert.ok(cfg, `缺少导入配置: ${biz}`);
    const tplBuf = await buildTemplateBuffer(cfg);
    const parsed = await parseExcel(tplBuf);
    assert.ok(parsed.length >= 1, `${biz} 模板应包含示例行`);
  }

  // port 校验与重复拦截
  const portCtx = makeCtx();
  const portExisting = new Set(['青岛港']);
  assert.equal(
    BIZ_CONFIG.port.validate(
      normalizeRow({ 港口名称: '青岛港', 港口编码: 'CNTAO' }),
      portCtx,
      portExisting
    ).ok,
    false
  );
  const pOk = BIZ_CONFIG.port.validate(
    normalizeRow({
      港口名称: '日照港',
      港口编码: 'cnrzh',
      '国家/地区': 'CN',
      排序: '17',
      状态: '启用',
    }),
    portCtx,
    portExisting
  );
  assert.equal(pOk.ok, true);
  assert.equal(pOk.data.code, 'CNRZH');
  assert.equal(pOk.data.enabled, true);
  assert.equal(
    BIZ_CONFIG.port.validate(
      normalizeRow({ 港口名称: '日照重复', 港口编码: 'CNRZH' }),
      portCtx,
      portExisting
    ).ok,
    false
  );

  // facility 校验与中英文类型映射
  const facCtx = makeCtx();
  const fOk = BIZ_CONFIG.facility.validate(
    normalizeRow({
      编码: 'qqctn',
      名称: '自动化码头',
      类型: '码头',
      所属港口编码: 'cntao',
      状态: '停用',
    }),
    facCtx,
    new Set()
  );
  assert.equal(fOk.ok, true);
  assert.equal(fOk.data.code, 'QQCTN');
  assert.equal(fOk.data.facilityType, 'terminal');
  assert.equal(fOk.data.enabled, false);
  assert.equal(
    BIZ_CONFIG.facility.validate(
      normalizeRow({ 编码: 'BAD1', 名称: '无效', 类型: '未知' }),
      facCtx,
      new Set()
    ).ok,
    false
  );

  // supplier 兼容旧 4 列与新增编码/类别列
  const supCtx = makeCtx();
  const legacySup = BIZ_CONFIG.supplier.validate(
    normalizeRow({
      供应商名称: '旧版供应商A',
      联系人: '张三',
      电话: '13800000000',
      邮箱: 'a@example.com',
    }),
    supCtx,
    new Set()
  );
  assert.equal(legacySup.ok, true);
  assert.equal(legacySup.data.code, undefined);
  assert.equal(legacySup.data.category, 'carrier');

  const enhancedSup = BIZ_CONFIG.supplier.validate(
    normalizeRow({
      供应商名称: '青岛报关行',
      编码: 'qdcb',
      类别: '报关行',
      主营航线: '4218 前湾港',
    }),
    supCtx,
    new Set()
  );
  assert.equal(enhancedSup.ok, true);
  assert.equal(enhancedSup.data.code, 'QDCB');
  assert.equal(enhancedSup.data.category, 'customs_broker');
  assert.equal(enhancedSup.data.ports, '4218 前湾港');
});

test('exportQingdaoPackWorkbook & 分表导出：生成 6 表 xlsx 且分表可被 importBizService 全量校验通过', async () => {
  const allBuf = await exportQingdaoPackWorkbook();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(allBuf);
  assert.equal(wb.worksheets.length, 6);
  for (const ws of wb.worksheets) {
    assert.ok(ws.rowCount >= 2, `工作表 ${ws.name} 不应为空`);
  }

  const split = await exportQingdaoSplitBuffers();
  for (const [biz, buf] of [
    ['port', split.ports],
    ['facility', split.facilities],
    ['supplier', split.carriers],
  ]) {
    const rows = (await parseExcel(buf)).map(normalizeRow);
    const ctx = makeCtx();
    const existingSet = new Set();
    const bad = [];
    for (const r of rows) {
      const res = BIZ_CONFIG[biz].validate(r, ctx, existingSet);
      if (!res.ok) bad.push(res.message);
    }
    assert.deepEqual(bad, [], `${biz} 分表校验应全部通过`);
  }

  const jsonPack = buildQingdaoPackJson();
  assert.equal(jsonPack.counts.ports, QINGDAO_PORTS.length);
  assert.equal(jsonPack.counts.terminals, QINGDAO_TERMINALS.length);
  assert.equal(jsonPack.counts.depots, QINGDAO_DEPOTS.length);
  assert.equal(jsonPack.counts.customsDistricts, QINGDAO_CUSTOMS_DISTRICTS.length);
  assert.equal(jsonPack.counts.carriers, QINGDAO_CARRIERS.length);
  assert.equal(jsonPack.counts.feeTemplates, QINGDAO_FEE_TEMPLATES.length);
});

test('qingdaoPresetService: 首次全量引入与二次执行幂等性（新增为 0）', async () => {
  const deps = {
    PortMaster: makeFakeModel([{ code: 'CNTAO', name: '青岛港' }]),
    PortFacility: makeFakeModel([]),
    Supplier: makeFakeModel([]),
    FeeTemplate: makeFakeModel([]),
  };

  const before = await getQingdaoPresetSummary(deps);
  assert.equal(before.modules.ports.existingMatched, 1);
  assert.equal(before.modules.ports.remaining, QINGDAO_PORTS.length - 1);

  const first = await importQingdaoPresetPack({}, { ownerId: 1, groupId: 2 }, deps);
  assert.equal(first.results.ports.added, QINGDAO_PORTS.length - 1);
  assert.equal(first.results.ports.skipped, 1);
  assert.equal(first.results.terminals.added, QINGDAO_TERMINALS.length);
  assert.equal(first.results.depots.added, QINGDAO_DEPOTS.length);
  assert.equal(first.results.customsDistricts.added, QINGDAO_CUSTOMS_DISTRICTS.length);
  assert.equal(first.results.carriers.added, QINGDAO_CARRIERS.length);
  assert.equal(first.results.feeTemplates.added, QINGDAO_FEE_TEMPLATES.length);

  // 二次导入全部幂等跳过
  const second = await importQingdaoPresetPack({}, { ownerId: 1, groupId: 2 }, deps);
  assert.equal(second.addedTotal, 0);
  assert.equal(second.skippedTotal, first.addedTotal + first.skippedTotal);

  const after = await getQingdaoPresetSummary(deps);
  for (const mod of Object.values(after.modules)) {
    assert.equal(mod.remaining, 0);
  }
});
