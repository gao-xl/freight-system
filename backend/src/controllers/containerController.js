const { OrderContainer, Order } = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler } = require('../utils/response');
const events = require('../services/eventBus');
const { validateISO6346 } = require('../utils/containerValidator');
const { scopedFindOne } = require('../middleware/dataScope');
const { withTransaction } = require('../services/transaction');
const { assertOrderNotFrozen } = require('../domains/order/orderIntegrity');

const LEGACY_SIZE_MAP = { 20: '20GP', 40: '40GP', 45: '45HQ' };

// 规范化箱型并自动推导 VGM（货重 + 箱皮重）
function normalizeContainerItem(it = {}) {
  const out = { ...it };
  const rawSize = String(out.sizeType || '40HQ').trim();
  out.sizeType = LEGACY_SIZE_MAP[rawSize] || rawSize || '40HQ';
  const weight = out.weight != null && out.weight !== '' ? Number(out.weight) : null;
  const tare = out.tareWeight != null && out.tareWeight !== '' ? Number(out.tareWeight) : null;
  if (
    (out.vgmWeight == null || out.vgmWeight === '') &&
    weight != null &&
    tare != null &&
    !Number.isNaN(weight) &&
    !Number.isNaN(tare)
  ) {
    out.vgmWeight = Number((weight + tare).toFixed(2));
  }
  return out;
}

// 汇总一单多箱总重、总方数、总件数与串联箱号
function summarizeContainers(items = []) {
  const containerNo = items
    .map((i) => String(i.containerNo || '').trim())
    .filter(Boolean)
    .join(',');
  let cargoWeight = 0;
  let cargoVolume = 0;
  let packageCount = 0;
  let hasWeight = false;
  let hasVolume = false;
  let hasPkg = false;
  for (const it of items) {
    if (it.weight != null && it.weight !== '' && Number.isFinite(Number(it.weight))) {
      cargoWeight += Number(it.weight);
      hasWeight = true;
    }
    if (it.volume != null && it.volume !== '' && Number.isFinite(Number(it.volume))) {
      cargoVolume += Number(it.volume);
      hasVolume = true;
    }
    if (
      it.packageCount != null &&
      it.packageCount !== '' &&
      Number.isFinite(Number(it.packageCount))
    ) {
      packageCount += parseInt(it.packageCount, 10);
      hasPkg = true;
    }
  }
  return {
    containerNo: containerNo.slice(0, 50) || null,
    cargoWeight: hasWeight ? Number(cargoWeight.toFixed(2)) : undefined,
    cargoVolume: hasVolume ? Number(cargoVolume.toFixed(2)) : undefined,
    packageCount: hasPkg ? packageCount : undefined,
  };
}

const base = crudController({
  model: OrderContainer,
  searchFields: ['containerNo', 'sealNo'],
  includes: [{ model: Order, as: 'order', attributes: ['id', 'orderNo', 'cargoDesc'] }],
  order: [['id', 'DESC']],
});

// P0 集装箱越权修复：OrderContainer 无隔离列，所有"按订单"操作先校验订单对当前用户可见，
// 防止持 order 权限的用户读取/覆盖其它小组订单的箱信息。
async function assertOrderVisible(req, orderId) {
  if (orderId == null) return false;
  const order = await scopedFindOne(req, Order, { id: orderId });
  return !!order;
}

// 按订单查询箱列表
const listByOrder = asyncHandler(async (req, res) => {
  // P0 越权修复：确认订单可见后才返回箱列表
  if (!(await assertOrderVisible(req, req.params.orderId)))
    return fail(res, '订单不存在或无权访问', 1, 404);
  const rows = await OrderContainer.findAll({
    where: { orderId: req.params.orderId },
    order: [['id', 'ASC']],
  });
  ok(res, rows);
});

// 批量保存某订单的箱（事务覆盖式写入 + 汇总回写订单货重/方数/件数/箱号）
const saveByOrder = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  // 终态冻结：已放单/已交付/已完结/已取消的订单禁止改写箱封号/毛重
  assertOrderNotFrozen(order, '修改箱信息');
  const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
  const items = rawItems.map(normalizeContainerItem);
  // ISO 6346、同单重复箱号与非负数值校验
  const invalid = [];
  const seenContainerNos = new Set();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    for (const [field, label] of [
      ['weight', '毛重'],
      ['tareWeight', '皮重'],
      ['vgmWeight', 'VGM'],
      ['volume', '体积'],
      ['packageCount', '件数'],
    ]) {
      if (it[field] !== undefined && it[field] !== null && it[field] !== '') {
        const num = Number(it[field]);
        if (!Number.isFinite(num) || num < 0) {
          return fail(res, `第${i + 1}行${label}不能为负数或无效数字`, 1, 400);
        }
      }
    }
    if (it.containerNo) {
      const normalizedNo = String(it.containerNo).trim().toUpperCase();
      it.containerNo = normalizedNo;
      if (seenContainerNos.has(normalizedNo)) {
        invalid.push(
          `第${i + 1}行箱号「${normalizedNo}」: 同订单内存在重复箱号「${normalizedNo}」`
        );
        continue;
      }
      seenContainerNos.add(normalizedNo);
      const result = validateISO6346(normalizedNo);
      if (!result.valid) {
        invalid.push(`第${i + 1}行箱号「${normalizedNo}」: ${result.reason}`);
      }
    }
  }
  if (invalid.length > 0) {
    return fail(res, `箱号校验失败:\n${invalid.join('\n')}`, 1, 422);
  }
  const savedRows = await withTransaction(async (transaction) => {
    const existing = await OrderContainer.findAll({ where: { orderId: order.id }, transaction });
    const existingMap = new Map(existing.map((e) => [e.id, e]));
    const keepIds = [];
    const resultRows = [];
    for (const it of items) {
      if (it.id && existingMap.has(it.id)) {
        const updated = await existingMap
          .get(it.id)
          .update({ ...it, orderId: order.id }, { transaction });
        keepIds.push(it.id);
        resultRows.push(updated);
      } else {
        const created = await OrderContainer.create({ ...it, orderId: order.id }, { transaction });
        keepIds.push(created.id);
        resultRows.push(created);
      }
    }
    for (const e of existing) {
      if (!keepIds.includes(e.id)) await e.destroy({ transaction });
    }
    const rollup = summarizeContainers(items);
    const orderPatch = { containerNo: rollup.containerNo || order.containerNo };
    if (rollup.cargoWeight !== undefined) orderPatch.cargoWeight = rollup.cargoWeight;
    if (rollup.cargoVolume !== undefined) orderPatch.cargoVolume = rollup.cargoVolume;
    if (rollup.packageCount !== undefined) orderPatch.packageCount = rollup.packageCount;
    await order.update(orderPatch, { transaction });
    return resultRows;
  });
  events.emit('container.saved', { orderId: order.id, count: savedRows.length });
  ok(res, savedRows, '箱信息已保存');
});

// 删除单个箱记录：P0 越权修复，校验其关联订单可见后再删除
const remove = asyncHandler(async (req, res) => {
  const item = await OrderContainer.findByPk(req.params.id);
  if (!item) return fail(res, '记录不存在', 1, 404);
  if (!(await assertOrderVisible(req, item.orderId)))
    return fail(res, '记录不存在或无权访问', 1, 404);
  const ownerOrder = await scopedFindOne(req, Order, { id: item.orderId });
  if (ownerOrder) assertOrderNotFrozen(ownerOrder, '删除箱记录');
  await item.destroy();
  ok(res, null, '删除成功');
});

module.exports = {
  ...base,
  listByOrder,
  saveByOrder,
  remove,
  normalizeContainerItem,
  summarizeContainers,
};
