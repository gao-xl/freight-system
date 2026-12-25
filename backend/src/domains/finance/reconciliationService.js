'use strict';

const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// 对账域服务（P0 对账功能）
// 职责：应收/应付/单票三维对账，关联 Invoice、DebitNote、BillOfLading、FinanceRecord

const { Op } = require('sequelize');
const { round2 } = require('../../utils/money');
const {
  FinanceRecord,
  Invoice,
  Order,
  Customer,
  Supplier,
  DebitNote,
  BillOfLading,
} = require('../../models');

const RECONCILE_MAX_ROWS = Math.max(100, parseInt(process.env.RECONCILE_MAX_ROWS, 10) || 5000);

// ===== 应收对账：Invoice ↔ House BL ↔ FinanceRecord(应收) =====
async function reconcileReceivable(where) {
  const rawFees = await FinanceRecord.findAll({
    where: { ...where, ...CUSTOMER_RECEIVABLE },
    include: [
      {
        model: Order,
        as: 'order',
        attributes: ['id', 'orderNo', 'customerId'],
        include: [{ model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] }],
      },
    ],
    order: [['id', 'ASC']],
    limit: RECONCILE_MAX_ROWS + 1,
  });
  const truncated = rawFees.length > RECONCILE_MAX_ROWS;
  const fees = truncated ? rawFees.slice(0, RECONCILE_MAX_ROWS) : rawFees;

  const orderIds = [...new Set(fees.map((f) => f.orderId).filter(Boolean))];
  const invWhere = {
    invoiceType: 'receivable',
    status: { [Op.in]: ['issued', 'paid'] },
    ...(where.groupId ? { groupId: where.groupId } : {}),
  };
  if (orderIds.length > 0) invWhere.orderId = { [Op.in]: orderIds };

  const invoices = await Invoice.findAll({ where: invWhere, order: [['id', 'ASC']] });

  const blWhere = { blType: 'house', ...(where.groupId ? { groupId: where.groupId } : {}) };
  if (orderIds.length > 0) blWhere.orderId = { [Op.in]: orderIds };

  const hbls = await BillOfLading.findAll({
    where: blWhere,
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    order: [['id', 'ASC']],
  });

  const res = buildARReconcile(fees, invoices, hbls);
  return { ...res, truncated, maxRows: RECONCILE_MAX_ROWS };
}

function currencyOf(value) {
  return (
    String(value == null || value === '' ? 'CNY' : value)
      .trim()
      .toUpperCase() || 'CNY'
  );
}

function currencyTotals(items, fields) {
  const byCurrency = {};
  for (const item of items) {
    const cur = currencyOf(item.currency);
    const bucket = byCurrency[cur] || { currency: cur };
    for (const field of fields)
      bucket[field] = round2((bucket[field] || 0) + Number(item[field] || 0));
    byCurrency[cur] = bucket;
  }
  return byCurrency;
}

// 多币种时返回 null，避免把不同币种直接相加（前端展示“-”，明细按币种分组）
function totalsOrNull(byCurrency, fields) {
  if (Object.keys(byCurrency).length > 1) return null;
  const only = Object.values(byCurrency)[0] || {};
  const result = {};
  for (const field of fields) result[field] = round2(only[field] || 0);
  return result;
}

function buildARReconcile(fees, invoices, hbls) {
  // 按订单 + 币种分组，禁止跨币种裸加
  const byOrder = {};
  for (const f of fees) {
    const oid = f.orderId;
    const cur = currencyOf(f.currency);
    const key = `${oid}|${cur}`;
    if (!byOrder[key])
      byOrder[key] = {
        orderId: oid,
        currency: cur,
        orderNo: f.order?.orderNo || '',
        customerName: f.order?.customer?.name || '',
        fees: [],
        invoices: [],
        hbls: [],
        receivable: 0,
        paid: 0,
        invoiced: 0,
      };
    byOrder[key].fees.push(f);
    byOrder[key].receivable += Number(f.amount);
    byOrder[key].paid += Number(f.paidAmount);
  }
  for (const inv of invoices) {
    const key = `${inv.orderId}|${currencyOf(inv.currency)}`;
    // 币种不一致的发票不参与该组勾稽，避免跨币种误判“已匹配”
    if (!inv.orderId || !byOrder[key]) continue;
    const invNet = Number(inv.amount ?? inv.totalAmount ?? 0);
    byOrder[key].invoices.push({
      id: inv.id,
      invoiceNo: inv.invoiceNo,
      amount: invNet,
      totalAmount: Number(inv.totalAmount ?? inv.amount ?? 0),
      currency: currencyOf(inv.currency),
      status: inv.status,
    });
    byOrder[key].invoiced = round2(byOrder[key].invoiced + invNet);
  }
  for (const bl of hbls) {
    // 提单本身无金额币种：挂到该订单的全部币种分组上
    for (const g of Object.values(byOrder)) {
      if (g.orderId === bl.orderId) g.hbls.push({ id: bl.id, blNo: bl.blNo, status: bl.status });
    }
  }

  const items = Object.values(byOrder).map((g) => ({
    ...g,
    balance: round2(g.receivable - g.paid),
    invoiceGap: round2(g.receivable - g.invoiced),
    hasBl: g.hbls.length > 0,
    feeCount: g.fees.length,
    invoiceCount: g.invoices.length,
    blCount: g.hbls.length,
    matched: g.receivable <= g.invoiced + 0.01 && g.receivable > 0,
  }));

  const fields = ['receivable', 'paid', 'invoiced', 'balance', 'invoiceGap'];
  const byCurrency = currencyTotals(items, fields);
  const total = totalsOrNull(byCurrency, fields);
  const unmatchedItems = items.filter((i) => !i.matched);

  return {
    generatedAt: new Date().toISOString(),
    totalReceivable: total ? total.receivable : null,
    totalPaid: total ? total.paid : null,
    totalInvoiced: total ? total.invoiced : null,
    balance: total ? total.balance : null,
    invoiceGap: total ? total.invoiceGap : null,
    multiCurrency: Object.keys(byCurrency).length > 1,
    byCurrency,
    matchedCount: items.length - unmatchedItems.length,
    unmatchedCount: unmatchedItems.length,
    items,
    unmatched: unmatchedItems,
  };
}

// ===== 应付对账：DebitNote ↔ Master BL ↔ FinanceRecord(应付) =====
async function reconcilePayable(where) {
  const rawFees = await FinanceRecord.findAll({
    where: { ...where, direction: 'payable' },
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    order: [['id', 'ASC']],
    limit: RECONCILE_MAX_ROWS + 1,
  });
  const truncated = rawFees.length > RECONCILE_MAX_ROWS;
  const fees = truncated ? rawFees.slice(0, RECONCILE_MAX_ROWS) : rawFees;

  const orderIds = [...new Set(fees.map((f) => f.orderId).filter(Boolean))];
  const dnWhere = {
    status: { [Op.in]: ['issued', 'paid'] },
    ...(where.groupId ? { groupId: where.groupId } : {}),
  };
  if (orderIds.length > 0) dnWhere.orderId = { [Op.in]: orderIds };

  const debitNotes = await DebitNote.findAll({
    where: dnWhere,
    include: [
      { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
      { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
      { model: BillOfLading, as: 'bl', attributes: ['id', 'blNo', 'blType'] },
    ],
    order: [['id', 'ASC']],
  });

  const blWhere = { blType: 'master', ...(where.groupId ? { groupId: where.groupId } : {}) };
  if (orderIds.length > 0) blWhere.orderId = { [Op.in]: orderIds };

  const mbls = await BillOfLading.findAll({
    where: blWhere,
    include: [{ model: Supplier, as: 'carrier', attributes: ['id', 'name', 'code'] }],
    order: [['id', 'ASC']],
  });

  const res = buildAPReconcile(fees, debitNotes, mbls);
  return { ...res, truncated, maxRows: RECONCILE_MAX_ROWS };
}

function buildAPReconcile(fees, debitNotes, mbls) {
  // 按供应商 + 币种分组，禁止跨币种裸加
  const bySupplier = {};
  const groupFor = (sid, cur, supplierName = '') => {
    const key = `supplier_${sid}|${cur}`;
    if (!bySupplier[key]) {
      bySupplier[key] = {
        supplierId: sid,
        currency: cur,
        supplierName,
        fees: [],
        debitNotes: [],
        mbls: [],
        payable: 0,
        paid: 0,
        debited: 0,
      };
    }
    return bySupplier[key];
  };
  for (const f of fees) {
    const g = groupFor(f.counterpartyId || 0, currencyOf(f.currency));
    g.fees.push(f);
    g.payable += Number(f.amount);
    g.paid += Number(f.paidAmount);
  }
  for (const dn of debitNotes) {
    const g = groupFor(dn.supplierId || 0, currencyOf(dn.currency), dn.supplier?.name || '');
    if (dn.supplier?.name) g.supplierName = dn.supplier.name;
    g.debitNotes.push({
      id: dn.id,
      debitNoteNo: dn.debitNoteNo,
      amount: Number(dn.totalAmount || dn.amount),
      currency: currencyOf(dn.currency),
      status: dn.status,
    });
    g.debited += Number(dn.totalAmount || dn.amount);
  }
  for (const bl of mbls) {
    // 主单无金额币种：挂到该承运人的全部币种分组上
    for (const g of Object.values(bySupplier)) {
      if (g.supplierId === (bl.carrierId || 0)) {
        if (bl.carrier?.name) g.supplierName = bl.carrier.name;
        g.mbls.push({ id: bl.id, blNo: bl.blNo, status: bl.status });
      }
    }
  }

  const items = Object.values(bySupplier).map((g) => ({
    ...g,
    balance: round2(g.payable - g.paid),
    debitGap: round2(g.payable - g.debited),
    hasMbl: g.mbls.length > 0,
    feeCount: g.fees.length,
    debitNoteCount: g.debitNotes.length,
    mblCount: g.mbls.length,
    matched: g.payable <= g.debited + 0.01 && g.payable > 0,
  }));

  const fields = ['payable', 'paid', 'debited', 'balance', 'debitGap'];
  const byCurrency = currencyTotals(items, fields);
  const total = totalsOrNull(byCurrency, fields);
  const unmatchedItems = items.filter((i) => !i.matched);

  return {
    generatedAt: new Date().toISOString(),
    totalPayable: total ? total.payable : null,
    totalPaid: total ? total.paid : null,
    totalDebited: total ? total.debited : null,
    balance: total ? total.balance : null,
    debitGap: total ? total.debitGap : null,
    multiCurrency: Object.keys(byCurrency).length > 1,
    byCurrency,
    matchedCount: items.length - unmatchedItems.length,
    unmatchedCount: unmatchedItems.length,
    items,
    unmatched: unmatchedItems,
  };
}

// ===== 单票对账：按订单维度，主单(应付) vs 分单(应收) 毛利 =====
async function reconcilePerShipment(where) {
  const fees = await FinanceRecord.findAll({
    where: { ...where },
    include: [
      {
        model: Order,
        as: 'order',
        attributes: ['id', 'orderNo'],
        include: [{ model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] }],
      },
    ],
    order: [['orderId', 'ASC']],
  });

  const orderIds = [...new Set(fees.map((f) => f.orderId).filter(Boolean))];
  const blWhere = { ...(where.groupId ? { groupId: where.groupId } : {}) };
  if (orderIds.length > 0) blWhere.orderId = { [Op.in]: orderIds };

  const bls = await BillOfLading.findAll({
    where: blWhere,
    include: [
      { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
      { model: Supplier, as: 'carrier', attributes: ['id', 'name', 'code'] },
    ],
    order: [['orderId', 'ASC']],
  });

  const invWhere = {
    invoiceType: 'receivable',
    status: { [Op.in]: ['issued', 'paid'] },
    ...(where.groupId ? { groupId: where.groupId } : {}),
  };
  if (orderIds.length > 0) invWhere.orderId = { [Op.in]: orderIds };

  const invoices = await Invoice.findAll({ where: invWhere, order: [['orderId', 'ASC']] });

  const dnWhere = {
    status: { [Op.in]: ['issued', 'paid'] },
    ...(where.groupId ? { groupId: where.groupId } : {}),
  };
  if (orderIds.length > 0) dnWhere.orderId = { [Op.in]: orderIds };

  const debitNotes = await DebitNote.findAll({ where: dnWhere, order: [['orderId', 'ASC']] });

  return buildPerShipment(fees, bls, invoices, debitNotes);
}

function buildPerShipment(fees, bls, invoices, debitNotes) {
  const byOrder = {};
  for (const f of fees) {
    const oid = f.orderId;
    if (!byOrder[oid])
      byOrder[oid] = {
        orderId: oid,
        orderNo: f.order?.orderNo || '',
        customerName: f.order?.customer?.name || '',
        receivable: 0,
        payable: 0,
        mbls: [],
        hbls: [],
        invoices: [],
        debitNotes: [],
      };
    const amt = f.localAmount != null ? Number(f.localAmount) : Number(f.amount);
    if (f.direction === 'receivable') byOrder[oid].receivable += amt;
    else byOrder[oid].payable += amt;
  }
  for (const bl of bls) {
    const oid = bl.orderId;
    if (!byOrder[oid])
      byOrder[oid] = {
        orderId: oid,
        orderNo: '',
        customerName: '',
        receivable: 0,
        payable: 0,
        mbls: [],
        hbls: [],
        invoices: [],
        debitNotes: [],
      };
    if (bl.blType === 'master')
      byOrder[oid].mbls.push({ id: bl.id, blNo: bl.blNo, carrier: bl.carrier?.name || '' });
    else byOrder[oid].hbls.push({ id: bl.id, blNo: bl.blNo });
  }
  for (const inv of invoices) {
    const oid = inv.orderId;
    if (oid && byOrder[oid])
      byOrder[oid].invoices.push({
        id: inv.id,
        invoiceNo: inv.invoiceNo,
        amount: Number(inv.totalAmount || inv.amount),
        status: inv.status,
      });
  }
  for (const dn of debitNotes) {
    const oid = dn.orderId;
    if (oid && byOrder[oid])
      byOrder[oid].debitNotes.push({
        id: dn.id,
        debitNoteNo: dn.debitNoteNo,
        amount: Number(dn.totalAmount || dn.amount),
        status: dn.status,
      });
  }

  const items = Object.values(byOrder)
    .map((g) => {
      const margin = g.receivable - g.payable;
      const marginRate = g.receivable ? round2((margin / g.receivable) * 100) : 0;
      return {
        ...g,
        margin: Number(margin.toFixed(2)),
        marginRate,
        hasMbl: g.mbls.length > 0,
        hasHbl: g.hbls.length > 0,
        hasInvoice: g.invoices.length > 0,
        hasDebitNote: g.debitNotes.length > 0,
      };
    })
    .sort((a, b) => b.margin - a.margin);

  const totalReceivable = items.reduce((s, i) => s + i.receivable, 0);
  const totalPayable = items.reduce((s, i) => s + i.payable, 0);
  const totalMargin = totalReceivable - totalPayable;

  return {
    generatedAt: new Date().toISOString(),
    totalReceivable: Number(totalReceivable.toFixed(2)),
    totalPayable: Number(totalPayable.toFixed(2)),
    totalMargin: Number(totalMargin.toFixed(2)),
    overallMarginRate: totalReceivable
      ? Number(((totalMargin / totalReceivable) * 100).toFixed(2))
      : 0,
    shipmentCount: items.length,
    items,
  };
}

module.exports = {
  reconcileReceivable,
  buildARReconcile,
  reconcilePayable,
  buildAPReconcile,
  reconcilePerShipment,
  buildPerShipment,
  exportExcel,
  autoMatch,
};

// ===== 导出对账结果为 Excel =====
async function exportExcel(type, where) {
  let data, headers, sheetName;
  if (type === 'ar') {
    data = await reconcileReceivable(where);
    headers = [
      '订单号',
      '客户',
      '应收金额',
      '已收款',
      '已开票',
      '余额',
      '发票缺口',
      '发票数',
      '分单数',
      '状态',
    ];
    sheetName = '应收对账';
    data = data.items.map((i) => [
      i.orderNo,
      i.customerName,
      i.receivable,
      i.paid,
      i.invoiced,
      i.balance,
      i.invoiceGap,
      i.invoiceCount,
      i.blCount,
      i.matched ? '已匹配' : '未匹配',
    ]);
  } else if (type === 'ap') {
    data = await reconcilePayable(where);
    headers = [
      '供应商',
      '应付金额',
      '已付款',
      '已借记',
      '余额',
      '借记缺口',
      '借记单数',
      '主单数',
      '状态',
    ];
    sheetName = '应付对账';
    data = data.items.map((i) => [
      i.supplierName,
      i.payable,
      i.paid,
      i.debited,
      i.balance,
      i.debitGap,
      i.debitNoteCount,
      i.mblCount,
      i.matched ? '已匹配' : '未匹配',
    ]);
  } else {
    data = await reconcilePerShipment(where);
    headers = [
      '订单号',
      '客户',
      '应收',
      '应付',
      '毛利',
      '毛利率(%)',
      '有主单',
      '有分单',
      '有发票',
      '有借记单',
    ];
    sheetName = '单票对账';
    data = data.items.map((i) => [
      i.orderNo,
      i.customerName,
      i.receivable,
      i.payable,
      i.margin,
      i.marginRate,
      i.hasMbl ? '是' : '否',
      i.hasHbl ? '是' : '否',
      i.hasInvoice ? '是' : '否',
      i.hasDebitNote ? '是' : '否',
    ]);
  }
  const { exportBuffer } = require('../../services/exportService');
  const rows = data.map((row) => Object.fromEntries(headers.map((h, idx) => [h, row[idx]])));
  const columns = headers.map((h) => ({ header: h, key: h, width: 16 }));
  return exportBuffer(rows, columns, sheetName);
}

// ===== 自动匹配：费用 ↔ 发票/借记通知单（补齐数据隔离、锁账/锁费、同币种与防覆写）=====
async function autoMatch(where) {
  const { isPeriodFrozen } = require('../../services/periodGuard');
  const { AccountingPeriod } = require('../../models');
  const fees = await FinanceRecord.findAll({
    where: { ...where, invoiceNo: null },
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  });
  if (!fees.length) return { matched: 0, details: [] };

  const orderIds = [...new Set(fees.map((f) => f.orderId).filter(Boolean))];
  const invWhere = {
    invoiceType: 'receivable',
    status: 'issued',
    ...(where.groupId ? { groupId: where.groupId } : {}),
    ...(orderIds.length ? { orderId: { [Op.in]: orderIds } } : {}),
  };
  const dnWhere = {
    status: 'issued',
    ...(where.groupId ? { groupId: where.groupId } : {}),
    ...(orderIds.length ? { orderId: { [Op.in]: orderIds } } : {}),
  };

  const [invoices, debitNotes, allPeriods] = await Promise.all([
    Invoice.findAll({ where: invWhere, order: [['id', 'ASC']] }),
    DebitNote.findAll({ where: dnWhere, order: [['id', 'ASC']] }),
    AccountingPeriod.findAll({ attributes: ['periodCode', 'status'] }),
  ]);
  const frozenCodes = new Set(allPeriods.filter((p) => isPeriodFrozen(p)).map((p) => p.periodCode));

  const { toLocalMonthCode } = require('../../utils/dateUtils');
  const matches = [];
  for (const fee of fees) {
    if (fee.feeStatus === 'locked' || fee.invoiceNo) continue;
    const rawDate = fee.settleMonth || fee.createdAt;
    const pCode = rawDate ? toLocalMonthCode(rawDate) : '';
    if (frozenCodes.has(pCode)) continue;
    const feeCur = String(fee.currency || '').toUpperCase();

    if (fee.direction === 'receivable') {
      if (fee.category === 'commission') continue; // 供应商返佣不与客户应收发票自动勾稽
      const inv = invoices.find(
        (i) => i.orderId === fee.orderId && String(i.currency || '').toUpperCase() === feeCur
      );
      if (inv) {
        fee.invoiceNo = inv.invoiceNo;
        await fee.save();
        matches.push({
          feeId: fee.id,
          orderNo: fee.order?.orderNo,
          direction: 'receivable',
          matchedTo: inv.invoiceNo,
          type: 'invoice',
        });
      }
    } else {
      const dn = debitNotes.find(
        (d) => d.orderId === fee.orderId && String(d.currency || '').toUpperCase() === feeCur
      );
      if (dn) {
        fee.invoiceNo = dn.debitNoteNo;
        await fee.save();
        matches.push({
          feeId: fee.id,
          orderNo: fee.order?.orderNo,
          direction: 'payable',
          matchedTo: dn.debitNoteNo,
          type: 'debitNote',
        });
      }
    }
  }

  return { matched: matches.length, details: matches };
}
