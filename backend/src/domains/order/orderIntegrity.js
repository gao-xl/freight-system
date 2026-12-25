'use strict';

// 订单实体完整性守卫（纯函数，无数据库依赖）
// 统一口径：订单进入终态后冻结；有下游账务/单证引用的订单不可删除；已放单/已收付/已开票的订单不可直接取消。

const RELEASING = ['pending', 'approved', 'delivered'];

// 冻结订单后仍允许修改的字段（纯备注类，不影响任何账务/单证口径）
const FROZEN_EDITABLE_FIELDS = new Set(['remark']);

const DOWNSTREAM_LABELS = {
  finance: '费用记录',
  invoice: '发票',
  booking: '订舱',
  customs: '报关单',
  billOfLading: '提单',
  container: '箱记录',
  release: '放单记录',
  allocation: '核销明细',
  commission: '佣金记录',
};

const RELEASE_LABELS = {
  pending: '放单审批中',
  approved: '已批准放单',
  delivered: '单证已交付',
};

function reject(message, status = 409) {
  return Object.assign(new Error(message), { status });
}

// ── 终态冻结 ──

function freezeReason(order) {
  if (!order) return '';
  if (order.releaseStatus === 'delivered') return '订单单证已交付';
  if (order.releaseStatus === 'approved') return '订单已批准放单';
  if (order.status === 'cancelled') return '订单已取消';
  if (order.status === 'completed') return '订单已完结';
  return '';
}

function isOrderFrozen(order) {
  return !!freezeReason(order);
}

function assertOrderNotFrozen(order, action = '修改') {
  const reason = freezeReason(order);
  if (reason) throw reject(`${reason}，禁止${action}`, 409);
  return true;
}

function normalizeValue(value) {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
    return text;
  }
  return String(value);
}

function sameValue(current, next) {
  const a = normalizeValue(current);
  const b = normalizeValue(next);
  if (a === null || b === null) return a === b;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (typeof a === 'number' || typeof b === 'number') {
    // 一侧为日期对象、另一侧为日期字符串（如 2026-01-02 / ISO 串）时按时间戳比较
    const asTime = (v) => (typeof v === 'number' ? v : Date.parse(v));
    const ta = asTime(a);
    const tb = asTime(b);
    return Number.isFinite(ta) && Number.isFinite(tb) && ta === tb;
  }
  return a === b;
}

// 计算请求体相对当前记录真正发生变化的字段（忽略原值回传的字段）
function changedKeys(record, body) {
  const current = record && typeof record.get === 'function' ? record.get() : record || {};
  const changed = [];
  for (const key of Object.keys(body || {})) {
    if (key === 'version') continue;
    if (!(key in current)) continue;
    if (!sameValue(current[key], body[key])) changed.push(key);
  }
  return changed;
}

// 订单终态后仅允许修改备注类字段，其余实质字段（MBL/箱封号/毛重等）一律拒绝
function assertOrderPatchAllowed(order, body) {
  if (!isOrderFrozen(order)) return true;
  const blocked = changedKeys(order, body).filter((key) => !FROZEN_EDITABLE_FIELDS.has(key));
  if (blocked.length) {
    throw reject(`${freezeReason(order)}，禁止修改字段：${blocked.join('、')}`, 409);
  }
  return true;
}

// ── 取消 ──
// refs: { paidCount, invoicedCount } —— 已放单、已有实收/实付、已开票的订单不能被直接置为取消
function assertOrderCancellable(order, refs = {}) {
  if (!order) return true;
  if (RELEASING.includes(order.releaseStatus)) {
    throw reject(
      `订单${RELEASE_LABELS[order.releaseStatus]}，禁止直接取消；请先撤销放单申请/批准`,
      409
    );
  }
  if (Number(refs.paidCount || 0) > 0) {
    throw reject('订单已有实收/实付核销记录，禁止直接取消；请先由财务冲销相关收付款', 409);
  }
  if (Number(refs.lockedCount || 0) > 0) {
    throw reject('订单存在已锁费记录，禁止直接取消；请先解锁费用', 409);
  }
  if (Number(refs.invoicedCount || 0) > 0) {
    throw reject('订单已开具发票，禁止直接取消；请先作废相关发票', 409);
  }
  if (Number(refs.commissionCount || 0) > 0) {
    throw reject(
      `订单关联 ${refs.commissionCount} 条未作废佣金记录，禁止直接取消；请先在佣金模块作废待确认记录`,
      409
    );
  }
  return true;
}

// ── 删除 ──
// refsByOrder: { [orderId]: { finance, invoice, booking, customs, billOfLading, container, release, allocation } }
function assertOrdersRemovable(orders, refsByOrder = {}) {
  const list = (Array.isArray(orders) ? orders : [orders]).filter(Boolean);
  const blocked = [];
  for (const order of list) {
    const reasons = [];
    if (order.status === 'completed') reasons.push('订单已完结');
    else if (order.status === 'confirmed' || order.status === 'in_progress') {
      reasons.push(`订单已进入执行流程（${order.status}），不可直接删除`);
    } else if (order.releaseStatus === 'approved' || order.releaseStatus === 'delivered') {
      reasons.push(RELEASE_LABELS[order.releaseStatus]);
    } else if (order.releaseStatus && order.releaseStatus !== 'none') {
      reasons.push(RELEASE_LABELS[order.releaseStatus] || '放单处理中');
    }
    const refs = refsByOrder[order.id] || {};
    const refParts = Object.keys(DOWNSTREAM_LABELS)
      .filter((key) => Number(refs[key] || 0) > 0)
      .map((key) => `${DOWNSTREAM_LABELS[key]} ${refs[key]} 条`);
    // 已取消订单在没有任何下游引用时允许清理；其余状态一旦产生下游账务/单证即不可删除
    if (refParts.length) reasons.push(`已关联${refParts.join('、')}`);
    if (reasons.length) blocked.push({ id: order.id, orderNo: order.orderNo, reasons });
  }
  if (blocked.length) {
    const detail = blocked
      .map((b) => `${b.orderNo || `订单 #${b.id}`}（${b.reasons.join('；')}）`)
      .join('；');
    throw reject(`以下订单不可删除：${detail}。已产生业务的订单请改用“取消”`, 409);
  }
  return true;
}

module.exports = {
  FROZEN_EDITABLE_FIELDS,
  DOWNSTREAM_LABELS,
  freezeReason,
  isOrderFrozen,
  assertOrderNotFrozen,
  changedKeys,
  assertOrderPatchAllowed,
  assertOrderCancellable,
  assertOrdersRemovable,
};
