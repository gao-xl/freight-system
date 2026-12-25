'use strict';

const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// 5 条定时巡检类自动化任务实现（全部默认 0 Token 本地确定性执行）
const { Op } = require('sequelize');
const {
  sequelize,
  Order,
  Customer,
  FinanceRecord,
  ExchangeRate,
  AlertDispatchLog,
  AiTask,
} = require('../../services/dataAccess');
const {
  collectFclCutoffAlerts,
  aggregateFinanceDigest,
} = require('../../services/fclAlertScheduler');
const { renderLocalCommTemplate } = require('../ai/localEngines');
const { generateOpsComm } = require('../ai/aiOrchestrator');
const { dispatchAutomationAlert } = require('./automationNotifier');

function todayStr(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function claimDedup(dedupKey, category, targetId, summary, dryRun) {
  if (dryRun) return true;
  try {
    const [, created] = await AlertDispatchLog.findOrCreate({
      where: { dedupKey },
      defaults: {
        dedupKey,
        category,
        targetId: targetId != null ? String(targetId) : null,
        channel: 'automation',
        payloadSummary: String(summary || '').slice(0, 250),
        sentAt: new Date(),
      },
    });
    return created;
  } catch {
    return false;
  }
}

// 纯函数：检查月末是否处于预警窗口并找出下月缺失的固定汇率
function computeMissingNextMonthRates(
  existingRates = [],
  now = new Date(),
  {
    leadDays = 3,
    currencies = ['USD', 'EUR', 'HKD'],
    baseCurrency = 'CNY',
    forceCheck = false,
  } = {}
) {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-based
  const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
  const daysLeft = lastDayOfMonth - now.getDate();

  const nextMonthDate = new Date(year, month + 1, 1);
  const nextMonthStart = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, '0')}-01`;

  if (!forceCheck && daysLeft > leadDays) {
    return { inWindow: false, daysLeft, nextMonthStart, missing: [] };
  }

  const base = String(baseCurrency || 'CNY').toUpperCase();
  const present = new Set();
  for (const r of existingRates) {
    const d = String(r.rateDate || '').slice(0, 10);
    if (d !== nextMonthStart) continue;
    const b = String(r.baseCurrency || '').toUpperCase();
    const t = String(r.targetCurrency || '').toUpperCase();
    if (t === base) present.add(b);
    if (b === base) present.add(t);
  }
  const missing = currencies
    .map((c) => String(c || '').toUpperCase())
    .filter((c) => c && c !== base && !present.has(c));

  return { inWindow: true, daysLeft, nextMonthStart, missing };
}

// 1) 四截与免箱期定时分级推送（带 0 Token 双语催单话术）
async function runCutoffAlertPush(cfg = {}, { dryRun = false } = {}) {
  const windowHours = Number(cfg.windowHours) || 48;
  const urgentHours = Number(cfg.urgentHours) || 12;
  const from = new Date(Date.now() - 72 * 3600 * 1000);
  const until = new Date(Date.now() + windowHours * 3600 * 1000);
  const orders = await Order.findAll({
    where: {
      status: { [Op.in]: ['draft', 'confirmed', 'in_progress'] },
      [Op.or]: [
        { siCutoff: { [Op.between]: [from, until] } },
        { vgmCutoff: { [Op.between]: [from, until] } },
        { customsCutoff: { [Op.between]: [from, until] } },
        { portCutoff: { [Op.between]: [from, until] } },
        { cutoffTime: { [Op.between]: [from, until] } },
        { freeTimeExpireAt: { [Op.between]: [from, until] } },
      ],
    },
    include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'], required: false }],
    limit: 200,
  });

  const allAlerts = collectFclCutoffAlerts(orders, new Date(), { windowHours, urgentHours });
  const fresh = [];
  for (const a of allAlerts) {
    const ok = await claimDedup(
      a.dedupKey,
      'auto_cutoff',
      a.orderId,
      `${a.orderNo} ${a.label}`,
      dryRun
    );
    if (ok) fresh.push(a);
  }
  if (!fresh.length) {
    return { status: 'skipped', affectedCount: 0, summary: '无新增四截/免箱期预警' };
  }

  const lines = fresh.slice(0, 15).map((a) => {
    const tag =
      a.severity === 'overdue' ? '【已逾期】' : a.severity === 'urgent' ? '【紧急】' : '【关注】';
    return `${tag} ${a.orderNo}${a.customerName ? ` (${a.customerName})` : ''} · ${a.label} · ${a.hoursLeft <= 0 ? `逾期 ${Math.abs(a.hoursLeft)}h` : `剩 ${a.hoursLeft}h`}`;
  });
  if (cfg.includeBilingualDraft !== false && fresh[0]) {
    const top = fresh[0];
    const kind =
      top.field === 'freeTimeExpireAt'
        ? 'free_time'
        : top.field === 'vgmCutoff'
          ? 'vgm_cutoff'
          : 'si_cutoff';
    const tpl = renderLocalCommTemplate({
      kind,
      ctx: {
        orderNo: top.orderNo,
        blNo: top.mblNo || top.orderNo,
        deadline: top.dueAt.slice(0, 16).replace('T', ' '),
      },
    });
    lines.push('---', `参考催单主题：${tpl.subjectZh}`);
  }
  const dispatch = await dispatchAutomationAlert({
    title: `四截与免箱期定时提醒（${fresh.length} 项）`,
    lines,
    category: 'auto_cutoff',
    dryRun,
  });
  return {
    status: 'success',
    affectedCount: fresh.length,
    summary: `${dryRun ? '[试跑] ' : ''}发现 ${fresh.length} 项截单/免箱预警`,
    details: {
      preview: dispatch.preview,
      dispatched: dispatch.dispatched,
      errors: dispatch.errors,
    },
  };
}

// 2) 逾期应收定时巡检与催款提醒
async function runOverdueArPush(cfg = {}, { dryRun = false } = {}) {
  const today = todayStr();
  const claimed = await claimDedup(
    `auto:overdue_ar:${today}`,
    'auto_overdue_ar',
    today,
    '逾期应收巡检',
    dryRun
  );
  if (!claimed) return { status: 'skipped', affectedCount: 0, summary: '今日已推送过逾期应收汇总' };

  const records = await FinanceRecord.findAll({
    where: {
      ...CUSTOMER_RECEIVABLE,
      status: { [Op.in]: ['unpaid', 'partial'] },
      dueDate: { [Op.lt]: today },
      reverseRef: null,
    },
    include: [
      {
        model: Order,
        as: 'order',
        attributes: ['id', 'orderNo', 'mblNo', 'customerId'],
        include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'], required: false }],
      },
    ],
    limit: 500,
  });

  if (!records.length) {
    return { status: 'skipped', affectedCount: 0, summary: '当前无逾期未结清应收' };
  }

  const byCustomer = new Map();
  for (const r of records) {
    const custName = r.order?.customer?.name || `客户#${r.order?.customerId || '未知'}`;
    const open = Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0));
    const ratio = Number(r.amount) > 0 ? Number(r.localAmount ?? r.amount) / Number(r.amount) : 1;
    const openLocal = open * Math.abs(ratio);
    const prev = byCustomer.get(custName) || {
      name: custName,
      count: 0,
      openLocal: 0,
      sampleOrder: r.order,
    };
    prev.count += 1;
    prev.openLocal += openLocal;
    byCustomer.set(custName, prev);
  }

  const top = [...byCustomer.values()]
    .sort((a, b) => b.openLocal - a.openLocal)
    .slice(0, Number(cfg.topCustomers) || 10);

  const lines = top.map(
    (c, i) => `${i + 1}. ${c.name}：${c.count} 笔逾期，本币未收约 ${c.openLocal.toFixed(2)}`
  );
  if (cfg.includeBilingualDraft !== false && top[0]?.sampleOrder) {
    const tpl = renderLocalCommTemplate({
      kind: 'overdue_ar',
      ctx: {
        orderNo: top[0].sampleOrder.orderNo,
        blNo: top[0].sampleOrder.mblNo || top[0].sampleOrder.orderNo,
        amount: top[0].openLocal.toFixed(2),
        currency: 'CNY',
        deadline: today,
      },
    });
    lines.push('---', `催款参考：${tpl.subjectZh}`);
  }

  const dispatch = await dispatchAutomationAlert({
    title: `逾期应收巡检（共 ${records.length} 笔 / ${byCustomer.size} 家客户）`,
    lines,
    category: 'auto_overdue_ar',
    dryRun,
  });
  return {
    status: 'success',
    affectedCount: records.length,
    summary: `${dryRun ? '[试跑] ' : ''}逾期 ${records.length} 笔，涉及 ${byCustomer.size} 家客户`,
    details: {
      topCustomers: top.map(({ name, count, openLocal }) => ({ name, count, openLocal })),
      ...dispatch,
    },
  };
}

// 3) 月末下月固定汇率缺失预警
async function runExchangeRateGuard(cfg = {}, { dryRun = false } = {}) {
  const existingRates = await ExchangeRate.findAll({ raw: true });
  const check = computeMissingNextMonthRates(existingRates, new Date(), {
    leadDays: Number(cfg.leadDays ?? 3),
    currencies: Array.isArray(cfg.currencies) ? cfg.currencies : ['USD', 'EUR', 'HKD'],
    baseCurrency: cfg.baseCurrency || 'CNY',
    forceCheck: Boolean(dryRun),
  });
  if (!check.inWindow) {
    return {
      status: 'skipped',
      affectedCount: 0,
      summary: `距月底还有 ${check.daysLeft} 天，未进入预警窗口`,
    };
  }
  if (!check.missing.length) {
    return {
      status: 'skipped',
      affectedCount: 0,
      summary: `下月（${check.nextMonthStart}）所需汇率已维护齐全`,
    };
  }
  const claimed = await claimDedup(
    `auto:fx_guard:${check.nextMonthStart}:${todayStr()}`,
    'auto_fx_guard',
    check.nextMonthStart,
    check.missing.join(','),
    dryRun
  );
  if (!claimed) return { status: 'skipped', affectedCount: 0, summary: '今日已发送汇率缺失告警' };

  const lines = [
    `目标月份固定汇率生效日：${check.nextMonthStart}`,
    `缺失币种：${check.missing.join('、')} → ${cfg.baseCurrency || 'CNY'}`,
    '请财务尽快在「系统/汇率管理」中补录，以免月初录费被 HTTP 400 阻断。',
  ];
  const dispatch = await dispatchAutomationAlert({
    title: `【财务预警】下月固定汇率缺失（${check.missing.length} 个币种）`,
    lines,
    category: 'auto_fx_guard',
    dryRun,
  });
  return {
    status: 'success',
    affectedCount: check.missing.length,
    summary: `${dryRun ? '[试跑] ' : ''}下月 ${check.nextMonthStart} 缺失汇率：${check.missing.join(', ')}`,
    details: { check, ...dispatch },
  };
}

// 4) 月初客户月结对账与逾期账龄汇总
async function runMonthlyStatementPrep(cfg = {}, { dryRun = false } = {}) {
  const now = new Date();
  const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevEnd = new Date(now.getFullYear(), now.getMonth(), 1);
  const periodLabel = `${prevStart.getFullYear()}-${String(prevStart.getMonth() + 1).padStart(2, '0')}`;

  const claimed = await claimDedup(
    `auto:monthly_stmt:${periodLabel}`,
    'auto_monthly_stmt',
    periodLabel,
    '月结对账清单',
    dryRun
  );
  if (!claimed)
    return { status: 'skipped', affectedCount: 0, summary: `${periodLabel} 月结汇总已推送` };

  const rows = await FinanceRecord.findAll({
    where: {
      ...CUSTOMER_RECEIVABLE,
      reverseRef: null,
      createdAt: { [Op.gte]: prevStart, [Op.lt]: prevEnd },
    },
    include: [
      {
        model: Order,
        as: 'order',
        attributes: ['id', 'customerId'],
        include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'], required: false }],
      },
    ],
    limit: 2000,
  });

  const byCust = new Map();
  for (const r of rows) {
    const name = r.order?.customer?.name || `客户#${r.order?.customerId || '未知'}`;
    const amt = Number(r.localAmount ?? r.amount ?? 0);
    const ratio = Number(r.amount) > 0 ? amt / Number(r.amount) : 1;
    const open = Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0)) * Math.abs(ratio);
    const prev = byCust.get(name) || { name, total: 0, open: 0, count: 0 };
    prev.total += amt;
    prev.open += open;
    prev.count += 1;
    byCust.set(name, prev);
  }
  const ranked = [...byCust.values()]
    .sort((a, b) => b.open - a.open)
    .slice(0, Number(cfg.topCustomers) || 15);
  const lines = ranked.length
    ? ranked.map(
        (c, i) =>
          `${i + 1}. ${c.name}：${c.count} 笔，应收 ${c.total.toFixed(2)}，未收 ${c.open.toFixed(2)}`
      )
    : [`${periodLabel} 无新增应收记录。`];

  const dispatch = await dispatchAutomationAlert({
    title: `月结对账待发清单（${periodLabel} · ${byCust.size} 家客户）`,
    lines,
    category: 'auto_monthly_stmt',
    dryRun,
  });
  return {
    status: 'success',
    affectedCount: byCust.size,
    summary: `${dryRun ? '[试跑] ' : ''}已汇总 ${periodLabel} 共 ${byCust.size} 家客户对账单`,
    details: { periodLabel, count: rows.length, ...dispatch },
  };
}

// 5) 老板/主管自动经营日报
async function runMgmtDailyDigest(cfg = {}, { dryRun = false } = {}) {
  const today = todayStr();
  const dayStart = new Date(today);
  const claimed = await claimDedup(
    `mgmt_digest:${today}`,
    'auto_mgmt_digest',
    today,
    '经营日报',
    dryRun
  );
  if (!claimed) return { status: 'skipped', affectedCount: 0, summary: '今日经营日报已推送' };

  const [newOrders, activeOrders, teuRows, finDigest, aiPending, aiConfirmed] = await Promise.all([
    Order.count({ where: { createdAt: { [Op.gte]: dayStart } } }),
    Order.count({ where: { status: { [Op.in]: ['draft', 'confirmed', 'in_progress'] } } }),
    sequelize.query(
      `SELECT COALESCE(SUM(CASE WHEN c."sizeType"::text LIKE '20%' THEN 1 ELSE 2 END), 0) AS teu
       FROM "OrderContainers" c
       LEFT JOIN "Orders" o ON o.id = c."orderId"
       WHERE o.id IS NULL OR (o.status <> 'cancelled' AND o."deletedAt" IS NULL)`,
      { type: sequelize.QueryTypes.SELECT }
    ),
    aggregateFinanceDigest(today),
    AiTask.count({ where: { status: 'awaiting_confirm' } }).catch(() => 0),
    AiTask.count({ where: { status: 'confirmed' } }).catch(() => 0),
  ]);

  const teu = Number(teuRows?.[0]?.teu || 0);
  const { recv, pay, overdueTotal } = finDigest;
  const profit = recv - pay;
  const lines = [
    `新增订单：${newOrders} 票 ｜ 在途订单：${activeOrders} 票 ｜ 累计箱量：${teu} TEU`,
    `应收总额：${recv.toFixed(2)} ｜ 应付总额：${pay.toFixed(2)} ｜ 毛利：${profit.toFixed(2)}`,
    `逾期未收：${overdueTotal.toFixed(2)}`,
    `AI 协同：待确认草稿 ${aiPending} 条 ｜ 累计已确认入库 ${aiConfirmed} 条`,
  ];

  if (cfg.useAiSummary && !dryRun) {
    try {
      const aiRes = await generateOpsComm({
        kind: 'overdue_ar',
        polish: true,
        ctx: {
          orderNo: `日报-${today}`,
          amount: overdueTotal.toFixed(2),
          currency: 'CNY',
          deadline: today,
        },
      });
      if (aiRes && aiRes.subjectZh) lines.push(`AI 提示：${aiRes.subjectZh}`);
    } catch {
      // AI 不可用时静默降级为纯本地 0 Token 统计
    }
  }

  const dispatch = await dispatchAutomationAlert({
    title: `经营日报（${today}）`,
    lines,
    category: 'auto_mgmt_digest',
    dryRun,
  });
  return {
    status: 'success',
    affectedCount: newOrders,
    summary: `${dryRun ? '[试跑] ' : ''}经营日报已生成（新增 ${newOrders} 票 / 毛利 ${profit.toFixed(2)}）`,
    details: {
      newOrders,
      activeOrders,
      teu,
      recv,
      pay,
      profit,
      overdueTotal,
      aiPending,
      aiConfirmed,
      ...dispatch,
    },
  };
}

module.exports = {
  computeMissingNextMonthRates,
  runCutoffAlertPush,
  runOverdueArPush,
  runExchangeRateGuard,
  runMonthlyStatementPrep,
  runMgmtDailyDigest,
};
