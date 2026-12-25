'use strict';

// 毛利与对客应收卖价双端零信任脱敏服务（v1.2）
// 当当前激活角色 workbenchConfig.hideProfit === true 时：
//  - 隐藏/置空应收金额、单价、毛利、毛利率等敏感字段，保留应付成本（AP）正常录入与查询
//  - 附带 _profitMasked: true 标记供前端明确展示「*** 岗位已脱敏」

const { resolveEffectiveUiContext } = require('./uiConfigService');

async function shouldMaskProfit(req) {
  if (!req?.user) return false;
  const ctx = await resolveEffectiveUiContext(req);
  return Boolean(ctx?.roleConfig?.hideProfit);
}

function toPlain(row) {
  if (!row) return row;
  return typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
}

function maskOrderRow(row) {
  if (!row) return row;
  const obj = toPlain(row);
  obj.totalAmount = null;
  obj.receivableTotal = null;
  obj.profit = null;
  obj.marginRate = null;
  obj._profitMasked = true;
  return obj;
}

function maskOrderList(rows) {
  return Array.isArray(rows) ? rows.map(maskOrderRow) : [];
}

function maskFinanceRecord(row) {
  if (!row) return row;
  const obj = toPlain(row);
  if (obj.direction === 'receivable') {
    obj.amount = null;
    obj.unitPrice = null;
    obj.localAmount = null;
    obj.paidAmount = null;
    obj.balance = null;
    obj._profitMasked = true;
  }
  return obj;
}

function maskFinanceRecords(rows) {
  return Array.isArray(rows) ? rows.map(maskFinanceRecord) : [];
}

function maskFinancialSummary(summary) {
  if (!summary || typeof summary !== 'object') return summary;
  return {
    ...summary,
    receivable: null,
    receivableTotal: null,
    received: null,
    receivableBalance: null,
    profit: null,
    marginRate: null,
    collectionRate: null,
    _profitMasked: true,
  };
}

function maskTimelineNodes(nodes) {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((n) => {
    if (!n || n.type !== 'finance') return n;
    const isAr = String(n.title || '').includes('应收');
    if (!isAr) return n;
    return {
      ...n,
      title: '费用 应收 [金额已脱敏]',
      description: String(n.description || '').replace(/\d+(?:\.\d+)?/g, '***'),
      _profitMasked: true,
    };
  });
}

function filterOrderExportColumns(dataRows, columns) {
  const hiddenKeys = new Set(['金额']);
  const filteredCols = (columns || []).filter((c) => !hiddenKeys.has(c.key));
  const filteredRows = (dataRows || []).map((r) => {
    const copy = { ...r };
    for (const k of hiddenKeys) delete copy[k];
    return copy;
  });
  return { rows: filteredRows, columns: filteredCols };
}

module.exports = {
  shouldMaskProfit,
  maskOrderRow,
  maskOrderList,
  maskFinanceRecord,
  maskFinanceRecords,
  maskFinancialSummary,
  maskTimelineNodes,
  filterOrderExportColumns,
};
