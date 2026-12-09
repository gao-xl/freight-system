'use strict';

// 纯业务规则：自动放单只能在每笔应收均明确、正常、已核销时通过。
// 绝不能把空记录、冲销、豁免、异常金额或多币种净额抵消当作“余额为零”。
function toCents(value) {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const cents = BigInt(match[1]) * 100n + BigInt((match[2] || '').padEnd(2, '0'));
  return cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) : null;
}

function inspectReceivable(row) {
  const amount = toCents(row.amount);
  const paid = toCents(row.paidAmount);
  const currency = String(row.currency || '')
    .trim()
    .toUpperCase();
  const validCurrency = /^[A-Z]{3}$/.test(currency);
  const validAmount = amount != null && paid != null && amount > 0 && paid <= amount;
  let issue = null;
  if (row.reverseRef != null || row.reversedAt != null)
    issue = ['REVERSED', '存在冲销应收，须人工核验'];
  else if (!validCurrency) issue = ['CURRENCY_UNKNOWN', '应收币种不明确，须人工核验'];
  else if (!validAmount) issue = ['AMOUNT_INVALID', '应收或核销金额异常，须人工核验'];
  else if (row.status === 'waived') issue = ['WAIVED', '存在豁免应收，须人工核验'];
  else if (row.status !== 'paid' || paid < amount)
    issue = ['UNPAID', '存在未完成逐笔核销的应收，须人工审批'];
  return { amount, paid, currency, validCurrency, validAmount, issue };
}

function assessReceivables(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      hasReceivables: false,
      autoApproved: false,
      reasonCode: 'NO_RECEIVABLE',
      reviewReason: '尚未建立应收费用，须由他人审批核验',
      receivableBalance: null,
      balanceCurrency: null,
      balancesByCurrency: {},
    };
  }

  const balanceCents = new Map();
  let reasonCode = null;
  let reviewReason = null;
  const requireReview = (code, reason) => {
    if (!reasonCode) {
      reasonCode = code;
      reviewReason = reason;
    }
  };

  for (const row of rows) {
    const { amount, paid, currency, validCurrency, validAmount, issue } = inspectReceivable(row);
    if (issue) requireReview(...issue);
    if (validAmount && validCurrency) {
      const outstanding = Math.max(0, amount - paid);
      const total = (balanceCents.get(currency) || 0) + outstanding;
      if (!Number.isSafeInteger(total)) requireReview('AMOUNT_INVALID', '应收金额超出安全计算范围');
      else balanceCents.set(currency, total);
    }
  }

  const balancesByCurrency = Object.fromEntries(
    [...balanceCents].map(([currency, cents]) => [currency, cents / 100])
  );
  const currencies = [...balanceCents.keys()];
  const autoApproved = !reasonCode && currencies.length > 0;
  return {
    hasReceivables: true,
    autoApproved,
    reasonCode,
    reviewReason,
    receivableBalance:
      currencies.length === 1 ? balanceCents.get(currencies[0]) / 100 : autoApproved ? 0 : null,
    balanceCurrency: currencies.length === 1 ? currencies[0] : null,
    balancesByCurrency,
  };
}

module.exports = { assessReceivables };
