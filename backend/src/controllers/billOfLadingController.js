const {
  BillOfLading,
  Order,
  OrderContainer,
  Supplier,
  Customer,
} = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler } = require('../utils/response');
const { scopedWhere, scopedFindOne, attachOwnership } = require('../middleware/dataScope');
const { withTransaction } = require('../services/transaction');
const events = require('../services/eventBus');
const { assertOrderNotFrozen } = require('../domains/order/orderIntegrity');

const base = crudController({
  model: BillOfLading,
  name: 'billOfLading',
  searchFields: ['blNo', 'vessel', 'voyage', 'shipperName', 'consigneeName'],
  includes: [
    { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
    { model: Supplier, as: 'carrier', attributes: ['id', 'name', 'code'] },
    { model: BillOfLading, as: 'masterBl', attributes: ['id', 'blNo', 'blType'] },
  ],
  scoped: true,
  beforeWrite: blBeforeWrite,
});

// 提单所属订单校验：订单必须对当前用户可见；订单已放单/已交付/已完结/已取消后禁止改写或删除提单
async function assertBlOrderWritable(req, orderId, action) {
  if (orderId == null || orderId === '') return null;
  const order = await scopedFindOne(req, Order, { id: orderId });
  if (!order) {
    throw Object.assign(new Error('关联订单不存在或无权访问'), { status: 404 });
  }
  assertOrderNotFrozen(order, action);
  return order;
}

// 分单挂载校验：仅分单(house)可指定主单；主单必须存在、类型为 master、与分单同属一个订单，且不能挂到自身
async function assertMasterBlValid(masterBlId, { selfId, orderId, blType }) {
  if (masterBlId == null || masterBlId === '') return null;
  if (blType && blType !== 'house') {
    throw Object.assign(new Error('仅分单（house）可指定主单'), { status: 400 });
  }
  const masterId = Number(masterBlId);
  if (!Number.isSafeInteger(masterId) || masterId <= 0) {
    throw Object.assign(new Error('主单 ID 无效'), { status: 400 });
  }
  if (selfId != null && masterId === Number(selfId)) {
    throw Object.assign(new Error('分单不能将自身设为主单'), { status: 400 });
  }
  const master = await BillOfLading.findByPk(masterId, { attributes: ['id', 'blType', 'orderId'] });
  if (!master) throw Object.assign(new Error('主单不存在'), { status: 404 });
  if (master.blType !== 'master') {
    throw Object.assign(new Error('仅主提单（master）可作为被挂载的主单'), { status: 400 });
  }
  if (orderId != null && Number(master.orderId) !== Number(orderId)) {
    throw Object.assign(new Error('分单与主单必须属于同一订单，禁止跨订单挂载'), { status: 400 });
  }
  return master;
}

// 供 base.remove / batchRemove / batchUpdate 复用的前置守卫
async function blBeforeWrite(req, item, body) {
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const action = body ? '修改提单' : '删除提单';
  const orderIds = new Set(
    list
      .map((bl) => bl.orderId)
      .filter(Boolean)
      .map(Number)
  );
  if (body && body.orderId != null) orderIds.add(Number(body.orderId));
  for (const orderId of orderIds) await assertBlOrderWritable(req, orderId, action);
  if (body && body.masterBlId != null && body.masterBlId !== '') {
    await assertMasterBlValid(body.masterBlId, {
      orderId: body.orderId ?? (list.length === 1 ? list[0].orderId : null),
      blType: body.blType ?? (list.length === 1 ? list[0].blType : null),
    });
  }
}

// 获取主单下的所有分单
const houseBls = asyncHandler(async (req, res) => {
  const master = await scopedFindOne(req, BillOfLading, { id: req.params.id, blType: 'master' });
  if (!master) return fail(res, '主单不存在', 1, 404);
  const rows = await BillOfLading.findAll({
    where: { masterBlId: master.id },
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    order: [['id', 'ASC']],
  });
  ok(res, { master: master, houses: rows, count: rows.length });
});

// 获取订单下所有提单
const byOrder = asyncHandler(async (req, res) => {
  const where = await scopedWhere(req, { orderId: req.params.orderId });
  const rows = await BillOfLading.findAll({
    where,
    include: [
      { model: Supplier, as: 'carrier', attributes: ['id', 'name', 'code'] },
      { model: BillOfLading, as: 'masterBl', attributes: ['id', 'blNo', 'blType'] },
    ],
    order: [
      ['blType', 'ASC'],
      ['id', 'DESC'],
    ],
  });
  ok(res, { list: rows, total: rows.length });
});

// 主提单号回写 Order.mblNo / 船名 / 航次（BillOfLading 为提单要素 SSOT）
async function syncMasterBlToOrder(bl, transaction) {
  if (!bl || bl.blType !== 'master' || !bl.orderId) return;
  const order = await Order.findByPk(bl.orderId, { transaction });
  if (!order) return;
  const patch = {};
  if (bl.blNo && order.mblNo !== bl.blNo) patch.mblNo = bl.blNo;
  if (bl.vessel && !order.vessel) patch.vessel = bl.vessel;
  if (bl.voyage && !order.voyage) patch.voyage = bl.voyage;
  if (Object.keys(patch).length) await order.update(patch, { transaction });
}

const create = asyncHandler(async (req, res) => {
  const body = { ...req.body };
  delete body.id;
  // 订单可见性 + 终态冻结校验
  await assertBlOrderWritable(req, body.orderId, '新建提单');
  await assertMasterBlValid(body.masterBlId, { orderId: body.orderId, blType: body.blType });
  await attachOwnership(req, body);
  const item = await withTransaction(async (transaction) => {
    const created = await BillOfLading.create(body, { transaction });
    await syncMasterBlToOrder(created, transaction);
    return created;
  });
  ok(res, item, '创建成功');
});

const update = asyncHandler(async (req, res) => {
  const item = await scopedFindOne(req, BillOfLading, { id: req.params.id });
  if (!item) return fail(res, '记录不存在', 1, 404);
  const body = { ...req.body };
  delete body.id;
  // 以“改后归属”为准校验：订单可见、订单未冻结、主单挂载合法
  const effectiveOrderId = body.orderId !== undefined ? body.orderId : item.orderId;
  await assertBlOrderWritable(req, effectiveOrderId, '修改提单');
  await assertMasterBlValid(body.masterBlId !== undefined ? body.masterBlId : item.masterBlId, {
    selfId: item.id,
    orderId: effectiveOrderId,
    blType: body.blType !== undefined ? body.blType : item.blType,
  });
  const updated = await withTransaction(async (transaction) => {
    await item.update(body, { transaction });
    await syncMasterBlToOrder(item, transaction);
    return item;
  });
  ok(res, updated, '更新成功');
});

// 删除提单：所属订单须未冻结；主单下仍有分单时禁止删除（否则分单挂载悬空）
const remove = asyncHandler(async (req, res) => {
  const item = await scopedFindOne(req, BillOfLading, { id: req.params.id });
  if (!item) return fail(res, '记录不存在', 1, 404);
  if (item.blType === 'master') {
    const houses = await BillOfLading.count({ where: { masterBlId: item.id } });
    if (houses > 0) {
      return fail(res, `该主单下仍有 ${houses} 张分单，请先解除分单挂载后再删除`, 1, 409);
    }
  }
  await blBeforeWrite(req, item, undefined);
  const itemId = item.id;
  const itemData = item.toJSON();
  await item.destroy();
  events.emit('billOfLading.deleted', { id: itemId, data: itemData, user: req.user });
  ok(res, null, '删除成功');
});

// 从订单、客户档案与集装箱汇总提单默认预填要素 GET /orders/:orderId/bl-defaults
const defaultsByOrder = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId }, [
    {
      model: Customer,
      as: 'customer',
      attributes: ['id', 'code', 'name', 'address', 'contact', 'phone'],
    },
  ]);
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const containers = await OrderContainer.findAll({
    where: { orderId: order.id },
    order: [['id', 'ASC']],
  });
  const totalPackages = containers.reduce((s, c) => s + (Number(c.packageCount) || 0), 0);
  const totalWeight = containers.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  const totalVolume = containers.reduce((s, c) => s + (Number(c.volume) || 0), 0);
  const containerStr = containers
    .map((c) => c.containerNo)
    .filter(Boolean)
    .join(',');
  const custName = order.customer?.name || '';
  const custAddr = order.customer?.address || '';
  ok(res, {
    orderId: order.id,
    blNo: order.mblNo || '',
    blType: 'master',
    vessel: order.vessel || '',
    voyage: order.voyage || '',
    portOfLoading: order.originPort || '',
    portOfDischarge: order.destPort || '',
    placeOfReceipt: order.originPlace || order.originPort || '',
    placeOfDelivery: order.destPlace || order.destPort || '',
    incoterms: order.incoterms || '',
    cargoDesc: order.cargoDesc || '',
    containerNo: containerStr || order.containerNo || '',
    packageCount: totalPackages || order.packageCount || null,
    grossWeight: totalWeight ? Number(totalWeight.toFixed(2)) : order.cargoWeight || null,
    volume: totalVolume ? Number(totalVolume.toFixed(2)) : order.cargoVolume || null,
    shipperName: order.type === 'export' ? custName : '',
    shipperAddress: order.type === 'export' ? custAddr : '',
    consigneeName: order.type === 'import' ? custName : '',
    consigneeAddress: order.type === 'import' ? custAddr : '',
  });
});

module.exports = {
  list: base.list,
  get: base.get,
  create,
  update,
  remove,
  batchRemove: base.batchRemove,
  batchUpdate: base.batchUpdate,
  restore: base.restore,
  houseBls,
  byOrder,
  defaultsByOrder,
};
