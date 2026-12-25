'use strict';

const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// 五大岗位工作台聚合查询服务（v1.2）
// 单次 HTTP 请求聚合对应岗位首屏 KPI 与明细列表，并自动应用 scopedWhere 与 profitMaskService
const { Op, fn, col, literal } = require('sequelize');
const {
  Order,
  Customer,
  Quotation,
  Booking,
  CustomsDeclaration,
  FinanceRecord,
  ReleaseRecord,
  AccountingPeriod,
  AiTask,
  User,
} = require('../models');
const { scopedWhere } = require('../middleware/dataScope');
const { collectFclCutoffAlerts } = require('./fclAlertScheduler');
const { isModuleEnabled } = require('./uiConfigService');
const { shouldMaskProfit, maskOrderRow, maskFinancialSummary } = require('./profitMaskService');

function summarizeFinanceRows(rows = []) {
  let receivable = 0;
  let received = 0;
  let payable = 0;
  let paid = 0;
  for (const r of rows) {
    const amt = Number(r.localAmount ?? r.amount ?? 0);
    const ratio = Number(r.amount || 0) !== 0 ? Math.abs(amt / Number(r.amount)) : 1;
    const paidLocal = Number(r.paidAmount || 0) * ratio;
    if (r.direction === 'receivable') {
      receivable += amt;
      received += paidLocal;
    } else if (r.direction === 'payable') {
      payable += amt;
      paid += paidLocal;
    }
  }
  const profit = Number((receivable - payable).toFixed(2));
  return {
    receivable: Number(receivable.toFixed(2)),
    received: Number(received.toFixed(2)),
    receivableBalance: Number((receivable - received).toFixed(2)),
    payable: Number(payable.toFixed(2)),
    paid: Number(paid.toFixed(2)),
    payableBalance: Number((payable - paid).toFixed(2)),
    profit,
    marginRate: receivable > 0 ? Number(((profit / receivable) * 100).toFixed(1)) : 0,
    collectionRate: receivable > 0 ? Number(((received / receivable) * 100).toFixed(1)) : 0,
  };
}

async function computeAgingSummary(req) {
  const finWhere = await scopedWhere(req, { ...CUSTOMER_RECEIVABLE });
  const rows = await FinanceRecord.findAll({
    where: finWhere,
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo', 'customerId'] }],
    raw: true,
    nest: true,
  });
  const nowMs = Date.now();
  const buckets = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  const custMap = new Map();
  for (const r of rows) {
    const amt = Number(r.amount || 0);
    const paid = Number(r.paidAmount || 0);
    const bal = Math.max(0, amt - paid);
    if (bal <= 0.009) continue;
    const scale = amt > 0 && r.localAmount != null ? Math.abs(Number(r.localAmount) / amt) : 1;
    const balLocal = bal * scale;
    const dueMs = r.dueDate ? new Date(`${r.dueDate}T00:00:00Z`).getTime() : nowMs;
    const overdueDays = Math.floor((nowMs - dueMs) / 86400000);
    if (overdueDays <= 0) buckets.current += balLocal;
    else if (overdueDays <= 30) buckets.d1_30 += balLocal;
    else if (overdueDays <= 60) buckets.d31_60 += balLocal;
    else if (overdueDays <= 90) buckets.d61_90 += balLocal;
    else buckets.d90p += balLocal;

    const cid = r.order?.customerId;
    if (cid && overdueDays > 0) {
      const prev = custMap.get(cid) || { customerId: cid, overdueAmount: 0, maxDays: 0 };
      prev.overdueAmount += balLocal;
      prev.maxDays = Math.max(prev.maxDays, overdueDays);
      custMap.set(cid, prev);
    }
  }
  const topIds = [...custMap.values()]
    .sort((a, b) => b.overdueAmount - a.overdueAmount)
    .slice(0, 6);
  const custRows = topIds.length
    ? await Customer.findAll({
        where: { id: { [Op.in]: topIds.map((x) => x.customerId) } },
        attributes: ['id', 'name', 'paymentTerms'],
        raw: true,
      })
    : [];
  const nameMap = new Map(custRows.map((c) => [c.id, c]));
  return {
    buckets: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, Number(v.toFixed(2))])),
    overdueCustomers: topIds.map((x) => ({
      ...x,
      overdueAmount: Number(x.overdueAmount.toFixed(2)),
      name: nameMap.get(x.customerId)?.name || `客户 #${x.customerId}`,
      paymentTerms: nameMap.get(x.customerId)?.paymentTerms || '-',
    })),
  };
}

async function getSalesWorkbench(req) {
  const masked = await shouldMaskProfit(req);
  const [quoteWhere, orderWhere, custWhere, finWhere] = await Promise.all([
    scopedWhere(req, {}),
    scopedWhere(req, {}),
    scopedWhere(req, { status: 'active' }),
    scopedWhere(req, {}),
  ]);
  const [quotes, inProgressOrders, customers, finRows] = await Promise.all([
    Quotation.findAll({
      where: quoteWhere,
      include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }],
      order: [['updatedAt', 'DESC']],
      limit: 12,
    }),
    Order.count({ where: { ...orderWhere, status: { [Op.in]: ['confirmed', 'in_progress'] } } }),
    Customer.findAll({
      where: custWhere,
      attributes: ['id', 'name', 'creditLimit', 'paymentTerms', 'creditCurrency'],
      order: [['id', 'DESC']],
      limit: 8,
      raw: true,
    }),
    FinanceRecord.findAll({
      where: finWhere,
      attributes: ['direction', 'amount', 'paidAmount', 'localAmount'],
      raw: true,
    }),
  ]);
  const fin = summarizeFinanceRows(finRows);
  const converted = quotes.filter((q) => q.status === 'converted').length;
  return {
    role: 'sales',
    profitMasked: masked,
    kpis: {
      activeQuotes: quotes.filter((q) => ['draft', 'sent', 'confirmed'].includes(q.status)).length,
      conversionRate: quotes.length ? Number(((converted / quotes.length) * 100).toFixed(1)) : 0,
      inProgressOrders,
      estimatedProfit: masked ? null : fin.profit,
      marginRate: masked ? null : fin.marginRate,
    },
    quotes: quotes.slice(0, 8).map((q) => {
      const obj = q.toJSON();
      if (masked) {
        obj.totalAmount = null;
        obj._profitMasked = true;
      }
      return obj;
    }),
    creditWatch: customers.map((c) => ({
      id: c.id,
      name: c.name,
      paymentTerms: c.paymentTerms || '票结',
      creditLimit: Number(c.creditLimit || 0),
    })),
  };
}

async function getOperatorWorkbench(req) {
  const masked = await shouldMaskProfit(req);
  const [orderWhere, bookingWhere, customsWhere] = await Promise.all([
    scopedWhere(req, { status: { [Op.in]: ['draft', 'confirmed', 'in_progress'] } }),
    scopedWhere(req, { status: { [Op.in]: ['new', 'confirmed'] } }),
    scopedWhere(req, { status: { [Op.in]: ['prepared', 'submitted', 'inspecting'] } }),
  ]);
  const [activeOrders, bookingWait, customsPending, aiTasks] = await Promise.all([
    Order.findAll({
      where: orderWhere,
      include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }],
      order: [['updatedAt', 'DESC']],
      limit: 60,
    }),
    Booking.count({ where: bookingWhere }),
    CustomsDeclaration.count({ where: customsWhere }),
    (await isModuleEnabled('ai_copilot'))
      ? AiTask.findAll({
          where: { status: 'awaiting_confirm' },
          attributes: ['id', 'moduleCode', 'source', 'confidence', 'createdAt', 'orderId'],
          order: [['id', 'DESC']],
          limit: 6,
          raw: true,
        }).catch(() => [])
      : [],
  ]);

  const cutoffAlerts = (await isModuleEnabled('alerts_webhook'))
    ? collectFclCutoffAlerts(activeOrders, new Date(), { windowHours: 48, urgentHours: 12 }).slice(
        0,
        12
      )
    : [];

  return {
    role: 'operator',
    profitMasked: masked,
    kpis: {
      bookingWait,
      cutoffAlertCount: cutoffAlerts.length,
      overdueAlertCount: cutoffAlerts.filter((a) => a.severity === 'overdue').length,
      customsPending,
      activeOrders: activeOrders.length,
    },
    cutoffAlerts,
    pipeline: activeOrders.slice(0, 10).map((o) => (masked ? maskOrderRow(o) : o.toJSON())),
    aiInbox: aiTasks,
  };
}

async function getFinanceWorkbench(req) {
  const masked = await shouldMaskProfit(req);
  const [finWhere, orderWhere] = await Promise.all([scopedWhere(req, {}), scopedWhere(req, {})]);
  const [finRows, pendingReleases, aging, periodRows, aiTasksCount] = await Promise.all([
    FinanceRecord.findAll({
      where: finWhere,
      attributes: ['direction', 'amount', 'paidAmount', 'localAmount'],
      raw: true,
    }),
    ReleaseRecord.findAll({
      where: { approvalStatus: 'pending' },
      include: [
        {
          model: Order,
          as: 'order',
          where: orderWhere,
          attributes: ['id', 'orderNo', 'customerId', 'currency'],
        },
      ],
      order: [['id', 'DESC']],
      limit: 10,
    }).catch(() => []),
    computeAgingSummary(req),
    AccountingPeriod.findAll({ order: [['periodCode', 'DESC']], limit: 3, raw: true }).catch(
      () => []
    ),
    AiTask.count({
      where: { status: 'awaiting_confirm', moduleCode: 'finance_receipt_extract' },
    }).catch(() => 0),
  ]);
  const summaryRaw = summarizeFinanceRows(finRows);
  return {
    role: 'finance',
    profitMasked: masked,
    kpis: masked ? maskFinancialSummary(summaryRaw) : summaryRaw,
    pendingReceipts: aiTasksCount,
    aging: masked
      ? {
          buckets: { current: null, d1_30: null, d31_60: null, d61_90: null, d90p: null },
          overdueCustomers: [],
          _profitMasked: true,
        }
      : aging,
    pendingReleases: pendingReleases.map((r) => {
      const obj = r.toJSON();
      if (masked) {
        obj.receivableBalance = null;
        obj._profitMasked = true;
      }
      return obj;
    }),
    periods: periodRows,
  };
}

async function getManagerWorkbench(req) {
  const masked = await shouldMaskProfit(req);
  const orderWhere = await scopedWhere(req, {});
  const finWhere = await scopedWhere(req, {});
  const [orderTotal, orderInProgress, finRows, pendingReleases, ordersForRoute, users] =
    await Promise.all([
      Order.count({ where: orderWhere }),
      Order.count({ where: { ...orderWhere, status: { [Op.in]: ['confirmed', 'in_progress'] } } }),
      FinanceRecord.findAll({
        where: finWhere,
        attributes: ['orderId', 'direction', 'amount', 'paidAmount', 'localAmount'],
        raw: true,
      }),
      ReleaseRecord.findAll({
        where: { approvalStatus: 'pending' },
        order: [['id', 'DESC']],
        limit: 12,
        raw: true,
      }).catch(() => []),
      Order.findAll({
        where: orderWhere,
        attributes: ['id', 'orderNo', 'originPort', 'destPort', 'status', 'ownerId'],
        raw: true,
      }),
      User.findAll({
        where: { status: 'active' },
        attributes: ['id', 'name', 'username', 'role'],
        raw: true,
      }),
    ]);

  const summaryRaw = summarizeFinanceRows(finRows);
  const orderMap = new Map(ordersForRoute.map((o) => [o.id, o]));
  const routeAgg = new Map();
  for (const f of finRows) {
    const ord = orderMap.get(f.orderId);
    const routeKey = ord ? `${ord.originPort || '-'} → ${ord.destPort || '-'}` : '未指定航线';
    const cur = routeAgg.get(routeKey) || { route: routeKey, orderIds: new Set(), rev: 0, pay: 0 };
    if (f.orderId) cur.orderIds.add(f.orderId);
    const amt = Number(f.localAmount ?? f.amount ?? 0);
    if (f.direction === 'receivable') cur.rev += amt;
    else cur.pay += amt;
    routeAgg.set(routeKey, cur);
  }
  const routeProfits = [...routeAgg.values()]
    .map((x) => {
      const profit = Number((x.rev - x.pay).toFixed(2));
      return {
        route: x.route,
        orderCount: x.orderIds.size,
        profit: masked ? null : profit,
        marginRate: masked ? null : x.rev > 0 ? Number(((profit / x.rev) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.orderCount - a.orderCount)
    .slice(0, 6);

  const loadMap = new Map();
  for (const o of ordersForRoute) {
    if (!o.ownerId || !['draft', 'confirmed', 'in_progress'].includes(o.status)) continue;
    loadMap.set(o.ownerId, (loadMap.get(o.ownerId) || 0) + 1);
  }

  return {
    role: 'manager',
    profitMasked: masked,
    kpis: {
      orderTotal,
      orderInProgress,
      pendingApprovalCount: pendingReleases.length,
      ...(masked ? maskFinancialSummary(summaryRaw) : summaryRaw),
    },
    pendingReleases: pendingReleases.map((r) => ({
      ...r,
      orderNo: orderMap.get(r.orderId)?.orderNo || `#${r.orderId}`,
      receivableBalance: masked ? null : r.receivableBalance,
    })),
    routeProfits,
    teamWorkload: users
      .map((u) => ({
        id: u.id,
        name: u.name || u.username,
        role: u.role,
        activeOrders: loadMap.get(u.id) || 0,
      }))
      .sort((a, b) => b.activeOrders - a.activeOrders)
      .slice(0, 8),
  };
}

async function getWorkbenchData(req, roleCode) {
  if (roleCode === 'sales') return getSalesWorkbench(req);
  if (roleCode === 'operator') return getOperatorWorkbench(req);
  if (roleCode === 'finance') return getFinanceWorkbench(req);
  return getManagerWorkbench(req);
}

// 避免 lint 报未使用
void fn;
void col;
void literal;

module.exports = {
  getWorkbenchData,
  summarizeFinanceRows,
};
