const { Op } = require('sequelize');
const { sequelize, Quotation, QuotationItem, Order } = require('../models');
const { createRecord: financeCreateRecord } = require('../domains/finance/financeService');
const { isValidAmount, round2 } = require('../utils/money');
const { genCode } = require('../utils/response');
const events = require('./eventBus');
const { assertCustomerNotBlacklisted, getCustomerCreditSummary } = require('./currencyService');
const { getRate } = require('./rateLookupService');
const { nextNumber } = require('./numberingService');

function httpError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function normalizeCurrency(cur, fallback = 'USD') {
  const c = String(cur == null || cur === '' ? fallback : cur)
    .trim()
    .toUpperCase();
  return c || fallback;
}

// 解析报价明细多币种到目标币种的折算汇率（仅当出现多种币种或与表头币种不同时查库）
async function resolveItemRates(items, targetCurrency = 'USD', opts = {}) {
  const target = normalizeCurrency(targetCurrency, 'USD');
  const currencies = new Set(
    (items || []).map((it) => normalizeCurrency(it && it.currency, target))
  );
  const ratesToTarget = { [target]: 1 };
  const needConvert = [...currencies].filter((c) => c !== target);
  if (!needConvert.length) return ratesToTarget;

  const period = opts.period || new Date().toISOString().slice(0, 7);
  const txOpt = opts.transaction ? { transaction: opts.transaction } : {};
  const lookup = opts.getRate || getRate;

  for (const cur of needConvert) {
    let rate = await lookup(cur, target, period, txOpt);
    if (rate == null && cur !== 'CNY' && target !== 'CNY') {
      const curToCny = await lookup(cur, 'CNY', period, txOpt);
      const targetToCny = await lookup(target, 'CNY', period, txOpt);
      if (curToCny > 0 && targetToCny > 0) {
        rate = curToCny / targetToCny;
      }
    }
    if (!(Number(rate) > 0)) {
      throw httpError(
        `报价明细包含多币种，缺少 ${cur} → ${target} 有效汇率，请先在汇率表中维护`,
        400
      );
    }
    ratesToTarget[cur] = Number(rate);
  }
  return ratesToTarget;
}

// 计算报价单汇总金额（按币种分组，禁止跨币种裸相加）
function calcTotals(items, opts = {}) {
  const defaultCurrency = normalizeCurrency(opts.defaultCurrency, 'USD');
  const ratesToTarget =
    opts.ratesToTarget && typeof opts.ratesToTarget === 'object' ? opts.ratesToTarget : null;
  const byCurrency = {};

  const rows = (items || []).map((it, idx) => {
    const quantity = Number(it.quantity) || 0;
    const unitPrice = Number(it.unitPrice) || 0;
    if (
      !isValidAmount(quantity) ||
      !isValidAmount(unitPrice) ||
      !isValidAmount(quantity * unitPrice)
    ) {
      throw httpError(`报价明细「${it.name || `#${idx + 1}`}」金额超出可处理范围`, 400);
    }
    const amount = round2(quantity * unitPrice);
    const currency = normalizeCurrency(it.currency, defaultCurrency);
    const row = {
      ...it,
      currency,
      amount,
      sortOrder: it.sortOrder ?? idx,
    };
    if (!byCurrency[currency]) {
      byCurrency[currency] = {
        currency,
        totalAmount: 0,
        costAmount: 0,
        profitAmount: 0,
        profitRate: 0,
      };
    }
    if (row.direction === 'revenue') byCurrency[currency].totalAmount += amount;
    else if (row.direction === 'cost') byCurrency[currency].costAmount += amount;
    return row;
  });

  const currencies = Object.keys(byCurrency);
  for (const cur of currencies) {
    const b = byCurrency[cur];
    b.totalAmount = Number(b.totalAmount.toFixed(2));
    b.costAmount = Number(b.costAmount.toFixed(2));
    b.profitAmount = Number((b.totalAmount - b.costAmount).toFixed(2));
    b.profitRate =
      b.totalAmount > 0 ? Number(((b.profitAmount / b.totalAmount) * 100).toFixed(2)) : 0;
  }

  const multiCurrency = currencies.length > 1;
  if (!multiCurrency) {
    const only = currencies.length === 1 ? byCurrency[currencies[0]] : null;
    return {
      rows,
      multiCurrency: false,
      byCurrency,
      totalAmount: only ? only.totalAmount : 0,
      costAmount: only ? only.costAmount : 0,
      profitAmount: only ? only.profitAmount : 0,
      profitRate: only ? only.profitRate : 0,
    };
  }

  const canConvert =
    Boolean(ratesToTarget) &&
    currencies.every(
      (cur) => Number.isFinite(Number(ratesToTarget[cur])) && Number(ratesToTarget[cur]) > 0
    );
  if (!canConvert) {
    return {
      rows,
      multiCurrency: true,
      byCurrency,
      totalAmount: null,
      costAmount: null,
      profitAmount: null,
      profitRate: null,
    };
  }

  let totalAmount = 0;
  let costAmount = 0;
  for (const cur of currencies) {
    const rate = Number(ratesToTarget[cur]);
    const b = byCurrency[cur];
    totalAmount += round2(b.totalAmount * rate);
    costAmount += round2(b.costAmount * rate);
  }
  totalAmount = Number(totalAmount.toFixed(2));
  costAmount = Number(costAmount.toFixed(2));
  const profitAmount = Number((totalAmount - costAmount).toFixed(2));
  const profitRate = totalAmount > 0 ? Number(((profitAmount / totalAmount) * 100).toFixed(2)) : 0;
  return {
    rows,
    multiCurrency: true,
    byCurrency,
    totalAmount,
    costAmount,
    profitAmount,
    profitRate,
  };
}

// 新建报价单（头 + 明细，事务）
async function createQuotation(body) {
  const { items, ...header } = body;
  const headerCurrency = normalizeCurrency(header.currency, 'USD');
  const ratesToTarget = await resolveItemRates(items, headerCurrency);
  const calc = calcTotals(items, { defaultCurrency: headerCurrency, ratesToTarget });
  return sequelize.transaction(async (t) => {
    const quoteNo =
      (await nextNumber({
        bizType: 'quotation',
        groupId: header.groupId || null,
        transaction: t,
      })) || genCode('QT');
    const quotation = await Quotation.create(
      {
        ...header,
        currency: headerCurrency,
        quoteNo,
        totalAmount: calc.totalAmount ?? 0,
        costAmount: calc.costAmount ?? 0,
        profitAmount: calc.profitAmount ?? 0,
        profitRate: calc.profitRate ?? 0,
      },
      { transaction: t }
    );
    if (calc.rows.length) {
      await QuotationItem.bulkCreate(
        calc.rows.map((r) => ({ ...r, quotationId: quotation.id })),
        { transaction: t }
      );
    }
    return Quotation.findByPk(quotation.id, {
      include: [{ model: QuotationItem, as: 'items' }],
      transaction: t,
    });
  });
}

// 更新报价单（头 + 明细整体重写，事务）；仅草稿可编辑
async function updateQuotation(id, body) {
  const { items, ...header } = body;
  const quotation = await Quotation.findByPk(id);
  if (!quotation) throw httpError('报价单不存在', 404);
  if (quotation.status !== 'draft') throw httpError('仅草稿状态的报价单可编辑', 400);
  const headerCurrency = normalizeCurrency(header.currency || quotation.currency, 'USD');
  const ratesToTarget = await resolveItemRates(items, headerCurrency);
  const calc = calcTotals(items, { defaultCurrency: headerCurrency, ratesToTarget });
  return sequelize.transaction(async (t) => {
    await quotation.update(
      {
        ...header,
        currency: headerCurrency,
        totalAmount: calc.totalAmount ?? 0,
        costAmount: calc.costAmount ?? 0,
        profitAmount: calc.profitAmount ?? 0,
        profitRate: calc.profitRate ?? 0,
      },
      { transaction: t }
    );
    await QuotationItem.destroy({ where: { quotationId: id }, transaction: t });
    if (calc.rows.length) {
      await QuotationItem.bulkCreate(
        calc.rows.map((r) => ({ ...r, quotationId: id })),
        { transaction: t }
      );
    }
    return Quotation.findByPk(id, {
      include: [{ model: QuotationItem, as: 'items' }],
      transaction: t,
    });
  });
}

// 状态流转
async function transition(id, target, allowed, stepper) {
  const quotation = await Quotation.findByPk(id);
  if (!quotation) throw httpError('报价单不存在', 404);
  if (!allowed.includes(quotation.status)) {
    throw httpError(`当前状态(${quotation.status})不允许该操作`, 400);
  }
  const next = stepper(quotation);
  await quotation.update({ status: next });
  return quotation;
}

// 转化为订单：事务内行级锁防并发双转单，并落财务应收应付（黑名单硬拦截，超授信预警）
async function convertOrder(id, extra = {}) {
  const result = await sequelize.transaction(async (t) => {
    const quotation = await Quotation.findByPk(id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!quotation) throw httpError('报价单不存在', 404);
    if (quotation.status === 'converted') throw httpError('该报价单已转化订单', 400);
    if (quotation.status !== 'confirmed') {
      throw httpError('仅客户已确认的报价单可转化为订单', 400);
    }
    await assertCustomerNotBlacklisted(quotation.customerId);
    const items = await QuotationItem.findAll({
      where: { quotationId: quotation.id },
      order: [
        ['sortOrder', 'ASC'],
        ['id', 'ASC'],
      ],
      transaction: t,
    });
    const orderNo =
      (await nextNumber({
        bizType: 'order_so',
        groupId: quotation.groupId || null,
        transaction: t,
      })) || genCode('SO');
    const order = await Order.create(
      {
        orderNo,
        customerId: quotation.customerId,
        type: quotation.type,
        mode: quotation.mode,
        serviceType: quotation.serviceType,
        originPort: quotation.originPort,
        destPort: quotation.destPort,
        originPlace: quotation.originPlace,
        destPlace: quotation.destPlace,
        cargoDesc: quotation.cargoDesc,
        cargoWeight: quotation.cargoWeight,
        cargoVolume: quotation.cargoVolume,
        packageCount: quotation.packageCount,
        currency: quotation.currency,
        totalAmount: quotation.totalAmount,
        quotationId: quotation.id,
        salesId: quotation.salesId,
        groupId: quotation.groupId || null,
        ownerId: extra.ownerId || quotation.ownerId || null,
        status: 'draft',
        remark: extra.remark || `由报价单 ${quotation.quoteNo} 转化`,
      },
      { transaction: t }
    );
    // 落财务应收应付（走财务域门面，并推导开放账期 settleMonth 防落入已锁账期）
    const { resolveDefaultSettleMonth } = require('./periodGuard');
    const settleMonth = await resolveDefaultSettleMonth({ order }, { transaction: t });
    for (const it of items) {
      await financeCreateRecord(
        {
          orderId: order.id,
          direction: it.direction === 'revenue' ? 'receivable' : 'payable',
          category: it.category,
          description: it.name,
          amount: it.amount,
          currency: it.currency || quotation.currency,
          status: 'unpaid',
          settleMonth,
          recordType: 'normal',
          counterpartyId: it.direction === 'revenue' ? quotation.customerId : it.supplierId || null,
          groupId: quotation.groupId || null,
          ownerId: extra.ownerId || quotation.ownerId || null,
        },
        { transaction: t }
      );
    }
    await quotation.update({ status: 'converted' }, { transaction: t });
    return { order, quotation };
  });
  events.emit('quotation.converted', {
    quotationId: result.quotation.id,
    orderId: result.order.id,
    customerId: result.quotation.customerId,
  });
  const creditSummary = await getCustomerCreditSummary(result.quotation.customerId);
  return {
    ...result,
    ...(creditSummary?.warningMessage ? { creditWarning: creditSummary.warningMessage } : {}),
  };
}

// 报价统计（按 dataScope 过滤）
async function stats(where = {}) {
  const notCancelled = { ...where, status: { [Op.ne]: 'cancelled' } };
  const [total, totalAmount, costAmount, converted] = await Promise.all([
    Quotation.count({ where }),
    Quotation.sum('totalAmount', { where: notCancelled }),
    Quotation.sum('costAmount', { where: notCancelled }),
    Quotation.count({ where: { ...where, status: 'converted' } }),
  ]);
  const safeTotal = Number(totalAmount || 0);
  const safeCost = Number(costAmount || 0);
  const conversionRate = total > 0 ? Number(((converted / total) * 100).toFixed(2)) : 0;
  return { total, totalAmount: safeTotal, costAmount: safeCost, converted, conversionRate };
}

module.exports = {
  calcTotals,
  resolveItemRates,
  createQuotation,
  updateQuotation,
  transition,
  convertOrder,
  stats,
};
