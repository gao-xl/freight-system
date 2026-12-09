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
      if (['approved', 'delivered'].includes(order.releaseStatus)) reject('该订单已批准或已交付');
      const pending = await ReleaseRecord.findOne({
        where: { orderId: order.id, approvalStatus: 'pending' },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (pending) reject('已有待审批申请，请勿重复提交');
      const rows = await FinanceRecord.findAll({
        where: { orderId: order.id, direction: 'receivable' },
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
          approvalStatus: assessment.autoApproved ? 'approved' : 'pending',
          receivableBalance: assessment.receivableBalance,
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
      await record.update(
        {
          approvalStatus: approve ? 'approved' : 'rejected',
          approverId: req.user.id,
          approverName: req.user.name || req.user.username,
          approvedAt: new Date(),
          // 保留申请备注；现有表结构暂以带标签的文本保存审批意见。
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

  return { apply, decide };
}

module.exports = { createReleaseService };
