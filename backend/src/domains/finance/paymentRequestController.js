'use strict';

// 应付请款审批单控制器（严格经 services/dataAccess 取模型）
const {
  PaymentRequest,
  PaymentRequestItem,
  Supplier,
  InvoiceTitle,
  CompanyAccount,
  FinanceRecord,
} = require('../../services/dataAccess');
const { ok, fail, asyncHandler, getPagination } = require('../../utils/response');
const auditService = require('../../core/auditService');
const svc = require('./paymentRequestService');

const list = asyncHandler(async (req, res) => {
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const where = {};
  if (req.query.status) where.status = req.query.status;
  if (req.query.supplierId) where.supplierId = Number(req.query.supplierId);
  if (req.query.ourTitleId) where.ourTitleId = Number(req.query.ourTitleId);

  const { count, rows } = await PaymentRequest.findAndCountAll({
    where,
    include: [
      { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
      { model: InvoiceTitle, as: 'ourTitle', attributes: ['id', 'titleName', 'regionType'] },
      {
        model: CompanyAccount,
        as: 'companyAccount',
        attributes: ['id', 'accountName', 'accountNo', 'currency'],
      },
    ],
    order: [['id', 'DESC']],
    offset,
    limit,
  });
  ok(res, { list: rows, total: count, page, pageSize });
});

const get = asyncHandler(async (req, res) => {
  const row = await PaymentRequest.findByPk(req.params.id, {
    include: [
      { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
      {
        model: InvoiceTitle,
        as: 'ourTitle',
        attributes: ['id', 'titleName', 'enName', 'regionType'],
      },
      { model: CompanyAccount, as: 'companyAccount' },
      {
        model: PaymentRequestItem,
        as: 'items',
        include: [
          {
            model: FinanceRecord,
            as: 'financeRecord',
            attributes: ['id', 'description', 'amount', 'paidAmount', 'currency', 'orderId'],
          },
        ],
      },
    ],
  });
  if (!row) return fail(res, '请款单不存在', 1, 404);
  ok(res, row);
});

const create = asyncHandler(async (req, res) => {
  const result = await svc.createPaymentRequest(req.body, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'payment_request_create',
    targetId: result.request.id,
    summary: `发起应付请款 ${result.request.requestNo}（${result.request.currency} ${result.request.totalAmount}）`,
  });
  ok(res, result, '请款单已提交审批');
});

const approve = asyncHandler(async (req, res) => {
  const row = await svc.reviewPaymentRequest(
    req.params.id,
    { approved: true, remark: req.body?.remark },
    req.user
  );
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'payment_request_approve',
    targetId: row.id,
    summary: `批准应付请款 ${row.requestNo}`,
  });
  ok(res, row, '请款单已批准');
});

const reject = asyncHandler(async (req, res) => {
  const row = await svc.reviewPaymentRequest(
    req.params.id,
    { approved: false, remark: req.body?.remark },
    req.user
  );
  ok(res, row, '请款单已驳回');
});

const pay = asyncHandler(async (req, res) => {
  const result = await svc.payPaymentRequest(req.params.id, req.body, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'payment_request_pay',
    targetId: result.request.id,
    summary: `完成请款单 ${result.request.requestNo} 打款核销（水单号：${req.body?.bankRef || '-'}）`,
  });
  ok(res, result, '打款并批量核销成功');
});

module.exports = { list, get, create, approve, reject, pay };
