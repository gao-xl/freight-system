'use strict';

// P2.4 客户月结对账单控制器：仅聚合该客户应收（含同方向红字贷项调整），按币种分组展示
// 修正：原逻辑误减供应商应付成本（payable）导致把毛利印成客户欠款，且未按 settleMonth/币种分组
// GET /finance/statement?customerId=&month=YYYY-MM
const { FinanceRecord, Order, Customer } = require('../services/dataAccess');
const { ok, fail, asyncHandler } = require('../utils/response');
const { Op } = require('sequelize');
const { scopedWhere } = require('../middleware/dataScope');
const { shouldMaskProfit } = require('../services/profitMaskService');
const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope');
const { isValidPeriodCode, monthStartDate, nextMonthCode } = require('../utils/dateUtils');

const statement = asyncHandler(async (req, res) => {
  const { customerId } = req.query;
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const month = req.query.month || defaultMonth;
  if (!isValidPeriodCode(month)) return fail(res, 'month 参数格式应为 YYYY-MM', 1, 400);

  const [y, m] = month.split('-').map(Number);
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 1);
  const startStr = monthStartDate(month);
  const nextStartStr = monthStartDate(nextMonthCode(month));

  // 仅统计客户口径应收（排除供应商返佣 commission 与 waived）；优先 settleMonth，空则回退 createdAt
  const periodWhere = {
    ...CUSTOMER_RECEIVABLE,
    status: { [Op.ne]: 'waived' },
    [Op.or]: [
      { settleMonth: { [Op.gte]: startStr, [Op.lt]: nextStartStr } },
      { settleMonth: null, createdAt: { [Op.gte]: start, [Op.lt]: end } },
    ],
  };
  const finalWhere = await scopedWhere(req, periodWhere);
  const rows = await FinanceRecord.findAll({
    where: finalWhere,
    include: [
      {
        model: Order,
        as: 'order',
        attributes: ['id', 'orderNo', 'customerId'],
        include: [{ model: Customer, as: 'customer', attributes: ['id', 'name'] }],
      },
    ],
    order: [['id', 'ASC']],
  });

  const custWhere = await scopedWhere(req, {});
  const customers = await Customer.findAll({ where: custWhere, attributes: ['id', 'name'] });
  const nameMap = new Map(customers.map((c) => [c.id, c.name]));

  const resolveCustomer = (r) => {
    const c = r.order?.customer;
    if (c) return { id: c.id, name: c.name };
    if (r.counterpartyId != null && nameMap.has(r.counterpartyId)) {
      return { id: r.counterpartyId, name: nameMap.get(r.counterpartyId) };
    }
    return { id: null, name: '未关联客户' };
  };

  const masked = await shouldMaskProfit(req);
  const round2 = (n) => Number(Number(n || 0).toFixed(2));

  const summarizeByCurrency = (list) => {
    const map = new Map();
    for (const r of list) {
      const cur = String(r.currency || 'CNY').toUpperCase();
      const b = map.get(cur) || { currency: cur, receivable: 0, received: 0, balance: 0 };
      const amt = Number(r.amount) || 0;
      const paid = Number(r.paidAmount) || 0;
      b.receivable += amt;
      b.received += paid;
      b.balance += amt - paid;
      map.set(cur, b);
    }
    return [...map.values()].map((b) => ({
      currency: b.currency,
      receivable: masked ? null : round2(b.receivable),
      received: masked ? null : round2(b.received),
      balance: masked ? null : round2(b.balance),
      ...(masked ? { _profitMasked: true } : {}),
    }));
  };

  const toRecord = (r) => ({
    id: r.id,
    orderNo: r.order?.orderNo || '',
    direction: r.direction,
    recordType: r.recordType || 'normal',
    currency: r.currency || 'CNY',
    amount: masked ? null : Number(r.amount),
    paidAmount: masked ? null : Number(r.paidAmount || 0),
    openAmount: masked ? null : round2((Number(r.amount) || 0) - (Number(r.paidAmount) || 0)),
    localAmount: masked ? null : r.localAmount != null ? Number(r.localAmount) : null,
    settleMonth: r.settleMonth || null,
    description: r.description,
    status: r.status,
    invoiceNo: r.invoiceNo || null,
    createdAt: r.createdAt,
    ...(masked ? { _profitMasked: true } : {}),
  });

  const customerIdNum = customerId ? Number(customerId) : null;
  if (customerIdNum) {
    const filtered = rows.filter((r) => resolveCustomer(r).id === customerIdNum);
    const customer = customers.find((c) => c.id === customerIdNum) || {
      id: customerIdNum,
      name: `客户#${customerIdNum}`,
    };
    let receivableLocal = 0,
      receivedLocal = 0;
    const records = filtered.map((r) => {
      const origAmt = Number(r.amount) || 0;
      const origPaid = Number(r.paidAmount) || 0;
      const locAmt = r.localAmount != null ? Number(r.localAmount) : origAmt;
      const ratio = origAmt !== 0 ? locAmt / origAmt : Number(r.exchangeRate) || 1;
      receivableLocal += locAmt;
      receivedLocal += origPaid * ratio;
      return toRecord(r);
    });
    const byCurrency = summarizeByCurrency(filtered);
    return ok(res, {
      customer,
      month,
      receivable: masked ? null : round2(receivableLocal),
      received: masked ? null : round2(receivedLocal),
      payable: 0, // 兼容旧字段（客户对账单不扣减供应商应付）
      balance: masked ? null : round2(receivableLocal - receivedLocal),
      byCurrency,
      records,
      ...(masked ? { _profitMasked: true } : {}),
    });
  }

  // 未传 customerId：按客户分组汇总
  const groups = new Map();
  for (const r of rows) {
    const c = resolveCustomer(r);
    const key = c.id == null ? '__unattached__' : String(c.id);
    const g = groups.get(key) || {
      customer: c,
      receivable: 0,
      received: 0,
      payable: 0,
      items: [],
    };
    const origAmt = Number(r.amount) || 0;
    const origPaid = Number(r.paidAmount) || 0;
    const locAmt = r.localAmount != null ? Number(r.localAmount) : origAmt;
    const ratio = origAmt !== 0 ? locAmt / origAmt : Number(r.exchangeRate) || 1;
    g.receivable += locAmt;
    g.received += origPaid * ratio;
    g.items.push(r);
    groups.set(key, g);
  }
  const list = [...groups.values()].map((g) => ({
    customer: g.customer,
    receivable: masked ? null : round2(g.receivable),
    received: masked ? null : round2(g.received),
    payable: 0,
    balance: masked ? null : round2(g.receivable - g.received),
    byCurrency: summarizeByCurrency(g.items),
    ...(masked ? { _profitMasked: true } : {}),
  }));
  ok(res, { month, list });
});

module.exports = { statement };
