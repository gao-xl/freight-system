'use strict';

const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// 4 类事件驱动连锁作业处理器（全部幂等、异常隔离、绝不阻断主业务事务）
const {
  Order,
  Booking,
  CustomsDeclaration,
  BillOfLading,
  FeeTemplate,
  FinanceRecord,
  AlertDispatchLog,
} = require('../../services/dataAccess');
const { advanceOne } = require('../../services/orderService');
const { assertBodyEditable } = require('../../services/periodGuard');
const { assessReceivables } = require('../order/releasePolicy');
const { isOrderFrozen } = require('../order/orderIntegrity');
const { dispatchAutomationAlert } = require('./automationNotifier');

function parseTemplateItems(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function pickFeeTemplate(order, cfg = {}) {
  if (cfg.defaultTemplateId) {
    const byId = await FeeTemplate.findByPk(Number(cfg.defaultTemplateId), { raw: true });
    if (byId) return byId;
  }
  const templates = await FeeTemplate.findAll({ order: [['id', 'ASC']], raw: true });
  if (!templates.length) return null;
  const matched = templates.find(
    (t) =>
      (t.portCode && (t.portCode === order.originPortCode || t.portCode === order.destPortCode)) ||
      (t.portCode && (t.portCode === order.originPort || t.portCode === order.destPort))
  );
  return matched || templates[0];
}

// 1) 新建订单 / 报价转单 → 自动套用默认费用模板生成 draft 草稿费用（幂等）
async function handleOrderCreatedOrConverted(payload = {}, cfg = {}, deps = {}) {
  const orderId = Number(payload.orderId || payload.id);
  if (!orderId) return { status: 'skipped', affectedCount: 0, summary: '事件缺少 orderId' };

  const FinanceModel = deps.FinanceRecord || FinanceRecord;
  const OrderModel = deps.Order || Order;

  const existingCount = await FinanceModel.count({ where: { orderId } });
  if (existingCount > 0) {
    return {
      status: 'skipped',
      affectedCount: 0,
      summary: `订单 #${orderId} 已有 ${existingCount} 条费用，跳过自动套用`,
    };
  }
  const order = await OrderModel.findByPk(orderId, { raw: true });
  if (!order) return { status: 'skipped', affectedCount: 0, summary: `订单 #${orderId} 不存在` };
  if (isOrderFrozen(order)) {
    return {
      status: 'skipped',
      affectedCount: 0,
      summary: `订单 ${order.orderNo || `#${orderId}`} 已处于冻结/终态，跳过自动套用费用模板`,
    };
  }

  const template = deps.template || (await pickFeeTemplate(order, cfg));
  if (!template) return { status: 'skipped', affectedCount: 0, summary: '未配置可用的费用模板' };
  const items = parseTemplateItems(template.items);
  if (!items.length)
    return { status: 'skipped', affectedCount: 0, summary: `模板「${template.name}」为空` };

  await assertBodyEditable({ settleMonth: new Date() });

  let created = 0;
  const warnings = [];
  for (const item of items) {
    try {
      await FinanceModel.create({
        orderId: order.id,
        direction: item.direction === 'payable' ? 'payable' : 'receivable',
        category: item.category || 'other',
        description: item.description || template.name,
        amount: Number(item.amount) || 0,
        currency: String(item.currency || order.currency || 'USD').toUpperCase(),
        counterpartyId:
          item.direction === 'payable' ? template.supplierId || null : order.customerId,
        feeStatus: 'draft',
        status: 'unpaid',
        remark: `由自动化规则按模板「${template.name}」生成草稿`,
        ownerId: order.ownerId || null,
        groupId: order.groupId || null,
      });
      created += 1;
    } catch (e) {
      warnings.push(`${item.description || item.category}: ${e.message}`);
    }
  }
  return {
    status: created > 0 || !warnings.length ? 'success' : 'failed',
    affectedCount: created,
    summary: `订单 ${order.orderNo} 自动生成 ${created} 条草稿费用${warnings.length ? `（${warnings.length} 条警告）` : ''}`,
    details: { orderId: order.id, templateName: template.name, warnings },
  };
}

// 2) 订舱/报关变更 → 自动推进订单节点 + 可选初始化主提单草稿
async function handleBookingOrCustomsChanged(eventName, payload = {}, cfg = {}) {
  const isBooking = eventName.startsWith('booking.');
  const entityId = Number(payload.id || payload.bookingId || payload.customsId);
  let orderId = Number(payload.orderId);
  let entity = null;

  if (isBooking && entityId) {
    entity = await Booking.findByPk(entityId, { raw: true });
    if (entity && !orderId) orderId = Number(entity.orderId);
  } else if (!isBooking && entityId) {
    entity = await CustomsDeclaration.findByPk(entityId, { raw: true });
    if (entity && !orderId) orderId = Number(entity.orderId);
  }
  if (!orderId) return { status: 'skipped', affectedCount: 0, summary: '事件未关联 orderId' };

  const order = await Order.findByPk(orderId);
  if (!order) return { status: 'skipped', affectedCount: 0, summary: `订单 #${orderId} 不存在` };
  if (isOrderFrozen(order)) {
    return {
      status: 'skipped',
      affectedCount: 0,
      summary: `订单 ${order.orderNo || `#${orderId}`} 已处于冻结/终态，跳过节点推进与自动建提单草稿`,
    };
  }

  let targetNode = null;
  if (isBooking) {
    if (entity?.status === 'shipped') targetNode = 'loaded';
    else targetNode = 'booked';
  } else {
    if (entity?.status === 'released' || entity?.status === 'closed') targetNode = 'cleared';
    else targetNode = 'customs';
  }

  const adv = await advanceOne(order, targetNode, '自动化引擎', { strict: false });
  let blCreatedId = null;

  if (
    cfg.autoInitBlDraft &&
    isBooking &&
    ['confirmed', 'loading', 'shipped'].includes(entity?.status)
  ) {
    const existingBl = await BillOfLading.findOne({ where: { orderId: order.id }, raw: true });
    if (!existingBl) {
      const bl = await BillOfLading.create({
        blNo: order.mblNo || entity.bookingNo || `BL${order.orderNo}`,
        blType: 'master',
        orderId: order.id,
        carrierId: entity.supplierId || null,
        vessel: entity.vesselName || order.vessel || null,
        voyage: entity.voyageNo || order.voyage || null,
        portOfLoading: order.originPort || null,
        portOfDischarge: order.destPort || null,
        cargoDesc: order.cargoDesc || null,
        packageCount: order.packageCount || null,
        grossWeight: order.cargoWeight || null,
        volume: order.cargoVolume || null,
        status: 'draft',
        ownerId: order.ownerId || null,
        groupId: order.groupId || null,
        remark: '由自动化规则依据订舱确认自动初始化草稿',
      });
      blCreatedId = bl.id;
    }
  }

  return {
    status: 'success',
    affectedCount: (adv?.ok ? 1 : 0) + (blCreatedId ? 1 : 0),
    summary: `订单 ${order.orderNo} 节点推进(${targetNode}): ${adv?.ok ? '完成' : adv?.message || '跳过'}${blCreatedId ? '，已建提单草稿' : ''}`,
    details: { orderId: order.id, targetNode, adv, blCreatedId },
  };
}

// 3) 水单核销完成 → 检测应收是否全部结清并提醒放单（可选自动发起申请）
async function handleReceiptAllocated(payload = {}, cfg = {}) {
  const orderIds = [
    ...new Set(
      (Array.isArray(payload.orderIds) ? payload.orderIds : []).map(Number).filter(Boolean)
    ),
  ];
  if (!orderIds.length)
    return { status: 'skipped', affectedCount: 0, summary: '水单未涉及关联订单' };

  const readyOrders = [];
  for (const orderId of orderIds) {
    const order = await Order.findByPk(orderId, { raw: true });
    if (!order || order.status === 'cancelled' || order.releaseStatus !== 'none') continue;
    const receivables = await FinanceRecord.findAll({
      where: { orderId, ...CUSTOMER_RECEIVABLE },
      raw: true,
    });
    const assessment = assessReceivables(receivables);
    if (!assessment.autoApproved) continue;

    const dedupKey = `auto:ready_release:${order.id}`;
    const [, created] = await AlertDispatchLog.findOrCreate({
      where: { dedupKey },
      defaults: {
        dedupKey,
        category: 'auto_ready_release',
        targetId: String(order.id),
        channel: 'automation',
        payloadSummary: `订单 ${order.orderNo} 应收已全额结清，可发起放单`,
        sentAt: new Date(),
      },
    });
    if (created) readyOrders.push(order);

    if (cfg.autoApplyRelease && order.ownerId) {
      try {
        const { ReleaseRecord } = require('../../services/dataAccess');
        const { withTransaction } = require('../../services/transaction');
        const { createReleaseService } = require('../order/releaseService');
        const releaseSvc = createReleaseService({
          Order,
          ReleaseRecord,
          FinanceRecord,
          withTransaction,
          scopedWhere: async () => ({}),
        });
        await releaseSvc.apply(
          { user: { id: order.ownerId, username: 'automation', role: 'operator' } },
          { orderId: order.id, applyRemark: '自动化引擎检测款已齐，自动发起放单申请' }
        );
      } catch {
        // 放单策略拦截时静默记录，不越权放行
      }
    }
  }

  if (!readyOrders.length) {
    return { status: 'skipped', affectedCount: 0, summary: '核销订单尚未全部结清或已发起放单' };
  }
  const lines = readyOrders.map(
    (o) => `• 订单 ${o.orderNo}${o.mblNo ? ` (${o.mblNo})` : ''} 应收已全额结清，请及时安排放单`
  );
  await dispatchAutomationAlert({
    title: `款齐可放单提醒（${readyOrders.length} 票）`,
    lines,
    category: 'auto_ready_release',
  });
  return {
    status: 'success',
    affectedCount: readyOrders.length,
    summary: `已提醒 ${readyOrders.length} 票款齐订单安排放单`,
    details: { orderIds: readyOrders.map((o) => o.id) },
  };
}

// 4) 放单待审批实时推送
async function handleReleasePending(payload = {}) {
  const orderId = Number(payload.orderId);
  const order = orderId
    ? await Order.findByPk(orderId, { attributes: ['id', 'orderNo', 'mblNo'], raw: true })
    : null;
  const label = order
    ? `${order.orderNo}${order.mblNo ? ` (${order.mblNo})` : ''}`
    : `订单#${orderId || '未知'}`;
  const reason = payload.assessment?.reason || '存在未结清应收或人工复核条件，需经理审批放单';
  const dispatch = await dispatchAutomationAlert({
    title: `【放单待审批】${label}`,
    lines: [
      `放单记录 ID：${payload.releaseId || '-'}`,
      `触发原因：${reason}`,
      '请登录工作台「待放单」队列完成审批。',
    ],
    category: 'auto_release_pending',
  });
  return {
    status: 'success',
    affectedCount: 1,
    summary: `已推送放单待审批提醒：${label}`,
    details: { releaseId: payload.releaseId, orderId, dispatched: dispatch.dispatched },
  };
}

module.exports = {
  handleOrderCreatedOrConverted,
  handleBookingOrCustomsChanged,
  handleReceiptAllocated,
  handleReleasePending,
};
