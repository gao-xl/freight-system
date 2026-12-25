'use strict';

// 客商 / 港口 / 费用科目 / Excel 表头别名字典服务（人工确认自动沉淀 + 模糊匹配）
const { Op } = require('sequelize');
const {
  AiAliasMapping,
  Customer,
  Supplier,
  PortMaster,
  Order,
  Booking,
  BillOfLading,
  OrderContainer,
} = require('../../services/dataAccess');
const { BUILTIN_FEE_CATEGORY_ALIASES } = require('./aiConstants');

function normalizeAlias(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-.,()（）【】]+/g, '');
}

async function lookupAlias(scope, rawText) {
  const norm = normalizeAlias(rawText);
  if (!norm) return null;
  const hit = await AiAliasMapping.findOne({ where: { scope, aliasNormalized: norm } });
  if (hit) {
    await hit.increment('hitCount').catch(() => {});
    return hit.toJSON();
  }
  return null;
}

async function upsertAlias({
  scope,
  aliasRaw,
  targetId = null,
  targetCode = null,
  targetLabel = null,
  userId = null,
}) {
  const aliasNormalized = normalizeAlias(aliasRaw);
  if (!scope || !aliasNormalized) return null;
  const existing = await AiAliasMapping.findOne({ where: { scope, aliasNormalized } });
  if (existing) {
    await existing.update({
      aliasRaw: String(aliasRaw).slice(0, 255),
      targetId,
      targetCode,
      targetLabel,
      hitCount: existing.hitCount + 1,
    });
    return existing.toJSON();
  }
  const created = await AiAliasMapping.create({
    scope,
    aliasNormalized,
    aliasRaw: String(aliasRaw).slice(0, 255),
    targetId,
    targetCode,
    targetLabel,
    createdBy: userId,
  });
  return created.toJSON();
}

async function loadHeaderAliasesMap() {
  const rows = await AiAliasMapping.findAll({ where: { scope: 'excel_header' }, raw: true });
  const map = {};
  for (const r of rows) {
    if (r.aliasNormalized && r.targetCode) map[r.aliasNormalized] = r.targetCode;
  }
  return map;
}

// 匹配客户（别名字典优先 → 模糊查 Customer 表）
async function matchCustomer(rawName, scopeWhere = {}) {
  const name = String(rawName || '').trim();
  if (!name) return null;
  const alias = await lookupAlias('customer', name);
  if (alias && alias.targetId) {
    const c = await Customer.findOne({ where: { id: alias.targetId, ...scopeWhere }, raw: true });
    if (c) return { customer: c, matchSource: 'alias' };
  }
  const exact = await Customer.findOne({
    where: { ...scopeWhere, name: { [Op.iLike]: name } },
    raw: true,
  });
  if (exact) return { customer: exact, matchSource: 'exact' };
  const fuzzy = await Customer.findOne({
    where: {
      ...scopeWhere,
      [Op.or]: [
        { name: { [Op.iLike]: `%${name.slice(0, 24)}%` } },
        { companyName: { [Op.iLike]: `%${name.slice(0, 24)}%` } },
      ],
    },
    raw: true,
  });
  if (fuzzy) return { customer: fuzzy, matchSource: 'fuzzy' };
  return null;
}

// 匹配供应商
async function matchSupplier(rawName, scopeWhere = {}) {
  const name = String(rawName || '').trim();
  if (!name) return null;
  const alias = await lookupAlias('supplier', name);
  if (alias && alias.targetId) {
    const s = await Supplier.findOne({ where: { id: alias.targetId, ...scopeWhere }, raw: true });
    if (s) return { supplier: s, matchSource: 'alias' };
  }
  const hit = await Supplier.findOne({
    where: { ...scopeWhere, name: { [Op.iLike]: `%${name.slice(0, 24)}%` } },
    raw: true,
  });
  return hit ? { supplier: hit, matchSource: 'fuzzy' } : null;
}

// 匹配港口（别名字典 → UN/LOCODE → 名称模糊）
async function matchPort(rawPort) {
  const val = String(rawPort || '').trim();
  if (!val) return null;
  const alias = await lookupAlias('port', val);
  if (alias && alias.targetCode) {
    const p = await PortMaster.findOne({ where: { code: alias.targetCode }, raw: true });
    if (p) return p;
  }
  const upper = val.toUpperCase();
  const byCode = await PortMaster.findOne({ where: { code: upper }, raw: true });
  if (byCode) return byCode;
  return PortMaster.findOne({
    where: {
      [Op.or]: [{ name: { [Op.iLike]: `%${val}%` } }, { nameEn: { [Op.iLike]: `%${val}%` } }],
    },
    raw: true,
  });
}

// 匹配费用科目
async function matchFeeCategory(rawDesc) {
  const norm = normalizeAlias(rawDesc);
  if (!norm) return 'other';
  const alias = await lookupAlias('fee_category', rawDesc);
  if (alias && alias.targetCode) return alias.targetCode;
  for (const [k, cat] of Object.entries(BUILTIN_FEE_CATEGORY_ALIASES)) {
    if (norm.includes(k)) return cat;
  }
  return 'other';
}

// 按 orderNo / blNo / bookingNo / containerNo 在 dataScope 范围内自动关联订单
async function matchOrderByRefs({ orderNo, blNo, bookingNo, containerNos = [] }, scopeWhere = {}) {
  const tryFindOrder = async (where) =>
    Order.findOne({ where: { ...scopeWhere, ...where }, raw: true });

  if (orderNo) {
    const o = await tryFindOrder({ orderNo: String(orderNo).trim() });
    if (o) return { order: o, matchedBy: 'orderNo' };
  }
  if (blNo) {
    const bl = await BillOfLading.findOne({
      where: { blNo: { [Op.iLike]: String(blNo).trim() } },
      raw: true,
    });
    if (bl) {
      const o = await tryFindOrder({ id: bl.orderId });
      if (o) return { order: o, matchedBy: 'blNo' };
    }
    const byOrderBl = await tryFindOrder({ mblNo: { [Op.iLike]: String(blNo).trim() } });
    if (byOrderBl) return { order: byOrderBl, matchedBy: 'order.mblNo' };
  }
  if (bookingNo) {
    const bk = await Booking.findOne({
      where: { bookingNo: { [Op.iLike]: String(bookingNo).trim() } },
      raw: true,
    });
    if (bk) {
      const o = await tryFindOrder({ id: bk.orderId });
      if (o) return { order: o, matchedBy: 'bookingNo' };
    }
  }
  if (Array.isArray(containerNos) && containerNos.length) {
    const c = await OrderContainer.findOne({
      where: { containerNo: { [Op.in]: containerNos.map((x) => String(x).toUpperCase()) } },
      raw: true,
    });
    if (c) {
      const o = await tryFindOrder({ id: c.orderId });
      if (o) return { order: o, matchedBy: 'containerNo' };
    }
  }
  return null;
}

module.exports = {
  normalizeAlias,
  lookupAlias,
  upsertAlias,
  loadHeaderAliasesMap,
  matchCustomer,
  matchSupplier,
  matchPort,
  matchFeeCategory,
  matchOrderByRefs,
};
