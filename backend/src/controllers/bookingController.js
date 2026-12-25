const { Booking, Order, Supplier } = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler } = require('../utils/response');
const { scopedFindOne, attachOwnership } = require('../middleware/dataScope');
const { assertBookingAllowed } = require('../domains/order/bookingGuard');
const { assertOrderNotFrozen } = require('../domains/order/orderIntegrity');
const events = require('../services/eventBus');

const base = crudController({
  name: 'booking',
  model: Booking,
  searchFields: ['bookingNo', 'vesselName', 'flightNo'],
  codePrefix: 'BK',
  codeField: 'bookingNo',
  includes: [
    { model: Order, as: 'order', attributes: ['id', 'orderNo', 'mode', 'cargoDesc'] },
    { model: Supplier, as: 'supplier', attributes: ['id', 'code', 'name'] },
  ],
  order: [['id', 'DESC']],
  scoped: true,
  beforeWrite: bookingBeforeWrite,
});

// 订舱写操作前置守卫（供 base.update / remove / batchRemove / batchUpdate 复用）：
// 关联订单必须对当前用户可见，且订单已放单/已交付/已完结/已取消后禁止改写或删除订舱
async function bookingBeforeWrite(req, item, body) {
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const action = body ? '修改订舱' : '删除订舱';
  const orderIds = new Set(
    list
      .map((b) => b.orderId)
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

// 覆写 create：正式订舱前执行客户信用额度/黑名单/超期30天硬拦截校验
const create = asyncHandler(async (req, res) => {
  const body = { ...(req.body || {}) };
  if (body.orderId) {
    const order = await scopedFindOne(req, Order, { id: body.orderId });
    if (!order) return fail(res, '关联订单不存在或无权访问', 1, 404);
    const canOverride =
      body.creditOverride === true &&
      (req.user?.role === 'admin' || req.user?.role === 'finance' || req.user?.role === 'manager');
    try {
      await assertBookingAllowed(order, { allowOverride: canOverride });
    } catch (e) {
      return res.status(e.status || 409).json({
        code: 1,
        message: e.message,
        data: { creditBlocked: true, creditSummary: e.creditSummary || null },
      });
    }
  }
  const { genCode } = require('../utils/response');
  if (!body.bookingNo) body.bookingNo = genCode('BK');
  delete body.creditOverride;
  await attachOwnership(req, body);
  const item = await Booking.create(body);
  events.emit('booking.created', {
    id: item.id,
    orderId: item.orderId,
    data: item.toJSON(),
    user: req.user,
  });
  ok(res, item, '订舱创建成功');
});

// P0-3 订舱复制：基于现有订舱创建新订舱，保留船名/航次/承运人/箱型等信息（同样执行客户黑名单/信用管控）
const copy = asyncHandler(async (req, res) => {
  const source = await scopedFindOne(req, Booking, { id: req.params.id });
  if (!source) return fail(res, '订舱不存在', 1, 404);
  if (source.orderId) {
    const order = await scopedFindOne(req, Order, { id: source.orderId });
    if (!order) return fail(res, '关联订单不存在或无权访问', 1, 404);
    const canOverride =
      req.body?.creditOverride === true &&
      (req.user?.role === 'admin' || req.user?.role === 'finance' || req.user?.role === 'manager');
    try {
      await assertBookingAllowed(order, { allowOverride: canOverride });
    } catch (e) {
      return res.status(e.status || 409).json({
        code: 1,
        message: e.message,
        data: { creditBlocked: true, creditSummary: e.creditSummary || null },
      });
    }
  }
  const { genCode } = require('../utils/response');
  const copyPayload = {
    orderId: source.orderId,
    supplierId: source.supplierId,
    vesselName: source.vesselName,
    voyageNo: source.voyageNo,
    flightNo: source.flightNo,
    containerType: source.containerType,
    containerQty: source.containerQty,
    teu: source.teu,
    status: 'new',
    bookingDate: null,
    bookingNo: genCode('BK'),
    freightCharge: source.freightCharge,
    remark: source.remark
      ? `(复制自 ${source.bookingNo}) ${source.remark}`
      : `(复制自 ${source.bookingNo})`,
  };
  await attachOwnership(req, copyPayload);
  const newBooking = await Booking.create(copyPayload);
  events.emit('booking.created', {
    id: newBooking.id,
    orderId: newBooking.orderId,
    data: newBooking.toJSON(),
    user: req.user,
  });
  ok(res, newBooking, '订舱已复制');
});

module.exports = { ...base, create, copy };
