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
});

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
  if (body.orderId) {
    const order = await scopedFindOne(req, Order, { id: body.orderId });
    if (!order) return fail(res, '关联订单不存在或无权访问', 1, 404);
  }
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
  if (body.orderId && Number(body.orderId) !== Number(item.orderId)) {
    const order = await scopedFindOne(req, Order, { id: body.orderId });
    if (!order) return fail(res, '关联订单不存在或无权访问', 1, 404);
  }
  const updated = await withTransaction(async (transaction) => {
    await item.update(body, { transaction });
    await syncMasterBlToOrder(item, transaction);
    return item;
  });
  ok(res, updated, '更新成功');
});

// 从订单、客户档案与集装箱汇总提单默认预填要素 GET /orders/:orderId/bl-defaults
const defaultsByOrder = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId }, [
    { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'address', 'contact', 'phone'] },
  ]);
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const containers = await OrderContainer.findAll({
    where: { orderId: order.id },
    order: [['id', 'ASC']],
  });
  const totalPackages = containers.reduce((s, c) => s + (Number(c.packageCount) || 0), 0);
  const totalWeight = containers.reduce((s, c) => s + (Number(c.weight) || 0), 0);
  const totalVolume = containers.reduce((s, c) => s + (Number(c.volume) || 0), 0);
  const containerStr = containers.map((c) => c.containerNo).filter(Boolean).join(',');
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
  remove: base.remove,
  batchRemove: base.batchRemove,
  batchUpdate: base.batchUpdate,
  restore: base.restore,
  houseBls,
  byOrder,
  defaultsByOrder,
};
