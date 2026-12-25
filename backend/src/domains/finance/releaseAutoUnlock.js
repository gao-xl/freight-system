'use strict';

const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// v1.2 反向联动：应收全部核销完成后，自动复核并解锁订单挂起的待审批放单。
// 水单拆分核销与旧入口直接核销共用本入口，保证两条核销轨道的放单解锁行为一致。

async function autoUnlockPendingReleases(
  orderIds,
  {
    remark = '应收已全部核销，系统自动联动解锁放单',
    event = 'release.auto_unlocked',
    meta = {},
  } = {},
  deps = {}
) {
  const da = require('../../services/dataAccess');
  const FinanceModel = deps.FinanceRecord || da.FinanceRecord;
  const OrderModel = deps.Order || da.Order;
  const ReleaseModel = deps.ReleaseRecord || da.ReleaseRecord;
  const emit = deps.emit || require('../../services/eventBus').emit;
  const { assessReceivables } = require('../order/releasePolicy');
  const { isModuleEnabled } = require('../../services/uiConfigService');
  const isCustomMock = Boolean(
    (deps.FinanceRecord && deps.FinanceRecord !== da.FinanceRecord) ||
      (deps.Order && deps.Order !== da.Order) ||
      (deps.ReleaseRecord && deps.ReleaseRecord !== da.ReleaseRecord)
  );
  const useLock = !isCustomMock;
  const { withOrderLock } = useLock ? require('../../core/orderLock') : {};

  const ids = [...new Set((Array.isArray(orderIds) ? orderIds : [orderIds]).map(Number))]
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .sort((a, b) => a - b);
  if (!ids.length) return [];
  if (!(await isModuleEnabled('release_lock'))) return [];

  const unlocked = [];
  for (const orderId of ids) {
    if (useLock) {
      let releaseId = null;
      await withOrderLock(orderId, async (transaction, lockedOrder) => {
        if (
          !lockedOrder ||
          lockedOrder.status === 'cancelled' ||
          ['approved', 'delivered'].includes(lockedOrder.releaseStatus)
        ) {
          return;
        }
        const pending = await ReleaseModel.findOne({
          where: { orderId, approvalStatus: 'pending' },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!pending) return;
        const rows = await FinanceModel.findAll({
          where: { orderId, ...CUSTOMER_RECEIVABLE },
          order: [['id', 'ASC']],
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!assessReceivables(rows).autoApproved) return;
        const now = new Date();
        await pending.update(
          {
            approvalStatus: 'approved',
            approvedAt: now,
            reviewedAt: now,
            reviewRemark: remark,
          },
          { transaction }
        );
        await OrderModel.update(
          { releaseStatus: 'approved' },
          { where: { id: orderId }, transaction }
        );
        releaseId = pending.id;
      });
      if (releaseId != null) {
        emit(event, { orderId, releaseId, ...meta });
        unlocked.push(orderId);
      }
      continue;
    }

    const order = await OrderModel.findByPk(orderId);
    if (
      !order ||
      order.status === 'cancelled' ||
      ['approved', 'delivered'].includes(order.releaseStatus)
    ) {
      continue;
    }
    const pending = await ReleaseModel.findOne({
      where: { orderId, approvalStatus: 'pending' },
    });
    if (!pending) continue;
    const rows = await FinanceModel.findAll({
      where: { orderId, ...CUSTOMER_RECEIVABLE },
      order: [['id', 'ASC']],
    });
    if (!assessReceivables(rows).autoApproved) continue;
    const now = new Date();
    await pending.update({
      approvalStatus: 'approved',
      approvedAt: now,
      reviewedAt: now,
      reviewRemark: remark,
    });
    await OrderModel.update({ releaseStatus: 'approved' }, { where: { id: orderId } });
    emit(event, { orderId, releaseId: pending.id, ...meta });
    unlocked.push(orderId);
  }
  return unlocked;
}

module.exports = { autoUnlockPendingReleases };
