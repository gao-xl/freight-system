'use strict';

// 订舱业务门禁（单个新建 / 复制 / 批量生成共用，避免批量入口绕过管控）
const { assertCustomerCreditAllowed } = require('../../services/currencyService');
const { assertOrderNotFrozen } = require('./orderIntegrity');

/**
 * 正式订舱前校验：
 *  1. 订单未处于终态（已放单/已交付/已完结/已取消）
 *  2. 客户未停用/未列入黑名单，且未触发信用额度或逾期硬拦截
 * 任一不满足即抛错（冻结 409；黑名单 403；信用超限 409，带 creditBlocked / creditSummary）。
 */
async function assertBookingAllowed(order, { allowOverride = false } = {}) {
  if (!order) {
    throw Object.assign(new Error('关联订单不存在或无权访问'), { status: 404 });
  }
  assertOrderNotFrozen(order, '新建订舱');
  if (order.customerId) {
    await assertCustomerCreditAllowed(order.customerId, { action: 'booking', allowOverride });
  }
  return true;
}

module.exports = { assertBookingAllowed };
