'use strict';

// 纯业务规则：自动放单只能在每笔应收均明确、正常、已核销（或正负红字调减后净额归零）时通过。
// 绝不能把空记录、异常金额或多币种净额抵消当作“余额为零”。
function toCents(value) {
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const mag = BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0'));
  if (mag > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(sign * mag);
}

function inspectReceivable(row) {
  const amount = toCents(row.amount);
  const paid = toCents(row.paidAmount);
  const currency = String(row.currency || '')
    .trim()
    .toUpperCase();
  const validCurrency = /^[A-Z]{3}$/.test(currency);
  const isAdjustmentCredit = row.recordType === 'adjustment' && amount != null && amount < 0;
  // 正额：0 <= paid <= amount；负额仅允许 recordType === 'adjustment' 且 amount <= paid <= 0
  const validAmount =
    amount != null &&
    paid != null &&
    amount !== 0 &&
    (amount > 0 ? paid >= 0 && paid <= amount : isAdjustmentCredit && paid <= 0 && paid >= amount);

  let issue = null;
  if (row.reverseRef != null || row.reversedAt != null)
    issue = ['REVERSED', '存在冲销应收，须人工核验'];
  else if (!validCurrency) issue = ['CURRENCY_UNKNOWN', '应收币种不明确，须人工核验'];
  else if (!validAmount) issue = ['AMOUNT_INVALID', '应收或核销金额异常，须人工核验'];
  else if (row.status === 'waived') issue = ['WAIVED', '存在豁免应收，须人工核验'];
  else if (!isAdjustmentCredit && (row.status !== 'paid' || paid < amount))
    issue = ['UNPAID', '存在未完成逐笔核销的应收，须人工审批'];
  return { amount, paid, currency, validCurrency, validAmount, isAdjustmentCredit, issue };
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
  let positiveCount = 0;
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
      if (amount > 0) positiveCount += 1;
      const outstanding = amount - paid; // 正额为欠款，负额调整为贷项抵扣
      const total = (balanceCents.get(currency) || 0) + outstanding;
      if (!Number.isSafeInteger(total)) requireReview('AMOUNT_INVALID', '应收金额超出安全计算范围');
      else balanceCents.set(currency, total);
    }
  }
  if (positiveCount === 0) {
    requireReview('NO_POSITIVE_RECEIVABLE', '仅有负额调整记录，无对应正额应收，须人工审批');
  }

  // 若存在单币种净余额仍 > 0，则必须人工审批；允许正负红字调减后净额 <= 0 的单据自动通过
  for (const [currency, cents] of balanceCents) {
    if (cents > 0) {
      requireReview('UNPAID', `币种 ${currency} 仍有未结清应收余额，须人工审批`);
      break;
    }
  }

  const balancesByCurrency = Object.fromEntries(
    [...balanceCents].map(([currency, cents]) => [currency, Math.max(0, cents) / 100])
  );
  const currencies = [...balanceCents.keys()];
  const autoApproved = !reasonCode && currencies.length > 0;
  return {
    hasReceivables: true,
    autoApproved,
    reasonCode,
    reviewReason,
    receivableBalance:
      currencies.length === 1
        ? Math.max(0, balanceCents.get(currencies[0])) / 100
        : autoApproved
          ? 0
          : null,
    balanceCurrency: currencies.length === 1 ? currencies[0] : null,
    balancesByCurrency,
  };
}

module.exports = { assessReceivables, toCents };
