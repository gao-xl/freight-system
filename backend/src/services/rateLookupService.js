'use strict';

// 内部汇率查询服务（仅查 ExchangeRate 表，禁止静态兜底汇率；内置短效内存缓存 + 支持透传 transaction）
const { Op } = require('sequelize');
const { TtlCache } = require('../core/ttlCache');
const { toLocalMonthCode } = require('../utils/dateUtils');

const rateCache = new TtlCache({ defaultTtlMs: 60000, maxEntries: 200 });

function invalidateRateCache() {
  rateCache.clear();
}

function periodOf(input) {
  if (!input) return toLocalMonthCode(new Date());
  const s = String(input).trim();
  const matched = s.match(/^(\d{4})-(\d{1,2})/);
  if (matched) {
    const month = Number(matched[2]);
    return month >= 1 && month <= 12
      ? `${matched[1]}-${String(month).padStart(2, '0')}`
      : toLocalMonthCode(new Date());
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? toLocalMonthCode(new Date()) : toLocalMonthCode(d);
}

function monthRange(period) {
  const [y, m] = period.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const next = `${ny}-${String(nm).padStart(2, '0')}-01`;
  return { start, next };
}

async function getRate(from, to = 'CNY', periodOrDate, opts = {}) {
  const base = String(from || 'CNY').toUpperCase();
  const target = String(to || 'CNY').toUpperCase();
  if (base === target) return 1;

  const p = periodOf(periodOrDate);
  const cacheKey = `${base}:${target}:${p}`;
  if (!opts.skipCache) {
    const cached = rateCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }

  const { ExchangeRate } = require('../models');
  const { start, next } = monthRange(p);
  const txOpt = opts.transaction ? { transaction: opts.transaction } : {};

  // 优先匹配当月固定汇率，否则取该期间之前最近一期历史汇率（绝不采用未来日期）
  const inMonth = await ExchangeRate.findOne({
    where: {
      baseCurrency: base,
      targetCurrency: target,
      rateDate: { [Op.gte]: start, [Op.lt]: next },
    },
    order: [['rateDate', 'DESC']],
    ...txOpt,
  });
  if (inMonth && Number(inMonth.rate) > 0) {
    const val = Number(inMonth.rate);
    rateCache.set(cacheKey, val);
    return val;
  }

  // 回退只允许“截至今天已生效”的最近一期汇率：排除未来日期，但不排斥查询月之后已生效的汇率
  const { toLocalDateString } = require('../utils/dateUtils');
  const upperBound = toLocalDateString(new Date());
  const historicalWhere = {
    baseCurrency: base,
    targetCurrency: target,
    rateDate: { [Op.lte]: upperBound },
  };
  const latest = await ExchangeRate.findOne({
    where: historicalWhere,
    order: [['rateDate', 'DESC']],
    ...txOpt,
  });
  if (latest && Number(latest.rate) > 0) {
    const val = Number(latest.rate);
    rateCache.set(cacheKey, val);
    return val;
  }

  // 尝试反向汇率倒算
  const inv = await ExchangeRate.findOne({
    where: {
      baseCurrency: target,
      targetCurrency: base,
      rateDate: { [Op.lte]: upperBound },
    },
    order: [['rateDate', 'DESC']],
    ...txOpt,
  });
  if (inv && Number(inv.rate) > 0) {
    const val = Number((1 / Number(inv.rate)).toPrecision(12));
    rateCache.set(cacheKey, val);
    return val;
  }

  return null;
}

module.exports = { getRate, periodOf, monthRange, invalidateRateCache };
