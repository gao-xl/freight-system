'use strict';

const { hasPermission } = require('../../services/permissionService');

function reject(message, status) {
  return Object.assign(new Error(message), { status });
}

async function userHasPerm(req, module, action, deps = {}) {
  const user = req?.user;
  if (!user) return false;
  if (user.role === 'admin') return true;
  const checker = deps.hasPermission || hasPermission;
  if (!user.id) return false;
  return Boolean(await checker(user.id, module, action));
}

/**
 * 锁费防护：费用锁定 (feeStatus === 'locked') 后，普通操作员禁止改删；仅持有 finance:unlock 者可调整。
 */
async function assertFeeUnlockedForUser(req, rec, deps = {}) {
  if (!rec || rec.feeStatus !== 'locked') return;
  const canUnlock = await userHasPerm(req, 'finance', 'unlock', deps);
  if (!canUnlock) {
    throw reject('费用已由财务锁定，操作员禁止修改或删除，请联系财务解锁', 403);
  }
}

/**
 * 防止无权限用户在通用编辑/批量更新接口直接伪造 feeStatus='locked'
 */
async function assertFeeStatusTransitionAllowed(req, body, deps = {}) {
  if (!body || body.feeStatus === undefined) return;
  if (body.feeStatus === 'locked' || body.feeStatus === 'confirmed') {
    const canLock = await userHasPerm(req, 'finance', 'lock', deps);
    if (!canLock) {
      throw reject('无权执行锁费状态变更，请使用财务锁费操作', 403);
    }
  }
}

function computeNextAmount(rec, body) {
  if (!body) return Number(rec?.amount || 0);
  if (body.unitPrice != null && body.unitPrice !== '') {
    const p = Number(body.unitPrice);
    const q =
      body.quantity != null && body.quantity !== ''
        ? Number(body.quantity)
        : Number(rec?.quantity ?? 1);
    if (Number.isFinite(p) && Number.isFinite(q)) {
      return Number((p * q).toFixed(2));
    }
  }
  if (body.amount != null && body.amount !== '') return Number(body.amount);
  return Number(rec?.amount || 0);
}

/**
 * 放单锁定防护：订单处于 approved 或 delivered 状态时，禁止直接新增、上调、删除或红冲应收费用；
 * 须先撤销放单批准后才能调整应收。
 */
function assertOrderNotReleaseLocked(order, action, rec = null, body = null) {
  if (!order || !['approved', 'delivered'].includes(order.releaseStatus)) return;
  const direction = rec?.direction || body?.direction;
  if (direction && direction !== 'receivable') return;

  if (action === 'create') {
    throw reject('订单已批准放单或已交付，禁止新增应收费用，请先撤销放单批准', 409);
  }
  if (action === 'delete' || action === 'reverse') {
    throw reject('订单已批准放单或已交付，禁止删除或红冲应收记录，请先撤销放单批准', 409);
  }
  if (action === 'update' && rec) {
    const oldAmt = Number(rec.amount || 0);
    const nextAmt = computeNextAmount(rec, body);
    const oldPaid = Number(rec.paidAmount || 0);
    const nextPaid = body?.paidAmount != null ? Number(body.paidAmount) : oldPaid;
    const currencyChanged =
      body?.currency != null &&
      String(body.currency).toUpperCase() !== String(rec.currency || '').toUpperCase();
    const reopenedPaidStatus =
      rec.status === 'paid' && body?.status != null && body.status !== 'paid';

    if (
      nextAmt > oldAmt + 0.001 ||
      nextPaid < oldPaid - 0.001 ||
      currencyChanged ||
      reopenedPaidStatus
    ) {
      throw reject(
        '订单已批准放单或已交付，禁止上调应收、调低已收或变更币种/状态，请先撤销放单批准',
        409
      );
    }
  }
}

module.exports = {
  assertFeeUnlockedForUser,
  assertFeeStatusTransitionAllowed,
  assertOrderNotReleaseLocked,
  computeNextAmount,
};
