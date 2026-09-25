'use strict';

// F1 邮件自动建单：收件解析任务（确认队列）控制器
// 邮件由 emailListenerService 异步落库为 EmailTask；本控制器提供列表/详情/人工确认建单/忽略/手动拉取
const { EmailTask, Order, Customer, Document, sequelize } = require('../services/dataAccess');
const { ok, fail, getPagination, genCode, asyncHandler } = require('../utils/response');
const { scopedWhere, scopedFindOne, getScope } = require('../middleware/dataScope');
const emailListenerService = require('../services/emailListenerService');
const eventBus = require('../services/eventBus');
const { logger } = require('../utils/logger');
const fs = require('fs');

const STATUS_VALUES = ['pending', 'auto_created', 'converted', 'ignored'];

// 可写入订单的字段白名单（与 Order 模型字段对应，防越权写 system 字段）
const ORDER_FIELDS = [
  'type',
  'mode',
  'serviceType',
  'originPort',
  'destPort',
  'originPlace',
  'destPlace',
  'shipperName',
  'consigneeName',
  'notifyParty',
  'cargoDesc',
  'cargoWeight',
  'cargoVolume',
  'packageCount',
  'containerNo',
  'etd',
  'eta',
  'terminal',
  'remark',
];

function pickOrderBody(body = {}) {
  const out = {};
  for (const k of ORDER_FIELDS) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  return out;
}

function safeJson(str) {
  if (!str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

// GET /emails/tasks?status=&intent=&page=&pageSize=&keyword=
const list = asyncHandler(async (req, res) => {
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const where = await scopedWhere(req, {});
  if (req.query.status && STATUS_VALUES.includes(req.query.status)) where.status = req.query.status;
  if (req.query.intent) where.intent = req.query.intent;
  const { Op } = require('sequelize');
  if (req.query.keyword) {
    const kw = `%${String(req.query.keyword).slice(0, 60)}%`;
    where[Op.or] = [
      { subject: { [Op.iLike]: kw } },
      { fromEmail: { [Op.iLike]: kw } },
      { fromName: { [Op.iLike]: kw } },
    ];
  }
  const { rows, count } = await EmailTask.findAndCountAll({
    where,
    attributes: { exclude: ['bodyText', 'extractResult'] }, // 列表不拖大字段
    include: [
      { model: Order, as: 'order', attributes: ['id', 'orderNo', 'status'] },
      { model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] },
    ],
    order: [
      ['receivedAt', 'DESC'],
      ['id', 'DESC'],
    ],
    limit,
    offset,
    distinct: true,
  });
  ok(res, { total: count, page, pageSize, list: rows });
});

// GET /emails/tasks/:id —— 详情（含 AI 抽取结果与附件元数据）
const detail = asyncHandler(async (req, res) => {
  const task = await scopedFindOne(req, EmailTask, { id: Number(req.params.id) }, [
    { model: Order, as: 'order', attributes: ['id', 'orderNo', 'status'] },
    { model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] },
  ]);
  if (!task) return fail(res, '邮件任务不存在', 1, 404);
  const plain = task.toJSON();
  plain.extract = safeJson(plain.extractResult);
  plain.attachmentList = safeJson(plain.attachments) || [];
  delete plain.extractResult;
  delete plain.attachments;
  ok(res, plain);
});

// POST /emails/tasks/:id/confirm —— 人工修正后确认建单（或更新自动建的草稿订单）
const confirm = asyncHandler(async (req, res) => {
  const task = await scopedFindOne(req, EmailTask, { id: Number(req.params.id) });
  if (!task) return fail(res, '邮件任务不存在', 1, 404);
  if (!['pending', 'auto_created'].includes(task.status)) {
    return fail(res, `当前状态（${task.status}）不可确认建单`, 1, 400);
  }

  const customerId = Number(req.body.customerId);
  if (!customerId) return fail(res, 'customerId 必填：请先选择订单归属客户', 1, 400);
  const customer = await Customer.findByPk(customerId);
  if (!customer) return fail(res, '客户不存在', 1, 400);

  const orderBody = pickOrderBody(req.body);
  const t = await sequelize.transaction();
  try {
    let order;
    if (task.orderId) {
      // 自动建单已生成草稿订单 → 用人工修正字段更新
      order = await Order.findByPk(task.orderId, { transaction: t });
      if (!order) throw new Error('关联订单不存在，请忽略本条后重新确认');
      await order.update({ ...orderBody, customerId }, { transaction: t });
    } else {
      order = await Order.create(
        {
          ...orderBody,
          customerId,
          orderNo: genCode('SO'),
          status: 'draft',
          groupId: task.groupId || customer.groupId || null,
          ownerId: req.user.id,
          remark: orderBody.remark || `邮件建单：${task.subject || ''}`.slice(0, 255),
        },
        { transaction: t }
      );
    }

    // 附件转单证记录（docType=other，文件已由监听服务落盘）
    const atts = safeJson(task.attachments) || [];
    for (const att of atts) {
      if (!att.path || !fs.existsSync(att.path)) continue;
      await Document.create(
        {
          orderId: order.id,
          docType: 'other',
          title: (att.filename || '邮件附件').slice(0, 100),
          filePath: att.path,
          originalName: (att.filename || '').slice(0, 200),
          mimeType: (att.contentType || '').slice(0, 100),
          status: 'draft',
          groupId: order.groupId,
          ownerId: req.user.id,
        },
        { transaction: t }
      );
    }

    await task.update(
      {
        status: 'converted',
        customerId,
        orderId: order.id,
        processedAt: new Date(),
        processedBy: req.user.id,
        processedByName: (req.user.username || '').slice(0, 50),
      },
      { transaction: t }
    );

    await t.commit();
    eventBus.emit('email.task_created', {
      emailTaskId: task.id,
      intent: task.intent,
      status: 'converted',
      orderId: order.id,
    });
    ok(res, { orderId: order.id, orderNo: order.orderNo }, '建单成功');
  } catch (e) {
    await t.rollback();
    logger.error('[Email] 确认建单失败', e);
    fail(res, `建单失败：${e.message}`, 1, 500);
  }
});

// POST /emails/tasks/:id/ignore —— 忽略（非业务邮件/重复委托）
const ignore = asyncHandler(async (req, res) => {
  const task = await scopedFindOne(req, EmailTask, { id: Number(req.params.id) });
  if (!task) return fail(res, '邮件任务不存在', 1, 404);
  if (!['pending', 'auto_created'].includes(task.status)) {
    return fail(res, `当前状态（${task.status}）不可忽略`, 1, 400);
  }
  await task.update({
    status: 'ignored',
    processedAt: new Date(),
    processedBy: req.user.id,
    processedByName: (req.user.username || '').slice(0, 50),
  });
  ok(res, { id: task.id }, '已忽略');
});

// POST /emails/tasks/run —— 手动触发一次收件轮询（联调用，无需等定时）
const run = asyncHandler(async (req, res) => {
  if (process.env.EMAIL_LISTENER_ENABLED !== 'true') {
    return fail(res, '邮件监听未启用（EMAIL_LISTENER_ENABLED != true）', 1, 400);
  }
  await emailListenerService.pollEmails();
  const { scope } = await getScope(req);
  const where = await scopedWhere(req, {});
  const pending = await EmailTask.count({ where: { ...where, status: 'pending' } });
  ok(res, { pending }, `拉取完成，当前待确认 ${pending} 条`);
});

module.exports = { list, detail, confirm, ignore, run };
