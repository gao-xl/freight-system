'use strict';

// 内部汇率查询服务（仅查 ExchangeRate 表，禁止静态兜底汇率）
const { Op } = require('sequelize');

function periodOf(input) {
  if (!input) return new Date().toISOString().slice(0, 7);
  const s = String(input).trim();
  if (/^\d{4}-\d{2}/.test(s)) return s.slice(0, 7);
  const d = new Date(s);
  return Number.isNaN(d.getTime())
    ? new Date().toISOString().slice(0, 7)
    : d.toISOString().slice(0, 7);
}

function monthRange(period) {
  const [y, m] = period.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const next = `${ny}-${String(nm).padStart(2, '0')}-01`;
  return { start, next };
}

async function getRate(from, to = 'CNY', periodOrDate) {
  const base = String(from || 'CNY').toUpperCase();
  const target = String(to || 'CNY').toUpperCase();
  if (base === target) return 1;

  const { ExchangeRate } = require('../models');
  const p = periodOf(periodOrDate);
  const { start, next } = monthRange(p);

  // 优先匹配当月固定汇率，否则取最近一期历史有效汇率
  const inMonth = await ExchangeRate.findOne({
    where: {
      baseCurrency: base,
      targetCurrency: target,
      rateDate: { [Op.gte]: start, [Op.lt]: next },
    },
    order: [['rateDate', 'DESC']],
  });
  if (inMonth && Number(inMonth.rate) > 0) return Number(inMonth.rate);

  const latest = await ExchangeRate.findOne({
    where: { baseCurrency: base, targetCurrency: target },
    order: [['rateDate', 'DESC']],
  });
  if (latest && Number(latest.rate) > 0) return Number(latest.rate);

  // 尝试反向汇率倒算
  const inv = await ExchangeRate.findOne({
    where: { baseCurrency: target, targetCurrency: base },
    order: [['rateDate', 'DESC']],
  });
  if (inv && Number(inv.rate) > 0) return Number((1 / Number(inv.rate)).toFixed(6));

  return null;
}

module.exports = { getRate, periodOf, monthRange };
