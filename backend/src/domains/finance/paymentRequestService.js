'use strict';

// 应付请款审批单领域服务：发起请款 -> 经理/财务审批（禁自审）-> 出纳批量打款核销
const { Op } = require('sequelize');
const defaultModels = require('../../models');
const { round2, AMOUNT_EPSILON } = require('../../utils/money');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const { toLocalDateString, parseLocalDate } = require('../../utils/dateUtils');
const { genCode } = require('../../utils/response');

function httpError(message, status = 400, code = 'PAYMENT_REQUEST_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function resolveDeps(deps = {}) {
  return {
    PaymentRequest: deps.PaymentRequest || defaultModels.PaymentRequest,
    PaymentRequestItem: deps.PaymentRequestItem || defaultModels.PaymentRequestItem,
    FinanceRecord: deps.FinanceRecord || defaultModels.FinanceRecord,
    Invoice: deps.Invoice || defaultModels.Invoice,
    PaymentRecord: deps.PaymentRecord || defaultModels.PaymentRecord,
    PaymentAllocation: deps.PaymentAllocation || defaultModels.PaymentAllocation,
    sequelize: Object.prototype.hasOwnProperty.call(deps, 'sequelize')
      ? deps.sequelize
      : defaultModels.sequelize,
    assertDateOpen: deps.assertPaymentDateEditable || assertPaymentDateEditable,
  };
}

async function createPaymentRequest(payload = {}, actor = {}, deps = {}) {
  const { PaymentRequest, PaymentRequestItem, FinanceRecord, Invoice, sequelize } =
    resolveDeps(deps);
  const {
    supplierId,
    ourTitleId = null,
    companyAccountId = null,
    items = [],
    remark = '',
  } = payload;

  if (!supplierId) throw httpError('请指定收款供应商');
  if (!Array.isArray(items) || !items.length) throw httpError('请至少选择一笔应付费用发起请款');

  const feeIds = [...new Set(items.map((it) => Number(it.financeRecordId)).filter(Boolean))];
  if (!feeIds.length) throw httpError('请款明细缺少有效的费用记录 ID');

  const fees = await FinanceRecord.findAll({ where: { id: { [Op.in]: feeIds } } });
  const feeMap = new Map(fees.map((f) => [Number(f.id), f]));

  let currency = null;
  let totalAmount = 0;
  const normalizedItems = [];

  for (const raw of items) {
    const fid = Number(raw.financeRecordId);
    const fee = feeMap.get(fid);
    if (!fee) throw httpError(`费用记录 #${fid} 不存在`, 404);
    if (fee.direction !== 'payable')
      throw httpError(`费用记录 #${fid} 不是应付费用，不能发起付款请款`);
    if (Number(fee.counterpartyId) !== Number(supplierId)) {
      throw httpError(`费用记录 #${fid} 不属于所选供应商，禁止混单请款`);
    }
    const feeCur = String(fee.currency || 'CNY').toUpperCase();
    if (!currency) currency = feeCur;
    else if (currency !== feeCur) throw httpError('同一张请款单必须为相同币种，请拆分请款');

    const openAmt = round2(Number(fee.amount || 0) - Number(fee.paidAmount || 0));
    const reqAmt = round2(raw.amount !== undefined ? Number(raw.amount) : openAmt);
    if (!Number.isFinite(reqAmt) || reqAmt <= 0) throw httpError(`费用 #${fid} 请款金额必须大于 0`);
    if (reqAmt - openAmt > AMOUNT_EPSILON) {
      throw httpError(`费用 #${fid} 请款金额（${reqAmt}）超出未付余额（${openAmt}）`);
    }
    totalAmount = round2(totalAmount + reqAmt);
    normalizedItems.push({
      financeRecordId: fid,
      orderId: fee.orderId || null,
      amount: reqAmt,
      remark: raw.remark ? String(raw.remark).slice(0, 255) : null,
    });
  }

  let hasInputInvoice = false;
  if (Invoice && typeof Invoice.count === 'function') {
    const invCount = await Invoice.count({
      where: {
        invoiceType: 'payable',
        supplierId: Number(supplierId),
        status: { [Op.in]: ['issued', 'paid'] },
      },
    }).catch(() => 0);
    hasInputInvoice = invCount > 0;
  }

  const runInTx = async (t) => {
    const txOpt = t ? { transaction: t } : {};
    const request = await PaymentRequest.create(
      {
        requestNo: genCode('PRQ'),
        supplierId: Number(supplierId),
        ourTitleId: ourTitleId || null,
        companyAccountId: companyAccountId || null,
        currency,
        totalAmount,
        status: 'pending_approval',
        applicantId: actor.id || null,
        hasInputInvoice,
        remark: remark || null,
        groupId: actor.groupId || null,
        ownerId: actor.id || null,
      },
      txOpt
    );
    await PaymentRequestItem.bulkCreate(
      normalizedItems.map((it) => ({ ...it, requestId: request.id })),
      txOpt
    );
    return request;
  };

  const created =
    sequelize && typeof sequelize.transaction === 'function'
      ? await sequelize.transaction(runInTx)
      : await runInTx(null);

  return { request: created, items: normalizedItems };
}

async function reviewPaymentRequest(id, { approved, remark = '' }, actor = {}, deps = {}) {
  const { PaymentRequest } = resolveDeps(deps);
  const reqRow = await PaymentRequest.findByPk(id);
  if (!reqRow) throw httpError('请款单不存在', 404);
  if (reqRow.status !== 'pending_approval') {
    throw httpError(`当前状态（${reqRow.status}）不可审批`, 409);
  }
  if (reqRow.applicantId && actor.id && String(reqRow.applicantId) === String(actor.id)) {
    throw httpError('禁止申请人自行审批本人的付款请款单', 403, 'SELF_APPROVAL_FORBIDDEN');
  }
  await reqRow.update({
    status: approved ? 'approved' : 'rejected',
    approverId: actor.id || null,
    approvedAt: new Date(),
    approveRemark: String(remark || '').slice(0, 255) || null,
    version: (reqRow.version || 0) + 1,
  });
  return reqRow;
}

async function payPaymentRequest(id, payload = {}, actor = {}, deps = {}) {
  const {
    PaymentRequest,
    PaymentRequestItem,
    FinanceRecord,
    PaymentRecord,
    PaymentAllocation,
    sequelize,
    assertDateOpen,
  } = resolveDeps(deps);

  const paidDateStr = payload.paidAt
    ? parseLocalDate(payload.paidAt)
    : toLocalDateString(new Date());
  if (!paidDateStr) throw httpError('付款日期格式无效');
  await assertDateOpen(paidDateStr);

  const execute = async (t) => {
    const txOpt = t ? { transaction: t } : {};
    const lockOpt = t && t.LOCK ? { lock: t.LOCK.UPDATE } : {};

    const reqRow = await PaymentRequest.findByPk(id, { ...txOpt, ...lockOpt });
    if (!reqRow) throw httpError('请款单不存在', 404);
    if (reqRow.status !== 'approved') {
      throw httpError(`仅已批准的请款单允许打款核销（当前状态：${reqRow.status}）`, 409);
    }

    const reqItems = await PaymentRequestItem.findAll({
      where: { requestId: reqRow.id },
      order: [['financeRecordId', 'ASC']],
      ...txOpt,
    });
    if (!reqItems.length) throw httpError('请款单无明细项，无法核销');

    const feeIds = [...new Set(reqItems.map((it) => Number(it.financeRecordId)))].sort(
      (a, b) => a - b
    );
    const fees = await FinanceRecord.findAll({
      where: { id: { [Op.in]: feeIds } },
      order: [['id', 'ASC']],
      ...txOpt,
      ...lockOpt,
    });
    const feeMap = new Map(fees.map((f) => [Number(f.id), f]));
    const allocations = [];

    for (const item of reqItems) {
      const fee = feeMap.get(Number(item.financeRecordId));
      if (!fee) throw httpError(`关联应付费用 #${item.financeRecordId} 不存在`, 404);
      const amt = round2(Number(item.amount || 0));
      const nextPaid = round2(Number(fee.paidAmount || 0) + amt);
      const total = round2(Number(fee.amount || 0));
      if (nextPaid - total > AMOUNT_EPSILON) {
        throw httpError(`应付费用 #${fee.id} 累计付款将超过应付总额，请核对是否已被重复核销`, 409);
      }
      const nextStatus = Math.abs(total - nextPaid) <= AMOUNT_EPSILON ? 'paid' : 'partial';
      await fee.update(
        {
          paidAmount: nextPaid,
          status: nextStatus,
          paidAt: new Date(paidDateStr),
          version: (fee.version || 0) + 1,
        },
        txOpt
      );
      const payRec = await PaymentRecord.create(
        {
          code: genCode('PAY'),
          financeId: fee.id,
          orderId: fee.orderId || null,
          supplierId: reqRow.supplierId,
          direction: 'paid',
          amount: amt,
          currency: reqRow.currency,
          paidAt: new Date(paidDateStr),
          bankRef: payload.bankRef || null,
          remark: payload.remark || `请款单 ${reqRow.requestNo} 打款核销`,
        },
        txOpt
      );
      if (PaymentAllocation && typeof PaymentAllocation.create === 'function') {
        await PaymentAllocation.create(
          {
            financeId: fee.id,
            paymentRecordId: payRec.id,
            allocatedAmount: amt,
            currency: reqRow.currency,
            allocatedDate: paidDateStr,
          },
          txOpt
        ).catch(() => {});
      }
      allocations.push({ financeRecordId: fee.id, paid: amt, nextStatus });
    }

    await reqRow.update(
      {
        status: 'paid',
        payerId: actor.id || null,
        paidAt: paidDateStr,
        companyAccountId: payload.companyAccountId || reqRow.companyAccountId || null,
        bankRef: payload.bankRef || null,
        version: (reqRow.version || 0) + 1,
      },
      txOpt
    );

    return { request: reqRow, allocations };
  };

  return sequelize && typeof sequelize.transaction === 'function'
    ? sequelize.transaction(execute)
    : execute(null);
}

module.exports = {
  createPaymentRequest,
  reviewPaymentRequest,
  payPaymentRequest,
};
