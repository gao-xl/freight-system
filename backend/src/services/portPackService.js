'use strict';

// 全国八大口岸主数据包通用导入/导出与盘点服务
// 支持依赖注入 deps 以便纯单元测试在无实时 PG 连接时验证幂等逻辑。
const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const defaultModels = require('../models');
const { getPortPack, listPortPacks } = require('../seedData/nationalPortPacks');

const VALID_MODULES = new Set([
  'ports',
  'terminals',
  'depots',
  'customsDistricts',
  'carriers',
  'feeTemplates',
]);

const FACILITY_TYPE_LABEL = {
  terminal: '码头',
  depot: '场站/堆场',
  customs_district: '关区代码',
};

function resolveDeps(deps = {}) {
  return {
    PortMaster: deps.PortMaster || defaultModels.PortMaster,
    PortFacility: deps.PortFacility || defaultModels.PortFacility,
    Supplier: deps.Supplier || defaultModels.Supplier,
    FeeTemplate: deps.FeeTemplate || defaultModels.FeeTemplate,
  };
}

function normalizeCode(v) {
  return String(v || '')
    .trim()
    .toUpperCase();
}

function normalizeModules(input) {
  if (!Array.isArray(input) || !input.length) return [...VALID_MODULES];
  const filtered = [
    ...new Set(input.map((m) => String(m || '').trim()).filter((m) => VALID_MODULES.has(m))),
  ];
  return filtered.length ? filtered : [...VALID_MODULES];
}

function summarizeSet(presetItems, matchedCount, totalInDb) {
  return {
    presetTotal: presetItems.length,
    existingMatched: matchedCount,
    remaining: Math.max(presetItems.length - matchedCount, 0),
    totalInDb,
  };
}

function listAvailablePortPacks() {
  return listPortPacks();
}

async function getPortPackSummary(packCode = 'qingdao', deps = {}) {
  const pack = getPortPack(packCode);
  const { PortMaster, PortFacility, Supplier, FeeTemplate } = resolveDeps(deps);
  const [ports, facilities, suppliers, feeTemplates] = await Promise.all([
    PortMaster.findAll({ attributes: ['code', 'name'], raw: true }),
    PortFacility.findAll({ attributes: ['code', 'facilityType'], raw: true }),
    Supplier.findAll({ attributes: ['code', 'name'], raw: true }),
    FeeTemplate.findAll({ attributes: ['name'], raw: true }),
  ]);

  const portCodes = new Set(ports.map((p) => normalizeCode(p.code)).filter(Boolean));
  const portNames = new Set(ports.map((p) => String(p.name || '').trim()).filter(Boolean));
  const facilityCodes = new Set(facilities.map((f) => normalizeCode(f.code)).filter(Boolean));
  const supplierCodes = new Set(suppliers.map((s) => normalizeCode(s.code)).filter(Boolean));
  const supplierNames = new Set(suppliers.map((s) => String(s.name || '').trim()).filter(Boolean));
  const templateNames = new Set(
    feeTemplates.map((t) => String(t.name || '').trim()).filter(Boolean)
  );

  const countFacilities = (list, type) => ({
    matched: list.filter((x) => facilityCodes.has(normalizeCode(x.code))).length,
    totalInDb: facilities.filter((x) => x.facilityType === type).length,
  });

  const tStat = countFacilities(pack.terminals, 'terminal');
  const dStat = countFacilities(pack.depots, 'depot');
  const cStat = countFacilities(pack.customsDistricts, 'customs_district');

  return {
    meta: pack.meta,
    modules: {
      ports: summarizeSet(
        pack.ports,
        pack.ports.filter((p) => portCodes.has(normalizeCode(p.code)) || portNames.has(p.name))
          .length,
        ports.length
      ),
      terminals: summarizeSet(pack.terminals, tStat.matched, tStat.totalInDb),
      depots: summarizeSet(pack.depots, dStat.matched, dStat.totalInDb),
      customsDistricts: summarizeSet(pack.customsDistricts, cStat.matched, cStat.totalInDb),
      carriers: summarizeSet(
        pack.carriers,
        pack.carriers.filter(
          (c) => supplierCodes.has(normalizeCode(c.code)) || supplierNames.has(c.name)
        ).length,
        suppliers.length
      ),
      feeTemplates: summarizeSet(
        pack.feeTemplates,
        pack.feeTemplates.filter((t) => templateNames.has(t.name)).length,
        feeTemplates.length
      ),
    },
  };
}

async function importPortsModule(PortMaster, portList) {
  const existing = await PortMaster.findAll({ attributes: ['code', 'name'], raw: true });
  const codes = new Set(existing.map((p) => normalizeCode(p.code)).filter(Boolean));
  const names = new Set(existing.map((p) => String(p.name || '').trim()).filter(Boolean));
  const missing = portList.filter((p) => !codes.has(normalizeCode(p.code)) && !names.has(p.name));
  if (missing.length) await PortMaster.bulkCreate(missing);
  return {
    added: missing.length,
    skipped: portList.length - missing.length,
    total: portList.length,
  };
}

async function importFacilityModule(PortFacility, list, fallbackPortCode) {
  const existing = await PortFacility.findAll({ attributes: ['code'], raw: true });
  const codes = new Set(existing.map((f) => normalizeCode(f.code)).filter(Boolean));
  const missing = list
    .filter((item) => !codes.has(normalizeCode(item.code)))
    .map((item) => ({
      ...item,
      code: normalizeCode(item.code),
      portCode: normalizeCode(item.portCode) || fallbackPortCode,
    }));
  if (missing.length) await PortFacility.bulkCreate(missing);
  return { added: missing.length, skipped: list.length - missing.length, total: list.length };
}

async function importCarriersModule(Supplier, carrierList, actor) {
  const where = {
    [Op.or]: [
      { code: { [Op.in]: carrierList.map((c) => c.code) } },
      { name: { [Op.in]: carrierList.map((c) => c.name) } },
    ],
  };
  const existing = await Supplier.findAll({ where, attributes: ['code', 'name'], raw: true });
  const codes = new Set(existing.map((s) => normalizeCode(s.code)).filter(Boolean));
  const names = new Set(existing.map((s) => String(s.name || '').trim()).filter(Boolean));
  const missing = carrierList
    .filter((c) => !codes.has(normalizeCode(c.code)) && !names.has(c.name))
    .map((c) => ({
      code: normalizeCode(c.code),
      name: c.name,
      category: 'carrier',
      ports: c.ports,
      remark: c.remark,
      status: 'active',
      groupId: actor.groupId ?? null,
      ownerId: actor.ownerId ?? null,
    }));
  if (missing.length) await Supplier.bulkCreate(missing);
  return {
    added: missing.length,
    skipped: carrierList.length - missing.length,
    total: carrierList.length,
  };
}

async function importFeeTemplatesModule(FeeTemplate, templateList) {
  const existing = await FeeTemplate.findAll({ attributes: ['name'], raw: true });
  const names = new Set(existing.map((t) => String(t.name || '').trim()).filter(Boolean));
  const missing = templateList
    .filter((t) => !names.has(t.name))
    .map((t) => ({
      name: t.name,
      remark: t.remark,
      items: JSON.stringify(t.items),
      groupId: null,
      ownerId: null,
    }));
  if (missing.length) await FeeTemplate.bulkCreate(missing);
  return {
    added: missing.length,
    skipped: templateList.length - missing.length,
    total: templateList.length,
  };
}

async function importPortPack(packCode = 'qingdao', options = {}, actor = {}, deps = {}) {
  const pack = getPortPack(packCode);
  const { PortMaster, PortFacility, Supplier, FeeTemplate } = resolveDeps(deps);
  const selected = normalizeModules(options.modules);
  const results = {};

  if (selected.includes('ports')) results.ports = await importPortsModule(PortMaster, pack.ports);
  if (selected.includes('terminals'))
    results.terminals = await importFacilityModule(
      PortFacility,
      pack.terminals,
      pack.meta.portCode
    );
  if (selected.includes('depots'))
    results.depots = await importFacilityModule(PortFacility, pack.depots, pack.meta.portCode);
  if (selected.includes('customsDistricts')) {
    results.customsDistricts = await importFacilityModule(
      PortFacility,
      pack.customsDistricts,
      pack.meta.portCode
    );
  }
  if (selected.includes('carriers'))
    results.carriers = await importCarriersModule(Supplier, pack.carriers, actor);
  if (selected.includes('feeTemplates'))
    results.feeTemplates = await importFeeTemplatesModule(FeeTemplate, pack.feeTemplates);

  let addedTotal = 0;
  let skippedTotal = 0;
  for (const r of Object.values(results)) {
    addedTotal += r.added;
    skippedTotal += r.skipped;
  }

  return {
    meta: pack.meta,
    selectedModules: selected,
    results,
    addedTotal,
    skippedTotal,
  };
}

const PORT_SHEET_COLUMNS = [
  { header: '港口名称', key: 'name', width: 18 },
  { header: '港口编码', key: 'code', width: 14 },
  { header: '国家/地区', key: 'country', width: 12 },
  { header: '排序', key: 'sort', width: 8 },
  { header: '状态', key: 'enabledLabel', width: 10 },
  { header: '备注', key: 'remark', width: 34 },
];

const FACILITY_SHEET_COLUMNS = [
  { header: '编码', key: 'code', width: 18 },
  { header: '名称', key: 'name', width: 30 },
  { header: '简称', key: 'shortName', width: 22 },
  { header: '类型', key: 'typeLabel', width: 14 },
  { header: '所属港口编码', key: 'portCode', width: 14 },
  { header: '对接平台', key: 'platform', width: 14 },
  { header: '服务范围', key: 'serviceScope', width: 28 },
  { header: '常用船公司', key: 'carriers', width: 28 },
  { header: '区域', key: 'area', width: 18 },
  { header: '地址', key: 'address', width: 28 },
  { header: '关区代码', key: 'customsCode', width: 12 },
  { header: '状态', key: 'enabledLabel', width: 10 },
  { header: '排序', key: 'sort', width: 8 },
  { header: '备注', key: 'remark', width: 42 },
];

const CARRIER_SHEET_COLUMNS = [
  { header: '供应商名称', key: 'name', width: 28 },
  { header: '编码', key: 'code', width: 12 },
  { header: '类别', key: 'category', width: 12 },
  { header: '联系人', key: 'contact', width: 12 },
  { header: '电话', key: 'phone', width: 16 },
  { header: '邮箱', key: 'email', width: 24 },
  { header: '地址', key: 'address', width: 24 },
  { header: '主营航线/港口', key: 'ports', width: 34 },
  { header: '备注', key: 'remark', width: 34 },
];

const FEE_SHEET_COLUMNS = [
  { header: '模板名称', key: 'templateName', width: 30 },
  { header: '收付方向', key: 'direction', width: 12 },
  { header: '费用类别', key: 'category', width: 16 },
  { header: '费用说明', key: 'description', width: 28 },
  { header: '参考金额', key: 'amount', width: 12 },
  { header: '币种', key: 'currency', width: 8 },
  { header: '备注', key: 'remark', width: 44 },
];

function styleHeaderRow(ws) {
  const row = ws.getRow(1);
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

function addStyledSheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name);
  ws.columns = columns;
  styleHeaderRow(ws);
  rows.forEach((r) => ws.addRow(r));
  return ws;
}

function toPortRows(ports) {
  return ports.map((p) => ({ ...p, enabledLabel: p.enabled ? '启用' : '停用' }));
}

function toFacilityRows(list) {
  return list.map((f) => ({
    ...f,
    typeLabel: FACILITY_TYPE_LABEL[f.facilityType] || f.facilityType,
    enabledLabel: f.enabled ? '启用' : '停用',
  }));
}

function toCarrierRows(carriers) {
  return carriers.map((c) => ({
    name: c.name,
    code: c.code,
    category: 'carrier',
    contact: '',
    phone: '',
    email: '',
    address: '',
    ports: c.ports,
    remark: c.remark,
  }));
}

function toFeeTemplateRows(feeTemplates) {
  const rows = [];
  for (const tpl of feeTemplates) {
    for (const item of tpl.items) {
      rows.push({
        templateName: tpl.name,
        direction: item.direction === 'receivable' ? '应收' : '应付',
        category: item.category,
        description: item.description,
        amount: item.amount,
        currency: item.currency,
        remark: tpl.remark,
      });
    }
  }
  return rows;
}

async function buildSingleSheetBuffer(sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  addStyledSheet(wb, sheetName, columns, rows);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function exportPortPackWorkbook(packCode = 'qingdao') {
  const pack = getPortPack(packCode);
  const label = pack.meta.portName;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'freight-system';
  wb.created = new Date();

  addStyledSheet(wb, '港口主数据', PORT_SHEET_COLUMNS, toPortRows(pack.ports));
  addStyledSheet(wb, `${label}集装箱码头`, FACILITY_SHEET_COLUMNS, toFacilityRows(pack.terminals));
  addStyledSheet(wb, `${label}常用场站堆场`, FACILITY_SHEET_COLUMNS, toFacilityRows(pack.depots));
  addStyledSheet(
    wb,
    `${label}海关关区代码`,
    FACILITY_SHEET_COLUMNS,
    toFacilityRows(pack.customsDistricts)
  );
  addStyledSheet(wb, `${label}常用船公司`, CARRIER_SHEET_COLUMNS, toCarrierRows(pack.carriers));
  addStyledSheet(
    wb,
    `${label}FCL本地港杂费模板`,
    FEE_SHEET_COLUMNS,
    toFeeTemplateRows(pack.feeTemplates)
  );

  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function exportPortPackSplitBuffers(packCode = 'qingdao') {
  const pack = getPortPack(packCode);
  const [ports, facilities, carriers, all] = await Promise.all([
    buildSingleSheetBuffer('港口导入', PORT_SHEET_COLUMNS, toPortRows(pack.ports)),
    buildSingleSheetBuffer('设施导入', FACILITY_SHEET_COLUMNS, toFacilityRows(pack.allFacilities)),
    buildSingleSheetBuffer('供应商导入', CARRIER_SHEET_COLUMNS, toCarrierRows(pack.carriers)),
    exportPortPackWorkbook(packCode),
  ]);
  return { ports, facilities, carriers, all };
}

function buildPortPackJson(packCode = 'qingdao') {
  const pack = getPortPack(packCode);
  return {
    meta: pack.meta,
    counts: {
      ports: pack.ports.length,
      terminals: pack.terminals.length,
      depots: pack.depots.length,
      customsDistricts: pack.customsDistricts.length,
      carriers: pack.carriers.length,
      feeTemplates: pack.feeTemplates.length,
    },
    ports: pack.ports,
    terminals: pack.terminals,
    depots: pack.depots,
    customsDistricts: pack.customsDistricts,
    carriers: pack.carriers,
    feeTemplates: pack.feeTemplates,
  };
}

module.exports = {
  listAvailablePortPacks,
  getPortPackSummary,
  importPortPack,
  exportPortPackWorkbook,
  exportPortPackSplitBuffers,
  buildPortPackJson,
};
