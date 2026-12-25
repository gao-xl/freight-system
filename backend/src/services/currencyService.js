const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
// B6 多币种换算 + 信用额度管控
const { Op } = require('sequelize');
const { ExchangeRate, Customer, Order, CompanyProfile } = require('../models');
const { findRecordsForAggregation } = require('../domains/finance/financeService');
const { getRate } = require('./rateLookupService');
const { toLocalDateString, localDayDiff } = require('../utils/dateUtils');
const { round2, AMOUNT_EPSILON } = require('../utils/money');

// 单条费用归属的汇率期间：结算月份优先，其次到期日/创建日；避免所有历史余额用当期汇率
function recordPeriod(record) {
  return record?.settleMonth || record?.dueDate || record?.createdAt || new Date();
}

// 客户未收按每条记录自身期间折算为指定币种（授信硬拦截使用，杜绝汇率波动误判）
async function customerOpenBase(customerId, baseCurrency) {
  const rows = await findRecordsForAggregation(
    { ...CUSTOMER_RECEIVABLE, reverseRef: null, reversedAt: null },
    {
      attributes: [
        'currency',
        'amount',
        'paidAmount',
        'status',
        'settleMonth',
        'dueDate',
        'createdAt',
        'reverseRef',
        'reversedAt',
      ],
      include: [
        {
          model: Order,
          as: 'order',
          attributes: ['id', 'customerId', 'status'],
          where: { customerId, status: { [Op.ne]: 'cancelled' } },
        },
      ],
    }
  );
  const byCurrency = {};
  const missingCurrencies = [];
  for (const r of rows) {
    if (r.status === 'waived' || r.reverseRef != null || r.reversedAt != null) continue;
    const open = round2(Number(r.amount || 0) - Number(r.paidAmount || 0));
    if (Math.abs(open) <= AMOUNT_EPSILON) continue;
    const cur = String(r.currency || 'CNY')
      .trim()
      .toUpperCase();
    const conv = await convertTo(open, cur, baseCurrency, recordPeriod(r));
    if (conv == null) {
      missingCurrencies.push(cur);
      continue;
    }
    byCurrency[cur] = round2((byCurrency[cur] || 0) + conv);
  }
  return { byCurrency, missingCurrencies: [...new Set(missingCurrencies)] };
}

// 解析系统本位币（默认 CNY，统一由 CompanyProfile.defaultCurrency 决定）
async function getBaseCurrency() {
  try {
    const profile = await CompanyProfile.findByPk(1, { attributes: ['defaultCurrency'] });
    const cur = String(profile?.defaultCurrency || 'CNY')
      .trim()
      .toUpperCase();
    return /^[A-Z]{3}$/.test(cur) ? cur : 'CNY';
  } catch {
    return 'CNY';
  }
}

// 将指定金额换算为基准币种：优先直查 from → base 汇率做乘法（避免反向倒算二次截断误差），无汇率时返回 null
async function convertTo(amount, currency, baseCurrency, periodOrDate) {
  const target = baseCurrency || (await getBaseCurrency());
  const from = String(currency || target)
    .trim()
    .toUpperCase();
  const base = String(target).trim().toUpperCase();
  const amt = Number(amount) || 0;
  if (!from || from === base) return round2(amt);
  const directRate = await getRate(from, base, periodOrDate);
  if (directRate != null && Number(directRate) > 0) {
    return Number((amt * Number(directRate)).toFixed(2));
  }
  const reverseRate = await getRate(base, from, periodOrDate);
  if (reverseRate != null && Number(reverseRate) > 0) {
    return Number((amt / Number(reverseRate)).toFixed(2));
  }
  return null;
}

// 财务汇总（按币种分组，再换算为基准币种）：应收/应付/已收/未收
// where：数据隔离范围约束（由调用方传入 scopedWhere 结果；不传则统计全部）
async function financeSummaryByCurrency(baseCurrency, where = {}) {
  const effectiveBase = baseCurrency ? String(baseCurrency).toUpperCase() : await getBaseCurrency();
  const rows = await findRecordsForAggregation(where, {
    attributes: [
      'direction',
      'currency',
      'amount',
      'paidAmount',
      'status',
      'settleMonth',
      'createdAt',
    ],
  });
  const byCurrency = new Map();
  for (const r of rows) {
    if (r.status === 'waived') continue;
    const key = String(r.currency || effectiveBase).toUpperCase();
    const g = byCurrency.get(key) || {
      currency: key,
      receivable: 0,
      received: 0,
      payable: 0,
      paid: 0,
      baseReceivable: 0,
      baseReceived: 0,
      basePayable: 0,
      basePaid: 0,
      missingRate: false,
    };
    const amt = Number(r.amount) || 0,
      paidAmt = Number(r.paidAmount) || 0;
    const period = recordPeriod(r);
    const [convAmt, convPaid] = await Promise.all([
      convertTo(amt, key, effectiveBase, period),
      convertTo(paidAmt, key, effectiveBase, period),
    ]);
    if (convAmt == null || convPaid == null) g.missingRate = true;
    if (r.direction === 'receivable') {
      g.receivable += amt;
      g.received += paidAmt;
      g.baseReceivable += convAmt || 0;
      g.baseReceived += convPaid || 0;
    } else {
      g.payable += amt;
      g.paid += paidAmt;
      g.basePayable += convAmt || 0;
      g.basePaid += convPaid || 0;
    }
    byCurrency.set(key, g);
  }
  // 换算基准币种合计
  const total = { receivable: 0, received: 0, payable: 0, paid: 0 };
  let conversionMissing = false;
  const list = [];
  for (const g of byCurrency.values()) {
    const conv = {
      ...g,
      receivable: round2(g.receivable),
      received: round2(g.received),
      payable: round2(g.payable),
      paid: round2(g.paid),
      // 每条费用按自身账期汇率折算，不再用当期汇率重算历史余额
      receivableBase: round2(g.baseReceivable),
      receivedBase: round2(g.baseReceived),
      payableBase: round2(g.basePayable),
      paidBase: round2(g.basePaid),
    };
    list.push(conv);
    if (g.missingRate) conversionMissing = true;
    total.receivable += conv.receivableBase;
    total.received += conv.receivedBase;
    total.payable += conv.payableBase;
    total.paid += conv.paidBase;
  }
  Object.keys(total).forEach((k) => {
    total[k] = round2(total[k]);
  });
  return { baseCurrency: effectiveBase, list, total, conversionMissing };
}

// 客户应收未收余额（按币种；排除已豁免 waived，兼容负额贷项净额抵扣）
async function customerReceivableBalance(customerId) {
  const rows = await findRecordsForAggregation(
    { ...CUSTOMER_RECEIVABLE, reverseRef: null, reversedAt: null },
    {
      include: [
        {
          model: Order,
          as: 'order',
          attributes: ['id', 'customerId', 'status'],
          where: { customerId, status: { [Op.ne]: 'cancelled' } },
        },
      ],
    }
  );
  const byCurrency = new Map();
  for (const r of rows) {
    if (r.status === 'waived' || r.reverseRef != null || r.reversedAt != null) continue;
    const key = String(r.currency || 'CNY').toUpperCase();
    const bal = Number(((Number(r.amount) || 0) - (Number(r.paidAmount) || 0)).toFixed(2));
    if (Math.abs(bal) < AMOUNT_EPSILON) continue;
    byCurrency.set(key, Number(((byCurrency.get(key) || 0) + bal).toFixed(2)));
  }
  return [...byCurrency.entries()].map(([currency, balance]) => ({ currency, balance }));
}

// 信用额度校验：客户未收（换算基准币种）是否超过 creditLimit
// 返回 { ok, usedBase, limit, currency, conversionMissing, message }
async function checkCustomerCredit(customerId, baseCurrency) {
  const effectiveBase = baseCurrency ? String(baseCurrency).toUpperCase() : await getBaseCurrency();
  const customer = await Customer.findByPk(customerId);
  if (!customer)
    return {
      ok: true,
      usedBase: 0,
      limit: 0,
      currency: effectiveBase,
      conversionMissing: false,
      message: '客户不存在，跳过额度校验',
    };
  const limit = Number(customer.creditLimit) || 0;
  if (limit <= 0)
    return {
      ok: true,
      usedBase: 0,
      limit,
      currency: effectiveBase,
      conversionMissing: false,
      message: '未设置信用额度，不限制',
    };
  // 按每笔费用自身账期汇率折算，避免汇率变动导致授信额度误判
  const { byCurrency, missingCurrencies } = await customerOpenBase(customerId, effectiveBase);
  const usedBase = round2(Object.values(byCurrency).reduce((s, v) => s + v, 0));
  const conversionMissing = missingCurrencies.length > 0;
  const messages = [];
  if (usedBase > limit) messages.push(`信用额度超限：已用 ${usedBase}，额度 ${limit}`);
  if (conversionMissing) {
    messages.push(`缺少 ${missingCurrencies.join('、')} → ${effectiveBase} 汇率，额度校验不完整`);
  }
  const ok = !conversionMissing && usedBase <= limit;
  return {
    ok,
    usedBase,
    limit,
    currency: effectiveBase,
    conversionMissing,
    missingCurrencies,
    message: messages.join('；'),
  };
}

// P3 币种级对账：按币种统计应收/实收、应付/实付，并标记未核销（对账差异）
// 返回每币种的对账明细与整体对账状态
async function currencyReconcile(baseCurrency = 'USD', where = {}) {
  const rows = await findRecordsForAggregation(where, {
    attributes: ['direction', 'currency', 'amount', 'paidAmount', 'status'],
  });
  const byCurrency = new Map();
  for (const r of rows) {
    if (r.status === 'waived') continue;
    const key = (r.currency || baseCurrency).toUpperCase();
    const g = byCurrency.get(key) || {
      currency: key,
      receivable: 0,
      received: 0,
      payable: 0,
      paid: 0,
      receivableBalance: 0,
      payableBalance: 0,
    };
    const amt = Number(r.amount),
      paidAmt = Number(r.paidAmount);
    if (r.direction === 'receivable') {
      g.receivable += amt;
      g.received += paidAmt;
      g.receivableBalance += amt - paidAmt;
    } else {
      g.payable += amt;
      g.paid += paidAmt;
      g.payableBalance += amt - paidAmt;
    }
    byCurrency.set(key, g);
  }
  const list = [...byCurrency.values()].map((g) => ({
    ...g,
    receivable: Number(g.receivable.toFixed(2)),
    received: Number(g.received.toFixed(2)),
    payable: Number(g.payable.toFixed(2)),
    paid: Number(g.paid.toFixed(2)),
    receivableBalance: Number(g.receivableBalance.toFixed(2)),
    payableBalance: Number(g.payableBalance.toFixed(2)),
    // 对账状态：余额接近 0 为已核销，否则未核销
    receivableStatus:
      Math.abs(g.receivableBalance) < AMOUNT_EPSILON
        ? 'settled'
        : g.receivableBalance > 0
          ? 'unsettled'
          : 'overpaid',
    payableStatus:
      Math.abs(g.payableBalance) < AMOUNT_EPSILON
        ? 'settled'
        : g.payableBalance > 0
          ? 'unsettled'
          : 'overpaid',
  }));
  const unsettled = list.filter(
    (g) => g.receivableStatus !== 'settled' || g.payableStatus !== 'settled'
  );
  return {
    baseCurrency,
    list,
    unsettledCount: unsettled.length,
    reconciled: unsettled.length === 0,
  };
}

// 客户信用与超期欠款汇总（供 CRM / 下单提醒 / 放单校验共用，纯提醒不强阻）
async function getCustomerCreditSummary(customerId) {
  const customer = await Customer.findByPk(customerId);
  if (!customer) return null;
  const creditCurrency = String(customer.creditCurrency || 'CNY').toUpperCase();
  const creditLimit = Number(customer.creditLimit || 0);
  const paymentTermDays = Number(customer.paymentTermDays ?? customer.paymentTerms ?? 30);
  const rows = await findRecordsForAggregation(
    { ...CUSTOMER_RECEIVABLE, reverseRef: null, reversedAt: null },
    {
      attributes: [
        'currency',
        'amount',
        'paidAmount',
        'status',
        'dueDate',
        'reverseRef',
        'reversedAt',
      ],
      include: [
        {
          model: Order,
          as: 'order',
          attributes: ['id', 'customerId', 'status'],
          where: { customerId, status: { [Op.ne]: 'cancelled' } },
        },
      ],
    }
  );
  const today = toLocalDateString(new Date());
  const usedByCurrency = {};
  const overdueByCurrency = {};
  let overdueCount = 0;
  for (const r of rows) {
    if (
      r.status === 'paid' ||
      r.status === 'waived' ||
      r.reverseRef != null ||
      r.reversedAt != null
    )
      continue;
    const open = Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2));
    if (Math.abs(open) < AMOUNT_EPSILON) continue;
    const cur = String(r.currency || 'CNY').toUpperCase();
    usedByCurrency[cur] = Number(((usedByCurrency[cur] || 0) + open).toFixed(2));
    const due = r.dueDate ? String(r.dueDate).slice(0, 10) : null;
    if (open > 0 && due && due < today) {
      overdueCount += 1;
      overdueByCurrency[cur] = Number(((overdueByCurrency[cur] || 0) + open).toFixed(2));
    }
  }
  // 保留 usedByCurrency 原币口径；授信合计按每笔费用自身期间汇率折算并叠加过渡期手工修正值
  const creditLimitAdjust = round2(Number(customer.creditLimitAdjust || 0));
  const { byCurrency: baseByCurrency, missingCurrencies } = await customerOpenBase(
    customerId,
    creditCurrency
  );
  const usedInCreditCurrency = round2(
    Object.values(baseByCurrency).reduce((s, v) => s + v, 0) + creditLimitAdjust
  );
  const conversionMissing = missingCurrencies.length > 0;
  const isOverCredit = creditLimit > 0 && usedInCreditCurrency > creditLimit;
  const hasOverdue = overdueCount > 0;
  const warnings = [];
  if (isOverCredit) {
    warnings.push(
      `未核销应收(${usedInCreditCurrency} ${creditCurrency})已超信用额度(${creditLimit} ${creditCurrency})`
    );
  }
  if (hasOverdue) {
    const parts = Object.entries(overdueByCurrency)
      .map(([c, v]) => `${c} ${v}`)
      .join(' + ');
    warnings.push(`存在 ${overdueCount} 笔超期未收(${parts})`);
  }
  if (conversionMissing) warnings.push('部分外币缺少汇率，额度合计仅供参考');
  return {
    customerId: customer.id,
    customerName: customer.name,
    creditLimit,
    creditLimitAdjust,
    creditCurrency,
    paymentTermDays,
    usedByCurrency,
    usedInCreditCurrency,
    overdueCount,
    overdueByCurrency,
    isOverCredit,
    hasOverdue,
    warningMessage: warnings.join('；'),
  };
}

// 纯函数：根据客户管控策略和信用汇总判定是否阻断下单/订舱
function evaluateCustomerCreditBlock(customer, summary, maxOverdueDays = 0) {
  if (!customer) return { allowed: true, status: 200, reason: '' };
  if (
    customer.status === 'inactive' ||
    customer.status === 'blacklisted' ||
    customer.creditControlMode === 'blacklist'
  ) {
    return {
      allowed: false,
      status: 403,
      isBlacklisted: true,
      creditBlocked: true,
      reason: '该客户已停用或列入失信黑名单，禁止继续下单或订舱',
    };
  }
  const mode = customer.creditControlMode || 'warn';
  if (mode === 'block_over_limit' && summary) {
    if (summary.isOverCredit) {
      return {
        allowed: false,
        status: 409,
        creditBlocked: true,
        reason: `客户信用超限且启用了超限硬拦截：${summary.warningMessage}`,
      };
    }
    if (maxOverdueDays >= 30) {
      return {
        allowed: false,
        status: 409,
        creditBlocked: true,
        reason: `客户存在逾期 ${maxOverdueDays} 天（≥30 天）未收款项，已触发信用硬拦截`,
      };
    }
  }
  return {
    allowed: true,
    status: 200,
    warning: summary && summary.warningMessage ? summary.warningMessage : '',
  };
}

// 客户信用管控校验：在正式订舱/下单前调用
async function assertCustomerCreditAllowed(
  customerId,
  { action = 'booking', allowOverride = false } = {}
) {
  if (!customerId) return { allowed: true };
  const customer = await Customer.findByPk(customerId);
  if (!customer) return { allowed: true };
  const summary = await getCustomerCreditSummary(customerId);
  const rows = await findRecordsForAggregation(
    { ...CUSTOMER_RECEIVABLE, reverseRef: null, reversedAt: null },
    {
      attributes: ['dueDate', 'amount', 'paidAmount', 'status', 'reverseRef', 'reversedAt'],
      include: [
        {
          model: Order,
          as: 'order',
          attributes: ['id', 'customerId', 'status'],
          where: { customerId, status: { [Op.ne]: 'cancelled' } },
        },
      ],
    }
  );
  let maxOverdueDays = 0;
  for (const r of rows) {
    if (
      r.status === 'paid' ||
      r.status === 'waived' ||
      r.reverseRef != null ||
      r.reversedAt != null
    )
      continue;
    const open = Number(r.amount || 0) - Number(r.paidAmount || 0);
    if (open <= 0 || !r.dueDate) continue;
    const days = localDayDiff(r.dueDate, new Date());
    if (days != null && days > maxOverdueDays) maxOverdueDays = days;
  }
  const decision = evaluateCustomerCreditBlock(customer, summary, maxOverdueDays);
  if (!decision.allowed && (decision.isBlacklisted || decision.status === 403 || !allowOverride)) {
    const err = new Error(decision.reason || `客户信用校验未通过，无法执行 ${action}`);
    err.status = decision.status;
    err.isBlacklisted = Boolean(decision.isBlacklisted);
    err.creditBlocked = true;
    err.creditSummary = summary;
    throw err;
  }
  return { ...decision, summary, maxOverdueDays };
}

// 统一黑名单/停用硬拦截（新建订单/复制建单/报价转单/Excel导入等全部建单入口共用，严禁绕过）
async function assertCustomerNotBlacklisted(customerId) {
  if (!customerId) return null;
  const customer = await Customer.findByPk(customerId, {
    attributes: ['id', 'name', 'status', 'creditControlMode'],
  });
  if (!customer) return null;
  if (
    customer.status === 'inactive' ||
    customer.status === 'blacklisted' ||
    customer.creditControlMode === 'blacklist'
  ) {
    const err = new Error('该客户已停用或列入失信黑名单，禁止继续建单');
    err.status = 403;
    err.isBlacklisted = true;
    err.creditBlocked = true;
    throw err;
  }
  return customer;
}

module.exports = {
  getBaseCurrency,
  convertTo,
  financeSummaryByCurrency,
  customerReceivableBalance,
  checkCustomerCredit,
  getCustomerCreditSummary,
  evaluateCustomerCreditBlock,
  assertCustomerCreditAllowed,
  assertCustomerNotBlacklisted,
  currencyReconcile,
};
