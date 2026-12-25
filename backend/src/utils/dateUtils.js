'use strict';

// 本地日期工具函数（避免 East-8 时区下 toISOString() 导致跨天/跨月少一天）

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toLocalDateString(input = new Date()) {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.trim())) {
    return input.trim().slice(0, 10);
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toLocalMonthCode(input = new Date()) {
  if (typeof input === 'string' && /^\d{4}-\d{2}/.test(input.trim())) {
    return input.trim().slice(0, 7);
  }
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
  }
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

function monthStartDate(periodCode) {
  return `${periodCode}-01`;
}

function monthEndDate(periodCode) {
  const [y, m] = periodCode.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${pad2(m)}-${pad2(lastDay)}`;
}

function nextMonthCode(periodCode) {
  const [y, m] = periodCode.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
}

function prevMonthCode(periodCode) {
  const [y, m] = periodCode.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
}

// 以本地零点为基准计算两个日期相差的天数（到期日 YYYY-MM-DD 按 UTC 解析会偏移）
// 严格日期解析：非法输入返回 null，由调用方返回 400，而非静默回落为今天
function parseLocalDate(input) {
  if (input === undefined || input === null || input === '') return null;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.trim()))
    return input.trim().slice(0, 10);
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  return toLocalDateString(d);
}

function localDayDiff(from, to = new Date()) {
  const s =
    typeof from === 'string' && /^\d{4}-\d{2}-\d{2}/.test(from.trim())
      ? from.trim().slice(0, 10)
      : toLocalDateString(from);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  const end = new Date(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((end - start) / 86400000);
}

function isValidPeriodCode(code) {
  if (!/^\d{4}-\d{2}$/.test(String(code || ''))) return false;
  const m = Number(String(code).slice(5, 7));
  return m >= 1 && m <= 12;
}

module.exports = {
  pad2,
  toLocalDateString,
  toLocalMonthCode,
  monthStartDate,
  monthEndDate,
  nextMonthCode,
  prevMonthCode,
  isValidPeriodCode,
  localDayDiff,
  parseLocalDate,
};
