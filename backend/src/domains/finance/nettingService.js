'use strict';

// 同行/海外代理应收应付对冲核销服务（AR/AP Netting）
const { Op } = require('sequelize');
const defaultModels = require('../../models');
const { round2, AMOUNT_EPSILON } = require('../../utils/money');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const { toLocalDateString, parseLocalDate } = require('../../utils/dateUtils');
const { genCode } = require('../../utils/response');

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function resolveDeps(deps = {}) {
  return {
    Customer: deps.Customer || defaultModels.Customer,
    FinanceRecord: deps.FinanceRecord || defaultModels.FinanceRecord,
    NettingSettlement: deps.NettingSettlement || defaultModels.NettingSettlement,
    PaymentRecord: deps.PaymentRecord || defaultModels.PaymentRecord,
    sequelize: Object.prototype.hasOwnProperty.call(deps, 'sequelize')
      ? deps.sequelize
      : defaultModels.sequelize,
    assertDateOpen: deps.assertPaymentDateEditable || assertPaymentDateEditable,
  };
}

// 纯函数：计算应收应付对冲折算后的汇兑损益（以 AR 币种基准核算差额）
function computeNettingGainLoss({ arAmount, arCurrency, apAmount, apCurrency, exchangeRate = 1 }) {
  const ar = round2(Number(arAmount || 0));
  const ap = round2(Number(apAmount || 0));
  const rate = Number(exchangeRate || 1);
  if (!Number.isFinite(rate) || rate <= 0) throw httpError('对冲折算汇率必须大于 0');
  const arCur = String(arCurrency || 'USD').toUpperCase();
  const apCur = String(apCurrency || 'USD').toUpperCase();
  if (arCur === apCur) {
    return {
      apInArCurrency: ap,
      realizedGainLoss: round2(ar - ap),
    };
  }
  const apInArCurrency = round2(ap * rate);
  return {
    apInArCurrency,
    realizedGainLoss: round2(ar - apInArCurrency),
  };
}

async function createAndApproveNetting(payload = {}, actor = {}, deps = {}) {
  const { Customer, FinanceRecord, NettingSettlement, PaymentRecord, sequelize, assertDateOpen } =
    resolveDeps(deps);
  const {
    customerId,
    supplierId,
    ourTitleId = null,
    arItems = [],
    apItems = [],
    exchangeRate = 1,
    nettingDate,
    remark = '',
  } = payload;

  if (!customerId || !supplierId) throw httpError('对冲必须同时指定客商客户与关联供应商');
  if (!Array.isArray(arItems) || !arItems.length) throw httpError('请至少选择一笔应收费用');
  if (!Array.isArray(apItems) || !apItems.length) throw httpError('请至少选择一笔应付费用');

  const dateStr = nettingDate ? parseLocalDate(nettingDate) : toLocalDateString(new Date());
  if (!dateStr) throw httpError('对冲日期格式无效');
  await assertDateOpen(dateStr);

  const customer = await Customer.findByPk(customerId);
  if (!customer) throw httpError('客户档案不存在', 404);
  if (Number(customer.linkedSupplierId) !== Number(supplierId)) {
    throw httpError('该客户未绑定此关联供应商（linkedSupplierId），禁止跨主体对冲');
  }

  const execute = async (t) => {
    const txOpt = t ? { transaction: t } : {};
    const allIds = [
      ...new Set([
        ...arItems.map((i) => Number(i.financeRecordId)),
        ...apItems.map((i) => Number(i.financeRecordId)),
      ]),
    ]
      .filter(Boolean)
      .sort((a, b) => a - b);

    const fees = await FinanceRecord.findAll({
      where: { id: { [Op.in]: allIds } },
      order: [['id', 'ASC']],
      ...txOpt,
    });
    const feeMap = new Map(fees.map((f) => [Number(f.id), f]));

    let arCurrency = null;
    let apCurrency = null;
    let arTotal = 0;
    let apTotal = 0;

    for (const item of arItems) {
      const f = feeMap.get(Number(item.financeRecordId));
      if (!f || f.direction !== 'receivable')
        throw httpError(`应收费用 #${item.financeRecordId} 无效`);
      const cur = String(f.currency || 'USD').toUpperCase();
      if (!arCurrency) arCurrency = cur;
      else if (arCurrency !== cur) throw httpError('同一对冲单应收侧必须为同一币种');
      const amt = round2(Number(item.amount));
      const open = round2(Number(f.amount) - Number(f.paidAmount || 0));
      if (amt <= 0 || amt - open > AMOUNT_EPSILON) {
        throw httpError(`应收费用 #${f.id} 对冲金额超出未收余额`);
      }
      arTotal = round2(arTotal + amt);
    }

    for (const item of apItems) {
      const f = feeMap.get(Number(item.financeRecordId));
      if (!f || f.direction !== 'payable')
        throw httpError(`应付费用 #${item.financeRecordId} 无效`);
      const cur = String(f.currency || 'USD').toUpperCase();
      if (!apCurrency) apCurrency = cur;
      else if (apCurrency !== cur) throw httpError('同一对冲单应付侧必须为同一币种');
      const amt = round2(Number(item.amount));
      const open = round2(Number(f.amount) - Number(f.paidAmount || 0));
      if (amt <= 0 || amt - open > AMOUNT_EPSILON) {
        throw httpError(`应付费用 #${f.id} 对冲金额超出未付余额`);
      }
      apTotal = round2(apTotal + amt);
    }

    const { apInArCurrency, realizedGainLoss } = computeNettingGainLoss({
      arAmount: arTotal,
      arCurrency,
      apAmount: apTotal,
      apCurrency,
      exchangeRate,
    });
    if (arCurrency === apCurrency && Math.abs(arTotal - apTotal) > AMOUNT_EPSILON) {
      throw httpError(`同币种对冲应收总额（${arTotal}）与应付总额（${apTotal}）必须相等`);
    }
    if (arCurrency !== apCurrency && Math.abs(arTotal - apInArCurrency) > 1.0) {
      throw httpError(
        `跨币种对冲折算差额过大（AR=${arTotal}, AP折算=${apInArCurrency}），请核对金额与汇率`
      );
    }

    const netting = await NettingSettlement.create(
      {
        nettingNo: genCode('NET'),
        customerId: Number(customerId),
        supplierId: Number(supplierId),
        ourTitleId: ourTitleId || null,
        arCurrency,
        apCurrency,
        arAmount: arTotal,
        apAmount: apTotal,
        exchangeRate: Number(exchangeRate || 1),
        nettingDate: dateStr,
        realizedGainLoss,
        status: 'approved',
        arFeeIds: arItems.map((i) => Number(i.financeRecordId)),
        apFeeIds: apItems.map((i) => Number(i.financeRecordId)),
        createdBy: actor.id || null,
        approvedBy: actor.id || null,
        approvedAt: new Date(),
        remark: remark || null,
        groupId: actor.groupId || null,
        ownerId: actor.id || null,
      },
      txOpt
    );

    const settleSide = async (items, direction) => {
      for (const item of items) {
        const fee = feeMap.get(Number(item.financeRecordId));
        const amt = round2(Number(item.amount));
        const nextPaid = round2(Number(fee.paidAmount || 0) + amt);
        const total = round2(Number(fee.amount || 0));
        await fee.update(
          {
            paidAmount: nextPaid,
            status: Math.abs(total - nextPaid) <= AMOUNT_EPSILON ? 'paid' : 'partial',
            paidAt: new Date(dateStr),
            realizedGainLoss: direction === 'received' ? realizedGainLoss : fee.realizedGainLoss,
            version: (fee.version || 0) + 1,
          },
          txOpt
        );
        await PaymentRecord.create(
          {
            code: genCode(direction === 'received' ? 'NRC' : 'NPY'),
            financeId: fee.id,
            orderId: fee.orderId || null,
            customerId: direction === 'received' ? Number(customerId) : null,
            supplierId: direction === 'paid' ? Number(supplierId) : null,
            direction,
            amount: amt,
            currency: fee.currency,
            paidAt: new Date(dateStr),
            remark: `客商对冲单 ${netting.nettingNo}`,
          },
          txOpt
        );
      }
    };

    await settleSide(arItems, 'received');
    await settleSide(apItems, 'paid');

    return netting;
  };

  return sequelize && typeof sequelize.transaction === 'function'
    ? sequelize.transaction(execute)
    : execute(null);
}

module.exports = {
  computeNettingGainLoss,
  createAndApproveNetting,
};
