'use strict';

// 青岛港场站原始数据解析与标准化引擎（纯函数、无数据库依赖）
// 支持：
//  - 云港通 / 陆海通 / 捷丰 / 港联 / 克运 导出的 Excel (.xlsx) 与 CSV (.csv)
//  - 直接从场站网页复制粘贴的 Tab 表格、逗号 CSV、或逐行键值文本块
//  - 自定义 fieldMapping 覆盖（供 API / Webhook 连接器使用）
const { parseExcel, cleanStr } = require('../../services/importService');
const { validateISO6346 } = require('../../utils/containerValidator');

const PARSER_PRESETS = [
  { code: 'auto', label: '智能自动识别' },
  { code: 'yungangtong', label: '云港通（通关/场站/集港）' },
  { code: 'luhaitong', label: '陆海通（单箱/箱货动态）' },
  { code: 'jiefeng', label: '捷丰场站' },
  { code: 'ganglian', label: '港联系列场站' },
  { code: 'keyun', label: '克运 / 世腾克运场站' },
];

const FIELD_ALIASES = {
  orderNo: ['订单号', '工作号', 'jobno', 'orderno', '业务编号', '委托号'],
  mblNo: ['提单号', '主提单号', 'mbl', 'mblno', 'blno', 'bl', 'billoflading', '提单编号'],
  bookingNo: ['订舱号', 'so', 'so号', 'bookingno', 'booking', '放舱号', 's/o'],
  containerNo: ['箱号', '集装箱号', 'cntrno', 'containerno', 'container', '箱编号'],
  sealNo: ['封号', '铅封号', 'sealno', 'seal', '铅封', '关封号'],
  sizeType: ['箱型', '尺寸', '箱型尺寸', 'sizetype', 'size', 'type', 'cntrsize', '箱尺寸', '箱种'],
  weight: ['货重', '毛重', '货重t', '毛重t', '重量', 'grossweight', 'cargoweight', 'weight', 'gw'],
  tareWeight: ['皮重', '箱皮重', 'tareweight', 'tare', '皮重t'],
  vgmWeight: ['vgm', 'vgm总重', '核实总重', 'vgmweight', '总重'],
  packageCount: ['件数', 'packagecount', 'packages', 'pkg', 'qty', '数量'],
  volume: ['体积', '方数', 'cbm', 'volume', 'm3'],
  depotName: [
    '场站',
    '堆场',
    '提箱场站',
    '还箱场站',
    '装箱场站',
    '提还箱场站',
    'depot',
    'depotname',
    'yard',
  ],
  terminal: ['码头', '靠泊码头', '泊位码头', '作业码头', 'terminal', 'pier'],
  truckPlate: ['车牌', '车牌号', '集卡车号', '卡车车牌', 'truckplate', 'truckno', 'plate'],
  vessel: ['船名', 'vessel', 'vesselname'],
  voyage: ['航次', 'voyage', 'voyageno'],
  customsDistrict: ['关区', '申报关区', '关区代码', 'customsdistrict', 'customscode'],
  pickupAt: ['提箱时间', '提空时间', '出场时间', 'pickupat', 'pickuptime'],
  gateInAt: ['进港时间', '进场时间', '集港时间', '落重时间', 'gateinat', 'gateintime', 'gatein'],
  loadedAt: ['装船时间', '离港时间', 'loadedat', 'loadtime'],
  containerStatus: ['箱状态', '箱动态', '动态状态', '状态', 'status', 'containerstatus'],
  customsStatus: [
    '海关状态',
    '通关状态',
    '运抵状态',
    '放行状态',
    '查验状态',
    '运抵放行',
    'customsstatus',
  ],
  remark: ['备注', '说明', 'remark', 'note'],
};

const PRESET_EXTRA_ALIASES = {
  yungangtong: {
    customsStatus: ['运抵报告', '装载放行', '海关放行', 'qqct查验', '查验结果'],
    terminal: ['作业港站', '靠泊港站'],
  },
  luhaitong: {
    containerStatus: ['箱货动态', '最新节点', '当前状态'],
    depotName: ['当前场站', '还箱地'],
  },
  jiefeng: {
    depotName: ['堆场名称', '捷丰堆场'],
    gateInAt: ['进场日期', '进堆场时间'],
  },
  ganglian: {
    depotName: ['场站名称', '港联场站'],
  },
  keyun: {
    depotName: ['场站/仓库', '装箱仓库'],
  },
};

const TARE_DEFAULTS = {
  '20GP': 2.2,
  '40GP': 3.7,
  '40HQ': 3.9,
  '45HQ': 4.7,
  '20RF': 3.1,
  '40RF': 4.4,
};

function normKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()（）【】/\\.:：,，;；]+/g, '');
}

function buildAliasLookup(preset = 'auto') {
  const lookup = {};
  for (const [field, names] of Object.entries(FIELD_ALIASES)) {
    for (const n of names) lookup[normKey(n)] = field;
  }
  const extra = PRESET_EXTRA_ALIASES[preset] || {};
  for (const [field, names] of Object.entries(extra)) {
    for (const n of names) lookup[normKey(n)] = field;
  }
  return lookup;
}

function parseCsvLine(line, delimiter = ',') {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseDelimitedTable(lines, delimiter) {
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0], delimiter);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = parseCsvLine(lines[i], delimiter);
    const row = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      const key = cleanStr(h);
      if (!key) return;
      const val = vals[idx] !== undefined ? cleanStr(vals[idx]) : '';
      if (val) hasValue = true;
      row[key] = val;
    });
    if (hasValue) rows.push(row);
  }
  return rows;
}

function parseKeyValueBlocks(lines) {
  const blocks = [];
  let current = {};
  const pairRegex =
    /([^\s:：=;,，；]+)\s*[:：=]\s*([^:：;,，；]+?)(?=(?:\s+[^\s:：=;,，；]+\s*[:：=])|$)/g;

  const flush = () => {
    if (Object.keys(current).length) {
      blocks.push(current);
      current = {};
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (/^-{3,}$/.test(line) || /^={3,}$/.test(line)) {
      flush();
      continue;
    }
    const matches = [...line.matchAll(pairRegex)];
    if (!matches.length) continue;
    for (const m of matches) {
      const k = cleanStr(m[1]);
      const v = cleanStr(m[2]);
      if (!k || !v) continue;
      if (current[k] && normKey(k).includes('箱号')) flush();
      current[k] = v;
    }
  }
  flush();
  return blocks;
}

function normalizeContainerSize(raw) {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s'’"]/g, '');
  if (!s) return '40HQ';
  if (/45.*(H|Q)/.test(s) || s === '45') return '45HQ';
  if (/40.*(R|F)/.test(s) || s === '40RH') return '40RF';
  if (/20.*(R|F)/.test(s) || s === '20RH') return '20RF';
  if (/40.*(H|Q)/.test(s) || s === '40HC') return '40HQ';
  if (/40/.test(s)) return '40GP';
  if (/20/.test(s)) return '20GP';
  return '40HQ';
}

function parseWeightTons(raw, warnings, label) {
  if (raw === null || raw === undefined || raw === '') return null;
  const s = String(raw).trim().toLowerCase();
  const numMatch = s.match(/-?\d+(?:\.\d+)?/);
  if (!numMatch) return null;
  const num = Number(numMatch[0]);
  if (!Number.isFinite(num) || num < 0) return null;
  if (/kg|公斤|千克/.test(s) || (!/t|吨/.test(s) && num > 100)) {
    const tons = Number((num / 1000).toFixed(3));
    if (warnings) warnings.push(`${label} ${num} 已按公斤换算为 ${tons} 吨`);
    return tons;
  }
  return Number(num.toFixed(2));
}

function parseDateIso(raw) {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  const s = String(raw).trim().replace(/\//g, '-');
  if (!s) return null;
  const m = s.match(/^(\d{4}-\d{1,2}-\d{1,2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/);
  if (m) {
    const d = m[1]
      .split('-')
      .map((p, idx) => (idx === 0 ? p : p.padStart(2, '0')))
      .join('-');
    const t = m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '00:00:00';
    const dt = new Date(`${d}T${t}+08:00`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
}

function inferContainerStatus(rawStatus, gateInAt, loadedAt) {
  const s = String(rawStatus || '').trim();
  if (/提货|送达|delivered|empty\s*return|已还空/i.test(s)) return 'delivered';
  if (/到港|卸船|arrived|discharged/i.test(s)) return 'arrived';
  if (loadedAt || /装船|离港|已开船|loaded|shipped/i.test(s)) return 'loaded';
  if (gateInAt || /进港|进场|集港|落重|gate.?in/i.test(s)) return 'gate_in';
  return 'planned';
}

function inferCustomsStatus(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/查验|扣留|inspect|hold/i.test(s)) return 'inspecting';
  if (/放行|released|已放|结关/i.test(s)) return 'released';
  if (/运抵|arrived/i.test(s)) return 'arrived';
  if (/退单|rejected/i.test(s)) return 'rejected';
  if (/申报|submitted/i.test(s)) return 'submitted';
  return s.slice(0, 40);
}

function resolveMappedObject(rawObj, lookup, fieldMapping) {
  const out = {};
  if (fieldMapping && typeof fieldMapping === 'object') {
    for (const [targetField, sourceKey] of Object.entries(fieldMapping)) {
      if (sourceKey && rawObj[sourceKey] !== undefined && rawObj[sourceKey] !== '') {
        out[targetField] = rawObj[sourceKey];
      }
    }
  }
  for (const [k, v] of Object.entries(rawObj || {})) {
    if (v === null || v === undefined || String(v).trim() === '') continue;
    const field = lookup[normKey(k)] || (FIELD_ALIASES[k] ? k : null);
    if (field && out[field] === undefined) out[field] = v;
  }
  return out;
}

function toPositiveInt(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = parseInt(raw, 10);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function toPositiveFixed(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Number(n.toFixed(2)) : null;
}

function normalizeWeights(mapped, containerNo, sizeType, warnings) {
  const weight = parseWeightTons(mapped.weight, warnings, '货重');
  const tareRaw = parseWeightTons(mapped.tareWeight, warnings, '皮重');
  const tareWeight = tareRaw ?? (containerNo ? TARE_DEFAULTS[sizeType] : null);
  let vgmWeight = parseWeightTons(mapped.vgmWeight, warnings, 'VGM');
  if (vgmWeight == null && weight != null && tareWeight != null) {
    vgmWeight = Number((weight + tareWeight).toFixed(2));
  }
  return { weight, tareWeight, vgmWeight };
}

function normalizeDepotRecord(rawObj, preset = 'auto', fieldMapping = null) {
  const lookup = buildAliasLookup(preset);
  const mapped = resolveMappedObject(rawObj, lookup, fieldMapping);
  const warnings = [];

  const containerNo = cleanStr(mapped.containerNo).toUpperCase().replace(/\s+/g, '');
  const iso6346 = containerNo ? validateISO6346(containerNo) : { valid: false, reason: '缺少箱号' };
  const sizeType = normalizeContainerSize(mapped.sizeType);
  const { weight, tareWeight, vgmWeight } = normalizeWeights(
    mapped,
    containerNo,
    sizeType,
    warnings
  );
  const gateInAt = parseDateIso(mapped.gateInAt);
  const loadedAt = parseDateIso(mapped.loadedAt);
  const pickupAt = parseDateIso(mapped.pickupAt);

  return {
    orderNo: cleanStr(mapped.orderNo) || null,
    mblNo: cleanStr(mapped.mblNo).toUpperCase() || null,
    bookingNo: cleanStr(mapped.bookingNo).toUpperCase() || null,
    containerNo: containerNo || null,
    sealNo: cleanStr(mapped.sealNo).toUpperCase() || null,
    sizeType,
    weight,
    tareWeight,
    vgmWeight,
    packageCount: toPositiveInt(mapped.packageCount),
    volume: toPositiveFixed(mapped.volume),
    depotName: cleanStr(mapped.depotName) || null,
    terminal: cleanStr(mapped.terminal) || null,
    truckPlate: cleanStr(mapped.truckPlate) || null,
    vessel: cleanStr(mapped.vessel) || null,
    voyage: cleanStr(mapped.voyage) || null,
    customsDistrict: cleanStr(mapped.customsDistrict) || null,
    pickupAt,
    gateInAt,
    loadedAt,
    status: inferContainerStatus(mapped.containerStatus, gateInAt, loadedAt),
    rawStatus: cleanStr(mapped.containerStatus) || null,
    customsStatus: inferCustomsStatus(mapped.customsStatus),
    remark: cleanStr(mapped.remark) || null,
    iso6346,
    warnings,
  };
}

function parseDepotText(rawText, preset = 'auto') {
  const cleaned = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n');
  const allLines = cleaned.split('\n');
  const nonEmpty = allLines.map((l) => l.trim()).filter(Boolean);
  if (!nonEmpty.length) return [];

  let rawRows = [];
  if (nonEmpty.length >= 2 && nonEmpty[0].includes('\t')) {
    rawRows = parseDelimitedTable(nonEmpty, '\t');
  } else if (
    nonEmpty.length >= 2 &&
    nonEmpty[0].includes(',') &&
    !nonEmpty[0].includes('：') &&
    !nonEmpty[0].includes(':')
  ) {
    rawRows = parseDelimitedTable(nonEmpty, ',');
  } else {
    rawRows = parseKeyValueBlocks(allLines);
  }
  return rawRows
    .map((r) => normalizeDepotRecord(r, preset))
    .filter((r) => r.containerNo || r.mblNo || r.bookingNo || r.depotName);
}

async function parseDepotFileBuffer(buffer, filename = '', preset = 'auto') {
  const lower = String(filename || '').toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const lines = text
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const delimiter = lines[0] && lines[0].includes('\t') ? '\t' : ',';
    const rawRows = parseDelimitedTable(lines, delimiter);
    return {
      sourceType: 'csv',
      records: rawRows
        .map((r) => normalizeDepotRecord(r, preset))
        .filter((r) => r.containerNo || r.mblNo || r.bookingNo),
    };
  }
  const rawRows = await parseExcel(buffer);
  return {
    sourceType: 'excel',
    records: rawRows
      .map((r) => normalizeDepotRecord(r, preset))
      .filter((r) => r.containerNo || r.mblNo || r.bookingNo),
  };
}

module.exports = {
  PARSER_PRESETS,
  parseDepotText,
  parseDepotFileBuffer,
  normalizeDepotRecord,
  normalizeContainerSize,
  inferContainerStatus,
  inferCustomsStatus,
};
