'use strict';

// 客商删除守卫（纯函数，无数据库依赖）
// 名下仍有订单、未结清应收/应付、在途水单或发票的客商不可删除，避免账务失去归属主体。

const LABELS = {
  customer: '客户',
  supplier: '供应商',
};

const REASON_BUILDERS = {
  customer: {
    orders: (n) => `名下仍有 ${n} 张订单`,
    openReceivables: (n) => `存在 ${n} 笔未结清应收`,
    financeRecords: (n) => `名下关联 ${n} 笔账务记录`,
    receipts: (n) => `名下有 ${n} 张收款水单`,
    payments: (n) => `名下有 ${n} 笔收付款流水`,
    invoices: (n) => `名下有 ${n} 张未作废发票`,
    quotations: (n) => `名下有 ${n} 份报价单`,
  },
  supplier: {
    bookings: (n) => `名下仍有 ${n} 个订舱`,
    customs: (n) => `名下仍有 ${n} 张报关单`,
    openPayables: (n) => `存在 ${n} 笔未结清应付`,
    financeRecords: (n) => `名下关联 ${n} 笔历史应付账务`,
    payments: (n) => `名下有 ${n} 笔付款流水`,
    invoices: (n) => `名下有 ${n} 张未作废发票`,
    commissions: (n) => `名下关联 ${n} 笔佣金/返佣`,
    billsOfLading: (n) => `名下关联 ${n} 张提单承运记录`,
    feeTemplates: (n) => `名下关联 ${n} 个费用模板`,
  },
};

function reject(message, status = 409) {
  return Object.assign(new Error(message), { status });
}

// parties: [{ id, name }]；refsById: { [id]: { <refKey>: count } }
function assertPartiesRemovable(kind, parties, refsById = {}) {
  const label = LABELS[kind];
  const builders = REASON_BUILDERS[kind] || {};
  const blocked = [];
  for (const party of parties || []) {
    const refs = refsById[party.id] || {};
    const reasons = Object.keys(builders)
      .filter((key) => Number(refs[key] || 0) > 0)
      .map((key) => builders[key](refs[key]));
    if (reasons.length)
      blocked.push(`${party.name || `${label} #${party.id}`}（${reasons.join('、')}）`);
  }
  if (blocked.length) {
    throw reject(
      `以下${label}不可删除：${blocked.join('；')}。请先结清相关业务或将${label}设为停用`,
      409
    );
  }
  return true;
}

module.exports = { assertPartiesRemovable };
