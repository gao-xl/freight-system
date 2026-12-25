'use strict';

// 财务费用更改单领域服务（Fee Change Order）
// 核心不变量：
//  1. 历史账期/已锁费/已放单订单严禁直接改数，统一走更改单审批
//  2. 审批通过后不动原记录，统一在目标开放账期按同方向正/负差额追加 FinanceRecord（recordType = 'adjustment'）
//  3. 禁止自审；毛利由盈转亏或涉及已封账年度时强制升级经理/管理员终审
//  4. 严格锁序：AccountingPeriod (FOR UPDATE) → Order (withOrderLock) → FeeChangeOrder (FOR UPDATE) → FinanceRecord

const { Op } = require('sequelize');
const {
  sequelize,
  FeeChangeOrder,
  FeeChangeOrderItem,
  FinanceRecord,
  Order,
  AccountingPeriod,
  FiscalYear,
} = require('../../models');
const { scopedWhere, scopedFindOne, attachOwnership } = require('../../middleware/dataScope');
const { findCurrentOpenPeriodCode, isPeriodFrozen } = require('../../services/periodGuard');
const { getRate } = require('../../services/rateLookupService');
const { getBaseCurrency } = require('../../services/currencyService');
const { shouldMaskProfit, maskFinanceRecord } = require('../../services/profitMaskService');
const { genCode, getPagination } = require('../../utils/response');
const { monthStartDate, isValidPeriodCode, toLocalDateString } = require('../../utils/dateUtils');
const { Customer, Supplier } = require('../../models');
const auditService = require('../../core/auditService');
const events = require('../../services/eventBus');

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function round2(n) {
  return Number(Number(n || 0).toFixed(2));
}

// 计算订单当前本币毛利
function calcProfitLocalFromRows(rows = []) {
  let rev = 0;
  let pay = 0;
  for (const r of rows) {
    if (r.status === 'waived') continue;
    const amt = r.localAmount != null ? Number(r.localAmount) : Number(r.amount) || 0;
    if (r.direction === 'receivable') rev += amt;
    else if (r.direction === 'payable') pay += amt;
  }
  return round2(rev - pay);
}

// 判定是否需要升级经理终审
function evaluateEscalation({ beforeProfitLocal, afterProfitLocal, lockedYears = [] }) {
  const reasons = [];
  if (beforeProfitLocal >= 0 && afterProfitLocal < 0) {
    reasons.push(`订单本币毛利由盈转亏（${beforeProfitLocal} → ${afterProfitLocal}）`);
  }
  if (lockedYears.length > 0) {
    reasons.push(`涉及已封账年度（${lockedYears.join('、')}）`);
  }
  return {
    requiresManagerApproval: reasons.length > 0,
    escalationReason: reasons.join('；') || null,
  };
}

// 计算单行差额（纯函数，供单测复用）
function computeChangeItemDelta({ action, originalAmount = 0, targetAmount = 0 }) {
  const orig = round2(originalAmount);
  const target = round2(targetAmount);
  if (action === 'add') {
    if (target <= 0) throw reject('增补费用金额必须大于 0', 400);
    return { originalAmount: 0, targetAmount: target, deltaAmount: target };
  }
  if (action === 'increase') {
    if (target <= orig) throw reject(`调增目标金额 (${target}) 必须大于原金额 (${orig})`, 400);
    return { originalAmount: orig, targetAmount: target, deltaAmount: round2(target - orig) };
  }
  if (action === 'decrease') {
    if (target < 0) throw reject('调减目标金额不能为负数', 400);
    if (target >= orig) throw reject(`调减目标金额 (${target}) 必须小于原金额 (${orig})`, 400);
    return { originalAmount: orig, targetAmount: target, deltaAmount: round2(target - orig) };
  }
  if (action === 'void') {
    if (Math.abs(orig) <= 0.001) throw reject('作废原费用金额为 0，无需调整', 400);
    return { originalAmount: orig, targetAmount: 0, deltaAmount: round2(-orig) };
  }
  throw reject(`不支持的更改动作：${action}`, 400);
}

// 创建更改单
async function createChangeOrder(req, body = {}) {
  const { orderId, targetPeriodCode, reason, items } = body;
  if (!orderId) throw reject('请选择关联订单', 400);
  const trimmedReason = String(reason || '').trim();
  if (!trimmedReason) throw reject('请填写更改原因', 400);
  if (!Array.isArray(items) || !items.length) throw reject('请至少填写一条费用更改明细', 400);

  const order = await scopedFindOne(req, Order, { id: Number(orderId) });
  if (!order) throw reject('订单不存在或无权访问', 404);
  if (order.status === 'cancelled') throw reject('订单已取消，禁止提交费用更改单', 409);

  const masked = await shouldMaskProfit(req);
  if (masked && items.some((it) => it.direction !== 'payable')) {
    throw reject('当前岗位已启用应收脱敏，仅允许发起应付费用更改单', 403);
  }

  const baseCurrency = await getBaseCurrency();
  const periodCode =
    targetPeriodCode && isValidPeriodCode(targetPeriodCode)
      ? targetPeriodCode
      : await findCurrentOpenPeriodCode(new Date());

  const targetPeriod = await AccountingPeriod.findOne({ where: { periodCode } });
  if (isPeriodFrozen(targetPeriod)) {
    throw reject(`目标落账账期 ${periodCode} 已冻结，请选择开放中的账期`, 400);
  }

  // 加载订单全部现有费用（用于计算变更前后毛利）
  const orderFees = await FinanceRecord.findAll({ where: { orderId: order.id } });
  const feeById = new Map(orderFees.map((f) => [Number(f.id), f]));
  const beforeProfitLocal = calcProfitLocalFromRows(orderFees);

  const preparedItems = [];
  const seenOrigIds = new Set();
  let deltaProfitLocal = 0;
  const origYears = new Set();

  for (const raw of items) {
    const action = raw.action;
    let origRec = null;
    let direction = raw.direction;
    let currency = String(raw.currency || baseCurrency).toUpperCase();
    let category = raw.category || 'other';
    let transportScope = raw.transportScope || null;
    let description = String(raw.description || '').slice(0, 255);
    let counterpartyId = raw.counterpartyId || null;
    let originalAmount = 0;
    let invoiceAdjustRequired = false;

    if (action !== 'add') {
      origRec = feeById.get(Number(raw.originalFinanceRecordId));
      if (!origRec) {
        throw reject(
          `原费用记录 #${raw.originalFinanceRecordId} 不存在或不属于订单 ${order.orderNo}`,
          400
        );
      }
      if (masked && origRec.direction === 'receivable') {
        throw reject('当前岗位已启用应收脱敏，禁止调整应收费用', 403);
      }
      if (origRec.category === 'commission') {
        throw reject(
          `原费用 #${origRec.id} 为佣金/返佣类费用，由佣金模块管理，不能提交费用更改单`,
          400
        );
      }
      if (seenOrigIds.has(Number(origRec.id))) {
        throw reject(`同一更改单不可重复调整原费用 #${origRec.id}`, 400);
      }
      seenOrigIds.add(Number(origRec.id));
      if (
        origRec.recordType === 'reversal' ||
        origRec.reverseRef != null ||
        origRec.reversedAt != null
      ) {
        throw reject(`原费用 #${origRec.id} 为红冲记录或已红冲原单，不可通过更改单调整`, 400);
      }
      // 防止重复在途申请 & 累计超额调减（避免原费1000先减200再作废-1000导致倒挂-200）
      const pendingItems = await FeeChangeOrderItem.findAll({
        where: { originalFinanceRecordId: origRec.id },
        include: [
          {
            model: FeeChangeOrder,
            as: 'changeOrder',
            where: { status: { [Op.in]: ['pending', 'manager_pending'] } },
            attributes: ['id', 'changeNo', 'status'],
          },
        ],
      });
      if (pendingItems.length > 0) {
        const nos = [...new Set(pendingItems.map((p) => p.changeOrder?.changeNo).filter(Boolean))];
        throw reject(
          `原费用 #${origRec.id} 已存在待审批的费用更改单（${nos.join('、')}），请先处理完再提交新申请`,
          409
        );
      }
      const existingAdjRows = orderFees.filter(
        (f) => Number(f.adjustRefId) === Number(origRec.id) && f.recordType === 'adjustment'
      );
      const effectiveOrigAmt = round2(
        (Number(origRec.amount) || 0) +
          existingAdjRows.reduce((s, r) => s + (Number(r.amount) || 0), 0)
      );
      if (effectiveOrigAmt <= 0.001 && (action === 'decrease' || action === 'void')) {
        throw reject(
          `原费用 #${origRec.id} 经历史更改单累计调整后当前有效金额已为 ${effectiveOrigAmt}，不可继续调减或作废`,
          400
        );
      }
      direction = origRec.direction;
      currency = String(origRec.currency || baseCurrency).toUpperCase();
      category = origRec.category || 'other';
      transportScope = origRec.transportScope || null;
      description = description || `[调账] ${origRec.description || ''}`.slice(0, 255);
      counterpartyId = origRec.counterpartyId || null;
      originalAmount = effectiveOrigAmt;
      invoiceAdjustRequired = Boolean(origRec.invoiceNo);
      const rawDate = origRec.settleMonth || origRec.createdAt;
      if (rawDate) origYears.add(new Date(rawDate).getFullYear());
    } else {
      if (!['receivable', 'payable'].includes(direction)) {
        throw reject('增补费用必须指定 direction (receivable/payable)', 400);
      }
      if (category === 'commission') {
        throw reject('佣金/返佣类费用由佣金模块管理，不能通过费用更改单增补', 400);
      }
      if (!counterpartyId && direction === 'receivable') counterpartyId = order.customerId;
    }

    const calc = computeChangeItemDelta({
      action,
      originalAmount,
      targetAmount: raw.targetAmount != null ? raw.targetAmount : raw.deltaAmount,
    });

    // 解析目标账期汇率以折算本币差额
    let rate = 1;
    if (currency !== baseCurrency) {
      const fx =
        raw.exchangeRate != null && Number(raw.exchangeRate) > 0
          ? Number(raw.exchangeRate)
          : await getRate(currency, baseCurrency, periodCode);
      if (fx == null || Number(fx) <= 0) {
        throw reject(`缺少 ${currency} → ${baseCurrency} 有效汇率，请先维护或指定汇率`, 400);
      }
      rate = Number(fx);
    }
    const deltaLocalAmount = round2(calc.deltaAmount * rate);
    deltaProfitLocal += direction === 'receivable' ? deltaLocalAmount : -deltaLocalAmount;

    preparedItems.push({
      action,
      originalFinanceRecordId: origRec ? origRec.id : null,
      direction,
      category,
      transportScope,
      description,
      counterpartyId,
      currency,
      originalAmount: calc.originalAmount,
      targetAmount: calc.targetAmount,
      deltaAmount: calc.deltaAmount,
      exchangeRate: rate,
      deltaLocalAmount,
      invoiceAdjustRequired,
      remark: raw.remark || null,
    });
  }

  // 检查是否涉及已封账年度
  const lockedYears = [];
  if (origYears.size > 0) {
    const fyRows = await FiscalYear.findAll({
      where: { year: { [Op.in]: [...origYears] }, status: { [Op.in]: ['closed', 'locked'] } },
    });
    for (const fy of fyRows) lockedYears.push(fy.year);
  }

  const afterProfitLocal = round2(beforeProfitLocal + deltaProfitLocal);
  const esc = evaluateEscalation({ beforeProfitLocal, afterProfitLocal, lockedYears });

  const payload = {
    changeNo: genCode('FCO'),
    orderId: order.id,
    targetPeriodCode: periodCode,
    status: esc.requiresManagerApproval ? 'manager_pending' : 'pending',
    reason: trimmedReason,
    requiresManagerApproval: esc.requiresManagerApproval,
    escalationReason: esc.escalationReason,
    beforeProfitLocal,
    afterProfitLocal,
    requestedBy: req.user?.id || null,
    requestedAt: new Date(),
  };
  await attachOwnership(req, payload);

  const created = await sequelize.transaction(async (t) => {
    const co = await FeeChangeOrder.create(payload, { transaction: t });
    await FeeChangeOrderItem.bulkCreate(
      preparedItems.map((it) => ({ ...it, changeOrderId: co.id })),
      { transaction: t }
    );
    return FeeChangeOrder.findByPk(co.id, {
      include: [
        { model: FeeChangeOrderItem, as: 'items' },
        { model: Order, as: 'order', attributes: ['id', 'orderNo', 'customerId'] },
      ],
      transaction: t,
    });
  });

  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'change_order_create',
    targetId: created.changeNo,
    summary: `订单 ${order.orderNo} 提交费用更改单 ${created.changeNo}（${preparedItems.length} 行，目标账期 ${periodCode}${esc.requiresManagerApproval ? '，需经理终审' : ''}）`,
  });

  return created;
}

async function listChangeOrders(req, query = {}) {
  const { page, pageSize, offset, limit } = getPagination(query);
  const where = {};
  if (query.orderId) where.orderId = Number(query.orderId);
  if (query.status) where.status = query.status;
  if (query.targetPeriodCode) where.targetPeriodCode = query.targetPeriodCode;
  const finalWhere = await scopedWhere(req, where);

  const { rows, count } = await FeeChangeOrder.findAndCountAll({
    where: finalWhere,
    include: [
      { model: Order, as: 'order', attributes: ['id', 'orderNo', 'customerId'] },
      { model: FeeChangeOrderItem, as: 'items' },
    ],
    order: [['id', 'DESC']],
    offset,
    limit,
    distinct: true,
  });

  const masked = await shouldMaskProfit(req);
  const list = masked
    ? rows.map((r) => {
        const obj = r.toJSON();
        obj.beforeProfitLocal = null;
        obj.afterProfitLocal = null;
        obj.items = (obj.items || []).map((it) =>
          it.direction === 'receivable'
            ? {
                ...it,
                originalAmount: null,
                targetAmount: null,
                deltaAmount: null,
                deltaLocalAmount: null,
                _profitMasked: true,
              }
            : it
        );
        obj._profitMasked = true;
        return obj;
      })
    : rows;
  return { list, total: count, page, pageSize };
}

async function getChangeOrder(req, id) {
  const co = await scopedFindOne(req, FeeChangeOrder, { id }, [
    { model: Order, as: 'order', attributes: ['id', 'orderNo', 'customerId', 'releaseStatus'] },
    {
      model: FeeChangeOrderItem,
      as: 'items',
      include: [
        { model: FinanceRecord, as: 'originalFinanceRecord' },
        { model: FinanceRecord, as: 'generatedFinanceRecord' },
      ],
    },
  ]);
  if (!co) throw reject('费用更改单不存在或无权访问', 404);
  if (await shouldMaskProfit(req)) {
    const obj = co.toJSON();
    obj.beforeProfitLocal = null;
    obj.afterProfitLocal = null;
    obj.items = (obj.items || []).map((it) => ({
      ...it,
      ...(it.direction === 'receivable'
        ? {
            originalAmount: null,
            targetAmount: null,
            deltaAmount: null,
            deltaLocalAmount: null,
            _profitMasked: true,
          }
        : {}),
      originalFinanceRecord: it.originalFinanceRecord
        ? maskFinanceRecord(it.originalFinanceRecord)
        : null,
      generatedFinanceRecord: it.generatedFinanceRecord
        ? maskFinanceRecord(it.generatedFinanceRecord)
        : null,
    }));
    obj._profitMasked = true;
    return obj;
  }
  return co;
}

// 审批通过更改单：严格锁序 AccountingPeriod → Order → FeeChangeOrder → FinanceRecord
async function approveChangeOrder(req, id, { remark } = {}) {
  const pre = await scopedFindOne(req, FeeChangeOrder, { id }, [
    { model: FeeChangeOrderItem, as: 'items', attributes: ['direction'] },
  ]);
  if (!pre) throw reject('费用更改单不存在或无权访问', 404);
  if (
    (await shouldMaskProfit(req)) &&
    Array.isArray(pre.items) &&
    pre.items.some((it) => it.direction === 'receivable')
  ) {
    throw reject('当前岗位已启用应收脱敏，禁止审批应收费用更改单', 403);
  }
  if (!['pending', 'manager_pending'].includes(pre.status)) {
    throw reject(`当前状态（${pre.status}）不可审批`, 400);
  }
  // 禁止自审
  if (pre.requestedBy != null && Number(pre.requestedBy) === Number(req.user?.id)) {
    throw reject('提交人禁止审批自己的费用更改单，请由他人复核审批', 403);
  }
  // 升级经理终审校验
  if (pre.status === 'manager_pending' || pre.requiresManagerApproval) {
    const role = String(req.user?.role || '');
    if (!['manager', 'admin'].includes(role)) {
      throw reject('该更改单涉及毛利转负或已封账年度，必须由经理或管理员终审', 403);
    }
  }

  const out = await sequelize.transaction(async (t) => {
    // 1. 先锁目标账期（防与结账/锁账并发竞态）
    const targetPeriod = await AccountingPeriod.findOne({
      where: { periodCode: pre.targetPeriodCode },
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (isPeriodFrozen(targetPeriod)) {
      throw reject(`目标落账账期 ${pre.targetPeriodCode} 已冻结，无法过账`, 409);
    }

    // 2. 锁订单
    const lockedOrder = await Order.findByPk(pre.orderId, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!lockedOrder) throw reject('关联订单不存在', 404);
    if (lockedOrder.status === 'cancelled') {
      throw reject('关联订单已取消，无法审批过账费用更改单', 409);
    }

    // 3. 锁更改单并再次检查状态（防重复审批）
    const co = await FeeChangeOrder.findByPk(pre.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!['pending', 'manager_pending'].includes(co.status)) {
      throw reject(`更改单已被处理（当前状态：${co.status}）`, 409);
    }

    const items = await FeeChangeOrderItem.findAll({
      where: { changeOrderId: co.id },
      order: [['id', 'ASC']],
      transaction: t,
    });

    const settleMonth = monthStartDate(co.targetPeriodCode);
    const createdFees = [];
    const postReleaseAdjusted =
      ['approved', 'delivered'].includes(lockedOrder.releaseStatus) &&
      items.some((it) => it.direction === 'receivable' && Number(it.deltaAmount) > 0);

    // 预解析到期日（因为 hooks: false 会跳过 beforeCreate 的 resolveDueDate）
    const resolvePartyDueDate = async (direction, counterpartyId) => {
      if (!counterpartyId) return null;
      try {
        let termDays = null;
        if (direction === 'receivable') {
          const c = await Customer.findByPk(counterpartyId, {
            attributes: ['paymentTermDays', 'paymentTerms'],
            transaction: t,
          });
          termDays = c && (c.paymentTermDays ?? c.paymentTerms);
        } else {
          const s = await Supplier.findByPk(counterpartyId, {
            attributes: ['paymentTerms'],
            transaction: t,
          });
          const m = s && s.paymentTerms && String(s.paymentTerms).match(/(\d+)/);
          if (m) termDays = Number(m[1]);
        }
        const days = termDays != null ? Number(termDays) : null;
        if (days != null && Number.isFinite(days) && days >= 0) {
          const due = new Date();
          due.setDate(due.getDate() + days);
          return toLocalDateString(due);
        }
      } catch {
        return null;
      }
      return null;
    };

    for (const item of items) {
      // 事务内再次校验累计调整不跌破 0（防并发超额调减）
      if (item.originalFinanceRecordId && Number(item.deltaAmount) < 0) {
        const origFee = await FinanceRecord.findByPk(item.originalFinanceRecordId, {
          transaction: t,
        });
        if (origFee) {
          const priorAdjs = await FinanceRecord.findAll({
            where: { adjustRefId: origFee.id, recordType: 'adjustment' },
            attributes: ['amount'],
            transaction: t,
          });
          const curEffective = round2(
            (Number(origFee.amount) || 0) +
              priorAdjs.reduce((s, r) => s + (Number(r.amount) || 0), 0)
          );
          if (round2(curEffective + Number(item.deltaAmount)) < -0.001) {
            throw reject(
              `原费用 #${origFee.id} 当前有效金额为 ${curEffective}，本次调减 ${item.deltaAmount} 将导致累计净额为负`,
              409
            );
          }
        }
      }
      const dueDate = await resolvePartyDueDate(item.direction, item.counterpartyId);
      const actionLabel =
        { add: '增补', increase: '调增', decrease: '调减', void: '作废' }[item.action] || '调整';
      const fee = await FinanceRecord.create(
        {
          orderId: co.orderId,
          direction: item.direction,
          category: item.category || 'other',
          transportScope: item.transportScope || null,
          description: `[更改单:${co.changeNo}/${actionLabel}] ${item.description || ''}`.slice(
            0,
            255
          ),
          amount: round2(item.deltaAmount),
          currency: item.currency,
          exchangeRate: item.exchangeRate,
          localAmount: round2(item.deltaLocalAmount),
          exchangeRateMode: 'locked',
          feeStatus: 'locked', // 已审批生效的调整记录直接锁定
          confirmedBy: req.user?.id || null,
          confirmedAt: new Date(),
          status: 'unpaid',
          paidAmount: 0,
          dueDate,
          counterpartyId: item.counterpartyId || null,
          settleMonth,
          recordType: 'adjustment',
          changeOrderId: co.id,
          adjustRefId: item.originalFinanceRecordId || null,
          invoiceAdjustStatus: item.invoiceAdjustRequired ? 'pending' : 'none',
          remark: `费用更改单 ${co.changeNo} 审批生效（${co.reason}）`,
          groupId: co.groupId || lockedOrder.groupId || null,
          ownerId: co.ownerId || req.user?.id || null,
        },
        { transaction: t, hooks: false }
      );
      await item.update({ generatedFinanceRecordId: fee.id }, { transaction: t });
      createdFees.push(fee);
    }

    await co.update(
      {
        status: 'approved',
        approvedBy: req.user?.id || null,
        approvedAt: new Date(),
        approveRemark: remark || null,
        version: Number(co.version || 0) + 1,
      },
      { transaction: t }
    );
    return {
      changeOrder: co.toJSON(),
      createdFees: createdFees.map((f) => f.toJSON()),
      postReleaseAdjusted,
    };
  });

  for (const f of out.createdFees) {
    events.emit('finance.created', { id: f.id, data: f, user: req.user });
  }
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'change_order_approve',
    targetId: pre.changeNo,
    summary: `审批通过费用更改单 ${pre.changeNo}，在账期 ${pre.targetPeriodCode} 生成 ${out.createdFees.length} 条差额调整记录`,
  });

  return out;
}

async function rejectChangeOrder(req, id, { remark } = {}) {
  const co = await scopedFindOne(req, FeeChangeOrder, { id });
  if (!co) throw reject('费用更改单不存在或无权访问', 404);
  if (!['pending', 'manager_pending'].includes(co.status)) {
    throw reject(`当前状态（${co.status}）不可驳回`, 400);
  }
  if (co.requestedBy != null && Number(co.requestedBy) === Number(req.user?.id)) {
    throw reject('提交人禁止审批/驳回自己的费用更改单', 403);
  }
  await co.update({
    status: 'rejected',
    rejectedBy: req.user?.id || null,
    rejectedAt: new Date(),
    approveRemark: String(remark || '').trim() || '审批驳回',
    version: Number(co.version || 0) + 1,
  });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'change_order_reject',
    targetId: co.changeNo,
    summary: `驳回费用更改单 ${co.changeNo}（${remark || ''}）`,
  });
  return co.toJSON();
}

async function cancelChangeOrder(req, id) {
  const co = await scopedFindOne(req, FeeChangeOrder, { id });
  if (!co) throw reject('费用更改单不存在或无权访问', 404);
  if (!['draft', 'pending', 'manager_pending'].includes(co.status)) {
    throw reject(`当前状态（${co.status}）不可撤回`, 400);
  }
  if (Number(co.requestedBy) !== Number(req.user?.id) && req.user?.role !== 'admin') {
    throw reject('仅发起人或管理员可撤回更改单', 403);
  }
  await co.update({ status: 'cancelled', version: Number(co.version || 0) + 1 });
  return co.toJSON();
}

module.exports = {
  calcProfitLocalFromRows,
  evaluateEscalation,
  computeChangeItemDelta,
  createChangeOrder,
  listChangeOrders,
  getChangeOrder,
  approveChangeOrder,
  rejectChangeOrder,
  cancelChangeOrder,
};
