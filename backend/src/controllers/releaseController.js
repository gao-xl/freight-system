const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const { Order, ReleaseRecord, FinanceRecord } = require('../services/dataAccess');
const { ok, fail, asyncHandler } = require('../utils/response');
const { withTransaction } = require('../services/transaction');
const { Op } = require('sequelize');
const { scopedFindOne, scopedWhere } = require('../middleware/dataScope');
const { assessReceivables } = require('../domains/order/releasePolicy');
const { createReleaseService } = require('../domains/order/releaseService');
const { getCustomerCreditSummary } = require('../services/currencyService');
const auditService = require('../core/auditService');
const events = require('../services/eventBus');
const releaseService = createReleaseService({
  Order,
  ReleaseRecord,
  FinanceRecord,
  withTransaction,
  scopedWhere,
});

// P0 放单越权修复：ReleaseRecord 无隔离列，全部以关联 Order 的可见性作为归属判定，
// 防止持 release 权限的用户对其它小组订单申请放单或在审批中放行他组单证。
async function assertOrderVisible(req, orderId) {
  if (orderId == null) return false;
  const order = await scopedFindOne(req, Order, { id: orderId });
  return !!order;
}

// 放单申请列表（按订单）
const list = asyncHandler(async (req, res) => {
  const { orderId } = req.query;
  // P0 越权修复：传入 orderId 时必须确认该订单对当前用户可见
  if (orderId && !(await assertOrderVisible(req, orderId)))
    return fail(res, '订单不存在或无权访问', 1, 404);
  let where;
  if (orderId) {
    where = { orderId };
  } else {
    // ReleaseRecord 本身没有 groupId/ownerId，必须通过可见订单集合收敛。
    const visibleOrderIds = await Order.findAll({
      where: await scopedWhere(req, {}),
      attributes: ['id'],
      raw: true,
    }).then((rows) => rows.map((row) => row.id));
    where = { orderId: { [Op.in]: visibleOrderIds.length ? visibleOrderIds : [0] } };
  }
  const rows = await ReleaseRecord.findAll({ where, order: [['id', 'DESC']] });
  ok(res, rows);
});

// 申请放单：逐笔核销完成可自动批准，其余转人工核验。
const apply = asyncHandler(async (req, res) => {
  const { record, assessment } = await releaseService.apply(req, req.body);
  if (!assessment.autoApproved && record.approvalStatus === 'pending') {
    events.emit('release.pending_approval', {
      releaseId: record.id,
      orderId: record.orderId,
      assessment,
    });
    // 异步推送放单审批卡片至已启用的协同平台，失败不影响放单事务结果
    Order.findByPk(record.orderId, { attributes: ['id', 'orderNo'] })
      .then((order) => {
        const imManager = require('../integrations/im/imManager');
        return imManager.dispatchApprovalCard({ record, order, assessment });
      })
      .catch(() => {});
  }
  ok(
    res,
    { ...record.toJSON(), ...assessment },
    assessment.autoApproved ? '应收逐笔核销完成，申请已自动批准，待实际交付' : '申请已提交人工审批'
  );
});

// 审批放单（事务）
const approve = asyncHandler(async (req, res) => {
  const rec = await releaseService.decide(req, req.params.id, req.body);
  ok(res, rec, rec.approvalStatus === 'approved' ? '放单已批准，待实际交付' : '放单已驳回');
});

// 批量审批放单：POST /release/batch-approve { ids: [], approve, remark }
const batchApprove = asyncHandler(async (req, res) => {
  const { approve = true, remark } = req.body;
  const ids = [
    ...new Set(
      (Array.isArray(req.body?.ids) ? req.body.ids : String(req.body?.ids || '').split(','))
        .map(Number)
        .filter((n) => Number.isSafeInteger(n) && n > 0)
    ),
  ];
  if (!ids.length) return fail(res, '请选择放单记录', 1, 400);
  const succeeded = [];
  const failed = [];
  for (const id of ids) {
    try {
      await releaseService.decide(req, id, { approve, remark });
      succeeded.push(id);
    } catch (e) {
      failed.push({ id, reason: e.message || '审批失败' });
    }
  }
  ok(
    res,
    { succeeded, failed, total: succeeded.length + failed.length },
    `批量审批完成：成功 ${succeeded.length} 条，失败 ${failed.length} 条`
  );
});

// 放单记录（含订单、应收评估、客户信用与超期欠款提示）
const records = asyncHandler(async (req, res) => {
  if (!(await assertOrderVisible(req, req.params.id)))
    return fail(res, '订单不存在或无权访问', 1, 404);
  const recs = await ReleaseRecord.findAll({
    where: { orderId: req.params.id },
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo', 'releaseStatus'] }],
    order: [['id', 'DESC']],
  });
  const rows = await FinanceRecord.findAll({
    where: { orderId: req.params.id, ...CUSTOMER_RECEIVABLE },
  });
  const order = await Order.findByPk(req.params.id, {
    attributes: ['id', 'orderNo', 'customerId', 'releaseStatus'],
  });
  const customerCredit = order?.customerId
    ? await getCustomerCreditSummary(order.customerId)
    : null;
  ok(res, { order, ...assessReceivables(rows), customerCredit, records: recs });
});

// 撤销放单批准：POST /orders/:id/release/revoke { reason }
const revoke = asyncHandler(async (req, res) => {
  const { record, order } = await releaseService.revoke(req, req.params.id, req.body);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'release',
    action: 'release_revoke',
    targetId: record.id,
    summary: `撤销订单 ${order.orderNo} 放单批准，原因：${record.revokeReason}`,
  });
  ok(res, { record, orderReleaseStatus: order.releaseStatus }, '已撤销放单批准');
});

// 登记实际交付凭证：POST /orders/:id/release/deliver { deliveryMethod, deliveryRef, deliveryRemark }
const deliver = asyncHandler(async (req, res) => {
  const { record, order } = await releaseService.deliver(req, req.params.id, req.body);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'release',
    action: 'release_deliver',
    targetId: record.id,
    summary: `订单 ${order.orderNo} 已完成实际交付（${record.deliveryMethod}${record.deliveryRef ? ` / ${record.deliveryRef}` : ''}）`,
  });
  ok(res, { record, orderReleaseStatus: order.releaseStatus }, '已登记实际交付');
});

module.exports = { list, apply, approve, batchApprove, records, revoke, deliver };
