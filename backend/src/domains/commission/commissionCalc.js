'use strict';

// 佣金规则计算（纯函数，无数据库依赖）
// 方向：
//   rebate  应收返佣 —— 供应商返给公司，基数为公司付给该供应商的应付成本
//   payable 应付佣金 —— 公司付给经纪人/同行，基数为订单应收 / 应付 / 毛利
//   bonus   销售提成 —— 内部记账，基数为订单应收 / 应付 / 毛利
// 多币种：按费用币种分别计算，避免不同币种金额直接相加。

const { toLocalDateString } = require('../../utils/dateUtils');
const { round2 } = require('../../utils/money');

const DIRECTIONS = ['rebate', 'payable', 'bonus'];
const BASE_TYPES = ['cost', 'revenue', 'profit'];

function feeAmount(fee) {
  return Number(fee && fee.amount) || 0;
}

function upper(value) {
  return String(value == null ? '' : value)
    .trim()
    .toUpperCase();
}

function toDateOnly(value) {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return toLocalDateString(d);
}

// 规则是否对订单生效：启用、在有效期内；销售提成若指定了业务员则须与订单业务员一致
function isRuleEffective(rule, order) {
  if (!rule || rule.status === 'inactive') return false;
  if (!DIRECTIONS.includes(rule.direction)) return false;
  const orderDay = toDateOnly(order && order.createdAt);
  const from = toDateOnly(rule.effectiveFrom);
  const to = toDateOnly(rule.effectiveTo);
  if (from && orderDay && orderDay < from) return false;
  if (to && orderDay && orderDay > to) return false;
  if (rule.direction === 'bonus' && rule.salesUserId != null) {
    const orderSalesId = Number(order && (order.salesId || order.ownerId)) || null;
    if (!orderSalesId || Number(rule.salesUserId) !== orderSalesId) return false;
  }
  return true;
}

// 按币种汇总费用金额；category 为空表示全部类别（排除佣金与已豁免费用）
function sumByCurrency(fees, category) {
  const totals = {};
  for (const fee of fees || []) {
    if (fee.category === 'commission' || fee.status === 'waived') continue;
    if (category && fee.category !== category) continue;
    const cur = upper(fee.currency) || 'CNY';
    totals[cur] = round2((totals[cur] || 0) + feeAmount(fee));
  }
  return totals;
}

function calcAmount(rule, base) {
  if (rule.calcType === 'fixed') return round2(rule.fixedAmount);
  const rate = Number(rule.rate);
  if (!Number.isFinite(rate) || rate <= 0) return 0;
  return round2((base * rate) / 100);
}

function pickCounterpartyId(rule, fallbackId) {
  return rule.supplierId != null
    ? Number(rule.supplierId)
    : fallbackId != null
      ? Number(fallbackId)
      : null;
}

/**
 * 根据订单、订单费用与规则列表计算应生成的佣金记录。
 * @returns {Array<{direction,ruleId,counterpartyId,salesUserId,baseType,baseAmount,currency,calcType,rate,amount,source,dedupeKey}>}
 */
function buildCommissions({ order, fees, rules, existingKeys = [] }) {
  if (!order || order.status === 'cancelled') return [];
  const taken = new Set(existingKeys);
  const list = Array.isArray(fees) ? fees : [];
  const payables = list.filter((f) => f.direction === 'payable');
  const receivables = list.filter((f) => f.direction === 'receivable');
  const out = [];

  // 同一方向只采用优先级最高且能算出金额的一条规则
  const byDirection = new Map();
  const sorted = [...(rules || [])]
    .filter((r) => isRuleEffective(r, order))
    .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));
  for (const rule of sorted) {
    if (!byDirection.has(rule.direction)) byDirection.set(rule.direction, []);
    byDirection.get(rule.direction).push(rule);
  }

  for (const direction of DIRECTIONS) {
    const candidates = byDirection.get(direction) || [];
    let produced = false;
    // rebate 按供应商独立互斥，避免船司 A 的规则吞掉报关行/车队 B 的返佣
    const matchedSuppliers = new Set();
    for (const rule of candidates) {
      if (direction !== 'rebate' && produced) break;
      const drafts = [];

      if (direction === 'rebate') {
        // 返佣方：规则指定供应商，或订单上每一个有正额应付成本的供应商
        const groups = new Map();
        for (const fee of payables) {
          if (fee.category === 'commission' || fee.status === 'waived') continue;
          if (rule.baseCategory && fee.category !== rule.baseCategory) continue;
          const pid =
            rule.supplierId != null ? Number(rule.supplierId) : Number(fee.counterpartyId);
          if (!pid) continue;
          if (rule.supplierId != null && Number(fee.counterpartyId) !== Number(rule.supplierId))
            continue;
          const cur = upper(fee.currency) || 'CNY';
          const key = `${pid}|${cur}`;
          groups.set(key, round2((groups.get(key) || 0) + feeAmount(fee)));
        }
        const positiveSuppliers = new Set();
        for (const [key, base] of groups) {
          if (base > 0) {
            const [pid] = key.split('|');
            positiveSuppliers.add(Number(pid));
          }
        }
        if (rule.calcType === 'fixed') {
          for (const pid of positiveSuppliers) {
            drafts.push({
              baseAmount: 0,
              currency: upper(rule.currency) || 'CNY',
              counterpartyId: pid,
            });
          }
        } else {
          for (const [key, base] of groups) {
            if (!(base > 0)) continue;
            const [pid, cur] = key.split('|');
            drafts.push({ baseAmount: base, currency: cur, counterpartyId: Number(pid) });
          }
        }
      } else {
        // 应付佣金 / 销售提成：基数按币种取自订单应收、应付或毛利
        const revenue = sumByCurrency(receivables, rule.baseCategory);
        const cost = sumByCurrency(payables, rule.baseCategory);
        const baseType = BASE_TYPES.includes(rule.baseType) ? rule.baseType : 'revenue';
        const currencies =
          rule.calcType === 'fixed'
            ? [upper(rule.currency) || 'CNY']
            : [...new Set([...Object.keys(revenue), ...Object.keys(cost)])];
        for (const cur of currencies) {
          const base =
            baseType === 'cost'
              ? cost[cur] || 0
              : baseType === 'profit'
                ? round2((revenue[cur] || 0) - (cost[cur] || 0))
                : revenue[cur] || 0;
          if (rule.calcType === 'fixed' || base > 0) {
            drafts.push({ baseAmount: rule.calcType === 'fixed' ? 0 : base, currency: cur });
          }
        }
      }

      const ruleMatchedSuppliers = new Set();
      for (const d of drafts) {
        const amount = calcAmount(rule, d.baseAmount);
        if (!(amount > 0)) continue;
        const counterpartyId =
          direction === 'bonus' ? null : pickCounterpartyId(rule, d.counterpartyId);
        if ((direction === 'payable' || direction === 'rebate') && counterpartyId == null) continue; // 返佣与应付佣金必须有供应商
        if (direction === 'rebate' && matchedSuppliers.has(counterpartyId)) continue;
        const salesUserId =
          direction === 'bonus'
            ? rule.salesUserId != null
              ? Number(rule.salesUserId)
              : Number(order.salesId || order.ownerId) || null
            : null;
        const dedupeKey = [rule.id, order.id, counterpartyId || 0, d.currency].join(':');
        if (taken.has(dedupeKey)) {
          // 该规则已为此订单生成过：视为已命中，避免同方向/同供应商的低优先级规则重复生成
          if (direction === 'rebate') ruleMatchedSuppliers.add(counterpartyId);
          else produced = true;
          continue;
        }
        taken.add(dedupeKey);
        out.push({
          direction,
          ruleId: rule.id,
          counterpartyId,
          salesUserId,
          baseType: direction === 'rebate' ? 'cost' : rule.baseType || 'revenue',
          baseAmount: d.baseAmount,
          currency: d.currency,
          calcType: rule.calcType,
          rate: rule.calcType === 'percent' ? Number(rule.rate) : null,
          amount,
          source: 'rule',
          dedupeKey,
        });
        if (direction === 'rebate') ruleMatchedSuppliers.add(counterpartyId);
        else produced = true;
      }
      if (direction === 'rebate') {
        for (const pid of ruleMatchedSuppliers) matchedSuppliers.add(pid);
      }
    }
  }
  return out;
}

module.exports = { DIRECTIONS, BASE_TYPES, round2, isRuleEffective, buildCommissions };
