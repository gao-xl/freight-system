const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const {
  Order,
  Customer,
  Supplier,
  Booking,
  CustomsDeclaration,
  FinanceRecord,
  User,
  Quotation,
} = require('../services/dataAccess');
const { ok, asyncHandler } = require('../utils/response');
const { Op, fn, col, literal } = require('sequelize');
const { scopedWhere } = require('../middleware/dataScope');
const {
  shouldMaskProfit,
  maskFinancialSummary,
  maskOrderList,
} = require('../services/profitMaskService');

// 纯函数：构造 metrics / aging 所需的 SQL 聚合表达式，便于单元测试与跨模块复用
function computeMetricsSqlParts() {
  const localAmtExpr = 'COALESCE("localAmount", "amount")';
  const localPaidExpr =
    'CASE WHEN "localAmount" IS NOT NULL AND "amount" <> 0 THEN ROUND(("paidAmount" * ABS("localAmount" / "amount"))::numeric, 2) ELSE "paidAmount" END';
  return {
    localAmtExpr,
    localPaidExpr,
    receivableAmt: `COALESCE(SUM(CASE WHEN "direction" = 'receivable' THEN ${localAmtExpr} ELSE 0 END), 0)`,
    receivablePaid: `COALESCE(SUM(CASE WHEN "direction" = 'receivable' THEN ${localPaidExpr} ELSE 0 END), 0)`,
    payableAmt: `COALESCE(SUM(CASE WHEN "direction" = 'payable' THEN ${localAmtExpr} ELSE 0 END), 0)`,
    payablePaid: `COALESCE(SUM(CASE WHEN "direction" = 'payable' THEN ${localPaidExpr} ELSE 0 END), 0)`,
  };
}

// 看板统计数据（B2 数据隔离：所有业务统计均限制在当前用户可见范围，admin=all 不受限；全 SQL 聚合）
const dashboard = asyncHandler(async (req, res) => {
  const [
    orderTotal,
    orderInProgress,
    orderCompleted,
    customerTotal,
    supplierTotal,
    bookingWait,
    customsPending,
    finAggRows,
    userTotal,
    quotationTotal,
    bookingTotal,
    customsTotal,
  ] = await Promise.all([
    Order.count({ where: await scopedWhere(req, {}) }),
    Order.count({
      where: await scopedWhere(req, { status: { [Op.in]: ['confirmed', 'in_progress'] } }),
    }),
    Order.count({ where: await scopedWhere(req, { status: 'completed' }) }),
    Customer.count({ where: await scopedWhere(req, { status: 'active' }) }),
    Supplier.count({ where: await scopedWhere(req, { status: 'active' }) }),
    Booking.count({
      where: await scopedWhere(req, { status: { [Op.in]: ['new', 'confirmed'] } }),
    }),
    CustomsDeclaration.count({
      where: await scopedWhere(req, {
        status: { [Op.in]: ['prepared', 'submitted', 'inspecting'] },
      }),
    }),
    FinanceRecord.findAll({
      where: await scopedWhere(req, {}),
      attributes: [
        'direction',
        [fn('COALESCE', literal('SUM("amount" - "paidAmount")'), 0), 'balance'],
      ],
      group: ['direction'],
      raw: true,
    }),
    User.count({ where: { status: 'active' } }),
    // Onboarding Checklist 进度派生：报价/订舱/报关总数（向后兼容，原有字段不变）
    Quotation.count({ where: await scopedWhere(req, {}) }),
    Booking.count({ where: await scopedWhere(req, {}) }),
    CustomsDeclaration.count({ where: await scopedWhere(req, {}) }),
  ]);
  const recvRow = finAggRows.find((r) => r.direction === 'receivable');
  const payRow = finAggRows.find((r) => r.direction === 'payable');
  const recv = Number((recvRow && recvRow.balance) || 0);
  const pay = Number((payRow && payRow.balance) || 0);
  const masked = await shouldMaskProfit(req);
  ok(res, {
    orderTotal,
    orderInProgress,
    orderCompleted,
    customerTotal,
    supplierTotal,
    userTotal,
    bookingWait,
    customsPending,
    receivableBalance: masked ? null : Number(recv.toFixed(2)),
    payableBalance: Number(pay.toFixed(2)),
    _profitMasked: masked || undefined,
    // Onboarding Checklist 数据源
    quotationTotal,
    bookingTotal,
    customsTotal,
  });
});

// 订单状态分布（可按 ?type=import|export 过滤）
const orderStatusDist = asyncHandler(async (req, res) => {
  const baseWhere = req.query.type ? { type: req.query.type } : {};
  const where = await scopedWhere(req, baseWhere);
  const rows = await Order.findAll({
    attributes: ['status', [fn('COUNT', col('id')), 'count']],
    where,
    group: ['status'],
    raw: true,
  });
  ok(
    res,
    rows.map((r) => ({ name: r.status, value: r.count }))
  );
});

// 运输模式分布（可按 ?type=import|export 过滤）
const modeDist = asyncHandler(async (req, res) => {
  const baseWhere = req.query.type ? { type: req.query.type } : {};
  const where = await scopedWhere(req, baseWhere);
  const rows = await Order.findAll({
    attributes: ['mode', [fn('COUNT', col('id')), 'count']],
    where,
    group: ['mode'],
    raw: true,
  });
  ok(
    res,
    rows.map((r) => ({ name: r.mode, value: r.count }))
  );
});

// 最近订单
const recentOrders = asyncHandler(async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 8, 1), 200);
  const where = await scopedWhere(req, {});
  const rows = await Order.findAll({
    where,
    include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }],
    order: [['updatedAt', 'DESC']],
    limit,
  });
  ok(res, (await shouldMaskProfit(req)) ? maskOrderList(rows) : rows);
});

// B1 经营指标：回款率、毛利率、应收/应付、利润（多币种准确：localAmount 优先；下推 SQL 聚合）
const metrics = asyncHandler(async (req, res) => {
  const where = await scopedWhere(req, {});
  const parts = computeMetricsSqlParts();
  const [row] = await FinanceRecord.findAll({
    where,
    attributes: [
      [literal(parts.receivableAmt), 'receivable'],
      [literal(parts.receivablePaid), 'received'],
      [literal(parts.payableAmt), 'payable'],
      [literal(parts.payablePaid), 'paid'],
    ],
    raw: true,
  });
  const receivable = Number((row && row.receivable) || 0);
  const received = Number((row && row.received) || 0);
  const payable = Number((row && row.payable) || 0);
  const paid = Number((row && row.paid) || 0);
  const profit = Number((receivable - payable).toFixed(2));
  const summaryPayload = {
    receivable,
    received,
    receivableBalance: Number((receivable - received).toFixed(2)),
    payable,
    paid,
    payableBalance: Number((payable - paid).toFixed(2)),
    profit,
    collectionRate: receivable ? Number(((received / receivable) * 100).toFixed(2)) : 0,
    marginRate: receivable ? Number(((profit / receivable) * 100).toFixed(2)) : 0,
  };
  ok(res, (await shouldMaskProfit(req)) ? maskFinancialSummary(summaryPayload) : summaryPayload);
});

// B1 应收账龄分级（按到期日 vs 今日，下推 SQL CASE 聚合）
const aging = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return ok(res, {
      unbilled: { amount: null, count: 0 },
      bands: [],
      settled: { amount: null, count: 0 },
      totalUnpaid: null,
      _profitMasked: true,
    });
  }
  const where = await scopedWhere(req, { ...CUSTOMER_RECEIVABLE });
  const bal = '("amount" - "paidAmount")';
  const isSettled = `("status" = 'paid' OR ${bal} <= 0)`;
  const daysOver = '(CURRENT_DATE - "dueDate"::date)';
  const [row] = await FinanceRecord.findAll({
    where,
    attributes: [
      [
        literal(`COALESCE(SUM(CASE WHEN ${isSettled} THEN "amount" ELSE 0 END), 0)`),
        'settledAmount',
      ],
      [literal(`COALESCE(SUM(CASE WHEN ${isSettled} THEN 1 ELSE 0 END), 0)`), 'settledCount'],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND ("dueDate" IS NULL OR ${daysOver} <= 0) THEN ${bal} ELSE 0 END), 0)`
        ),
        'unbilledAmount',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND ("dueDate" IS NULL OR ${daysOver} <= 0) THEN 1 ELSE 0 END), 0)`
        ),
        'unbilledCount',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} BETWEEN 1 AND 30 THEN ${bal} ELSE 0 END), 0)`
        ),
        'd0_30Amount',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} BETWEEN 1 AND 30 THEN 1 ELSE 0 END), 0)`
        ),
        'd0_30Count',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} BETWEEN 31 AND 60 THEN ${bal} ELSE 0 END), 0)`
        ),
        'd31_60Amount',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} BETWEEN 31 AND 60 THEN 1 ELSE 0 END), 0)`
        ),
        'd31_60Count',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} >= 61 THEN ${bal} ELSE 0 END), 0)`
        ),
        'd61Amount',
      ],
      [
        literal(
          `COALESCE(SUM(CASE WHEN NOT ${isSettled} AND "dueDate" IS NOT NULL AND ${daysOver} >= 61 THEN 1 ELSE 0 END), 0)`
        ),
        'd61Count',
      ],
    ],
    raw: true,
  });
  const r = row || {};
  const unbilled = {
    amount: Number(r.unbilledAmount || 0),
    count: Number(r.unbilledCount || 0),
  };
  const settled = {
    amount: Number(r.settledAmount || 0),
    count: Number(r.settledCount || 0),
  };
  const agingBands = [
    {
      key: 'd0_30',
      label: '0-30天',
      amount: Number(r.d0_30Amount || 0),
      count: Number(r.d0_30Count || 0),
    },
    {
      key: 'd31_60',
      label: '31-60天',
      amount: Number(r.d31_60Amount || 0),
      count: Number(r.d31_60Count || 0),
    },
    {
      key: 'd61',
      label: '61天以上',
      amount: Number(r.d61Amount || 0),
      count: Number(r.d61Count || 0),
    },
  ];
  let cum = 0;
  const bands = agingBands.map((b) => {
    cum += b.amount;
    return { ...b, cumulative: Number(cum.toFixed(2)) };
  });
  ok(res, {
    unbilled,
    bands,
    settled,
    totalUnpaid: Number((unbilled.amount + bands.reduce((s, b) => s + b.amount, 0)).toFixed(2)),
  });
});

// B1 业务员业绩排行（按订单毛利+订单数，salesId 关联用户）
const salesPerformance = asyncHandler(async (req, res) => {
  // B2 数据隔离：订单先按可见范围过滤，财务仅统计这些订单（杜绝跨范围泄漏）
  const orderWhere = await scopedWhere(req, {});
  const orders = await Order.findAll({ where: orderWhere, attributes: ['id', 'salesId'] });
  const orderIds = orders.map((o) => o.id);
  const finances = await FinanceRecord.findAll({
    where: { orderId: { [Op.in]: orderIds } },
    attributes: ['orderId', 'direction', 'amount', 'paidAmount'],
  });
  const profitByOrder = {};
  for (const f of finances) {
    const oid = f.orderId;
    profitByOrder[oid] = profitByOrder[oid] || { receivable: 0, payable: 0 };
    const amt = Number(f.amount);
    if (f.direction === 'receivable') profitByOrder[oid].receivable += amt;
    else profitByOrder[oid].payable += amt;
  }
  const bySales = {};
  for (const o of orders) {
    const sid = o.salesId;
    if (!sid) continue;
    bySales[sid] = bySales[sid] || { margin: 0, orderCount: 0 };
    const p = profitByOrder[o.id] || { receivable: 0, payable: 0 };
    bySales[sid].margin += p.receivable - p.payable;
    bySales[sid].orderCount += 1;
  }
  const salesIds = Object.keys(bySales).map(Number);
  const users = await User.findAll({
    where: { id: { [Op.in]: salesIds } },
    attributes: ['id', 'name', 'username'],
  });
  const nameMap = Object.fromEntries(users.map((u) => [u.id, u.name || u.username]));
  const list = Object.entries(bySales)
    .map(([sid, v]) => ({
      salesId: Number(sid),
      name: nameMap[Number(sid)] || `业务员#${sid}`,
      ...v,
      margin: Number(v.margin.toFixed(2)),
    }))
    .sort((a, b) => b.margin - a.margin);
  if (await shouldMaskProfit(req)) {
    return ok(res, {
      list: list.map((item) => ({ ...item, margin: null, _profitMasked: true })),
      _profitMasked: true,
    });
  }
  ok(res, { list });
});

// F9 团队工作量视图：按成员聚合订单负载（销售/操作双维度）+ 待办密度
// 面向主管/经理：一屏看清「谁在忙、谁手上有多少单、谁有积压」
// 数据隔离：订单先按当前用户可见范围过滤，杜绝跨范围泄漏；admin=all 看全量
const teamWorkload = asyncHandler(async (req, res) => {
  const orderWhere = await scopedWhere(req, {});
  const orders = await Order.findAll({
    where: orderWhere,
    attributes: ['id', 'salesId', 'ownerId', 'status', 'createdAt'],
  });
  const now = Date.now();
  const monthAgo = new Date(now - 30 * 24 * 3600 * 1000);

  // 按用户聚合：销售负责（salesId）与操作负责（ownerId）都计入
  const agg = new Map();
  const touch = (uid) => {
    if (!uid) return;
    if (!agg.has(uid))
      agg.set(uid, { total: 0, active: 0, completed: 0, cancelled: 0, newThisMonth: 0 });
    return agg.get(uid);
  };
  for (const o of orders) {
    const st = o.status;
    for (const uid of [o.salesId, o.ownerId]) {
      const a = touch(uid);
      if (!a) continue;
      a.total += 1;
      const isMonth = new Date(o.createdAt) >= monthAgo;
      if (isMonth) a.newThisMonth += 1;
      if (st === 'completed') a.completed += 1;
      else if (st === 'cancelled') a.cancelled += 1;
      else if (['confirmed', 'in_progress'].includes(st)) a.active += 1;
    }
  }

  const ids = [...agg.keys()];
  const users = ids.length
    ? await User.findAll({
        where: { id: { [Op.in]: ids } },
        attributes: ['id', 'name', 'username', 'role', 'status'],
      })
    : [];
  const roles = ['admin', 'manager', 'operator', 'finance', 'viewer'];
  const roleRank = Object.fromEntries(roles.map((r, i) => [r, i]));
  const list = users
    .map((u) => {
      const a = agg.get(u.id);
      return {
        userId: u.id,
        name: u.name || u.username,
        role: u.role,
        status: u.status,
        orderTotal: a.total,
        orderActive: a.active,
        orderCompleted: a.completed,
        orderCancelled: a.cancelled,
        orderNewThisMonth: a.newThisMonth,
        // 负载率：活跃订单 / 总订单（排除已完成/取消），越高说明手头在办的越多
        loadRate: a.total ? Number(((a.active / a.total) * 100).toFixed(1)) : 0,
      };
    })
    .sort(
      (x, y) => (roleRank[x.role] ?? 99) - (roleRank[y.role] ?? 99) || y.orderTotal - x.orderTotal
    );

  const totals = list.reduce(
    (acc, m) => {
      acc.orderTotal += m.orderTotal;
      acc.orderActive += m.orderActive;
      acc.orderCompleted += m.orderCompleted;
      acc.orderNewThisMonth += m.orderNewThisMonth;
      return acc;
    },
    { orderTotal: 0, orderActive: 0, orderCompleted: 0, orderNewThisMonth: 0 }
  );

  ok(res, { list, totals });
});

module.exports = {
  dashboard,
  orderStatusDist,
  modeDist,
  recentOrders,
  metrics,
  aging,
  salesPerformance,
  teamWorkload,
  computeMetricsSqlParts,
};
