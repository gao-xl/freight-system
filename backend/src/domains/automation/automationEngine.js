'use strict';

// 业务自动化调度引擎：动态管理 node-cron 定时任务 + eventBus 事件监听 + 执行日志落库
const cron = require('node-cron');
const { AutomationRule, AutomationRunLog } = require('../../services/dataAccess');
const events = require('../../services/eventBus');
const { withAdvisoryLock } = require('../../services/distributedLock');
const { logger } = require('../../utils/logger');
const { AUTOMATION_RULE_MAP } = require('./automationConstants');
const {
  runCutoffAlertPush,
  runOverdueArPush,
  runExchangeRateGuard,
  runMonthlyStatementPrep,
  runMgmtDailyDigest,
} = require('./scheduledJobs');
const {
  handleOrderCreatedOrConverted,
  handleBookingOrCustomsChanged,
  handleReceiptAllocated,
  handleReleasePending,
} = require('./eventHandlers');

const SCHEDULED_RUNNERS = {
  cutoff_alert_push: runCutoffAlertPush,
  overdue_ar_push: runOverdueArPush,
  exchange_rate_guard: runExchangeRateGuard,
  monthly_statement_prep: runMonthlyStatementPrep,
  mgmt_daily_digest: runMgmtDailyDigest,
};

let cronTasks = [];
let eventUnsubscribers = [];
let started = false;

async function recordRun({
  ruleCode,
  triggerType,
  status,
  affectedCount = 0,
  summary = '',
  details = null,
  durationMs = 0,
  userId = null,
  skipUpdateRule = false,
}) {
  try {
    await AutomationRunLog.create({
      ruleCode,
      triggerType,
      status,
      affectedCount: Number(affectedCount) || 0,
      summary: String(summary || '').slice(0, 2000),
      detailsJson: details,
      durationMs: Math.max(0, Number(durationMs) || 0),
      triggeredBy: userId || null,
    });
    if (!skipUpdateRule) {
      await AutomationRule.update(
        {
          lastRunAt: new Date(),
          lastStatus: status,
          lastSummary: String(summary || '').slice(0, 500),
        },
        { where: { ruleCode } }
      );
    }
  } catch (e) {
    logger.warn(`[AUTOMATION] 记录执行日志失败 (${ruleCode})`, { message: e.message });
  }
}

// 统一执行入口（定时 / 手动试跑 / 事件触发共用）
async function executeRule(
  ruleCode,
  { triggerType = 'manual', dryRun = false, userId = null, eventName = null, payload = null } = {}
) {
  const meta = AUTOMATION_RULE_MAP[ruleCode];
  if (!meta) {
    const err = new Error(`未知自动化规则：${ruleCode}`);
    err.status = 404;
    throw err;
  }
  const dbRule = await AutomationRule.findOne({ where: { ruleCode }, raw: true });
  const cfg = { ...(meta.defaultConfig || {}), ...(dbRule?.configJson || {}) };

  // 事件触发必须确认开关启用
  if (triggerType === 'event' && (!dbRule || !dbRule.enabled)) {
    return { status: 'skipped', affectedCount: 0, summary: '规则未启用' };
  }

  const startedAt = Date.now();
  try {
    let result;
    if (SCHEDULED_RUNNERS[ruleCode]) {
      result = await SCHEDULED_RUNNERS[ruleCode](cfg, { dryRun });
    } else if (ruleCode === 'event_order_fee_template') {
      result = await handleOrderCreatedOrConverted(payload || {}, cfg);
    } else if (ruleCode === 'event_booking_customs_advance') {
      result = await handleBookingOrCustomsChanged(
        eventName || 'booking.updated',
        payload || {},
        cfg
      );
    } else if (ruleCode === 'event_receipt_settled_release') {
      result = await handleReceiptAllocated(payload || {}, cfg);
    } else if (ruleCode === 'event_release_pending_notify') {
      result = await handleReleasePending(payload || {}, cfg);
    } else {
      result = { status: 'skipped', affectedCount: 0, summary: '未找到处理器' };
    }

    const durationMs = Date.now() - startedAt;
    await recordRun({
      ruleCode,
      triggerType,
      status: result.status || 'success',
      affectedCount: result.affectedCount || 0,
      summary: result.summary || '',
      details: result.details || null,
      durationMs,
      userId,
      skipUpdateRule: dryRun,
    });
    return { ...result, durationMs, dryRun };
  } catch (e) {
    const durationMs = Date.now() - startedAt;
    await recordRun({
      ruleCode,
      triggerType,
      status: 'failed',
      affectedCount: 0,
      summary: e.message || '执行异常',
      details: { error: e.message },
      durationMs,
      userId,
      skipUpdateRule: dryRun,
    });
    if (triggerType === 'manual') throw e;
    logger.warn(`[AUTOMATION] 规则 ${ruleCode} 执行失败`, { message: e.message });
    return { status: 'failed', affectedCount: 0, summary: e.message };
  }
}

function clearCronTasks() {
  for (const t of cronTasks) {
    try {
      t.stop();
    } catch {
      /* ignore */
    }
  }
  cronTasks = [];
}

async function reloadSchedules() {
  clearCronTasks();
  if (process.env.AUTOMATION_AUTO === 'off') return 0;
  try {
    const rules = await AutomationRule.findAll({
      where: { category: 'scheduled', enabled: true },
      raw: true,
    });
    let registered = 0;
    for (const r of rules) {
      if (!SCHEDULED_RUNNERS[r.ruleCode]) continue;
      const expr = String(r.cronExpr || AUTOMATION_RULE_MAP[r.ruleCode]?.defaultCron || '').trim();
      if (!expr || !cron.validate(expr)) {
        logger.warn(`[AUTOMATION] 跳过非法 Cron 表达式: ${r.ruleCode} (${expr})`);
        continue;
      }
      const task = cron.schedule(expr, () => {
        withAdvisoryLock(`automation_cron:${r.ruleCode}`, () =>
          executeRule(r.ruleCode, { triggerType: 'cron' })
        ).catch(() => {});
      });
      cronTasks.push(task);
      registered += 1;
    }
    logger.info(`[AUTOMATION] 已加载 ${registered} 条定时自动化规则`);
    return registered;
  } catch (e) {
    logger.warn('[AUTOMATION] 加载定时规则跳过（表可能尚未迁移）', { message: e.message });
    return 0;
  }
}

function bindEventListeners() {
  if (eventUnsubscribers.length) return;
  const bindings = [
    ['order.created', 'event_order_fee_template'],
    ['quotation.converted', 'event_order_fee_template'],
    ['booking.created', 'event_booking_customs_advance'],
    ['booking.updated', 'event_booking_customs_advance'],
    ['customs.created', 'event_booking_customs_advance'],
    ['customs.updated', 'event_booking_customs_advance'],
    ['finance.receipt_allocated', 'event_receipt_settled_release'],
    ['release.pending_approval', 'event_release_pending_notify'],
  ];
  for (const [evName, ruleCode] of bindings) {
    const handler = async (envelope) => {
      const payload = envelope && envelope.payload ? envelope.payload : envelope;
      await executeRule(ruleCode, { triggerType: 'event', eventName: evName, payload });
    };
    const off = events.on(evName, (env) => {
      handler(env).catch((e) =>
        logger.warn(`[AUTOMATION] 事件 ${evName} 处理异常`, { message: e.message })
      );
    });
    eventUnsubscribers.push(off);
  }
}

function startAutomationEngine() {
  if (started) return;
  started = true;
  if (process.env.AUTOMATION_AUTO === 'off') {
    logger.info('[AUTOMATION] 已通过 AUTOMATION_AUTO=off 关闭自动化引擎');
    return;
  }
  bindEventListeners();
  reloadSchedules().catch(() => {});
}

function stopAutomationEngine() {
  clearCronTasks();
  for (const off of eventUnsubscribers) {
    try {
      off();
    } catch {
      /* ignore */
    }
  }
  eventUnsubscribers = [];
  started = false;
  logger.info('[AUTOMATION] 自动化引擎已停止');
}

module.exports = {
  executeRule,
  reloadSchedules,
  startAutomationEngine,
  stopAutomationEngine,
};
