'use strict';

// 账期守卫：结账/扎帐/锁帐的核心服务
// 负责账期归属解析、结账汇总计算（本币+分币种）、分级体检、顺序校验、以及权责/收付分离的写操作拦截
const { Op } = require('sequelize');
const { round2 } = require('../utils/money');
const {
  AccountingPeriod,
  FiscalYear,
  FinanceRecord,
  PaymentRecord,
  PaymentReceipt,
  Invoice,
  FeeChangeOrder,
} = require('../models');
const { findRecordsByOrderId } = require('../domains/finance/financeService');
const {
  toLocalMonthCode,
  monthStartDate,
  monthEndDate,
  nextMonthCode,
  prevMonthCode,
  isValidPeriodCode,
} = require('../utils/dateUtils');

// 由日期得到账期号（本地时区，避免 UTC 偏移），如 2026-08
function periodCodeFromDate(date) {
  return toLocalMonthCode(date || new Date());
}

// 账期号对应的起止范围（同时提供 Date 与 YYYY-MM-DD 字符串）
function periodRange(periodCode) {
  const [y, m] = periodCode.split('-').map(Number);
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 1);
  return {
    start,
    end,
    startStr: monthStartDate(periodCode),
    endStr: monthEndDate(periodCode),
    nextStartStr: monthStartDate(nextMonthCode(periodCode)),
  };
}

// 构建账期默认值（修复原 UTC toISOString 少 1 天 Bug）
function buildPeriodDefaults(periodCode) {
  const [y, m] = periodCode.split('-').map(Number);
  return {
    year: y,
    month: m,
    startDate: monthStartDate(periodCode),
    endDate: monthEndDate(periodCode),
  };
}

// 单条费用记录的账期归属号：优先 settleMonth，其次 createdAt
function resolvePeriodCode(record) {
  return periodCodeFromDate(record?.settleMonth || record?.createdAt || new Date());
}

// 取账期，不存在则自动创建 open 账期
async function getOrCreatePeriod(periodCode, opts = {}) {
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const [period] = await AccountingPeriod.findOrCreate({
    where: { periodCode },
    defaults: { periodCode, ...buildPeriodDefaults(periodCode) },
    ...txOpt,
  });
  return period;
}

// 查找最早的开放账期（>= 给定月份）
async function findCurrentOpenPeriodCode(fallbackDate = new Date(), opts = {}) {
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const curCode = periodCodeFromDate(fallbackDate);
  const curPeriod = await AccountingPeriod.findOne({ where: { periodCode: curCode }, ...txOpt });
  if (!curPeriod || curPeriod.status === 'open') return curCode;

  const nextOpen = await AccountingPeriod.findOne({
    where: { status: 'open', periodCode: { [Op.gte]: curCode } },
    order: [['periodCode', 'ASC']],
    ...txOpt,
  });
  if (nextOpen) return nextOpen.periodCode;

  let probe = nextMonthCode(curCode);
  for (let i = 0; i < 24; i += 1) {
    const p = await AccountingPeriod.findOne({ where: { periodCode: probe }, ...txOpt });
    if (!p || p.status === 'open') return probe;
    probe = nextMonthCode(probe);
  }
  return curCode;
}

// 推导新建费用的默认 settleMonth（YYYY-MM-01）：
//  1. 显式传入 settleMonth → 直接规范为当月首日
//  2. 未传入 → 优先订单开船日 ATD，其次 ETD；若对应账期未封账则使用
//  3. 无船期或船期月已封账 → 顺延到当前开放账期
async function resolveDefaultSettleMonth(
  { order, requestedSettleMonth, now = new Date() } = {},
  opts = {}
) {
  if (requestedSettleMonth) {
    return monthStartDate(periodCodeFromDate(requestedSettleMonth));
  }
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const shipDate = order && (order.atd || order.etd);
  if (shipDate) {
    const shipCode = periodCodeFromDate(shipDate);
    if (isValidPeriodCode(shipCode)) {
      const shipPeriod = await AccountingPeriod.findOne({
        where: { periodCode: shipCode },
        ...txOpt,
      });
      if (!shipPeriod || shipPeriod.status === 'open') {
        return monthStartDate(shipCode);
      }
    }
  }
  const openCode = await findCurrentOpenPeriodCode(now, opts);
  return monthStartDate(openCode);
}

// 该账期下的所有费用记录（settleMonth 命中优先，为空则按 createdAt）
async function recordsOfPeriod(periodCode, extraWhere = {}, opts = {}) {
  const { start, end, startStr, nextStartStr } = periodRange(periodCode);
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const andClauses = [
    {
      [Op.or]: [
        { settleMonth: { [Op.gte]: startStr, [Op.lt]: nextStartStr } },
        { settleMonth: null, createdAt: { [Op.gte]: start, [Op.lt]: end } },
      ],
    },
  ];
  if (extraWhere && Object.keys(extraWhere).length) {
    if (extraWhere[Op.and]) {
      const arr = Array.isArray(extraWhere[Op.and]) ? extraWhere[Op.and] : [extraWhere[Op.and]];
      andClauses.push(...arr);
    } else {
      andClauses.push(extraWhere);
    }
  }
  return FinanceRecord.findAll({ where: { [Op.and]: andClauses }, ...txOpt });
}

// 汇总应收/应付/已收/已付/余额/毛利（优先使用本币 localAmount，同时产出分币种明细）
function summarize(rows) {
  let receivable = 0,
    payable = 0,
    received = 0,
    paid = 0,
    missingLocalCount = 0;
  const byCurrency = new Map();

  for (const r of rows || []) {
    if (r.status === 'waived') continue;
    const origAmt = Number(r.amount) || 0;
    const origPaid = Number(r.paidAmount) || 0;
    const cur = String(r.currency || 'CNY').toUpperCase();
    const hasLocal = r.localAmount != null && r.localAmount !== '';
    if (!hasLocal && cur !== 'CNY' && r.localAmount === null) {
      missingLocalCount += 1;
    }
    const amt = hasLocal ? Number(r.localAmount) : origAmt;
    // 已收本币按记录锁定的汇率推算，避免金额变更后比例失真
    const rate = Number(r.exchangeRate) || (origAmt !== 0 ? amt / origAmt : 1);
    const paidAmt = hasLocal ? round2(origPaid * rate) : origPaid;

    const bucket = byCurrency.get(cur) || {
      currency: cur,
      receivable: 0,
      payable: 0,
      received: 0,
      paid: 0,
      balance: 0,
      profit: 0,
    };

    if (r.direction === 'receivable') {
      receivable += amt;
      received += paidAmt;
      bucket.receivable += origAmt;
      bucket.received += origPaid;
    } else {
      payable += amt;
      paid += paidAmt;
      bucket.payable += origAmt;
      bucket.paid += origPaid;
    }
    byCurrency.set(cur, bucket);
  }

  const currencyList = [...byCurrency.values()].map((b) => ({
    currency: b.currency,
    receivable: round2(b.receivable),
    payable: round2(b.payable),
    received: round2(b.received),
    paid: round2(b.paid),
    balance: round2(b.receivable - b.received),
    profit: round2(b.receivable - b.payable),
  }));

  const rRec = round2(receivable);
  const rPay = round2(payable);
  const rRecd = round2(received);
  const rPaid = round2(paid);

  return {
    receivable: rRec,
    payable: rPay,
    received: rRecd,
    paid: rPaid,
    balance: round2(rRec - rRecd),
    profit: round2(rRec - rPay),
    byCurrency: currencyList,
    currencySnapshot: currencyList,
    missingLocalCount,
    recordCount: (rows || []).length,
  };
}

// 计算账期实际收付现金流（从活跃 PaymentRecord 按 paidAt 统计）
async function computePeriodCashFlow(periodCode, opts = {}) {
  const { startStr, nextStartStr } = periodRange(periodCode);
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  let cashReceived = 0;
  let cashPaid = 0;
  if (PaymentRecord && typeof PaymentRecord.findAll === 'function') {
    const payments = await PaymentRecord.findAll({
      where: {
        paidAt: { [Op.gte]: startStr, [Op.lt]: nextStartStr },
        [Op.or]: [{ status: 'active' }, { status: null }],
      },
      attributes: ['direction', 'amount', 'appliedAmount', 'currency'],
      ...txOpt,
    }).catch(() => []);
    for (const p of payments) {
      const amt = Number(p.appliedAmount ?? p.amount ?? 0);
      if (p.direction === 'received') cashReceived += amt;
      else if (p.direction === 'paid') cashPaid += amt;
    }
  }
  return {
    cashReceived: Number(cashReceived.toFixed(2)),
    cashPaid: Number(cashPaid.toFixed(2)),
  };
}

// 计算某账期的完整汇总（权责发生制 + 现金流双口径）
async function computePeriodSummary(periodCode, opts = {}) {
  const rows = await recordsOfPeriod(periodCode, {}, opts);
  const summary = summarize(rows);
  const cash = await computePeriodCashFlow(periodCode, opts);
  return { ...summary, ...cash };
}

// 判断账期是否冻结（closed 和 locked 均禁止普通业务写入）
function isPeriodFrozen(period) {
  return Boolean(period && (period.status === 'closed' || period.status === 'locked'));
}

function periodFrozenError(code, status) {
  const label = status === 'locked' ? '已锁帐封存' : '已结账（扎帐复核中）';
  const action =
    status === 'locked'
      ? '请提交费用更改单落入开放账期，或由管理员反解锁后再操作'
      : '请先反结账回到开放状态，或提交费用更改单后再操作';
  const err = new Error(`账期 ${code} ${label}，${action}`);
  err.status = 400;
  err.periodCode = code;
  err.periodStatus = status;
  return err;
}

// 断言指定账期码处于开放状态
async function assertPeriodOpen(periodCode, opts = {}) {
  if (!periodCode) return;
  const code = String(periodCode).slice(0, 7);
  if (!isValidPeriodCode(code)) return;
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const period = await AccountingPeriod.findOne({ where: { periodCode: code }, ...txOpt });
  if (isPeriodFrozen(period)) {
    throw periodFrozenError(code, period.status);
  }
}

// 依据费用记录归属账期，校验是否冻结（closed/locked）
async function assertRecordEditable(record, opts = {}) {
  if (!record) return;
  const code = resolvePeriodCode(record);
  await assertPeriodOpen(code, opts);
}

// 批量校验多条费用记录（按账期去重减少查库）
async function assertRecordsEditable(records, opts = {}) {
  const seenCodes = new Set();
  for (const r of records || []) {
    if (!r) continue;
    const code = resolvePeriodCode(r);
    if (seenCodes.has(code)) continue;
    seenCodes.add(code);
    await assertPeriodOpen(code, opts);
  }
}

// 依据将要写入的月份（新增/编辑结算月份、收付日期、开票日期）校验
async function assertBodyEditable(body, opts = {}) {
  const target =
    body?.settleMonth || body?.paidAt || body?.receivedDate || body?.issuedAt || new Date();
  const code = periodCodeFromDate(target);
  await assertPeriodOpen(code, opts);
}

// 收付/开票日期专用锁账校验（权责与收付分离：按实际收付/开票日期校验账期开放状态）
async function assertPaymentDateEditable(dateValue, opts = {}) {
  const code = periodCodeFromDate(dateValue || new Date());
  await assertPeriodOpen(code, opts);
}

// 依据订单关联的费用记录校验（仅用于需要整单校验的旧入口，支持透传 { transaction }）
async function assertOrderEditable(orderId, opts = {}) {
  if (!orderId) return;
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const records = opts?.transaction
    ? await FinanceRecord.findAll({ where: { orderId: Number(orderId) }, ...txOpt })
    : await findRecordsByOrderId(orderId);
  await assertRecordsEditable(records, opts);
}

// 结账前分级体检：硬拦截（blockers）+ 软预警（warnings）
async function inspectPeriodHealth(periodCode, opts = {}) {
  const { start, end, startStr, nextStartStr } = periodRange(periodCode);
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const blockers = [];
  const warnings = [];

  // 硬拦截 1：上一账期若已存在，必须先 locked
  const prevCode = prevMonthCode(periodCode);
  const prevPeriod = await AccountingPeriod.findOne({ where: { periodCode: prevCode }, ...txOpt });
  if (prevPeriod && prevPeriod.status !== 'locked') {
    blockers.push({
      code: 'PREV_PERIOD_NOT_LOCKED',
      message: `上一账期 ${prevCode} 尚未锁帐（当前状态：${prevPeriod.status}），请先锁帐上月`,
    });
  }

  // 硬拦截 2：本账期存在待审批的费用更改单
  if (FeeChangeOrder && typeof FeeChangeOrder.count === 'function') {
    const pendingChangeOrders = await FeeChangeOrder.count({
      where: {
        targetPeriodCode: periodCode,
        status: { [Op.in]: ['pending', 'manager_pending'] },
      },
      ...txOpt,
    }).catch(() => 0);
    if (pendingChangeOrders > 0) {
      blockers.push({
        code: 'PENDING_CHANGE_ORDERS',
        count: pendingChangeOrders,
        message: `存在 ${pendingChangeOrders} 张目标账期为 ${periodCode} 的待审批费用更改单`,
      });
    }
  }

  // 读取本账期费用
  const rows = await recordsOfPeriod(periodCode, {}, opts);
  const missingLocalRows = rows.filter((r) => r.status !== 'waived' && r.localAmount == null);
  if (missingLocalRows.length > 0) {
    blockers.push({
      code: 'MISSING_LOCAL_AMOUNT',
      count: missingLocalRows.length,
      message: `本账期存在 ${missingLocalRows.length} 条费用缺少汇率/折算本币金额`,
    });
  }

  // 软预警 1：未锁费草稿费用
  const unlockedFees = rows.filter((r) => r.status !== 'waived' && r.feeStatus !== 'locked');
  if (unlockedFees.length > 0) {
    warnings.push({
      code: 'UNLOCKED_FEES',
      count: unlockedFees.length,
      message: `存在 ${unlockedFees.length} 条未锁费（草稿/待确认）的费用记录`,
    });
  }

  // 软预警 2：未结清 AR/AP
  const unsettledAr = rows.filter(
    (r) =>
      r.direction === 'receivable' &&
      r.status !== 'waived' &&
      Math.abs((Number(r.amount) || 0) - (Number(r.paidAmount) || 0)) > 0.001
  ).length;
  const unsettledAp = rows.filter(
    (r) =>
      r.direction === 'payable' &&
      r.status !== 'waived' &&
      Math.abs((Number(r.amount) || 0) - (Number(r.paidAmount) || 0)) > 0.001
  ).length;
  if (unsettledAr > 0 || unsettledAp > 0) {
    warnings.push({
      code: 'UNSETTLED_AR_AP',
      arCount: unsettledAr,
      apCount: unsettledAp,
      message: `尚有未结清应收 ${unsettledAr} 笔、未结清应付 ${unsettledAp} 笔（结账后仍可在下月开放期核销）`,
    });
  }

  // 软预警 3：本账期内草稿发票
  if (Invoice && typeof Invoice.count === 'function') {
    const draftInvoices = await Invoice.count({
      where: {
        status: 'draft',
        createdAt: { [Op.gte]: start, [Op.lt]: end },
      },
      ...txOpt,
    }).catch(() => 0);
    if (draftInvoices > 0) {
      warnings.push({
        code: 'DRAFT_INVOICES',
        count: draftInvoices,
        message: `存在 ${draftInvoices} 张本账期创建的草稿发票尚未开具或作废`,
      });
    }
  }

  // 软预警 4：本账期内未全额分配水单
  if (PaymentReceipt && typeof PaymentReceipt.findAll === 'function') {
    const receipts = await PaymentReceipt.findAll({
      where: { receivedDate: { [Op.gte]: startStr, [Op.lt]: nextStartStr } },
      attributes: ['totalAmount', 'allocatedAmount'],
      ...txOpt,
    }).catch(() => []);
    const unalloc = receipts.filter(
      (rc) => Number(rc.totalAmount || 0) - Number(rc.allocatedAmount || 0) > 0.001
    ).length;
    if (unalloc > 0) {
      warnings.push({
        code: 'UNALLOCATED_RECEIPTS',
        count: unalloc,
        message: `存在 ${unalloc} 笔本账期收款水单尚未全额分配核销`,
      });
    }
  }

  const summary = summarize(rows);
  const cash = await computePeriodCashFlow(periodCode, opts);

  return {
    periodCode,
    canClose: blockers.length === 0,
    blockers,
    warnings,
    summary: { ...summary, ...cash },
  };
}

// 校验是否允许反解锁（必须先反年结，再按月倒序解锁）
async function assertCanUnlockPeriod(periodCode, opts = {}) {
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const year = Number(periodCode.slice(0, 4));
  if (FiscalYear && typeof FiscalYear.findOne === 'function') {
    const fy = await FiscalYear.findOne({ where: { year }, ...txOpt }).catch(() => null);
    if (fy && (fy.status === 'closed' || fy.status === 'locked')) {
      const err = new Error(`${year} 年度已结账封账，请先执行「反年结」后再按月倒序解锁`);
      err.status = 400;
      throw err;
    }
  }
  const nextCode = nextMonthCode(periodCode);
  const nextPeriod = await AccountingPeriod.findOne({ where: { periodCode: nextCode }, ...txOpt });
  if (nextPeriod && (nextPeriod.status === 'closed' || nextPeriod.status === 'locked')) {
    const err = new Error(
      `下一账期 ${nextCode} 仍处于「${nextPeriod.status}」状态，必须先解锁后续月份（倒序解锁）`
    );
    err.status = 400;
    throw err;
  }
}

module.exports = {
  periodCodeFromDate,
  periodRange,
  resolvePeriodCode,
  getOrCreatePeriod,
  buildPeriodDefaults,
  findCurrentOpenPeriodCode,
  resolveDefaultSettleMonth,
  recordsOfPeriod,
  summarize,
  computePeriodCashFlow,
  computePeriodSummary,
  isPeriodFrozen,
  assertPeriodOpen,
  assertRecordEditable,
  assertRecordsEditable,
  assertBodyEditable,
  assertPaymentDateEditable,
  assertOrderEditable,
  inspectPeriodHealth,
  assertCanUnlockPeriod,
};
