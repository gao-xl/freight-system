'use strict';

// 全局订单-财务-放单跨域锁排序守卫（防止并发审批与改费/水单核销互相覆盖或死锁）
// 约定加锁顺序：Order (按 id 升序) → ReleaseRecord → FinanceRecord → PaymentReceipt → PaymentRecord
const { Order } = require('../models');
const { withTransaction } = require('../services/transaction');

function normalizeOrderIds(orderIds) {
  const list = Array.isArray(orderIds) ? orderIds : [orderIds];
  return [
    ...new Set(
      list.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ].sort((a, b) => a - b);
}

/**
 * 在事务内按升序依次对多个 Order 加行级排他锁 (FOR UPDATE)，再执行回调。
 */
async function withOrdersLock(orderIds, fn, deps = {}) {
  const ids = normalizeOrderIds(orderIds);
  const runTx = deps.withTransaction || withTransaction;
  const OrderModel = deps.Order || Order;

  return runTx(async (transaction) => {
    const lockedOrders = [];
    for (const id of ids) {
      const order = await OrderModel.findByPk(id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (order) lockedOrders.push(order);
    }
    return fn(transaction, lockedOrders);
  });
}

/**
 * 在事务内对单个 Order 加行级排他锁 (FOR UPDATE)，再执行回调。
 */
async function withOrderLock(orderId, fn, deps = {}) {
  const id = Number(orderId);
  if (!Number.isSafeInteger(id) || id <= 0) {
    const runTx = deps.withTransaction || withTransaction;
    return runTx(async (transaction) => fn(transaction, null));
  }
  return withOrdersLock([id], (transaction, orders) => fn(transaction, orders[0] || null), deps);
}

module.exports = {
  normalizeOrderIds,
  withOrdersLock,
  withOrderLock,
};
