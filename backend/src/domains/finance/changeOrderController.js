'use strict';

const { FinanceRecord } = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { scopedFindOne } = require('../../middleware/dataScope');
const changeOrderService = require('./changeOrderService');
const auditService = require('../../core/auditService');

const list = asyncHandler(async (req, res) => {
  const data = await changeOrderService.listChangeOrders(req, req.query);
  ok(res, data);
});

const get = asyncHandler(async (req, res) => {
  const data = await changeOrderService.getChangeOrder(req, req.params.id);
  ok(res, data);
});

const create = asyncHandler(async (req, res) => {
  const data = await changeOrderService.createChangeOrder(req, req.body || {});
  ok(res, data, '费用更改单已提交');
});

const approve = asyncHandler(async (req, res) => {
  const data = await changeOrderService.approveChangeOrder(req, req.params.id, req.body || {});
  ok(res, data, `费用更改单已审批通过，已生成 ${data.createdFees.length} 条差额调整记录`);
});

const reject = asyncHandler(async (req, res) => {
  const data = await changeOrderService.rejectChangeOrder(req, req.params.id, req.body || {});
  ok(res, data, '费用更改单已驳回');
});

const cancel = asyncHandler(async (req, res) => {
  const data = await changeOrderService.cancelChangeOrder(req, req.params.id);
  ok(res, data, '费用更改单已撤回');
});

// 标记红字/差额发票已补开完成
const markInvoiceAdjustDone = asyncHandler(async (req, res) => {
  const rec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!rec) return fail(res, '费用记录不存在', 1, 404);
  if (rec.invoiceAdjustStatus !== 'pending') {
    return fail(res, '该记录无需标记红字发票处理完成', 1, 400);
  }
  await rec.update({ invoiceAdjustStatus: 'done' });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'invoice_adjust_done',
    targetId: rec.id,
    summary: `标记费用 #${rec.id} 红字/差额发票已处理完成`,
  });
  ok(res, rec, '已标记为已处理');
});

module.exports = {
  list,
  get,
  create,
  approve,
  reject,
  cancel,
  markInvoiceAdjustDone,
};
