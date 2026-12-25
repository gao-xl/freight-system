'use strict';

// 金额统一工具：十进制“四舍五入（远离零）”到分，统一阈值与上限。
// 处理 2.675 这类二进制浮点边界：先按十进制字符串放大 100 倍再取整。
const MAX_AMOUNT = 99999999999999.99; // DECIMAL(15,2) 上限
const AMOUNT_EPSILON = 0.001; // 十分之一分：判断“已结清/可忽略余额”的统一阈值

function round2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  const cents = Math.round(Number(`${Math.abs(n)}e2`));
  return Number(`${sign * cents}e-2`);
}

function isValidAmount(value) {
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= MAX_AMOUNT;
}

// 严格转“分”：只允许最多 2 位小数，超限/非法返回 null
function toCents(value) {
  const n = Number(value);
  if (!isValidAmount(n)) return null;
  const scaled = n * 100;
  const rounded = Math.round(Number(`${Math.abs(n)}e2`)) * (n < 0 ? -1 : 1);
  if (!Number.isSafeInteger(rounded) || Math.abs(scaled - rounded) > 1e-6) return null;
  return rounded;
}

function fromCents(cents) {
  if (!Number.isFinite(Number(cents)) || !Number.isSafeInteger(Number(cents))) return 0;
  return round2(Number(cents) / 100);
}

function isSettled(amount, paidAmount) {
  return Math.abs(Number(amount || 0) - Number(paidAmount || 0)) <= AMOUNT_EPSILON;
}

module.exports = {
  MAX_AMOUNT,
  AMOUNT_EPSILON,
  round2,
  isValidAmount,
  toCents,
  fromCents,
  isSettled,
};
