'use strict';

// 佣金/返佣模块：规则生成、手工登记、调整、财务确认（进入总账）、作废、返佣到账登记
const crypto = require('crypto');
const { Op } = require('sequelize');
const {
  Order,
  Supplier,
  User,
  FinanceRecord,
  PaymentRecord,
  PaymentAllocation,
  CommissionRule,
  CommissionRecord,
  sequelize,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, getPagination, asyncHandler } = require('../../utils/response');
const { scopedWhere, scopedFindOne, attachOwnership } = require('../../middleware/dataScope');
const { withOrderLock } = require('../../core/orderLock');
const {
  resolveDefaultSettleMonth,
  assertPeriodOpen,
  assertPaymentDateEditable,
} = require('../../services/periodGuard');
const { shouldMaskProfit } = require('../../services/profitMaskService');
const { toLocalDateString } = require('../../utils/dateUtils');
const events = require('../../services/eventBus');
const auditService = require('../../core/auditService');
const financeService = require('../finance/financeService');
const { buildCommissions } = require('./commissionCalc');
const { COMMISSION_CATEGORY } = require('../finance/receivableScope');

const DIRECTION_LABELS = { rebate: '应收返佣', payable: '应付佣金', bonus: '销售提成' };
const NO_PREFIX = { rebate: 'RB', payable: 'PC', bonus: 'SB' };
// 返佣/佣金费用进入总账后的默认账期
const DEFAULT_DUE_DAYS = 30;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function parsePositiveId(raw, label = '记录') {
  const id = Number(raw);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(`无效的${label} ID`, 400);
  return id;
}

// 生成低碰撞业务编号（日期 + 6 位随机十六进制，避免批量生成同方向记录撞号）
function genCommissionNo(prefix) {
  const day = toLocalDateString(new Date()).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}${day}${rand}`;
}

function dueDateFrom(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toLocalDateString(d);
}

function parseLocalDate(str, label) {
  const text = String(str || '').trim();
  if (!DATE_ONLY_RE.test(text)) throw httpError(`${label}格式无效，应为 YYYY-MM-DD`, 400);
  const [y, m, d] = text.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    throw httpError(`${label}不是有效日期`, 400);
  }
  return dt;
}

function parseLocalDayRange(dateFrom, dateTo) {
  const range = {};
  if (dateFrom) range[Op.gte] = parseLocalDate(dateFrom, '开始日期');
  if (dateTo) {
    const end = parseLocalDate(dateTo, '结束日期');
    end.setDate(end.getDate() + 1);
    range[Op.lt] = end;
  }
  return range;
}

// 脱敏岗位：隐藏基于应收/毛利推导的金额与比例，防止反推对客卖价和毛利
function maskCommissionRow(row) {
  if (!row) return row;
  const obj = typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
  if (obj.baseType === 'revenue' || obj.baseType === 'profit') {
    obj.baseAmount = null;
    obj.amount = null;
    obj.rate = null;
    obj._profitMasked = true;
  }
  return obj;
}

function isSensitiveBase(baseType) {
  return baseType === 'revenue' || baseType === 'profit';
}

async function ensureSupplierExists(supplierId, t) {
  const sid = parsePositiveId(supplierId, '供应商');
  const supplier = await Supplier.findByPk(sid, {
    attributes: ['id'],
    ...(t ? { transaction: t } : {}),
  });
  if (!supplier) throw httpError('供应商不存在', 404);
  return sid;
}

async function ensureUserExists(userId, t) {
  const uid = parsePositiveId(userId, '业务员');
  const user = await User.findByPk(uid, {
    attributes: ['id'],
    ...(t ? { transaction: t } : {}),
  });
  if (!user) throw httpError('业务员不存在', 404);
  return uid;
}

async function findVisibleOrder(req, orderId) {
  const order = await scopedFindOne(req, Order, { id: orderId });
  if (!order) throw httpError('订单不存在或无权访问', 404);
  if (order.status === 'cancelled') throw httpError('订单已取消，不能生成或登记佣金', 409);
  return order;
}

async function findPendingRecord(req, id, t) {
  const rec = await scopedFindOne(req, CommissionRecord, { id });
  if (!rec) throw httpError('佣金记录不存在', 404);
  const current = t
    ? await CommissionRecord.findByPk(rec.id, { transaction: t, lock: t.LOCK.UPDATE })
    : rec;
  if (!current) throw httpError('佣金记录不存在', 404);
  if (current.status !== 'pending') {
    throw httpError('仅待确认的佣金记录可以执行该操作，请刷新后重试', 409);
  }
  return current;
}

// ── 业务员选项（给具备 commission:read 的角色提供内部人员下拉，无需 system:user 权限）──

const salesUsers = asyncHandler(async (_req, res) => {
  const list = await User.findAll({
    where: {
      status: 'active',
      role: { [Op.ne]: 'customer' },
    },
    attributes: ['id', 'name', 'username', 'role'],
    order: [['id', 'ASC']],
  });
  ok(res, list);
});

// ── 佣金记录 ──

const list = asyncHandler(async (req, res) => {
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const where = {};
  for (const key of [
    'direction',
    'status',
    'orderId',
    'counterpartyId',
    'salesUserId',
    'ruleId',
    'source',
  ]) {
    const val = req.query[key];
    if (val !== undefined && val !== '') where[key] = val;
  }
  const { dateFrom, dateTo } = req.query;
  if (dateFrom || dateTo) {
    where.createdAt = parseLocalDayRange(dateFrom, dateTo);
  }
  const finalWhere = await scopedWhere(req, where);
  const masked = await shouldMaskProfit(req);
  const include = [
    { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
    { model: Supplier, as: 'counterparty', attributes: ['id', 'name'] },
    { model: User, as: 'salesUser', attributes: ['id', 'name', 'username'] },
    { model: CommissionRule, as: 'rule', attributes: ['id', 'name'] },
    {
      model: FinanceRecord,
      as: 'financeRecord',
      attributes: ['id', 'direction', 'status', 'amount', 'paidAmount', 'currency'],
    },
  ];
  const { rows, count } = await CommissionRecord.findAndCountAll({
    where: finalWhere,
    include,
    order: [['id', 'DESC']],
    offset,
    limit,
    distinct: true,
  });
  // SQL 聚合汇总：同一筛选条件下按 方向 × 状态 × 币种 × 基数类型 合计，避免全表拉内存
  const summaryRows = await CommissionRecord.findAll({
    where: finalWhere,
    attributes: [
      'direction',
      'status',
      'currency',
      'baseType',
      [sequelize.fn('SUM', sequelize.col('amount')), 'totalAmount'],
    ],
    group: ['direction', 'status', 'currency', 'baseType'],
    raw: true,
  });
  const summary = {};
  const maskedKeys = new Set();
  for (const row of summaryRows) {
    const key = `${row.direction}|${row.status}|${row.currency}`;
    if (masked && isSensitiveBase(row.baseType)) {
      maskedKeys.add(key);
      summary[key] = null;
      continue;
    }
    if (maskedKeys.has(key)) continue;
    summary[key] = Number(((summary[key] || 0) + Number(row.totalAmount || 0)).toFixed(2));
  }
  const outList = masked ? rows.map(maskCommissionRow) : rows;
  ok(res, {
    list: outList,
    total: count,
    page,
    pageSize,
    summary,
    ...(masked ? { _profitMasked: true } : {}),
  });
});

// 按订单套用启用中的规则生成待确认佣金记录（同一规则同一订单不会重复生成）
const generate = asyncHandler(async (req, res) => {
  const orderId = parsePositiveId(req.body.orderId, '订单');
  await findVisibleOrder(req, orderId);
  const ruleWhere = await scopedWhere(req, { status: 'active' });
  const created = await withOrderLock(orderId, async (t, order) => {
    if (!order || order.status === 'cancelled') {
      throw httpError('订单已取消或不存在，不能生成佣金', 409);
    }
    const [rules, fees, existing] = await Promise.all([
      CommissionRule.findAll({ where: ruleWhere, transaction: t }),
      FinanceRecord.findAll({
        where: { orderId, status: { [Op.ne]: 'waived' }, reverseRef: null, reversedAt: null },
        attributes: ['direction', 'category', 'counterpartyId', 'currency', 'amount', 'status'],
        transaction: t,
      }),
      CommissionRecord.findAll({
        where: {
          orderId,
          status: { [Op.ne]: 'cancelled' },
          dedupeKey: { [Op.ne]: null },
        },
        attributes: ['dedupeKey'],
        transaction: t,
      }),
    ]);
    const drafts = buildCommissions({
      order,
      fees,
      rules,
      existingKeys: existing.map((e) => e.dedupeKey),
    });
    if (!drafts.length) return [];
    const scope = await attachOwnership(req, {});
    const rows = drafts.map((d) => ({
      ...d,
      orderId,
      customerId: order.customerId,
      commissionNo: genCommissionNo(NO_PREFIX[d.direction]),
      groupId: scope.groupId ?? order.groupId ?? null,
      ownerId: scope.ownerId ?? order.ownerId ?? null,
    }));
    return CommissionRecord.bulkCreate(rows, { transaction: t });
  });
  if (created.length) {
    events.emit('commission.generated', { orderId, count: created.length, user: req.user });
  }
  const masked = await shouldMaskProfit(req);
  const safeList = masked ? created.map(maskCommissionRow) : created;
  ok(
    res,
    { created: created.length, list: safeList, ...(masked ? { _profitMasked: true } : {}) },
    created.length ? `已生成 ${created.length} 条佣金记录` : '没有新的佣金可生成'
  );
});

// 手工登记一条佣金
const create = asyncHandler(async (req, res) => {
  const body = { ...req.body };
  const orderId = parsePositiveId(body.orderId, '订单');
  const order = await findVisibleOrder(req, orderId);
  const amtNum = Number(body.amount);
  if (!Number.isFinite(amtNum) || amtNum <= 0) throw httpError('佣金金额必须大于 0', 400);
  if (isSensitiveBase(body.baseType) && (await shouldMaskProfit(req))) {
    throw httpError('当前岗位已启用毛利脱敏，禁止登记按应收/毛利计提的佣金', 403);
  }
  let counterpartyId = null;
  let salesUserId = null;
  if (body.direction === 'rebate' || body.direction === 'payable') {
    if (!body.counterpartyId)
      throw httpError(`${DIRECTION_LABELS[body.direction]}必须选择对应的供应商`, 400);
    counterpartyId = await ensureSupplierExists(body.counterpartyId);
  } else {
    // 销售提成不关联外部供应商
    if (body.salesUserId != null && body.salesUserId !== '') {
      salesUserId = await ensureUserExists(body.salesUserId);
    } else {
      salesUserId = order.salesId || order.ownerId || req.user.id;
    }
  }
  const calcType = body.calcType || (body.rate != null ? 'percent' : 'fixed');
  const currency = String(body.currency || '')
    .trim()
    .toUpperCase();
  const payload = {
    direction: body.direction,
    orderId: order.id,
    ruleId: null,
    customerId: order.customerId,
    counterpartyId,
    salesUserId,
    source: 'manual',
    baseType: body.baseType || null,
    baseAmount: Number(body.baseAmount) || 0,
    currency,
    calcType,
    rate: calcType === 'percent' && body.rate != null ? body.rate : null,
    amount: body.amount,
    remark: body.remark || null,
  };
  await attachOwnership(req, payload);
  payload.commissionNo = genCommissionNo(NO_PREFIX[body.direction]);
  const item = await CommissionRecord.create(payload);
  events.emit('commission.created', { id: item.id, data: item.toJSON(), user: req.user });
  const masked = await shouldMaskProfit(req);
  ok(res, masked ? maskCommissionRow(item) : item, '登记成功');
});

// 调整待确认的佣金（规则生成的记录改动金额、币种或比例时必须填写调整原因）
const update = asyncHandler(async (req, res) => {
  const id = parsePositiveId(req.params.id, '佣金记录');
  const pre = await scopedFindOne(req, CommissionRecord, { id });
  if (!pre) return fail(res, '佣金记录不存在', 1, 404);
  const body = { ...req.body };

  const updated = await withOrderLock(pre.orderId, async (t) => {
    const rec = await findPendingRecord(req, pre.id, t);
    if (isSensitiveBase(rec.baseType) && (await shouldMaskProfit(req))) {
      throw httpError('当前岗位已启用毛利脱敏，禁止调整按应收/毛利计提的佣金', 403);
    }
    if (body.amount !== undefined) {
      const nextAmt = Number(body.amount);
      if (!Number.isFinite(nextAmt) || nextAmt <= 0) throw httpError('佣金金额必须大于 0', 400);
    }
    const rateChanged =
      body.rate !== undefined &&
      ((body.rate === null) !== (rec.rate === null) ||
        (body.rate !== null &&
          rec.rate !== null &&
          Math.abs(Number(body.rate) - Number(rec.rate)) > 1e-6));
    const moneyChanged =
      (body.amount !== undefined && Math.abs(Number(body.amount) - Number(rec.amount)) > 1e-6) ||
      (body.currency !== undefined &&
        String(body.currency).trim().toUpperCase() !== String(rec.currency).trim().toUpperCase()) ||
      rateChanged;
    if (rec.source === 'rule' && moneyChanged && !String(body.adjustedReason || '').trim()) {
      throw httpError('调整规则计算出的佣金金额、币种或比例时，必须填写调整原因', 400);
    }
    const allowed = [
      'counterpartyId',
      'salesUserId',
      'baseAmount',
      'currency',
      'rate',
      'amount',
      'adjustedReason',
      'remark',
      'version',
    ];
    const patch = {};
    for (const key of allowed) {
      if (body[key] !== undefined) patch[key] = body[key];
    }
    if (patch.currency !== undefined) {
      patch.currency = String(patch.currency).trim().toUpperCase();
    }
    if (rec.direction === 'bonus') {
      if (patch.counterpartyId !== undefined) patch.counterpartyId = null;
      if (patch.salesUserId != null && patch.salesUserId !== '') {
        patch.salesUserId = await ensureUserExists(patch.salesUserId, t);
      }
    } else {
      if (patch.salesUserId !== undefined) patch.salesUserId = null;
      if (patch.counterpartyId === null) {
        throw httpError(`${DIRECTION_LABELS[rec.direction]}必须保留对应的供应商`, 400);
      }
      if (patch.counterpartyId !== undefined) {
        patch.counterpartyId = await ensureSupplierExists(patch.counterpartyId, t);
      }
    }
    if (patch.version !== undefined && Number(patch.version) !== Number(rec.version || 0)) {
      throw httpError('数据已被他人修改，请刷新后重试', 409);
    }
    patch.version = Number(rec.version || 0) + 1;
    await rec.update(patch, { transaction: t });
    return rec;
  });

  events.emit('commission.updated', { id: updated.id, data: updated.toJSON(), user: req.user });
  const masked = await shouldMaskProfit(req);
  ok(res, masked ? maskCommissionRow(updated) : updated, '调整成功');
});

// 财务确认：应收返佣 / 应付佣金生成一条 commission 类别的财务费用；销售提成仅确认记账
const confirm = asyncHandler(async (req, res) => {
  const id = parsePositiveId(req.params.id, '佣金记录');
  const pre = await scopedFindOne(req, CommissionRecord, { id });
  if (!pre) return fail(res, '佣金记录不存在', 1, 404);
  const result = await withOrderLock(pre.orderId, async (t, order) => {
    if (!order || order.status === 'cancelled') {
      throw httpError('关联订单已取消或不存在，不能确认佣金', 409);
    }
    const rec = await findPendingRecord(req, pre.id, t);
    if (rec.ownerId != null && Number(rec.ownerId) === Number(req.user?.id)) {
      throw httpError('提交人不能确认自己发起的佣金记录，请由他人复核确认', 403);
    }
    if (rec.direction !== 'bonus' && order.releaseStatus === 'delivered') {
      throw httpError('订单单证已交付，禁止确认并追加佣金总账费用', 409);
    }
    let financeRecord = null;
    if (rec.direction !== 'bonus') {
      const settleMonth = await resolveDefaultSettleMonth({ order }, { transaction: t });
      await assertPeriodOpen(String(settleMonth).slice(0, 7), { transaction: t });
      financeRecord = await financeService.createRecord(
        {
          orderId: rec.orderId,
          direction: rec.direction === 'rebate' ? 'receivable' : 'payable',
          category: COMMISSION_CATEGORY,
          description: `${DIRECTION_LABELS[rec.direction]} ${rec.commissionNo}`,
          amount: rec.amount,
          currency: rec.currency,
          settleMonth,
          // 到账日不沿用客户账期推导：返佣/佣金的对方是供应商，这里固定按默认账期
          dueDate: dueDateFrom(DEFAULT_DUE_DAYS),
          status: 'unpaid',
          counterpartyId: rec.counterpartyId,
          remark: `由佣金记录 ${rec.commissionNo} 确认生成`,
          groupId: rec.groupId,
          ownerId: rec.ownerId,
        },
        { transaction: t }
      );
    }
    await rec.update(
      {
        status: 'confirmed',
        financeRecordId: financeRecord ? financeRecord.id : null,
        confirmedBy: req.user.id,
        confirmedAt: new Date(),
        version: Number(rec.version || 0) + 1,
      },
      { transaction: t }
    );
    return { record: rec, financeRecord };
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'commission',
    action: 'confirm',
    targetId: result.record.id,
    summary: `确认${DIRECTION_LABELS[result.record.direction]} ${result.record.commissionNo} 金额 ${result.record.amount} ${result.record.currency}`,
  });
  events.emit('commission.confirmed', {
    id: result.record.id,
    data: result.record.toJSON(),
    user: req.user,
  });
  if (result.financeRecord) {
    events.emit('finance.created', {
      id: result.financeRecord.id,
      data: result.financeRecord.toJSON(),
      user: req.user,
    });
  }
  ok(res, result, result.financeRecord ? '确认成功，已生成财务费用' : '确认成功，销售提成已记账');
});

// 作废待确认的佣金（清空 dedupeKey 以允许修正费用/规则后重新生成）
const cancel = asyncHandler(async (req, res) => {
  const id = parsePositiveId(req.params.id, '佣金记录');
  const pre = await scopedFindOne(req, CommissionRecord, { id });
  if (!pre) return fail(res, '佣金记录不存在', 1, 404);
  const reason = String(req.body.reason || '').trim();
  const rec = await withOrderLock(pre.orderId, async (t) => {
    const current = await findPendingRecord(req, pre.id, t);
    await current.update(
      {
        status: 'cancelled',
        cancelledReason: reason || null,
        dedupeKey: null,
        version: Number(current.version || 0) + 1,
      },
      { transaction: t }
    );
    return current;
  });
  events.emit('commission.cancelled', { id: rec.id, data: rec.toJSON(), user: req.user });
  ok(res, rec, '已作废');
});

// 应收返佣到账登记：按实际到账日期校验账期，更新财务费用并同步写入收款流水与核销明细
const receive = asyncHandler(async (req, res) => {
  const id = parsePositiveId(req.params.id, '佣金记录');
  const pre = await scopedFindOne(req, CommissionRecord, { id });
  if (!pre) return fail(res, '佣金记录不存在', 1, 404);
  if (pre.direction !== 'rebate') {
    return fail(res, '仅应收返佣需要登记到账；应付佣金请在财务总账按付款核销', 1, 400);
  }
  if (pre.status !== 'confirmed' || !pre.financeRecordId) {
    return fail(res, '请先确认该返佣记录', 1, 409);
  }
  const payDateStr = toLocalDateString(req.body?.paidAt || new Date());
  const payDateObj = parseLocalDate(payDateStr, '到账日期');
  const remark = String(req.body?.remark || '').trim();

  const { fin, payRec } = await withOrderLock(pre.orderId, async (t) => {
    const lockedFin = await FinanceRecord.findByPk(pre.financeRecordId, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!lockedFin) throw httpError('关联的财务费用不存在', 404);
    await assertPaymentDateEditable(payDateStr, { transaction: t });
    if (lockedFin.reverseRef != null || lockedFin.reversedAt != null) {
      throw httpError('该返佣费用已红字冲销，不能登记到账', 409);
    }
    if (lockedFin.status === 'paid') throw httpError('该返佣已登记到账', 409);
    if (lockedFin.status === 'waived') throw httpError('该返佣费用已豁免，无需登记到账', 409);

    const amt = Number(lockedFin.amount);
    await lockedFin.update(
      { paidAmount: lockedFin.amount, status: 'paid', paidAt: payDateObj },
      { transaction: t }
    );
    const createdPay = await PaymentRecord.create(
      {
        code: genCommissionNo('REC'),
        direction: 'received',
        customerId: null,
        supplierId: lockedFin.counterpartyId || pre.counterpartyId || null,
        amount: amt,
        currency: lockedFin.currency,
        paidAt: payDateStr,
        appliedCount: 1,
        appliedAmount: amt,
        remark: `供应商返佣到账 ${pre.commissionNo}${remark ? `：${remark}` : ''}`,
        status: 'active',
        groupId: lockedFin.groupId ?? req.user?.groupId ?? null,
        ownerId: req.user?.id ?? lockedFin.ownerId ?? null,
      },
      { transaction: t }
    );
    if (PaymentAllocation && typeof PaymentAllocation.create === 'function') {
      await PaymentAllocation.create(
        {
          receiptId: null,
          paymentRecordId: createdPay.id,
          orderId: lockedFin.orderId,
          financeRecordId: lockedFin.id,
          currency: lockedFin.currency,
          allocatedAmount: amt,
          allocationType: 'cash',
          status: 'active',
          remark: `供应商返佣到账 ${pre.commissionNo}${remark ? `：${remark}` : ''}`,
          groupId: lockedFin.groupId ?? req.user?.groupId ?? null,
          ownerId: req.user?.id ?? lockedFin.ownerId ?? null,
        },
        { transaction: t }
      );
    }
    return { fin: lockedFin, payRec: createdPay };
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'commission',
    action: 'rebate_received',
    targetId: pre.id,
    summary: `登记返佣到账 ${pre.commissionNo} 金额 ${fin.amount} ${fin.currency}（流水 ${payRec.code}）`,
  });
  events.emit('finance.updated', { id: fin.id, data: fin.toJSON(), user: req.user });
  ok(res, fin, '返佣已登记到账');
});

// ── 佣金规则 ──

async function ruleBeforeWrite(req, item, body) {
  const list = Array.isArray(item) ? item : item ? [item] : [];
  if (!body) {
    // 删除：已被任何佣金记录（含已作废记录）引用的规则不能删除，避免留下悬空外键；可改为停用
    const ids = list.map((r) => r.id);
    if (ids.length) {
      const used = await CommissionRecord.count({
        where: { ruleId: { [Op.in]: ids } },
      });
      if (used > 0)
        throw httpError(`该规则已关联 ${used} 条佣金记录，不能删除；如需停止使用请将规则停用`, 409);
    }
    return;
  }
  const existing = list[0];
  const direction = body.direction !== undefined ? body.direction : existing && existing.direction;
  const calcType = body.calcType !== undefined ? body.calcType : existing && existing.calcType;

  // 按方向清理互斥字段并校验关联外键真实存在
  if (direction === 'bonus') {
    body.supplierId = null;
    if (body.salesUserId != null && body.salesUserId !== '') {
      body.salesUserId = await ensureUserExists(body.salesUserId);
    }
  } else {
    body.salesUserId = null;
    const supplierId =
      body.supplierId !== undefined ? body.supplierId : existing && existing.supplierId;
    if (direction === 'payable' && !supplierId)
      throw httpError('应付佣金必须指定受佣的供应商', 400);
    if (body.supplierId != null && body.supplierId !== '') {
      body.supplierId = await ensureSupplierExists(body.supplierId);
    }
  }

  if (direction === 'rebate') body.baseType = 'cost'; // 返佣基数固定为付给该供应商的成本
  if (body.currency !== undefined && body.currency !== null && String(body.currency).trim()) {
    body.currency = String(body.currency).trim().toUpperCase();
  }
  if (calcType === 'percent') {
    const rate = body.rate !== undefined ? body.rate : existing && existing.rate;
    if (!(Number(rate) > 0)) throw httpError('按比例计算时，比例必须大于 0', 400);
  } else if (calcType === 'fixed') {
    const amount =
      body.fixedAmount !== undefined ? body.fixedAmount : existing && existing.fixedAmount;
    const currency = body.currency !== undefined ? body.currency : existing && existing.currency;
    if (!(Number(amount) > 0) || !String(currency || '').trim()) {
      throw httpError('按固定金额计算时，必须填写固定金额和币种', 400);
    }
  }
  const effFrom =
    body.effectiveFrom !== undefined ? body.effectiveFrom : existing && existing.effectiveFrom;
  const effTo =
    body.effectiveTo !== undefined ? body.effectiveTo : existing && existing.effectiveTo;
  if (effFrom && effTo && String(effFrom).slice(0, 10) > String(effTo).slice(0, 10)) {
    throw httpError('生效日期不能晚于失效日期', 400);
  }
}

const rules = crudController({
  name: 'commissionRule',
  model: CommissionRule,
  searchFields: ['name'],
  includes: [
    { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
    { model: User, as: 'salesUser', attributes: ['id', 'name', 'username'] },
  ],
  order: [
    ['direction', 'ASC'],
    ['priority', 'DESC'],
    ['id', 'DESC'],
  ],
  scoped: true,
  beforeWrite: ruleBeforeWrite,
});

module.exports = {
  salesUsers,
  list,
  generate,
  create,
  update,
  confirm,
  cancel,
  receive,
  rules,
  DIRECTION_LABELS,
};
