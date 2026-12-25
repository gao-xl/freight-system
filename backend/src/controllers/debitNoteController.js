const { DebitNote, Order, Supplier, BillOfLading } = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { assertBodyEditable, assertRecordEditable } = require('../services/periodGuard');
const { scopedFindOne } = require('../middleware/dataScope');
const { assertOrderNotFrozen } = require('../domains/order/orderIntegrity');

async function debitNoteBeforeWrite(req, item, body) {
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const actionLabel = body ? '修改借记通知单' : '删除借记通知单';

  // 已付款结清的借记通知单禁止修改或删除
  for (const dn of list) {
    if (dn.status === 'paid') {
      throw Object.assign(new Error('已付款结清的借记通知单禁止修改或删除'), { status: 409 });
    }
  }

  // 关联订单必须对当前用户可见，且未进入冻结终态
  const orderIds = new Set(
    list
      .map((dn) => dn.orderId)
      .filter(Boolean)
      .map(Number)
  );
  if (body && body.orderId != null && body.orderId !== '') orderIds.add(Number(body.orderId));
  for (const oid of orderIds) {
    const order = await scopedFindOne(req, Order, { id: oid });
    if (!order) {
      throw Object.assign(new Error('关联订单不存在或无权访问'), { status: 404 });
    }
    assertOrderNotFrozen(order, list.length ? actionLabel : '新建借记通知单');
  }

  // 金额与税率合法性校验
  if (!item) {
    const amt = Number(body?.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw Object.assign(new Error('借记通知单金额必须大于 0'), { status: 400 });
    }
    if (body?.taxRate !== undefined && body?.taxRate !== null && body?.taxRate !== '') {
      const rate = Number(body.taxRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        throw Object.assign(new Error('税率必须在 0–100 之间'), { status: 400 });
      }
    }
    await assertBodyEditable({ issuedAt: body?.issuedAt || new Date() });
    return;
  }
  if (body && body.amount !== undefined) {
    const amt = Number(body.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw Object.assign(new Error('借记通知单金额必须大于 0'), { status: 400 });
    }
  }
  if (body && body.taxRate !== undefined && body.taxRate !== null && body.taxRate !== '') {
    const rate = Number(body.taxRate);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      throw Object.assign(new Error('税率必须在 0–100 之间'), { status: 400 });
    }
  }
  for (const dn of list) {
    await assertRecordEditable({ settleMonth: dn.issuedAt || dn.createdAt });
  }
  if (body && body.issuedAt) {
    await assertBodyEditable({ issuedAt: body.issuedAt });
  }
}

const base = crudController({
  model: DebitNote,
  name: 'debitNote',
  searchFields: ['debitNoteNo', 'remark'],
  includes: [
    { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
    { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
    { model: BillOfLading, as: 'bl', attributes: ['id', 'blNo', 'blType'] },
  ],
  codePrefix: 'DN',
  codeField: 'debitNoteNo',
  scoped: true,
  beforeWrite: debitNoteBeforeWrite,
  beforeRestore: async (_req, dn) =>
    assertRecordEditable({ settleMonth: dn.issuedAt || dn.createdAt }),
});

module.exports = {
  list: base.list,
  get: base.get,
  create: base.create,
  update: base.update,
  remove: base.remove,
  batchRemove: base.batchRemove,
  batchUpdate: base.batchUpdate,
  restore: base.restore,
};
