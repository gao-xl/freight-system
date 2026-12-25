const { CustomsDeclaration, Order, Supplier } = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { scopedFindOne } = require('../middleware/dataScope');
const { assertOrderNotFrozen } = require('../domains/order/orderIntegrity');

const base = crudController({
  name: 'customs',
  model: CustomsDeclaration,
  searchFields: ['declNo', 'customsNo', 'hsCode'],
  codePrefix: 'DC',
  codeField: 'declNo',
  includes: [
    { model: Order, as: 'order', attributes: ['id', 'orderNo', 'cargoDesc'] },
    { model: Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] },
  ],
  order: [['id', 'DESC']],
  scoped: true,
  beforeWrite: customsBeforeWrite,
});

// 报关单写操作前置守卫（供 create / update / remove / batchUpdate / batchRemove 复用）：
// 报关单必须挂载到当前用户可见的订单上（数据隔离），且订单已放单/已交付/已完结/已取消后禁止改写或删除
async function customsBeforeWrite(req, item, body) {
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const action = body ? '修改报关单' : '删除报关单';
  const orderIds = new Set(
    list
      .map((c) => c.orderId)
      .filter(Boolean)
      .map(Number)
  );
  if (body && body.orderId != null && body.orderId !== '') orderIds.add(Number(body.orderId));
  for (const orderId of orderIds) {
    const order = await scopedFindOne(req, Order, { id: orderId });
    if (!order) throw Object.assign(new Error('关联订单不存在或无权访问'), { status: 404 });
    assertOrderNotFrozen(order, action);
  }
}

module.exports = base;
