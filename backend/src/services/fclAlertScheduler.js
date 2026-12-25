'use strict';

/**
 * FCL 整柜截关 / VGM / 截单 / 免箱期预警与管理日报调度器
 * - 支持纯函数 `collectFclCutoffAlerts(orders, now, opts)` 便于单元测试
 * - 去重幂等通过 AlertDispatchLog.dedupKey 保证重启后不重复催办
 * - 经由 imManager 统一推送至企业微信/钉钉/飞书/微信服务号（以及可选群机器人 Webhook）
 */
const { Op } = require('sequelize');
const { sequelize, Order, AlertDispatchLog, CompanyProfile } = require('../models');
const { logger } = require('../utils/logger');
const { toLocalDateString } = require('../utils/dateUtils');
const { withAdvisoryLock } = require('./distributedLock');

const CUTOFF_FIELDS = [
  { key: 'siCutoff', label: '截单(SI)' },
  { key: 'vgmCutoff', label: '截VGM' },
  { key: 'customsCutoff', label: '截报关' },
  { key: 'portCutoff', label: '截港(CY)' },
  { key: 'cutoffTime', label: '截关时间' },
  { key: 'freeTimeExpireAt', label: '免箱期到期' },
];

const ACTIVE_STATUSES = ['draft', 'confirmed', 'in_progress'];

function collectFclCutoffAlerts(
  orders = [],
  now = new Date(),
  { windowHours = 48, urgentHours = 12 } = {}
) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const alerts = [];

  for (const order of orders) {
    if (!order || ['completed', 'cancelled'].includes(order.status)) continue;
    for (const field of CUTOFF_FIELDS) {
      const raw = order[field.key];
      if (!raw) continue;
      const targetMs = new Date(raw).getTime();
      if (!Number.isFinite(targetMs)) continue;
      const hoursLeft = (targetMs - nowMs) / (3600 * 1000);
      if (hoursLeft > windowHours) continue;
      // 已逾期超过 72 小时的陈旧单据跳过高频催办，避免刷屏
      if (hoursLeft < -72) continue;

      let severity = 'warn';
      if (hoursLeft <= 0) severity = 'overdue';
      else if (hoursLeft <= urgentHours) severity = 'urgent';

      alerts.push({
        orderId: order.id,
        orderNo: order.orderNo || `#${order.id}`,
        mblNo: order.mblNo || null,
        customerName: order.customer?.name || null,
        field: field.key,
        label: field.label,
        dueAt: new Date(targetMs).toISOString(),
        hoursLeft: Number(hoursLeft.toFixed(1)),
        severity,
        ownerId: order.ownerId || order.salesId || null,
        dedupKey: `fcl:${order.id}:${field.key}:${severity}:${toLocalDateString(new Date(targetMs))}`,
      });
    }
  }

  const rank = { overdue: 0, urgent: 1, warn: 2 };
  return alerts.sort(
    (a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9) || a.hoursLeft - b.hoursLeft
  );
}

async function loadAlertSettings() {
  try {
    const profile = await CompanyProfile.findOne();
    const cfg = (profile && profile.alertConfig) || {};
    return {
      windowHours: Number(cfg.cutoffWindowHours) || 48,
      urgentHours: Number(cfg.urgentHours) || 12,
      dailyDigestHour: Number.isInteger(Number(cfg.dailyDigestHour))
        ? Number(cfg.dailyDigestHour)
        : 9,
      reportDigestHour: Number.isInteger(Number(cfg.reportDigestHour))
        ? Number(cfg.reportDigestHour)
        : 18,
    };
  } catch {
    return { windowHours: 48, urgentHours: 12, dailyDigestHour: 9, reportDigestHour: 18 };
  }
}

async function queryActiveCutoffOrders(windowHours = 48) {
  const from = new Date(Date.now() - 72 * 3600 * 1000);
  const until = new Date(Date.now() + windowHours * 3600 * 1000);
  return Order.findAll({
    where: {
      status: { [Op.in]: ACTIVE_STATUSES },
      [Op.or]: [
        { siCutoff: { [Op.between]: [from, until] } },
        { vgmCutoff: { [Op.between]: [from, until] } },
        { customsCutoff: { [Op.between]: [from, until] } },
        { portCutoff: { [Op.between]: [from, until] } },
        { cutoffTime: { [Op.between]: [from, until] } },
        { freeTimeExpireAt: { [Op.between]: [from, until] } },
      ],
    },
    attributes: [
      'id',
      'orderNo',
      'mblNo',
      'status',
      'ownerId',
      'salesId',
      'siCutoff',
      'vgmCutoff',
      'customsCutoff',
      'portCutoff',
      'cutoffTime',
      'freeTimeExpireAt',
    ],
    limit: 200,
  });
}

async function tryClaimDedup(dedupKey, category, targetId, summary) {
  try {
    const [, created] = await AlertDispatchLog.findOrCreate({
      where: { dedupKey },
      defaults: {
        dedupKey,
        category,
        targetId: targetId ? String(targetId) : null,
        channel: 'im',
        payloadSummary: String(summary || '').slice(0, 250),
        sentAt: new Date(),
      },
    });
    return created;
  } catch {
    return false;
  }
}

async function dispatchTextToIm(title, lines, category = 'fcl_daily') {
  try {
    const imManager = require('../integrations/im/imManager');
    await imManager.broadcastMarkdownAlert({ title, lines, category });
  } catch (e) {
    logger.warn(`[FCL-ALERT] 协同平台推送跳过: ${e.message}`);
  }
}

async function runUrgentCheck() {
  const { isModuleEnabled } = require('./uiConfigService');
  if (!(await isModuleEnabled('alerts_webhook')))
    return { count: 0, alerts: [], skipped: 'module_disabled' };
  const settings = await loadAlertSettings();
  const orders = await queryActiveCutoffOrders(settings.windowHours);
  const alerts = collectFclCutoffAlerts(orders, new Date(), settings).filter(
    (a) => a.severity === 'overdue' || a.severity === 'urgent'
  );
  const fresh = [];
  for (const a of alerts) {
    const claimed = await tryClaimDedup(
      a.dedupKey,
      'fcl_urgent',
      a.orderId,
      `${a.orderNo} ${a.label} ${a.hoursLeft}h`
    );
    if (claimed) fresh.push(a);
  }
  if (!fresh.length) return { count: 0, alerts: [] };

  const lines = fresh.slice(0, 15).map((a) => {
    const tag = a.severity === 'overdue' ? '【已逾期】' : '【临近截止】';
    return `${tag} ${a.orderNo} · ${a.label} · ${a.hoursLeft <= 0 ? `逾期 ${Math.abs(a.hoursLeft)}h` : `剩余 ${a.hoursLeft}h`}`;
  });
  await dispatchTextToIm(`FCL 紧急截关预警（${fresh.length} 项）`, lines, 'fcl_urgent');
  return { count: fresh.length, alerts: fresh };
}

async function runDailyDigest() {
  const { isModuleEnabled } = require('./uiConfigService');
  if (!(await isModuleEnabled('alerts_webhook')))
    return { skipped: true, count: 0, reason: 'module_disabled' };
  const today = toLocalDateString(new Date());
  const claimed = await tryClaimDedup(`fcl_daily:${today}`, 'fcl_daily', today, '每日截关汇总');
  if (!claimed) return { skipped: true, count: 0 };

  const settings = await loadAlertSettings();
  const orders = await queryActiveCutoffOrders(settings.windowHours);
  const alerts = collectFclCutoffAlerts(orders, new Date(), settings);
  if (!alerts.length) return { skipped: false, count: 0 };

  const lines = alerts
    .slice(0, 20)
    .map(
      (a) =>
        `• ${a.orderNo} | ${a.label} | ${a.hoursLeft <= 0 ? `已逾期 ${Math.abs(a.hoursLeft)}h` : `剩 ${a.hoursLeft}h`}`
    );
  await dispatchTextToIm(`每日 FCL 截关/免箱期汇总（${alerts.length} 项）`, lines, 'fcl_daily');
  return { skipped: false, count: alerts.length };
}

// 单条 SQL 聚合全公司应收/应付/未收/逾期未收（过滤冲销/豁免/返佣/已取消订单，避免 limit:5000 静默截断）
async function aggregateFinanceDigest(today = toLocalDateString(new Date())) {
  const [row] = await sequelize.query(
    `SELECT
       COALESCE(SUM(CASE WHEN f.direction = 'receivable' THEN COALESCE(f."localAmount", f.amount, 0) ELSE 0 END), 0) AS recv,
       COALESCE(SUM(CASE WHEN f.direction = 'payable' THEN COALESCE(f."localAmount", f.amount, 0) ELSE 0 END), 0) AS pay,
       COALESCE(SUM(
         CASE WHEN f.direction = 'receivable'
           THEN GREATEST(0, COALESCE(f.amount, 0) - COALESCE(f."paidAmount", 0)) *
                CASE WHEN COALESCE(f.amount, 0) <> 0 THEN ABS(COALESCE(f."localAmount", f.amount, 0) / f.amount) ELSE 1 END
           ELSE 0 END
       ), 0) AS "unpaidRecv",
       COALESCE(SUM(
         CASE WHEN f.direction = 'receivable'
               AND f."dueDate" IS NOT NULL
               AND f."dueDate" < :today
               AND f.status IN ('unpaid', 'partial')
           THEN GREATEST(0, COALESCE(f.amount, 0) - COALESCE(f."paidAmount", 0)) *
                CASE WHEN COALESCE(f.amount, 0) <> 0 THEN ABS(COALESCE(f."localAmount", f.amount, 0) / f.amount) ELSE 1 END
           ELSE 0 END
       ), 0) AS "overdueTotal"
     FROM "FinanceRecords" f
     LEFT JOIN "Orders" o ON o.id = f."orderId"
     WHERE f."reverseRef" IS NULL
       AND f."reversedAt" IS NULL
       AND f.status <> 'waived'
       AND f.category <> 'commission'
       AND (o.id IS NULL OR (o.status <> 'cancelled' AND o."deletedAt" IS NULL))`,
    {
      replacements: { today },
      type: sequelize.QueryTypes.SELECT,
    }
  );
  return {
    recv: Number(row?.recv || 0),
    pay: Number(row?.pay || 0),
    unpaidRecv: Number(row?.unpaidRecv || 0),
    overdueTotal: Number(row?.overdueTotal || 0),
  };
}

async function runManagementReportDigest() {
  const today = toLocalDateString(new Date());
  const claimed = await tryClaimDedup(
    `mgmt_digest:${today}`,
    'mgmt_report',
    today,
    '管理层经营快报'
  );
  if (!claimed) return { skipped: true };

  const { recv, pay, unpaidRecv } = await aggregateFinanceDigest(today);
  const profit = recv - pay;
  const marginRate = recv > 0 ? ((profit / recv) * 100).toFixed(1) : '0.0';
  const lines = [
    `应收总额：${recv.toFixed(2)}`,
    `应付总额：${pay.toFixed(2)}`,
    `毛利汇总：${profit.toFixed(2)}（毛利率 ${marginRate}%）`,
    `未收余额：${unpaidRecv.toFixed(2)}`,
  ];
  await dispatchTextToIm(`经营日报快报（${today}）`, lines, 'mgmt_report');
  return { skipped: false, profit, marginRate };
}

let timer = null;
let lastDailyDay = '';
let lastReportDay = '';

function startFclAlertScheduler() {
  if (timer) return;
  if (process.env.FCL_ALERT_AUTO === 'off') {
    logger.info('[FCL-ALERT] 已通过 FCL_ALERT_AUTO=off 关闭自动预警调度');
    return;
  }
  timer = setInterval(
    async () => {
      try {
        await withAdvisoryLock('fcl_alert_tick', async () => {
          await runUrgentCheck();
          const now = new Date();
          const dayKey = toLocalDateString(now);
          const hour = now.getHours();
          const settings = await loadAlertSettings();
          if (hour === settings.dailyDigestHour && lastDailyDay !== dayKey) {
            lastDailyDay = dayKey;
            await runDailyDigest();
          }
          if (hour === settings.reportDigestHour && lastReportDay !== dayKey) {
            lastReportDay = dayKey;
            await runManagementReportDigest();
          }
        });
      } catch (e) {
        logger.warn('[FCL-ALERT] 定时扫描异常', { message: e.message });
      }
    },
    15 * 60 * 1000
  );
  if (typeof timer.unref === 'function') timer.unref();
  logger.info('[FCL-ALERT] 截关预警与经营快报调度器已启动（15 分钟周期）');
}

function stopFclAlertScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  CUTOFF_FIELDS,
  collectFclCutoffAlerts,
  aggregateFinanceDigest,
  runUrgentCheck,
  runDailyDigest,
  runManagementReportDigest,
  startFclAlertScheduler,
  stopFclAlertScheduler,
};
