const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const { assessReceivables } = require('./releasePolicy');

function reject(message, status = 409) {
  throw Object.assign(new Error(message), { status });
}

// 注入数据访问依赖，规则与事务编排可在不连接数据库的情况下测试。
function createReleaseService({
  Order,
  ReleaseRecord,
  FinanceRecord,
  withTransaction,
  scopedWhere,
}) {
  async function lockOrder(req, id, transaction) {
    const order = await Order.findOne({
      where: await scopedWhere(req, { id }),
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!order) reject('订单不存在或无权访问', 404);
    return order;
  }

  async function apply(req, input) {
    if (!req.user?.id) reject('请重新登录', 401);
    const releaseType = input.releaseType || 'original';
    if (!['original', 'telex', 'seaway'].includes(releaseType)) reject('放单方式无效', 400);
    if (String(input.releaseNo || '').length > 50) reject('放单号不能超过 50 字', 400);
    return withTransaction(async (transaction) => {
      const order = await lockOrder(req, req.params.id, transaction);
      if (order.status === 'cancelled') reject('订单已取消，不能发起放单申请', 409);
      if (['approved', 'delivered'].includes(order.releaseStatus)) reject('该订单已批准或已交付');
      const pending = await ReleaseRecord.findOne({
        where: { orderId: order.id, approvalStatus: 'pending' },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (pending) reject('已有待审批申请，请勿重复提交');
      const rows = await FinanceRecord.findAll({
        where: { orderId: order.id, ...CUSTOMER_RECEIVABLE },
        order: [['id', 'ASC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      const assessment = assessReceivables(rows);
      const record = await ReleaseRecord.create(
        {
          orderId: order.id,
          releaseType,
          releaseNo: input.releaseNo,
          operatorId: req.user.id,
          operatorName: req.user.name || req.user.username,
          applyRemark: input.remark || null,
          approvalStatus: assessment.autoApproved ? 'approved' : 'pending',
          approvedAt: assessment.autoApproved ? new Date() : null,
          reviewedAt: assessment.autoApproved ? new Date() : null,
          reviewRemark: assessment.autoApproved ? '系统核验应收全部核销自动批准' : null,
          receivableBalance: assessment.receivableBalance,
          snapshotByCurrency: JSON.stringify(assessment.balancesByCurrency || {}),
          remark: input.remark,
        },
        { transaction }
      );
      await order.update(
        { releaseStatus: assessment.autoApproved ? 'approved' : 'pending' },
        { transaction }
      );
      return { record, assessment };
    });
  }

  async function decide(req, id, input) {
    if (!req.user?.id) reject('请重新登录', 401);
    const approve = input.approve ?? true;
    if (typeof approve !== 'boolean') reject('审批结果必须为布尔值', 400);
    const reason = String(input.remark || '').trim();
    if (!reason || reason.length > 255) reject('请填写 1–255 字的审批意见', 400);
    return withTransaction(async (transaction) => {
      // 统一采用 Order → ReleaseRecord 的加锁顺序，单条与批量共用同一入口。
      const reference = await ReleaseRecord.findByPk(id, { transaction });
      if (!reference) reject('放单记录不存在或无权访问', 404);
      const order = await lockOrder(req, reference.orderId, transaction);
      const record = await ReleaseRecord.findByPk(id, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!record || record.orderId !== order.id) reject('放单记录不存在或无权访问', 404);
      if (record.approvalStatus !== 'pending') reject('该记录已处理，请刷新');
      if (!record.operatorId) reject('原申请人信息缺失，请核验历史记录');
      if (String(record.operatorId) === String(req.user.id))
        reject('申请人不能审批自己的放单申请', 403);
      if (['approved', 'delivered'].includes(order.releaseStatus)) reject('该订单已批准或已交付');
      if (approve && order.status === 'cancelled')
        reject('订单已取消，不能批准放单；请驳回该申请', 409);
      const now = new Date();
      await record.update(
        {
          approvalStatus: approve ? 'approved' : 'rejected',
          approverId: req.user.id,
          approverName: req.user.name || req.user.username,
          approvedAt: now,
          reviewedBy: req.user.id,
          reviewedAt: now,
          reviewRemark: reason,
          // 兼容保留旧版 remark 拼接展示
          remark: [record.remark, `[${approve ? '审批通过' : '审批驳回'}] ${reason}`]
            .filter(Boolean)
            .join('\n'),
        },
        { transaction }
      );
      await order.update({ releaseStatus: approve ? 'approved' : 'none' }, { transaction });
      return record;
    });
  }

  // 撤销放单批准（仅 approved 状态可撤销；delivered 已实际交付不可撤销）
  async function revoke(req, orderId, input = {}) {
    if (!req.user?.id) reject('请重新登录', 401);
    const reason = String(input.reason || '').trim();
    if (!reason || reason.length > 255) reject('请填写 1–255 字的撤销原因', 400);
    return withTransaction(async (transaction) => {
      const order = await lockOrder(req, orderId, transaction);
      if (order.releaseStatus === 'delivered') reject('单证已实际交付，不可撤销放单');
      if (order.releaseStatus !== 'approved') reject('当前订单未处于已批准放单状态');

      const record = await ReleaseRecord.findOne({
        where: { orderId: order.id, approvalStatus: 'approved' },
        order: [['id', 'DESC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!record) reject('未找到已批准的放单记录', 404);

      const now = new Date();
      await record.update(
        {
          approvalStatus: 'revoked',
          revokedBy: req.user.id,
          revokedAt: now,
          revokeReason: reason,
        },
        { transaction }
      );
      await order.update({ releaseStatus: 'none' }, { transaction });
      return { record, order };
    });
  }

  // 登记实际交付凭证（仅 approved 状态可交付 → delivered）
  async function deliver(req, orderId, input = {}) {
    if (!req.user?.id) reject('请重新登录', 401);
    const method = input.deliveryMethod || null;
    if (method && !['original', 'telex', 'seaway'].includes(method)) {
      reject('交付方式无效', 400);
    }
    const deliveryRef = input.deliveryRef ? String(input.deliveryRef).trim() : null;
    const deliveryRemark = input.deliveryRemark ? String(input.deliveryRemark).trim() : null;
    if (deliveryRef && deliveryRef.length > 100) reject('交付单据号/快递单号不能超过 100 字', 400);
    if (deliveryRemark && deliveryRemark.length > 255) reject('交付备注不能超过 255 字', 400);

    return withTransaction(async (transaction) => {
      const order = await lockOrder(req, orderId, transaction);
      if (order.status === 'cancelled') reject('订单已取消，不能登记放单交付', 409);
      if (order.releaseStatus !== 'approved') reject('仅已批准放单的订单可登记实际交付');

      const record = await ReleaseRecord.findOne({
        where: { orderId: order.id, approvalStatus: 'approved' },
        order: [['id', 'DESC']],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!record) reject('未找到已批准的放单记录', 404);

      const now = new Date();
      await record.update(
        {
          deliveredBy: req.user.id,
          deliveredAt: now,
          deliveryMethod: method || record.releaseType || 'original',
          deliveryRef,
          deliveryRemark,
        },
        { transaction }
      );
      await order.update({ releaseStatus: 'delivered' }, { transaction });
      return { record, order };
    });
  }

  return { apply, decide, revoke, deliver };
}

module.exports = { createReleaseService };
