// Excel 批量导入业务配置与行级校验（客户/供应商/订单）
// 职责：定义各业务类型的表头/示例/校验逻辑，以及模板生成、编码分配、数据库错误转友好文案。
// 与控制器分离：控制器只做「解析 -> 逐行校验 -> 事务写入 -> 汇总」，具体业务规则都收敛在本文件。
const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const { Customer, Supplier, Order, PortMaster, PortFacility } = require('../models');
const { genCode } = require('../utils/response');
const { cleanStr } = require('./importService');

// 按表头取列值：兼容模板表头带提示后缀的写法
// 例：期望列 "客户名称"，文件表头为 "客户名称（填系统中已存在的客户）"，也能取到值
function pick(row, baseHeader) {
  if (row[baseHeader] !== undefined && row[baseHeader] !== null) return row[baseHeader];
  const key = Object.keys(row).find((k) => k.startsWith(baseHeader));
  return key ? row[key] : '';
}

// 规范化一行：去掉表头键的多余空白，避免手工编辑表头产生空格导致匹配失败
function normalizeRow(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = cleanStr(k);
    if (key) out[key] = v;
  }
  return out;
}

// 日期解析：兼容 Date 对象 / Excel 序列号 / 多种文本格式
// 返回 { ok: true, value: 'YYYY-MM-DD' | null } 或 { ok: false }
function parseExcelDate(v) {
  if (v === null || v === undefined) return { ok: true, value: null };
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return { ok: false };
    return { ok: true, value: fmtDate(v.getFullYear(), v.getMonth() + 1, v.getDate()) };
  }
  if (typeof v === 'number' && Number.isFinite(v)) {
    // Excel 日期序列号：以 1899-12-30 为起算点
    const d = new Date(Math.round((v - 25569) * 86400000));
    if (Number.isNaN(d.getTime())) return { ok: false };
    return { ok: true, value: fmtDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()) };
  }
  const s = cleanStr(v);
  if (!s) return { ok: true, value: null };
  const m = s.match(/^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (!isRealDate(y, mo, d)) return { ok: false };
    return { ok: true, value: fmtDate(y, mo, d) };
  }
  const t = Date.parse(s);
  if (Number.isNaN(t)) return { ok: false };
  const dt = new Date(t);
  return { ok: true, value: fmtDate(dt.getFullYear(), dt.getMonth() + 1, dt.getDate()) };
}

function isRealDate(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const check = new Date(y, mo - 1, d);
  return check.getFullYear() === y && check.getMonth() === mo - 1 && check.getDate() === d;
}

function fmtDate(y, mo, d) {
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// 生成不重复编码（文件内去重）
function genUniqueCode(seen, prefix) {
  let code;
  do {
    code = genCode(prefix);
  } while (seen.has(code));
  seen.add(code);
  return code;
}

// 布尔/启用状态解析（兼容 启用/停用/true/false/1/0/yes/no）
function parseEnabledFlag(v, defaultVal = true) {
  const s = cleanStr(v).toLowerCase();
  if (!s) return defaultVal;
  if (['停用', '禁用', 'false', '0', 'no', 'n', 'disabled', 'inactive'].includes(s)) return false;
  if (['启用', '开启', 'true', '1', 'yes', 'y', 'enabled', 'active'].includes(s)) return true;
  return defaultVal;
}

function parseSortNum(v, defaultVal = 0) {
  const s = cleanStr(v);
  if (!s) return defaultVal;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, 999999) : defaultVal;
}

const SUPPLIER_CATEGORY_MAP = {
  carrier: 'carrier',
  船公司: 'carrier',
  船司: 'carrier',
  airline: 'airline',
  航空公司: 'airline',
  customs_broker: 'customs_broker',
  报关行: 'customs_broker',
  truck: 'truck',
  车队: 'truck',
  拖车行: 'truck',
  warehouse: 'warehouse',
  仓储: 'warehouse',
  场站: 'warehouse',
  堆场: 'warehouse',
  仓库: 'warehouse',
  co_loader: 'co_loader',
  同行: 'co_loader',
  庄家: 'co_loader',
  overseas_agent: 'overseas_agent',
  海外代理: 'overseas_agent',
  other: 'other',
  其他: 'other',
};

const FACILITY_TYPE_MAP = {
  terminal: 'terminal',
  码头: 'terminal',
  集装箱码头: 'terminal',
  depot: 'depot',
  场站: 'depot',
  堆场: 'depot',
  '场站/堆场': 'depot',
  集装箱场站: 'depot',
  customs_district: 'customs_district',
  关区: 'customs_district',
  关区代码: 'customs_district',
  海关: 'customs_district',
  海关关区: 'customs_district',
};

// 为有效行分配业务编码（客户/供应商），并核对库中已占用编码，避免唯一约束冲突
// 若行内已显式指定 code（如船公司 SCAC），保留原值并仅在缺省时自动生成。
async function ensureCodes(cfg, validRows) {
  if (!cfg.hasCode || !validRows.length) return;
  const seen = new Set();
  const explicitCodes = [];
  const needGen = [];
  for (const v of validRows) {
    const preset = cleanStr(v.data.code).toUpperCase();
    if (preset) {
      v.data.code = preset;
      explicitCodes.push(preset);
      seen.add(preset);
    } else {
      needGen.push(v);
    }
  }
  const candidate = needGen.map((v) => ({ v, code: genUniqueCode(seen, cfg.codePrefix) }));
  const lookupCodes = [...explicitCodes, ...candidate.map((c) => c.code)];
  const occupied = lookupCodes.length
    ? new Set(
        (
          await cfg.model.findAll({
            where: { code: { [Op.in]: lookupCodes } },
            attributes: ['code'],
          })
        ).map((x) => String(x.code).toUpperCase())
      )
    : new Set();
  for (const c of candidate) {
    while (occupied.has(c.code.toUpperCase())) c.code = genUniqueCode(seen, cfg.codePrefix);
    occupied.add(c.code.toUpperCase());
    c.v.data.code = c.code;
  }
}

// 数据库写入异常转成对用户友好的文案（唯一约束/校验错误不暴露 SQL 细节）
function friendlyDbError(e, cfg) {
  const name = e && e.name;
  if (name === 'SequelizeUniqueConstraintError') return cfg.uniqueMsg;
  if (name === 'SequelizeValidationError') {
    const msgs = (e.errors || []).map((x) => x.message).filter(Boolean);
    return msgs.length ? msgs.join('；') : '数据校验失败';
  }
  if (name === 'SequelizeForeignKeyConstraintError') return '关联数据不存在';
  if (/unique/i.test(String((e && e.message) || ''))) return cfg.uniqueMsg;
  return '数据库写入失败';
}

// 生成模板 Excel buffer：表头 + 中文示例行
async function buildTemplateBuffer(cfg) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(cfg.sheetName);
  ws.columns = cfg.headers.map((h) => ({
    header: h.header,
    key: h.key,
    width: h.width || Math.max(h.header.length + 4, 16),
  }));
  ws.getRow(1).font = { bold: true };
  for (const ex of cfg.examples) {
    ws.addRow(
      cfg.headers.map((h) => (ex[h.key] !== undefined && ex[h.key] !== null ? ex[h.key] : ''))
    );
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// 各业务类型的导入配置与行级校验
const BIZ_CONFIG = {
  customer: {
    biz: 'customer',
    module: 'customer',
    model: Customer,
    hasCode: true,
    codePrefix: 'CUS',
    uniqueField: 'name',
    uniqueMsg: '客户名已存在',
    uniqueColumn: '客户名称',
    sheetName: '客户导入',
    headers: [
      { key: 'name', header: '客户名称', width: 32 },
      { key: 'contact', header: '联系人', width: 12 },
      { key: 'phone', header: '电话', width: 16 },
      { key: 'email', header: '邮箱', width: 28 },
    ],
    examples: [
      {
        name: '示例客户A（导入前请删除本行）',
        contact: '张三',
        phone: '13800138000',
        email: 'demo-a@example.com',
      },
      {
        name: '示例客户B（导入前请删除本行）',
        contact: '李四',
        phone: '13900139000',
        email: 'demo-b@example.com',
      },
    ],
    validate(row, ctx, existingSet) {
      const name = cleanStr(pick(row, '客户名称'));
      if (!name) return { ok: false, message: '缺少客户名称' };
      if (ctx.seen.has(name)) return { ok: false, message: '客户名已存在' };
      ctx.seen.add(name);
      if (existingSet.has(name)) return { ok: false, message: '客户名已存在' };
      return {
        ok: true,
        data: {
          name,
          contact: cleanStr(pick(row, '联系人')) || null,
          phone: cleanStr(pick(row, '电话')) || null,
          email: cleanStr(pick(row, '邮箱')) || null,
          status: 'active',
          groupId: ctx.groupId,
          ownerId: ctx.ownerId,
        },
      };
    },
  },

  supplier: {
    biz: 'supplier',
    module: 'supplier',
    model: Supplier,
    hasCode: true,
    codePrefix: 'SUP',
    uniqueField: 'name',
    uniqueMsg: '供应商名已存在',
    uniqueColumn: '供应商名称',
    sheetName: '供应商导入',
    headers: [
      { key: 'name', header: '供应商名称', width: 32 },
      { key: 'code', header: '编码（留空自动生成）', width: 16 },
      { key: 'category', header: '类别（carrier/船公司/报关行/车队/仓储/场站）', width: 22 },
      { key: 'contact', header: '联系人', width: 12 },
      { key: 'phone', header: '电话', width: 16 },
      { key: 'email', header: '邮箱', width: 28 },
      { key: 'address', header: '地址', width: 26 },
      { key: 'ports', header: '主营航线/港口', width: 28 },
      { key: 'remark', header: '备注', width: 30 },
    ],
    examples: [
      {
        name: '示例船公司A（导入前请删除本行）',
        code: 'COSU',
        category: 'carrier',
        contact: '王五',
        phone: '13700137000',
        email: 'svc-a@example.com',
        ports: 'CNTAO 青岛港 - 全球干线',
        remark: 'SCAC: COSU',
      },
      {
        name: '示例报关行B（导入前请删除本行）',
        code: '',
        category: '报关行',
        contact: '赵六',
        phone: '13600136000',
        email: 'svc-b@example.com',
        ports: 'CNTAO / 4218 前湾港',
        remark: '',
      },
    ],
    validate(row, ctx, existingSet) {
      const name = cleanStr(pick(row, '供应商名称'));
      if (!name) return { ok: false, message: '缺少供应商名称' };
      if (ctx.seen.has(name)) return { ok: false, message: '供应商名已存在' };
      ctx.seen.add(name);
      if (existingSet.has(name)) return { ok: false, message: '供应商名已存在' };
      const rawCode = cleanStr(pick(row, '编码')).toUpperCase();
      if (rawCode && ctx.seenCodes) {
        if (ctx.seenCodes.has(rawCode)) return { ok: false, message: `编码重复：${rawCode}` };
        ctx.seenCodes.add(rawCode);
      }
      if (rawCode && ctx.existingCodes && ctx.existingCodes.has(rawCode)) {
        return { ok: false, message: `编码已存在：${rawCode}` };
      }
      const rawCat = cleanStr(pick(row, '类别'));
      const category =
        SUPPLIER_CATEGORY_MAP[rawCat] || SUPPLIER_CATEGORY_MAP[rawCat.toLowerCase()] || 'carrier';
      return {
        ok: true,
        data: {
          name,
          code: rawCode || undefined,
          category,
          contact: cleanStr(pick(row, '联系人')) || null,
          phone: cleanStr(pick(row, '电话')) || null,
          email: cleanStr(pick(row, '邮箱')) || null,
          address: cleanStr(pick(row, '地址')) || null,
          ports: cleanStr(pick(row, '主营航线')) || null,
          remark: cleanStr(pick(row, '备注')) || null,
          status: 'active',
          groupId: ctx.groupId,
          ownerId: ctx.ownerId,
        },
      };
    },
  },

  order: {
    biz: 'order',
    module: 'order',
    model: Order,
    hasCode: false,
    uniqueField: 'orderNo',
    uniqueMsg: '订单号已存在',
    uniqueColumn: '订单号',
    sheetName: '订单导入',
    headers: [
      { key: 'orderNo', header: '订单号', width: 20 },
      { key: 'customerName', header: '客户名称（填系统中已存在的客户）', width: 34 },
      { key: 'etd', header: '预计发运（YYYY-MM-DD）', width: 20 },
      { key: 'eta', header: '预计到港（YYYY-MM-DD）', width: 20 },
    ],
    examples: [
      {
        orderNo: 'SO20260101001',
        customerName: '示例客户A（导入前请删除本行）',
        etd: '2026-01-10',
        eta: '2026-01-20',
      },
      {
        orderNo: 'SO20260101002',
        customerName: '示例客户B（导入前请删除本行）',
        etd: '2026-02-05',
        eta: '2026-02-15',
      },
    ],
    validate(row, ctx, existingSet) {
      const orderNo = cleanStr(pick(row, '订单号'));
      if (!orderNo) return { ok: false, message: '缺少订单号' };
      if (ctx.seen.has(orderNo)) return { ok: false, message: '订单号已存在' };
      ctx.seen.add(orderNo);
      if (existingSet.has(orderNo)) return { ok: false, message: '订单号已存在' };
      const customerName = cleanStr(pick(row, '客户名称'));
      if (!customerName) return { ok: false, message: '缺少客户名称' };
      const customerId = ctx.customerMap ? ctx.customerMap.get(customerName) : undefined;
      if (!customerId) return { ok: false, message: `客户不存在：${customerName}` };
      if (ctx.blacklistedCustomers && ctx.blacklistedCustomers.has(customerName)) {
        return { ok: false, message: '该客户已停用或列入失信黑名单，禁止导入建单' };
      }
      const etd = parseExcelDate(pick(row, '预计发运'));
      if (!etd.ok) return { ok: false, message: '预计发运日期格式不正确' };
      const eta = parseExcelDate(pick(row, '预计到港'));
      if (!eta.ok) return { ok: false, message: '预计到港日期格式不正确' };
      return {
        ok: true,
        data: {
          orderNo,
          customerId,
          etd: etd.value,
          eta: eta.value,
          groupId: ctx.groupId,
          ownerId: ctx.ownerId,
        },
      };
    },
  },

  port: {
    biz: 'port',
    module: 'system',
    permissionAction: 'company',
    model: PortMaster,
    hasCode: false,
    uniqueField: 'name',
    uniqueMsg: '港口名称或编码已存在',
    uniqueColumn: '港口名称',
    secondaryCodeField: 'code',
    secondaryCodeColumn: '港口编码',
    sheetName: '港口导入',
    headers: [
      { key: 'name', header: '港口名称', width: 20 },
      { key: 'code', header: '港口编码', width: 14 },
      { key: 'country', header: '国家/地区', width: 12 },
      { key: 'sort', header: '排序', width: 8 },
      { key: 'enabled', header: '状态', width: 10 },
      { key: 'remark', header: '备注', width: 32 },
    ],
    examples: [
      {
        name: '青岛前湾港',
        code: 'CNQGD',
        country: 'CN',
        sort: 12,
        enabled: '启用',
        remark: 'Qingdao Qianwan · 对应关区4218',
      },
    ],
    validate(row, ctx, existingSet) {
      const name = cleanStr(pick(row, '港口名称'));
      if (!name) return { ok: false, message: '缺少港口名称' };
      if (ctx.seen.has(name) || existingSet.has(name)) {
        return { ok: false, message: `港口名称已存在：${name}` };
      }
      ctx.seen.add(name);
      const code = cleanStr(pick(row, '港口编码')).toUpperCase() || null;
      if (code && ctx.seenCodes && ctx.seenCodes.has(code)) {
        return { ok: false, message: `港口编码重复：${code}` };
      }
      if (code && ctx.existingCodes && ctx.existingCodes.has(code)) {
        return { ok: false, message: `港口编码已存在：${code}` };
      }
      if (code && ctx.seenCodes) ctx.seenCodes.add(code);
      return {
        ok: true,
        data: {
          name,
          code,
          country: cleanStr(pick(row, '国家/地区')) || cleanStr(pick(row, '国家')) || null,
          sort: parseSortNum(pick(row, '排序'), 0),
          enabled: parseEnabledFlag(pick(row, '状态'), true),
          remark: cleanStr(pick(row, '备注')) || null,
        },
      };
    },
  },

  facility: {
    biz: 'facility',
    module: 'system',
    permissionAction: 'company',
    model: PortFacility,
    hasCode: false,
    uniqueField: 'code',
    uniqueMsg: '设施编码已存在',
    uniqueColumn: '编码',
    sheetName: '设施导入',
    headers: [
      { key: 'code', header: '编码', width: 18 },
      { key: 'name', header: '名称', width: 30 },
      { key: 'shortName', header: '简称', width: 22 },
      { key: 'facilityType', header: '类型', width: 14 },
      { key: 'portCode', header: '所属港口编码', width: 14 },
      { key: 'platform', header: '对接平台', width: 14 },
      { key: 'serviceScope', header: '服务范围', width: 26 },
      { key: 'carriers', header: '常用船公司', width: 26 },
      { key: 'area', header: '区域', width: 18 },
      { key: 'address', header: '地址', width: 26 },
      { key: 'customsCode', header: '关区代码', width: 12 },
      { key: 'enabled', header: '状态', width: 10 },
      { key: 'sort', header: '排序', width: 8 },
      { key: 'remark', header: '备注', width: 38 },
    ],
    examples: [
      {
        code: 'QQCTN',
        name: '青岛新前湾集装箱码头有限责任公司',
        shortName: 'QQCTN / 自动化码头四期',
        facilityType: '码头',
        portCode: 'CNTAO',
        platform: '云港通',
        serviceScope: '全自动化集装箱码头',
        carriers: 'COSU / OOLU / MAEU',
        area: '前湾港区南岸',
        address: '青岛市黄岛区前湾港区南岸',
        customsCode: '4218',
        enabled: '启用',
        sort: 20,
        remark: '示例行（导入前请删除）',
      },
    ],
    validate(row, ctx, existingSet) {
      const code = cleanStr(pick(row, '编码')).toUpperCase();
      if (!code) return { ok: false, message: '缺少编码' };
      if (ctx.seen.has(code) || existingSet.has(code)) {
        return { ok: false, message: `设施编码已存在：${code}` };
      }
      const name = cleanStr(pick(row, '名称'));
      if (!name) return { ok: false, message: '缺少名称' };
      const rawType = cleanStr(pick(row, '类型'));
      const facilityType = FACILITY_TYPE_MAP[rawType] || FACILITY_TYPE_MAP[rawType.toLowerCase()];
      if (!facilityType) {
        return {
          ok: false,
          message: `类型不合法（支持 码头/场站/堆场/关区代码）：${rawType || '空'}`,
        };
      }
      ctx.seen.add(code);
      return {
        ok: true,
        data: {
          code,
          name,
          shortName: cleanStr(pick(row, '简称')) || null,
          facilityType,
          portCode: cleanStr(pick(row, '所属港口编码')).toUpperCase() || 'CNTAO',
          platform: cleanStr(pick(row, '对接平台')) || null,
          serviceScope: cleanStr(pick(row, '服务范围')) || null,
          carriers: cleanStr(pick(row, '常用船公司')) || null,
          area: cleanStr(pick(row, '区域')) || null,
          address: cleanStr(pick(row, '地址')) || null,
          customsCode: cleanStr(pick(row, '关区代码')) || null,
          enabled: parseEnabledFlag(pick(row, '状态'), true),
          sort: parseSortNum(pick(row, '排序'), 0),
          remark: cleanStr(pick(row, '备注')) || null,
        },
      };
    },
  },
};

module.exports = {
  BIZ_CONFIG,
  pick,
  normalizeRow,
  parseExcelDate,
  ensureCodes,
  friendlyDbError,
  buildTemplateBuffer,
};
