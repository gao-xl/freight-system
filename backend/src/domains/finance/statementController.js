const {
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  Invoice,
  AccountingPeriod,
  PaymentRecord,
  CompanyProfile,
  CompanyAccount,
  InvoiceTitle,
  User,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, asyncHandler, genCode } = require('../../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne } = require('../../middleware/dataScope');
const { exportBuffer } = require('../../services/exportService');
const { sequelize } = require('../../services/dataAccess');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../../services/currencyService');
const currencySvc = require('../../services/currencyService');
const finance = require('./financeService');
const {
  buildDigitalTaxExcel,
  validateInvoice,
  countRemarkChars,
  getTaxInfo,
  TAX_CODE_MAP,
  TRANSPORT_MODE_MAP,
} = require('../../services/digitalTaxInvoiceService');
const {
  periodCodeFromDate,
  getOrCreatePeriod,
  buildPeriodDefaults,
  recordsOfPeriod,
  summarize,
  computePeriodSummary,
  assertRecordEditable,
  assertRecordsEditable,
  assertBodyEditable,
  assertOrderEditable,
} = require('../../services/periodGuard');
const reconciliation = require('./reconciliationService');
const { nextNumber } = require('../../services/numberingService');
const events = require('../../services/eventBus');
const auditService = require('../../core/auditService'); // A1/A2 加固：财务合规操作审计留痕

// 账期列表（按年过滤，最近月份在前）
const periods = asyncHandler(async (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const rows = await AccountingPeriod.findAll({ where: { year }, order: [['month', 'DESC']] });
  ok(res, rows);
});

// 自动补齐缺失账期（幂等）：依据现有费用记录归属月份
const ensurePeriods = asyncHandler(async (req, res) => {
  const rows = await FinanceRecord.findAll({ attributes: ['settleMonth', 'createdAt'] });
  const codes = new Set();
  for (const r of rows) codes.add(periodCodeFromDate(r.settleMonth || r.createdAt));
  let created = 0;
  for (const code of codes) {
    const [, isNew] = await AccountingPeriod.findOrCreate({
      where: { periodCode: code },
      defaults: { periodCode: code, ...buildPeriodDefaults(code) },
    });
    if (isNew) created++;
  }
  ok(res, { created, total: codes.size }, `账期已补齐，新建 ${created} 个`);
});

// 结账 / 扎帐：计算汇总快照并置为 closed
const closePeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  const note = (req.body || {}).note || null;
  const period = await getOrCreatePeriod(code);
  if (period.status === 'locked') return fail(res, `账期 ${code} 已锁帐，请先解锁`, 1, 400);
  const summary = await computePeriodSummary(code);
  await period.update({
    ...summary,
    status: 'closed',
    closedBy: req.user?.id || null,
    closedAt: new Date(),
    closeNote: note,
  });
  // A1 审计：结账为财务合规关键操作，须留痕（失败不抛错，不阻断主流程）
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'close_period',
    targetId: code,
    summary: `账期 ${code} 已结账（扎帐）`,
  });
  ok(res, period, '结账（扎帐）完成');
});

// 锁帐：彻底封存
const lockPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  const note = (req.body || {}).note || null;
  const period = await getOrCreatePeriod(code);
  if (period.status === 'locked') return fail(res, `账期 ${code} 已锁帐`, 1, 400);
  await period.update({
    status: 'locked',
    lockedBy: req.user?.id || null,
    lockedAt: new Date(),
    lockNote: note,
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'lock_period',
    targetId: code,
    summary: `账期 ${code} 已锁帐`,
  });
  ok(res, period, '已锁帐');
});

// 反结账 / 解锁：回到未结账状态，原因必填
const unlockPeriod = asyncHandler(async (req, res) => {
  const { code } = req.params;
  const reason = ((req.body || {}).reason || '').toString().trim();
  if (!reason) return fail(res, '解锁必须填写原因', 1, 400);
  const period = await getOrCreatePeriod(code);
  if (period.status !== 'locked') return fail(res, '仅已锁帐账期可解锁', 1, 400);
  await period.update({
    status: 'open',
    unlockedBy: req.user?.id || null,
    unlockedAt: new Date(),
    unlockReason: reason,
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'unlock_period',
    targetId: code,
    summary: `账期 ${code} 已解锁（${reason}）`,
  });
  ok(res, period, '已解锁，账期回到未结账状态');
});

// 结账汇总 / 结账单
const periodStatement = asyncHandler(async (req, res) => {
  const { code } = req.params;
  const period = await getOrCreatePeriod(code);
  // B2 数据隔离修复：结账单只统计当前用户可见范围内的费用，防止跨组泄露他人财务数据
  const scopeWhere = await scopedWhere(req, {});
  const items = await recordsOfPeriod(code, scopeWhere);
  const summary = summarize(items);
  ok(res, { period, summary, items: items.map((r) => r.toJSON()) });
});

module.exports = {
  periods,
  ensurePeriods,
  closePeriod,
  lockPeriod,
  unlockPeriod,
  periodStatement,
};
