'use strict';

const { Op } = require('sequelize');
const {
  sequelize,
  FinanceRecord,
  AccountingPeriod,
  FiscalYear,
} = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { scopedWhere } = require('../../middleware/dataScope');
const {
  periodCodeFromDate,
  getOrCreatePeriod,
  buildPeriodDefaults,
  recordsOfPeriod,
  summarize,
  computePeriodSummary,
  inspectPeriodHealth,
  assertCanUnlockPeriod,
} = require('../../services/periodGuard');
const fiscalYearService = require('./fiscalYearService');
const auditService = require('../../core/auditService');
const { isValidPeriodCode, prevMonthCode, pad2 } = require('../../utils/dateUtils');
const {
  shouldMaskProfit,
  maskFinancialSummary,
  maskFinanceRecords,
} = require('../../services/profitMaskService');

function maskPeriodRow(p) {
  const obj = typeof p.toJSON === 'function' ? p.toJSON() : { ...p };
  obj.receivable = null;
  obj.received = null;
  obj.profit = null;
  obj.cashReceived = null;
  obj.receivableTotal = null;
  obj.profitTotal = null;
  obj.currencySnapshot = null;
  obj._profitMasked = true;
  return obj;
}

// 账期列表（支持 year 过滤；传 all=1 返回全量供前端跨年判断锁账）
const periods = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.all !== '1') {
    where.year = parseInt(req.query.year) || new Date().getFullYear();
  }
  const rows = await AccountingPeriod.findAll({
    where,
    order: [
      ['year', 'DESC'],
      ['month', 'DESC'],
    ],
  });
  if (await shouldMaskProfit(req)) {
    return ok(res, rows.map(maskPeriodRow));
  }
  ok(res, rows);
});

// 自动补齐缺失账期（幂等）：依据现有费用记录归属月份 + 当前月
const ensurePeriods = asyncHandler(async (req, res) => {
  const rows = await FinanceRecord.findAll({ attributes: ['settleMonth', 'createdAt'] });
  const codes = new Set([periodCodeFromDate(new Date())]);
  for (const r of rows) codes.add(periodCodeFromDate(r.settleMonth || r.createdAt));
  let created = 0;
  for (const code of codes) {
    if (!isValidPeriodCode(code)) continue;
    const [, isNew] = await AccountingPeriod.findOrCreate({
      where: { periodCode: code },
      defaults: { periodCode: code, ...buildPeriodDefaults(code) },
    });
    if (isNew) created++;
  }
  ok(res, { created, total: codes.size }, `账期已补齐，新建 ${created} 个`);
});

// 显式开启新账期：POST /finance/periods/:code/open
const openPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const targetYear = Number(code.slice(0, 4));
  const fy = FiscalYear ? await FiscalYear.findOne({ where: { year: targetYear } }) : null;
  if (fy && ['closed', 'locked'].includes(fy.status)) {
    return fail(res, `${targetYear} 年度已年结封账，禁止新开该年度账期，请先反年结`, 1, 409);
  }
  const [period, isNew] = await AccountingPeriod.findOrCreate({
    where: { periodCode: code },
    defaults: {
      periodCode: code,
      ...buildPeriodDefaults(code),
      status: 'open',
      openedBy: req.user?.id || null,
      openedAt: new Date(),
    },
  });
  if (!isNew && period.status !== 'open') {
    return fail(
      res,
      `账期 ${code} 已处于「${period.status}」状态，如需重开请使用反结账或解锁`,
      1,
      400
    );
  }
  if (isNew) {
    await auditService.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'open_period',
      targetId: code,
      summary: `开启新账期 ${code}`,
    });
  }
  ok(res, period, isNew ? `已开启账期 ${code}` : `账期 ${code} 已处于开放状态`);
});

// 结账前分级体检：GET /finance/periods/:code/check
const checkPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const report = await inspectPeriodHealth(code);
  if (await shouldMaskProfit(req)) {
    report.summary = maskFinancialSummary(report.summary);
    report._profitMasked = true;
  }
  ok(res, report);
});

// 结账 / 扎帐：硬体检 + 计算本币/分币种/现金流快照 + 置为 closed（冻结普通写操作）
const closePeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const note = (req.body || {}).note || null;

  const updated = await sequelize.transaction(async (t) => {
    const period = await getOrCreatePeriod(code, { transaction: t });
    const locked = await AccountingPeriod.findByPk(period.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (locked.status === 'locked') {
      throw Object.assign(new Error(`账期 ${code} 已锁帐，请先解锁`), { status: 400 });
    }
    const health = await inspectPeriodHealth(code, { transaction: t });
    if (!health.canClose) {
      const msg = health.blockers.map((b) => b.message).join('；');
      const err = new Error(`结账前体检未通过：${msg}`);
      err.status = 400;
      err.blockers = health.blockers;
      throw err;
    }
    const s = health.summary;
    await locked.update(
      {
        receivable: s.receivable,
        payable: s.payable,
        received: s.received,
        paid: s.paid,
        balance: s.balance,
        profit: s.profit,
        currencySnapshot: s.currencySnapshot,
        cashReceived: s.cashReceived,
        cashPaid: s.cashPaid,
        status: 'closed',
        closedBy: req.user?.id || null,
        closedAt: new Date(),
        closeNote: note,
        version: Number(locked.version || 0) + 1,
      },
      { transaction: t }
    );
    return locked;
  });

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'close_period',
    targetId: code,
    summary: `账期 ${code} 已结账（扎帐）`,
  });
  ok(res, updated, '结账（扎帐）完成');
});

// 锁帐：彻底封存（支持 open -> locked 自动补算快照，以及 closed -> locked 直接封存）
const lockPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const note = (req.body || {}).note || null;

  const updated = await sequelize.transaction(async (t) => {
    const period = await getOrCreatePeriod(code, { transaction: t });
    const locked = await AccountingPeriod.findByPk(period.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (locked.status === 'locked') {
      throw Object.assign(new Error(`账期 ${code} 已锁帐`), { status: 400 });
    }
    const prevCode = prevMonthCode(code);
    const prev = await AccountingPeriod.findOne({
      where: { periodCode: prevCode },
      transaction: t,
    });
    if (prev && prev.status !== 'locked') {
      throw Object.assign(new Error(`上一账期 ${prevCode} 尚未锁帐，请按月份顺序锁帐`), {
        status: 400,
      });
    }
    if (!prev) {
      const earlierOpen = await AccountingPeriod.findOne({
        where: { periodCode: { [Op.lt]: code }, status: { [Op.ne]: 'locked' } },
        order: [['periodCode', 'ASC']],
        transaction: t,
      });
      if (earlierOpen) {
        throw Object.assign(
          new Error(`存在更早的未锁账期间（${earlierOpen.periodCode}），请按月份顺序锁账`),
          { status: 400 }
        );
      }
    }
    const patch = {
      status: 'locked',
      lockedBy: req.user?.id || null,
      lockedAt: new Date(),
      lockNote: note,
      version: Number(locked.version || 0) + 1,
    };
    if (locked.status === 'open') {
      const health = await inspectPeriodHealth(code, { transaction: t });
      if (!health.canClose) {
        const err = new Error(
          `锁帐前体检未通过：${health.blockers.map((b) => b.message).join('；')}`
        );
        err.status = 400;
        throw err;
      }
      const s = health.summary;
      Object.assign(patch, {
        receivable: s.receivable,
        payable: s.payable,
        received: s.received,
        paid: s.paid,
        balance: s.balance,
        profit: s.profit,
        currencySnapshot: s.currencySnapshot,
        cashReceived: s.cashReceived,
        cashPaid: s.cashPaid,
        closedBy: req.user?.id || null,
        closedAt: new Date(),
        closeNote: note,
      });
    }
    await locked.update(patch, { transaction: t });
    return locked;
  });

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'lock_period',
    targetId: code,
    summary: `账期 ${code} 已锁帐`,
  });
  ok(res, updated, '已锁帐');
});

// 反结账（closed → open）：复核中快速退回
const reopenPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const reason = ((req.body || {}).reason || '').toString().trim();
  if (!reason) return fail(res, '反结账必须填写原因', 1, 400);

  const updated = await sequelize.transaction(async (t) => {
    const period = await AccountingPeriod.findOne({
      where: { periodCode: code },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!period || period.status !== 'closed') {
      throw Object.assign(
        new Error('仅「已结账(closed)」状态可反结账；已锁帐账期请使用高权限解锁'),
        {
          status: 400,
        }
      );
    }
    await assertCanUnlockPeriod(code, { transaction: t });
    await period.update(
      {
        status: 'open',
        unlockedBy: req.user?.id || null,
        unlockedAt: new Date(),
        unlockReason: reason,
        reopenCount: Number(period.reopenCount || 0) + 1,
        version: Number(period.version || 0) + 1,
      },
      { transaction: t }
    );
    return period;
  });

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'reopen_period',
    targetId: code,
    summary: `账期 ${code} 反结账回到开放状态（${reason}）`,
  });
  ok(res, updated, '已反结账，账期回到开放状态');
});

// 反锁账 / 解锁（locked → open）：须先反年结 + 倒序解锁 + 二次认证 + 必填原因
const unlockPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const reason = ((req.body || {}).reason || '').toString().trim();
  if (!reason) return fail(res, '解锁必须填写原因', 1, 400);

  const updated = await sequelize.transaction(async (t) => {
    const period = await AccountingPeriod.findOne({
      where: { periodCode: code },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!period || period.status !== 'locked') {
      throw Object.assign(new Error('仅已锁帐账期可解锁'), { status: 400 });
    }
    await assertCanUnlockPeriod(code, { transaction: t });
    await period.update(
      {
        status: 'open',
        unlockedBy: req.user?.id || null,
        unlockedAt: new Date(),
        unlockReason: reason,
        reopenCount: Number(period.reopenCount || 0) + 1,
        version: Number(period.version || 0) + 1,
      },
      { transaction: t }
    );
    return period;
  });

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'unlock_period',
    targetId: code,
    summary: `账期 ${code} 已解锁（${reason}）`,
  });
  ok(res, updated, '已解锁，账期回到未结账状态');
});

// 结账汇总 / 结账单（本币 + 分币种 + 现金流双口径）
const periodStatement = asyncHandler(async (req, res) => {
  const { code } = req.params;
  if (!isValidPeriodCode(code)) return fail(res, '账期格式应为 YYYY-MM', 1, 400);
  const period = await getOrCreatePeriod(code);
  const scopeWhere = await scopedWhere(req, {});
  const items = await recordsOfPeriod(code, scopeWhere);
  const summary = summarize(items);
  if (await shouldMaskProfit(req)) {
    return ok(res, {
      period: maskPeriodRow(period),
      summary: maskFinancialSummary(summary),
      items: maskFinanceRecords(items),
      _profitMasked: true,
    });
  }
  ok(res, { period, summary, items: items.map((r) => r.toJSON()) });
});

// ===== 年度管理 =====
const listFiscalYears = asyncHandler(async (req, res) => {
  const list = await fiscalYearService.listFiscalYears();
  if (await shouldMaskProfit(req)) {
    return ok(
      res,
      list.map((fy) => ({
        ...fy,
        summarySnapshot: null,
        openingArApSnapshot: null,
        closingArApSnapshot: null,
        _profitMasked: true,
      }))
    );
  }
  ok(res, list);
});

const openFiscalYear = asyncHandler(async (req, res) => {
  const year = parseInt(req.params.year);
  const result = await fiscalYearService.openNewFiscalYear(year, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'open_fiscal_year',
    targetId: String(year),
    summary: `开启 ${year} 新会计年度（初始化 ${year}-01，复制汇率 ${result.copiedRates} 条，初始化按年号段 ${result.createdSegments} 个）`,
  });
  ok(res, result, `已开启 ${year} 新会计年度`);
});

const closeFiscalYear = asyncHandler(async (req, res) => {
  const year = parseInt(req.params.year);
  const result = await fiscalYearService.closeFiscalYear(year, req.body || {}, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'close_fiscal_year',
    targetId: String(year),
    summary: `正式年度结账封账 ${year}`,
  });
  ok(res, result, `${year} 年度结账封账完成`);
});

const reopenFiscalYear = asyncHandler(async (req, res) => {
  const year = parseInt(req.params.year);
  const result = await fiscalYearService.reopenFiscalYear(year, req.body || {}, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'reopen_fiscal_year',
    targetId: String(year),
    summary: `反年结 ${year}（${(req.body || {}).reason || ''}）`,
  });
  ok(res, result, `已反年结 ${year} 年度`);
});

// 避免未使用提示
void Op;
void computePeriodSummary;
void pad2;

module.exports = {
  periods,
  ensurePeriods,
  openPeriod,
  checkPeriod,
  closePeriod,
  lockPeriod,
  reopenPeriod,
  unlockPeriod,
  periodStatement,
  listFiscalYears,
  openFiscalYear,
  closeFiscalYear,
  reopenFiscalYear,
};
