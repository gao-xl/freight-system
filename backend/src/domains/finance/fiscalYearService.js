'use strict';

// 年度会计期服务：提前开启新年度 / 正式年结封账 / 高权限反年结
// 原则：「提前开新年」与「正式年结封账」解耦，元旦不断档；年结固化全年损益与年末 AR/AP 结转基准

const { Op } = require('sequelize');
const {
  sequelize,
  FiscalYear,
  AccountingPeriod,
  ExchangeRate,
  NumberSegment,
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  FeeChangeOrder,
} = require('../../models');
const { invalidateRateCache } = require('../../services/rateLookupService');
const { getBaseCurrency } = require('../../services/currencyService');
const { buildPeriodDefaults, computePeriodSummary } = require('../../services/periodGuard');
const { pad2 } = require('../../utils/dateUtils');

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// 计算截至某个年度末（不含次年1月1日）未结清的客户应收 / 供应商应付余额快照
async function computeArApBalanceSnapshot(cutoffExclusiveDate, opts = {}) {
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const rows = await FinanceRecord.findAll({
    where: {
      status: { [Op.ne]: 'waived' },
      reverseRef: null,
      reversedAt: null,
      [Op.or]: [
        { settleMonth: { [Op.lt]: cutoffExclusiveDate } },
        { settleMonth: null, createdAt: { [Op.lt]: new Date(`${cutoffExclusiveDate}T00:00:00`) } },
      ],
    },
    include: [{ model: Order, as: 'order', attributes: ['id', 'customerId', 'status'] }],
    ...txOpt,
  });

  const customerMap = new Map();
  const supplierMap = new Map();
  const rebateMap = new Map();
  let totalReceivableOpenLocal = 0;
  let totalPayableOpenLocal = 0;

  for (const r of rows) {
    if (r.order && r.order.status === 'cancelled') continue;
    const amt = Number(r.amount) || 0;
    const paid = Number(r.paidAmount) || 0;
    const open = Number((amt - paid).toFixed(2));
    if (Math.abs(open) <= 0.001) continue;
    const cur = String(r.currency || 'CNY').toUpperCase();
    const localAmt = r.localAmount != null ? Number(r.localAmount) : amt;
    const openLocal = amt !== 0 ? Number((localAmt * (open / amt)).toFixed(2)) : open;

    if (r.direction === 'receivable' && r.category === 'commission') {
      // 供应商返佣不属于客户欠款，单独归入 supplierRebates 快照
      const sid = r.counterpartyId || 0;
      const key = `${sid}:${cur}`;
      const bucket = rebateMap.get(key) || {
        supplierId: sid,
        currency: cur,
        openAmount: 0,
        openLocal: 0,
      };
      bucket.openAmount = Number((bucket.openAmount + open).toFixed(2));
      bucket.openLocal = Number((bucket.openLocal + openLocal).toFixed(2));
      rebateMap.set(key, bucket);
      continue;
    }

    if (r.direction === 'receivable') {
      const cid = r.order?.customerId || r.counterpartyId || 0;
      const key = `${cid}:${cur}`;
      const bucket = customerMap.get(key) || {
        customerId: cid,
        currency: cur,
        openAmount: 0,
        openLocal: 0,
      };
      bucket.openAmount = Number((bucket.openAmount + open).toFixed(2));
      bucket.openLocal = Number((bucket.openLocal + openLocal).toFixed(2));
      customerMap.set(key, bucket);
      totalReceivableOpenLocal += openLocal;
    } else {
      const sid = r.counterpartyId || 0;
      const key = `${sid}:${cur}`;
      const bucket = supplierMap.get(key) || {
        supplierId: sid,
        currency: cur,
        openAmount: 0,
        openLocal: 0,
      };
      bucket.openAmount = Number((bucket.openAmount + open).toFixed(2));
      bucket.openLocal = Number((bucket.openLocal + openLocal).toFixed(2));
      supplierMap.set(key, bucket);
      totalPayableOpenLocal += openLocal;
    }
  }

  // 补齐名称方便对账展示
  const cIds = [
    ...new Set([...customerMap.values()].map((x) => x.customerId).filter((id) => id > 0)),
  ];
  const sIds = [
    ...new Set([...supplierMap.values()].map((x) => x.supplierId).filter((id) => id > 0)),
  ];
  const [customers, suppliers] = await Promise.all([
    cIds.length
      ? Customer.findAll({ where: { id: { [Op.in]: cIds } }, attributes: ['id', 'name'], ...txOpt })
      : [],
    sIds.length
      ? Supplier.findAll({ where: { id: { [Op.in]: sIds } }, attributes: ['id', 'name'], ...txOpt })
      : [],
  ]);
  const cName = new Map(customers.map((c) => [c.id, c.name]));
  const sName = new Map(suppliers.map((s) => [s.id, s.name]));

  return {
    asOfDateExclusive: cutoffExclusiveDate,
    totalReceivableOpenLocal: Number(totalReceivableOpenLocal.toFixed(2)),
    totalPayableOpenLocal: Number(totalPayableOpenLocal.toFixed(2)),
    receivables: [...customerMap.values()].map((b) => ({
      ...b,
      customerName:
        cName.get(b.customerId) || (b.customerId ? `客户#${b.customerId}` : '未关联客户'),
    })),
    payables: [...supplierMap.values()].map((b) => ({
      ...b,
      supplierName:
        sName.get(b.supplierId) || (b.supplierId ? `供应商#${b.supplierId}` : '未关联供应商'),
    })),
    supplierRebates: [...rebateMap.values()].map((b) => ({
      ...b,
      supplierName:
        sName.get(b.supplierId) || (b.supplierId ? `供应商#${b.supplierId}` : '未关联供应商'),
    })),
  };
}

// 复制上年末固定汇率到新年 1 月首日（若目标月尚无汇率）
async function copyDecemberRatesToNextJanuary(targetYear, transaction) {
  const prevYear = targetYear - 1;
  const decStart = `${prevYear}-12-01`;
  const decEnd = `${targetYear}-01-01`;
  const decRates = await ExchangeRate.findAll({
    where: { rateDate: { [Op.gte]: decStart, [Op.lt]: decEnd } },
    order: [['rateDate', 'DESC']],
    transaction,
  });
  let copied = 0;
  const seen = new Set();
  for (const r of decRates) {
    const key = `${r.baseCurrency}:${r.targetCurrency}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const [, created] = await ExchangeRate.findOrCreate({
      where: {
        baseCurrency: r.baseCurrency,
        targetCurrency: r.targetCurrency,
        rateDate: decEnd,
      },
      defaults: {
        baseCurrency: r.baseCurrency,
        targetCurrency: r.targetCurrency,
        rate: r.rate,
        rateDate: decEnd,
      },
      transaction,
    });
    if (created) copied += 1;
  }
  if (copied > 0) invalidateRateCache();
  return copied;
}

// 为开启了 resetPolicy='yearly' 的号段初始化新年度号段
async function initYearlyNumberSegments(targetYear, transaction) {
  const yearlySegs = await NumberSegment.findAll({
    where: { resetPolicy: 'yearly', enabled: true },
    order: [
      ['fiscalYear', 'DESC'],
      ['id', 'ASC'],
    ],
    transaction,
  });
  let createdCount = 0;
  const handledBizGroup = new Set();
  for (const seg of yearlySegs) {
    const key = `${seg.bizType}:${seg.groupId || 0}`;
    if (handledBizGroup.has(key)) continue;
    handledBizGroup.add(key);
    const existing = await NumberSegment.findOne({
      where: {
        bizType: seg.bizType,
        groupId: seg.groupId || null,
        resetPolicy: 'yearly',
        fiscalYear: targetYear,
      },
      transaction,
    });
    if (existing) continue;
    const basePrefix = String(seg.prefix || '').replace(/20\d{2}$/, '');
    const newPrefix = `${basePrefix}${targetYear}`;
    await NumberSegment.create(
      {
        bizType: seg.bizType,
        prefix: newPrefix,
        startSeq: 1,
        currentSeq: 0,
        endSeq: seg.endSeq || 0,
        digit: seg.digit || 8,
        enabled: true,
        resetPolicy: 'yearly',
        fiscalYear: targetYear,
        groupId: seg.groupId || null,
        remark: `${targetYear} 年度自动初始化号段`,
      },
      { transaction }
    );
    createdCount += 1;
  }
  return createdCount;
}

async function listFiscalYears() {
  const rows = await FiscalYear.findAll({ order: [['year', 'DESC']] });
  const years = rows.map((r) => r.toJSON());
  const counts = await AccountingPeriod.findAll({
    attributes: ['year', 'status'],
    raw: true,
  });
  const statsByYear = new Map();
  for (const c of counts) {
    const s = statsByYear.get(c.year) || { open: 0, closed: 0, locked: 0, total: 0 };
    s[c.status] = (s[c.status] || 0) + 1;
    s.total += 1;
    statsByYear.set(c.year, s);
  }
  return years.map((y) => ({
    ...y,
    periodStats: statsByYear.get(y.year) || { open: 0, closed: 0, locked: 0, total: 0 },
  }));
}

// 提前开启新年度：初始化 FiscalYear + 1月开放账期 + 沿用12月汇率 + 按年号段 + 期初余额基准
async function openNewFiscalYear(year, user = {}) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw reject('年度参数无效', 400);
  const baseCurrency = await getBaseCurrency();

  return sequelize.transaction(async (t) => {
    const prevFy = await FiscalYear.findOne({ where: { year: y - 1 }, transaction: t });
    const openingSnapshot =
      prevFy && prevFy.closingArApSnapshot
        ? prevFy.closingArApSnapshot
        : await computeArApBalanceSnapshot(`${y}-01-01`, { transaction: t });

    const [fy, isNew] = await FiscalYear.findOrCreate({
      where: { year: y },
      defaults: {
        year: y,
        status: 'open',
        baseCurrency,
        openingArApSnapshot: openingSnapshot,
        openedBy: user?.id || null,
        openedAt: new Date(),
      },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!isNew && fy.status === 'locked') {
      throw reject(`${y} 年度已封账，如需重开请使用「反年结」`, 400);
    }

    const janCode = `${y}-01`;
    const [janPeriod, janCreated] = await AccountingPeriod.findOrCreate({
      where: { periodCode: janCode },
      defaults: {
        periodCode: janCode,
        ...buildPeriodDefaults(janCode),
        status: 'open',
        openedBy: user?.id || null,
        openedAt: new Date(),
      },
      transaction: t,
    });

    const copiedRates = await copyDecemberRatesToNextJanuary(y, t);
    const createdSegments = await initYearlyNumberSegments(y, t);

    return {
      fiscalYear: fy.toJSON(),
      januaryPeriod: janPeriod.toJSON(),
      januaryCreated: janCreated,
      copiedRates,
      createdSegments,
      isNew,
    };
  });
}

// 正式年度结账封账（要求当年 1~12 月全部 locked 且无待审更改单）
async function closeFiscalYear(year, { note } = {}, user = {}) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw reject('年度参数无效', 400);
  const baseCurrency = await getBaseCurrency();

  return sequelize.transaction(async (t) => {
    const [fy] = await FiscalYear.findOrCreate({
      where: { year: y },
      defaults: {
        year: y,
        status: 'open',
        baseCurrency,
        openedBy: user?.id || null,
        openedAt: new Date(),
      },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (fy.status === 'locked') throw reject(`${y} 年度已封账`, 400);

    // 校验 12 个账期状态
    const unclosed = [];
    const monthly = [];
    let yearRec = 0,
      yearPay = 0,
      yearRecd = 0,
      yearPaid = 0,
      yearCashRec = 0,
      yearCashPaid = 0;
    const curMap = new Map();

    for (let m = 1; m <= 12; m += 1) {
      const code = `${y}-${pad2(m)}`;
      const p = await AccountingPeriod.findOne({
        where: { periodCode: code },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!p || p.status !== 'locked') {
        unclosed.push(`${code}(${p ? p.status : '未创建'})`);
        continue;
      }
      const s = await computePeriodSummary(code, { transaction: t });
      yearRec += s.receivable;
      yearPay += s.payable;
      yearRecd += s.received;
      yearPaid += s.paid;
      yearCashRec += s.cashReceived || 0;
      yearCashPaid += s.cashPaid || 0;
      for (const b of s.byCurrency || []) {
        const cur = curMap.get(b.currency) || {
          currency: b.currency,
          receivable: 0,
          payable: 0,
          received: 0,
          paid: 0,
        };
        cur.receivable += b.receivable;
        cur.payable += b.payable;
        cur.received += b.received;
        cur.paid += b.paid;
        curMap.set(b.currency, cur);
      }
      monthly.push({ periodCode: code, ...s });
    }

    if (unclosed.length > 0) {
      throw reject(`以下账期尚未锁帐封存，不能执行年度结账：${unclosed.join('、')}`, 400);
    }

    // 校验年度内无待审批更改单
    const pendingCos = await FeeChangeOrder.count({
      where: {
        targetPeriodCode: { [Op.like]: `${y}-%` },
        status: { [Op.in]: ['pending', 'manager_pending'] },
      },
      transaction: t,
    });
    if (pendingCos > 0) {
      throw reject(`${y} 年度尚有 ${pendingCos} 张待审批费用更改单，请处理后再年结`, 400);
    }

    const round2 = (n) => Number(Number(n || 0).toFixed(2));
    const summarySnapshot = {
      year: y,
      baseCurrency,
      receivable: round2(yearRec),
      payable: round2(yearPay),
      received: round2(yearRecd),
      paid: round2(yearPaid),
      profit: round2(yearRec - yearPay),
      cashReceived: round2(yearCashRec),
      cashPaid: round2(yearCashPaid),
      byCurrency: [...curMap.values()].map((c) => ({
        currency: c.currency,
        receivable: round2(c.receivable),
        payable: round2(c.payable),
        received: round2(c.received),
        paid: round2(c.paid),
        profit: round2(c.receivable - c.payable),
      })),
      monthly,
    };

    const closingArApSnapshot = await computeArApBalanceSnapshot(`${y + 1}-01-01`, {
      transaction: t,
    });
    const now = new Date();
    await fy.update(
      {
        status: 'locked',
        baseCurrency,
        summarySnapshot,
        closingArApSnapshot,
        closedBy: user?.id || null,
        closedAt: now,
        closeNote: note || null,
        lockedBy: user?.id || null,
        lockedAt: now,
        lockNote: note || null,
        version: Number(fy.version || 0) + 1,
      },
      { transaction: t }
    );

    // 若下一年已提前开启，同步补齐次年期初余额基准
    const nextFy = await FiscalYear.findOne({ where: { year: y + 1 }, transaction: t });
    if (nextFy && !nextFy.openingArApSnapshot) {
      await nextFy.update({ openingArApSnapshot: closingArApSnapshot }, { transaction: t });
    }

    return fy.toJSON();
  });
}

// 高权限反年结（原因必填，并禁止在次年已封账时反开前一年）
async function reopenFiscalYear(year, { reason } = {}, user = {}) {
  const y = Number(year);
  const text = String(reason || '').trim();
  if (!text) throw reject('反年结必须填写原因', 400);

  return sequelize.transaction(async (t) => {
    const fy = await FiscalYear.findOne({
      where: { year: y },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!fy) throw reject(`${y} 年度记录不存在`, 404);
    if (fy.status !== 'locked' && fy.status !== 'closed') {
      throw reject(`${y} 年度未封账，无需反年结`, 400);
    }
    const nextFy = await FiscalYear.findOne({ where: { year: y + 1 }, transaction: t });
    if (nextFy && (nextFy.status === 'locked' || nextFy.status === 'closed')) {
      throw reject(`下一年度 ${y + 1} 已封账，必须先反结转 ${y + 1} 年度`, 400);
    }
    await fy.update(
      {
        status: 'open',
        reopenedBy: user?.id || null,
        reopenedAt: new Date(),
        reopenReason: text,
        reopenCount: Number(fy.reopenCount || 0) + 1,
        version: Number(fy.version || 0) + 1,
      },
      { transaction: t }
    );
    return fy.toJSON();
  });
}

module.exports = {
  listFiscalYears,
  openNewFiscalYear,
  closeFiscalYear,
  reopenFiscalYear,
  computeArApBalanceSnapshot,
};
