const { Booking, Order, Document } = require('../services/dataAccess');
const { ok, fail, asyncHandler, genCode } = require('../utils/response');
const { scopedWhere, attachOwnership } = require('../middleware/dataScope');
const { Op } = require('sequelize');
const { assertBookingAllowed } = require('../domains/order/bookingGuard');
const events = require('../services/eventBus');

// 批量生成订舱
const batchBooking = asyncHandler(async (req, res) => {
  const { orderIds, supplierId, vesselName, voyageNo, containerType, containerQty } = req.body;
  if (!Array.isArray(orderIds) || !orderIds.length) {
    return fail(res, '请选择至少一个订单', 1, 400);
  }
  const idList = [...new Set(orderIds.map(Number).filter((n) => n > 0))];
  if (!idList.length) return fail(res, '订单 ID 无效', 1, 400);
  const qty = containerQty == null ? 1 : Number(containerQty);
  if (!Number.isInteger(qty) || qty <= 0 || qty > 200) {
    return fail(res, '订舱箱数必须为 1–200 的整数', 1, 400);
  }
  const finalWhere = await scopedWhere(req, { id: { [Op.in]: idList } });
  const orders = await Order.findAll({ where: finalWhere });
  if (orders.length === 0) return fail(res, '未找到可操作的订单', 1, 404);

  // 与单个订舱同源门禁：订单终态冻结 + 客户黑名单/信用额度/逾期硬拦截；批量入口不允许信用豁免
  // 任一订单不通过即整批拒绝，不做部分成功
  const blocked = [];
  for (const order of orders) {
    try {
      await assertBookingAllowed(order);
    } catch (e) {
      blocked.push({ id: order.id, orderNo: order.orderNo, message: e.message || '无法生成订舱' });
    }
  }
  if (blocked.length) {
    return res.status(409).json({
      code: 1,
      message: `以下订单无法生成订舱：${blocked.map((b) => `${b.orderNo || '#' + b.id}（${b.message}）`).join('；')}`,
      data: { creditBlocked: true, blocked },
    });
  }

  const ct = containerType || '20GP';
  const teuPerBox = ct.includes('40') ? 2 : 1;

  const created = [];
  const { sequelize } = require('../services/dataAccess');
  const t = await sequelize.transaction();
  try {
    for (const order of orders) {
      const payload = {
        orderId: order.id,
        supplierId: supplierId || null,
        vesselName: vesselName || '',
        voyageNo: voyageNo || '',
        containerType: ct,
        containerQty: qty,
        teu: qty * teuPerBox,
        status: 'new',
        bookingNo: genCode('BK'),
        bookingDate: new Date(),
      };
      // 归属以服务端解析的当前用户默认组/本人为准
      await attachOwnership(req, payload);
      const booking = await Booking.create(payload, { transaction: t });
      created.push(booking);
    }
    await t.commit();
    for (const booking of created) {
      events.emit('booking.created', {
        bookingId: booking.id,
        bookingNo: booking.bookingNo,
        orderId: booking.orderId,
        status: booking.status,
      });
    }
    ok(res, { count: created.length, bookings: created }, `已生成 ${created.length} 条订舱`);
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 批量打印（合并导出）
const batchPrint = asyncHandler(async (req, res) => {
  const { ids, docType } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    return fail(res, '请选择至少一条记录', 1, 400);
  }
  if (!docType) return fail(res, '请指定单据类型', 1, 400);

  const modelMap = { order: Order, booking: Booking, document: Document };
  const Model = modelMap[docType];
  if (!Model) return fail(res, '不支持的单据类型', 1, 400);

  const finalWhere = await scopedWhere(req, { id: { [Op.in]: ids } });
  const rows = await Model.findAll({ where: finalWhere, order: [['id', 'ASC']] });

  // 只返回打印所需的关键字段，避免暴露完整数据行
  const safeFields = {
    order: [
      'id',
      'orderNo',
      'cargoDesc',
      'originPort',
      'destPort',
      'mode',
      'serviceType',
      'createdAt',
    ],
    booking: [
      'id',
      'bookingNo',
      'vesselName',
      'voyageNo',
      'containerType',
      'containerQty',
      'status',
    ],
    document: ['id', 'docNo', 'docType', 'docName', 'status', 'createdAt'],
  };
  const fields = safeFields[docType] || Object.keys(rows[0]?.toJSON?.() || {});
  const sanitized = rows.map((r) => {
    const raw = r.toJSON ? r.toJSON() : r;
    return Object.fromEntries(fields.map((f) => [f, raw[f]]));
  });

  ok(
    res,
    { count: sanitized.length, rows: sanitized, docType },
    `已准备 ${sanitized.length} 份单据打印数据`
  );
});

module.exports = { batchBooking, batchPrint };
