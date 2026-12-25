'use strict';

// 一主多分（1 MBL -> N HBL）主单成本分摊与 LCL/空运轻量计费辅助服务
const defaultModels = require('../../models');
const { round2 } = require('../../utils/money');

function httpError(message, status = 400) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// 纯函数：按 volume / weight / chargeable_weight / equal 精确到分分摊，末票吸收尾差保证总额零分差
function allocateMasterCost({ totalAmount, method = 'volume', childOrders = [] }) {
  const total = round2(Number(totalAmount || 0));
  if (!Number.isFinite(total) || total <= 0) throw httpError('分摊总金额必须大于 0');
  if (!Array.isArray(childOrders) || !childOrders.length) throw httpError('没有可分摊的子单');

  const metricKey =
    method === 'weight'
      ? 'cargoWeight'
      : method === 'chargeable_weight'
        ? 'chargeableWeight'
        : method === 'volume'
          ? 'cargoVolume'
          : null;

  const weights = childOrders.map((o) => {
    if (!metricKey) return 1;
    const v = Number(o[metricKey] ?? 0);
    return Number.isFinite(v) && v > 0 ? v : 0;
  });
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  const useEqualFallback = totalWeight <= 0;
  const effWeights = useEqualFallback ? childOrders.map(() => 1) : weights;
  const effSum = effWeights.reduce((acc, w) => acc + w, 0);

  let allocatedSum = 0;
  return childOrders.map((o, idx) => {
    const isLast = idx === childOrders.length - 1;
    const ratio = effWeights[idx] / effSum;
    const amount = isLast ? round2(total - allocatedSum) : round2(total * ratio);
    allocatedSum = round2(allocatedSum + amount);
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      ratio: Number(ratio.toFixed(6)),
      amount,
      methodUsed: useEqualFallback ? 'equal' : method,
    };
  });
}

async function splitMasterPayableToChildren(payload = {}, actor = {}, deps = {}) {
  const Order = deps.Order || defaultModels.Order;
  const FinanceRecord = deps.FinanceRecord || defaultModels.FinanceRecord;
  const sequelize = deps.sequelize || defaultModels.sequelize;

  const {
    masterOrderId,
    totalAmount,
    currency = 'USD',
    description = '主单海运费分摊',
    category = 'ocean_freight',
    supplierId = null,
    ourTitleId = null,
    method = 'volume',
  } = payload;

  const master = await Order.findByPk(masterOrderId);
  if (!master) throw httpError('主订单不存在', 404);

  const children = await Order.findAll({
    where: { masterOrderId: Number(masterOrderId) },
    order: [['id', 'ASC']],
  });
  if (!children.length) throw httpError('该主订单下尚无关联子单（masterOrderId）');

  const plan = allocateMasterCost({ totalAmount, method, childOrders: children });

  const execute = async (t) => {
    const txOpt = t ? { transaction: t } : {};
    const created = [];
    for (const row of plan) {
      const rec = await FinanceRecord.create(
        {
          orderId: row.orderId,
          direction: 'payable',
          category,
          description: `${description}（主单 ${master.orderNo} ${row.methodUsed} 分摊）`,
          amount: row.amount,
          currency: String(currency).toUpperCase(),
          counterpartyId: supplierId || null,
          ourTitleId: ourTitleId || null,
          feeStatus: 'draft',
          groupId: actor.groupId || null,
          ownerId: actor.id || null,
        },
        txOpt
      );
      created.push({ ...row, financeRecordId: rec.id });
    }
    return created;
  };

  const rows =
    sequelize && typeof sequelize.transaction === 'function'
      ? await sequelize.transaction(execute)
      : await execute(null);

  return {
    masterOrderId: master.id,
    masterOrderNo: master.orderNo,
    totalAmount: round2(Number(totalAmount)),
    items: rows,
  };
}

module.exports = {
  allocateMasterCost,
  splitMasterPayableToChildren,
};
