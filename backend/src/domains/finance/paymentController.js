const {
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  Invoice,
  PaymentRecord,
  PaymentAllocation,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, asyncHandler, genCode, getPagination } = require('../../utils/response');
const { Op } = require('sequelize');
const { round2, AMOUNT_EPSILON } = require('../../utils/money');
const { scopedWhere, scopedFindOne, getScope } = require('../../middleware/dataScope');
const { exportBuffer } = require('../../services/exportService');
const { sequelize } = require('../../services/dataAccess');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../../services/currencyService');
const currencySvc = require('../../services/currencyService');
const finance = require('./financeService');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const { toLocalDateString, parseLocalDate } = require('../../utils/dateUtils');
const reconciliation = require('./reconciliationService');
const { nextNumber } = require('../../services/numberingService');
const events = require('../../services/eventBus');
const auditService = require('../../core/auditService'); // A1/A2 加固：财务合规操作审计留痕
const { withOrderLock, withOrdersLock } = require('../../core/orderLock');
const receiptSvc = require('./receiptService');
const { shouldMaskProfit } = require('../../services/profitMaskService');
const { resolveSettlementCurrency, assertFeesBelongToParty } = require('./settlementGuards');
const { autoUnlockPendingReleases } = require('./releaseAutoUnlock');

// 脱敏岗位仅允许维护应付成本，禁止经核销入口改写应收实收
async function assertWriteoffAllowedForRole(req, direction) {
  if (direction === 'receivable' && (await shouldMaskProfit(req))) {
    throw Object.assign(new Error('当前岗位已启用应收脱敏，仅允许维护应付成本'), { status: 403 });
  }
}

// 核销收尾：登记收付款流水（保持 Order → FinanceRecord → PaymentRecord 锁序内写入）
async function recordPaymentFlow(t, payload) {
  return PaymentRecord.create(
    {
      code: genCode(payload.direction === 'received' ? 'REC' : 'PAY'),
      ...payload,
    },
    { transaction: t }
  );
}

// 反向联动失败不回滚已提交的核销事务
async function tryAutoUnlock(orderIds, meta) {
  try {
    return await autoUnlockPendingReleases(orderIds, {
      remark: '应收已全部核销，系统自动联动解锁放单',
      meta,
    });
  } catch {
    return [];
  }
}

function maskReceiptRow(row) {
  if (!row) return row;
  const obj = typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
  obj.totalAmount = null;
  obj.allocatedAmount = null;
  obj.unallocatedAmount = null;
  obj._profitMasked = true;
  if (Array.isArray(obj.allocations)) {
    obj.allocations = obj.allocations.map((a) => ({
      ...a,
      allocatedAmount: null,
      _profitMasked: true,
    }));
  }
  return obj;
}

// 发票联动：发票 items 关联费用全部结清 → 发票置 paid
async function syncInvoiceStatusByNo(invoiceNo, t) {
  const inv = await Invoice.findOne({ where: { invoiceNo }, transaction: t });
  if (!inv || inv.status !== 'issued') return;
  const items = parseJsonArray(inv.items);
  if (!items.length) return;
  const feeIds = items.map((i) => i.financeId).filter(Boolean);
  const fees = await FinanceRecord.findAll({ where: { id: { [Op.in]: feeIds } }, transaction: t });
  if (fees.length && fees.every((f) => f.status === 'paid' || f.status === 'waived')) {
    await inv.update({ status: 'paid' }, { transaction: t });
  }
}

// 安全解析 JSON 数组（同时兼容 JSONB 原生数组与旧版 JSON 字符串）
function parseJsonArray(val) {
  if (Array.isArray(val)) return val;
  try {
    const v = JSON.parse(val || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// 收款/付款核销（累加 paidAmount 并更新状态，写入 PaymentAllocation 实现统一追溯与反核销）
// 权责与收付分离：按实际收付日期 paidAt 校验账期开放状态，允许次月核销上月未结清费用
const writeoff = asyncHandler(async (req, res) => {
  const { amount, remark, paidAt } = req.body;
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) return fail(res, '核销金额必须大于 0', 1, 400);
  const payDateStr = paidAt ? parseLocalDate(paidAt) : toLocalDateString(new Date());
  if (!payDateStr) return fail(res, '收付款日期格式无效', 1, 400);

  const preRec = await scopedFindOne(req, FinanceRecord, { id: req.params.id });
  if (!preRec) return fail(res, '费用记录不存在', 1, 404);
  await assertWriteoffAllowedForRole(req, preRec.direction);
  if (preRec.direction === 'receivable' && preRec.category === 'commission') {
    return fail(res, '该费用为供应商返佣，不能使用客户收款核销，请在佣金模块登记返佣到账', 1, 400);
  }
  if (preRec.reverseRef != null || preRec.reversedAt != null) {
    return fail(res, '红冲记录或已红冲原单不可手动核销', 1, 400);
  }

  const result = await withOrderLock(preRec.orderId, async (t, lockedOrder) => {
    await assertPaymentDateEditable(payDateStr, { transaction: t });
    const rec = await FinanceRecord.findByPk(preRec.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!rec) throw Object.assign(new Error('费用记录不存在'), { status: 404 });
    if (rec.reverseRef != null || rec.reversedAt != null) {
      throw Object.assign(new Error('红冲记录或已红冲原单不可手动核销'), { status: 400 });
    }
    if (rec.status === 'paid' || rec.status === 'waived') {
      throw Object.assign(new Error('该记录已完成，无需核销'), { status: 400 });
    }
    const total = Number(rec.amount);
    const paidPrev = Number(rec.paidAmount || 0);
    const isNegative = total < 0;
    const openAbs = Math.abs(total - paidPrev);
    if (amt > openAbs + AMOUNT_EPSILON) {
      throw Object.assign(
        new Error(`核销金额 (${amt}) 超过未结清余额 (${openAbs.toFixed(2)})，禁止超额核销`),
        { status: 400 }
      );
    }
    const appliedSigned = isNegative ? -Math.min(amt, openAbs) : Math.min(amt, openAbs);
    const newPaid = round2(paidPrev + appliedSigned);
    const settled = Math.abs(total - newPaid) <= AMOUNT_EPSILON;
    const status = settled ? 'paid' : 'partial';
    await rec.update(
      {
        paidAmount: newPaid,
        status,
        paidAt: settled ? new Date() : rec.paidAt,
        remark: remark || rec.remark,
      },
      { transaction: t }
    );
    if (settled && rec.invoiceNo) await syncInvoiceStatusByNo(rec.invoiceNo, t);
    const flowRec = await recordPaymentFlow(t, {
      direction: rec.direction === 'receivable' ? 'received' : 'paid',
      customerId:
        rec.direction === 'receivable'
          ? lockedOrder?.customerId || rec.counterpartyId || null
          : null,
      supplierId: rec.direction === 'payable' ? rec.counterpartyId || null : null,
      amount: Number(appliedSigned.toFixed(2)),
      currency: rec.currency,
      paidAt: payDateStr,
      appliedCount: 1,
      appliedAmount: Number(appliedSigned.toFixed(2)),
      remark: `费用 #${rec.id} ${isNegative ? '贷项退款/冲抵' : '直接核销'}${remark ? `：${remark}` : ''}`,
      status: 'active',
      groupId: req.user?.groupId || null,
      ownerId: req.user?.id || null,
    });
    if (PaymentAllocation && typeof PaymentAllocation.create === 'function') {
      await PaymentAllocation.create(
        {
          receiptId: null,
          paymentRecordId: flowRec.id,
          orderId: rec.orderId || null,
          financeRecordId: rec.id,
          currency: rec.currency,
          allocatedAmount: Number(appliedSigned.toFixed(2)),
          allocationType: isNegative ? 'refund' : 'cash',
          status: 'active',
          createdBy: req.user?.id || null,
        },
        { transaction: t }
      );
    }
    return {
      ...rec.toJSON(),
      applied: Number(appliedSigned.toFixed(2)),
      leftover: Number((total - newPaid).toFixed(2)),
    };
  });
  events.emit('finance.updated', { id: result.id, data: result, user: req.user });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'fee_writeoff',
    targetId: preRec.id,
    summary: `直接核销费用 #${preRec.id} 金额 ${result.applied} ${result.currency}`,
  });
  if (preRec.direction === 'receivable' && preRec.orderId) {
    await tryAutoUnlock([preRec.orderId], { source: 'writeoff', financeRecordId: preRec.id });
  }
  ok(res, result, '核销成功');
});

// 批量核销（支持正负红字净额核销；修复金额语义为「总额按序分摊」而非每条各扣一次）
const batchWriteoff = asyncHandler(async (req, res) => {
  const { ids, amount, paidAt } = req.body;
  const payDateStr = paidAt ? parseLocalDate(paidAt) : toLocalDateString(new Date());
  if (!payDateStr) return fail(res, '收付款日期格式无效', 1, 400);
  const idList = [
    ...new Set(
      (Array.isArray(ids) ? ids : String(ids || '').split(',')).map(Number).filter((n) => n > 0)
    ),
  ].sort((a, b) => a - b);
  if (!idList.length) return fail(res, '请先选择要核销的费用记录', 1, 400);
  const totalBudget = amount ? Number(amount) : null;
  const fsWhere = await scopedWhere(req, { id: { [Op.in]: idList } });
  const preRecs = await FinanceRecord.findAll({
    where: fsWhere,
    attributes: [
      'id',
      'orderId',
      'direction',
      'category',
      'currency',
      'counterpartyId',
      'amount',
      'paidAmount',
      'status',
      'reverseRef',
      'reversedAt',
    ],
  });
  if (!preRecs.length) return fail(res, '未找到可核销的费用记录', 1, 404);
  for (const dir of new Set(preRecs.map((r) => r.direction))) {
    await assertWriteoffAllowedForRole(req, dir);
  }
  if (preRecs.some((r) => r.direction === 'receivable' && r.category === 'commission')) {
    return fail(res, '所选记录包含供应商返佣，请在佣金模块登记返佣到账', 1, 400);
  }
  if (preRecs.some((r) => r.reverseRef != null || r.reversedAt != null)) {
    return fail(res, '所选记录包含红冲或已红冲原单，不可核销', 1, 400);
  }
  // 校验传入总预算时禁止跨币种、跨方向、跨往来方混抵
  if (totalBudget != null) {
    const distinctCur = new Set(preRecs.map((r) => String(r.currency || '').toUpperCase()));
    const distinctDir = new Set(preRecs.map((r) => r.direction));
    if (distinctCur.size > 1 || distinctDir.size > 1) {
      return fail(res, '指定核销金额时，所选费用必须为同一收付方向且同一币种', 1, 400);
    }
  }

  const sortedOrderIds = [...new Set(preRecs.map((r) => r.orderId).filter(Boolean))].sort(
    (a, b) => a - b
  );
  const sortedFeeIds = preRecs.map((r) => r.id).sort((a, b) => a - b);

  const orderMap = new Map();
  const { done, skipped, appliedTotal, currency, updatedRecs } = await withOrdersLock(
    sortedOrderIds,
    async (t, lockedOrders) => {
      await assertPaymentDateEditable(payDateStr, { transaction: t });
      for (const o of lockedOrders || []) orderMap.set(Number(o.id), o);
      const recs = await FinanceRecord.findAll({
        where: { id: { [Op.in]: sortedFeeIds } },
        order: [['id', 'ASC']],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (totalBudget != null) {
        const partySet = new Set(
          recs.map((r) =>
            r.direction === 'receivable'
              ? `C${orderMap.get(Number(r.orderId))?.customerId ?? r.counterpartyId ?? ''}`
              : `S${r.counterpartyId ?? ''}`
          )
        );
        if (partySet.size > 1) {
          throw Object.assign(
            new Error('指定核销金额时，所选费用必须属于同一客户/供应商，禁止跨主体混抵'),
            {
              status: 400,
            }
          );
        }
      }
      const doneIds = [];
      const skippedIds = [];
      const doneRecs = [];
      let sum = 0;
      let remainingBudget = totalBudget;
      const ordered = [...recs].sort((a, b) => {
        const an = Number(a.amount) < 0 ? 0 : 1;
        const bn = Number(b.amount) < 0 ? 0 : 1;
        return an - bn || a.id - b.id;
      });
      const positiveOpenTotal = ordered
        .filter((r) => r.status !== 'paid' && r.status !== 'waived' && Number(r.amount) > 0)
        .reduce((s, r) => s + Math.max(0, Number(r.amount) - Number(r.paidAmount || 0)), 0);
      let remainingCreditCap = Number(
        (positiveOpenTotal - (totalBudget != null ? totalBudget : positiveOpenTotal)).toFixed(2)
      );
      if (totalBudget == null) remainingCreditCap = Infinity;
      for (const rec of ordered) {
        if (rec.reverseRef != null || rec.reversedAt != null) {
          throw Object.assign(new Error(`费用 #${rec.id} 涉及红字冲销，不可核销`), { status: 400 });
        }
        if (rec.status === 'paid' || rec.status === 'waived') {
          skippedIds.push(rec.id);
          continue;
        }
        const total = Number(rec.amount);
        const paidPrev = Number(rec.paidAmount || 0);
        const isNeg = total < 0;
        const openSigned = Number((total - paidPrev).toFixed(2));
        if (Math.abs(openSigned) <= AMOUNT_EPSILON) {
          skippedIds.push(rec.id);
          continue;
        }
        let appliedSigned = openSigned;
        if (isNeg && remainingBudget != null) {
          // 贷项最多只抵扣正额未结清减去预算的部分，防止多余贷项被错误标记为已结清
          const usableAbs = Math.min(Math.abs(openSigned), Math.max(0, remainingCreditCap));
          if (usableAbs <= AMOUNT_EPSILON) {
            skippedIds.push(rec.id);
            continue;
          }
          appliedSigned = Number((-usableAbs).toFixed(2));
          remainingCreditCap = Number((remainingCreditCap - usableAbs).toFixed(2));
          remainingBudget = Number((remainingBudget + usableAbs).toFixed(2));
        } else if (remainingBudget != null && !isNeg) {
          if (remainingBudget <= AMOUNT_EPSILON) {
            skippedIds.push(rec.id);
            continue;
          }
          appliedSigned = Number(Math.min(openSigned, remainingBudget).toFixed(2));
          remainingBudget = Number((remainingBudget - appliedSigned).toFixed(2));
        }
        const newPaid = Number((paidPrev + appliedSigned).toFixed(2));
        const settled = Math.abs(total - newPaid) <= AMOUNT_EPSILON;
        const status = settled ? 'paid' : 'partial';
        await rec.update(
          {
            paidAmount: newPaid,
            status,
            paidAt: settled ? new Date() : rec.paidAt,
          },
          { transaction: t }
        );
        sum = Number((sum + appliedSigned).toFixed(2));
        doneIds.push(rec.id);
        doneRecs.push({ rec, applied: appliedSigned });
        if (settled && rec.invoiceNo) await syncInvoiceStatusByNo(rec.invoiceNo, t);
      }

      const flows = new Map();
      for (const { rec, applied } of doneRecs) {
        const isReceived = rec.direction === 'receivable';
        const partyKey = isReceived
          ? `C${orderMap.get(Number(rec.orderId))?.customerId ?? ''}`
          : `S${rec.counterpartyId ?? ''}`;
        const key = `${rec.currency}|${rec.direction}|${partyKey}`;
        const flow = flows.get(key) || {
          currency: rec.currency,
          direction: rec.direction,
          customerId: isReceived ? orderMap.get(Number(rec.orderId))?.customerId || null : null,
          supplierId: isReceived ? null : rec.counterpartyId || null,
          amount: 0,
          items: [],
        };
        flow.amount = Number((flow.amount + applied).toFixed(2));
        flow.items.push({ rec, applied });
        flows.set(key, flow);
      }
      for (const flow of flows.values()) {
        const flowIds = flow.items.map((x) => x.rec.id);
        const payRec = await recordPaymentFlow(t, {
          direction: flow.direction === 'receivable' ? 'received' : 'paid',
          customerId: flow.customerId,
          supplierId: flow.supplierId,
          amount: flow.amount,
          currency: flow.currency,
          paidAt: payDateStr,
          appliedCount: flowIds.length,
          appliedAmount: flow.amount,
          status: 'active',
          remark: `批量核销费用 #${flowIds.join('、#')}`,
          groupId: req.user?.groupId || null,
          ownerId: req.user?.id || null,
        });
        if (PaymentAllocation && typeof PaymentAllocation.create === 'function') {
          for (const { rec, applied } of flow.items) {
            await PaymentAllocation.create(
              {
                receiptId: null,
                paymentRecordId: payRec.id,
                orderId: rec.orderId || null,
                financeRecordId: rec.id,
                currency: rec.currency,
                allocatedAmount: applied,
                allocationType: applied < 0 ? 'credit_offset' : 'cash',
                status: 'active',
                createdBy: req.user?.id || null,
              },
              { transaction: t }
            );
          }
        }
      }
      const currencies = [...new Set(doneRecs.map((d) => d.rec.currency))];
      return {
        done: doneIds,
        skipped: skippedIds,
        appliedTotal: sum,
        currency: currencies.length === 1 ? currencies[0] : `${currencies.join('/')}（多币种）`,
        updatedRecs: doneRecs.map((d) => d.rec),
      };
    }
  );
  for (const f of updatedRecs) {
    events.emit('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
  }
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'fee_batch_writeoff',
    targetId: done[0] || null,
    summary: `批量核销费用 ${done.length} 条，合计 ${appliedTotal} ${currency}`,
  });
  if (done.length) {
    await tryAutoUnlock(
      updatedRecs.filter((f) => f.direction === 'receivable').map((f) => f.orderId),
      { source: 'batch_writeoff' }
    );
  }
  ok(
    res,
    { done: done.length, skipped: skipped.length },
    `已核销 ${done.length} 条${skipped.length ? `，跳过已完成 ${skipped.length} 条` : ''}`
  );
});

// N3 收款/付款单：一笔到账按顺序分摊核销多张费用，自动计算汇兑损益
// POST /finance/payments { customerId|supplierId, direction, amount, currency, paidAt, financeIds, remark, settlementRate }
const createPayment = asyncHandler(async (req, res) => {
  const {
    customerId,
    supplierId,
    direction = 'received',
    amount,
    currency,
    paidAt,
    financeIds = [],
    remark,
    settlementRate,
  } = req.body || {};
  const amt = Number(amount || 0);
  if (settlementRate != null && settlementRate !== '') {
    const sRate = Number(settlementRate);
    if (!Number.isFinite(sRate) || sRate <= 0 || sRate > 1000000) {
      return fail(res, '结算汇率必须为 0 到 1000000 之间的正数', 1, 400);
    }
  }
  if (amt < 0 || (!amt && (!Array.isArray(financeIds) || !financeIds.length))) {
    return fail(res, '到账金额必须大于等于 0（纯正负费用抵扣可填 0）', 1, 400);
  }
  const payDateStr = paidAt ? parseLocalDate(paidAt) : toLocalDateString(new Date());
  if (!payDateStr) return fail(res, '收付款日期格式无效', 1, 400);
  if (!Array.isArray(financeIds) || !financeIds.length)
    return fail(res, '请选择要核销的费用', 1, 400);
  if (direction === 'received' && !customerId) return fail(res, '收款需指定客户', 1, 400);
  if (direction === 'paid' && !supplierId) return fail(res, '付款需指定供应商', 1, 400);
  const idList = financeIds.map(Number).filter((n) => n > 0);
  const feeWhere = await scopedWhere(req, { id: { [Op.in]: idList } });
  const preFees = await FinanceRecord.findAll({ where: feeWhere });
  await assertPaymentDateEditable(payDateStr);
  if (!preFees.length) return fail(res, '未找到费用记录', 1, 404);
  const wantDir = direction === 'received' ? 'receivable' : 'payable';
  const preTargets = preFees.filter(
    (f) => f.direction === wantDir && f.status !== 'paid' && f.status !== 'waived'
  );
  if (!preTargets.length) return fail(res, '所选费用无需核销（已结清或方向不符）', 1, 400);
  if (preTargets.some((f) => f.direction === 'receivable' && f.category === 'commission')) {
    return fail(res, '所选记录包含供应商返佣，请在佣金模块登记返佣到账', 1, 400);
  }
  if (preTargets.some((f) => f.reverseRef != null || f.reversedAt != null)) {
    return fail(res, '所选记录包含红冲或已红冲原单，不可核销', 1, 400);
  }
  const hasNegativeCredit = preTargets.some((f) => Number(f.amount) < 0);
  if (amt <= 0 && !hasNegativeCredit) return fail(res, '到账金额必须大于 0', 1, 400);
  let payCurrency;
  try {
    payCurrency = resolveSettlementCurrency({ currency, fees: preTargets });
    await assertWriteoffAllowedForRole(req, wantDir);
  } catch (e) {
    return fail(res, e.message, 1, e.status || 400);
  }

  const orderIds = preTargets.map((f) => f.orderId).filter(Boolean);
  const { rec, appliedCount, appliedAmount, remaining, updated } = await withOrdersLock(
    orderIds,
    async (t, lockedOrders) => {
      await assertPaymentDateEditable(payDateStr, { transaction: t });
      const targetIds = preTargets.map((f) => f.id).sort((a, b) => a - b);
      const targets = await FinanceRecord.findAll({
        where: { id: { [Op.in]: targetIds } },
        order: [['id', 'ASC']],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      assertFeesBelongToParty({
        direction,
        customerId,
        supplierId,
        fees: targets,
        orders: lockedOrders,
      });

      // 先处理负额贷项（释放可抵扣额度），再核销正额费用，支持净额核销
      const ordered = [...targets].sort((a, b) => {
        const an = Number(a.amount) < 0 ? 0 : 1;
        const bn = Number(b.amount) < 0 ? 0 : 1;
        return an - bn || a.id - b.id;
      });
      // 精确计算本次可用贷项上限：防止「贷项 -500 + 正额 +300 + 到账 0」把 -500 全置 paid 吞掉 200 贷项
      const posOpenTotal = ordered
        .filter(
          (f) =>
            f.direction === wantDir &&
            f.status !== 'paid' &&
            f.status !== 'waived' &&
            Number(f.amount) > 0
        )
        .reduce((s, f) => s + Math.max(0, Number(f.amount) - Number(f.paidAmount || 0)), 0);
      let rem = amt;
      let count = 0;
      let totalApp = 0;
      let cashUsed = 0;
      let creditAvailableToConsume = Number(Math.max(0, posOpenTotal - amt).toFixed(2));
      const changed = [];
      const allocBuffer = [];

      for (const f of ordered) {
        if (f.reverseRef != null || f.reversedAt != null) {
          throw Object.assign(new Error(`费用 #${f.id} 涉及红字冲销，不可核销`), { status: 400 });
        }
        if (f.direction !== wantDir || f.status === 'paid' || f.status === 'waived') continue;
        const total = Number(f.amount);
        const paidPrev = Number(f.paidAmount || 0);
        const isNeg = total < 0;
        const openSigned = Number((total - paidPrev).toFixed(2));
        if (Math.abs(openSigned) <= AMOUNT_EPSILON) continue;

        let paySigned;
        if (isNeg) {
          // 仅消费实际能被正额费用吸收的贷项金额，保留多余贷项为 partial 供下次继续抵扣
          const useAbs = Math.min(Math.abs(openSigned), creditAvailableToConsume);
          if (useAbs <= AMOUNT_EPSILON) continue;
          paySigned = Number((-useAbs).toFixed(2));
          creditAvailableToConsume = Number((creditAvailableToConsume - useAbs).toFixed(2));
          rem = Number((rem + useAbs).toFixed(2));
        } else {
          if (rem <= AMOUNT_EPSILON) continue;
          paySigned = Number(Math.min(openSigned, rem).toFixed(2));
          rem = Number((rem - paySigned).toFixed(2));
          cashUsed = Number((cashUsed + paySigned).toFixed(2));
        }

        const newPaid = Number((paidPrev + paySigned).toFixed(2));
        const settled = Math.abs(total - newPaid) <= AMOUNT_EPSILON;
        const status = settled ? 'paid' : 'partial';

        const updateData = {
          paidAmount: newPaid,
          status,
          paidAt: settled ? new Date() : f.paidAt,
        };
        let rowGainLoss = null;
        if (settlementRate && !isNeg) {
          const sRate = Number(settlementRate);
          const bRate = Number(f.exchangeRate || 1);
          const baseCurrency = await currencySvc.getBaseCurrency();
          if (f.currency && String(f.currency).toUpperCase() !== baseCurrency) {
            updateData.settlementRate = sRate;
            rowGainLoss = Number(
              (direction === 'received'
                ? (sRate - bRate) * paySigned
                : (bRate - sRate) * paySigned
              ).toFixed(2)
            );
            const prevGain = Number(f.realizedGainLoss || 0);
            updateData.realizedGainLoss = Number((prevGain + rowGainLoss).toFixed(2));
          }
        }

        await f.update(updateData, { transaction: t });
        count += 1;
        totalApp = Number((totalApp + paySigned).toFixed(2));
        changed.push(f);
        allocBuffer.push({ fee: f, applied: paySigned, gainLoss: rowGainLoss, isNeg });
        if (settled && f.invoiceNo) await syncInvoiceStatusByNo(f.invoiceNo, t);
      }
      void cashUsed;

      const code = `${genCode(direction === 'received' ? 'REC' : 'PAY')}`;
      const payRec = await PaymentRecord.create(
        {
          code,
          direction,
          customerId: customerId || null,
          supplierId: supplierId || null,
          amount: amt,
          currency: payCurrency,
          paidAt: payDateStr,
          appliedCount: count,
          appliedAmount: Number(totalApp.toFixed(2)),
          status: 'active',
          // 净额抵扣时 appliedAmount 含贷项，可能与现金到账额不同，明确写入备注避免误读为重复入账
          remark: [
            remark,
            Math.abs(amt - totalApp) > AMOUNT_EPSILON
              ? `现金到账 ${amt} ${payCurrency}，净额分摊 ${round2(totalApp)} ${payCurrency}（含贷项抵扣）`
              : null,
          ]
            .filter(Boolean)
            .join('；'),
          groupId: req.user?.groupId || null,
          ownerId: req.user?.id || null,
        },
        { transaction: t }
      );
      if (PaymentAllocation && typeof PaymentAllocation.create === 'function') {
        for (const item of allocBuffer) {
          await PaymentAllocation.create(
            {
              receiptId: null,
              paymentRecordId: payRec.id,
              orderId: item.fee.orderId || null,
              financeRecordId: item.fee.id,
              currency: payCurrency,
              allocatedAmount: item.applied,
              allocationType: item.isNeg ? 'credit_offset' : 'cash',
              settlementRate: settlementRate ? Number(settlementRate) : null,
              realizedGainLoss: item.gainLoss,
              status: 'active',
              createdBy: req.user?.id || null,
            },
            { transaction: t }
          );
        }
      }
      return {
        rec: payRec,
        appliedCount: count,
        appliedAmount: totalApp,
        remaining: rem,
        updated: changed,
      };
    }
  );
  for (const f of updated)
    events.emit('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
  // v1.2 反向联动：应收核销后自动复核挂起的待审批放单（与水单核销轨道一致）
  if (direction === 'received') {
    await tryAutoUnlock(updated.map((f) => f.orderId).filter(Boolean), {
      source: 'payment',
      paymentRecordId: rec.id,
    });
  }
  ok(
    res,
    {
      payment: rec.toJSON(),
      appliedCount,
      appliedAmount: Number(appliedAmount.toFixed(2)),
      leftover: remaining,
    },
    `核销 ${appliedCount} 条费用，金额 ${appliedAmount.toFixed(2)}${remaining > 0 ? `，余 ${remaining.toFixed(2)} 未核销` : ''}`
  );
});

// 收款/付款单列表（支持 status=active/reversed 过滤）
const paymentList = asyncHandler(async (req, res) => {
  const { page = 1, pageSize = 10, direction, customerId, supplierId, status } = req.query;
  const pageNum = Math.max(parseInt(page) || 1, 1);
  const pageLimit = Math.min(parseInt(pageSize) || 10, 500);
  const where = {};
  if (direction) where.direction = direction;
  if (customerId) where.customerId = customerId;
  if (supplierId) where.supplierId = supplierId;
  if (status && ['active', 'reversed'].includes(status)) where.status = status;
  const finalWhere = await scopedWhere(req, where);
  const { rows, count } = await PaymentRecord.findAndCountAll({
    where: finalWhere,
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'name'] },
      { model: Supplier, as: 'supplier', attributes: ['id', 'name'] },
    ],
    order: [['id', 'DESC']],
    limit: pageLimit,
    offset: (pageNum - 1) * pageLimit,
  });
  const masked = await shouldMaskProfit(req);
  const safeRows = masked
    ? rows.map((row) => {
        const obj = row.toJSON();
        if (obj.direction === 'received') {
          obj.amount = null;
          obj.appliedAmount = null;
          obj._profitMasked = true;
        }
        return obj;
      })
    : rows;
  ok(res, { list: safeRows, total: count, page: pageNum, pageSize: pageLimit });
});

// 收款水单：列表 / 详情 / 登记 / 跨单拆分核销
const listReceipts = asyncHandler(async (req, res) => {
  const data = await receiptSvc.listReceipts(req, req.query);
  if (await shouldMaskProfit(req)) {
    return ok(res, {
      ...data,
      list: Array.isArray(data.list) ? data.list.map(maskReceiptRow) : [],
      _profitMasked: true,
    });
  }
  ok(res, data);
});

const getReceipt = asyncHandler(async (req, res) => {
  const data = await receiptSvc.getReceipt(req, req.params.id);
  ok(res, (await shouldMaskProfit(req)) ? maskReceiptRow(data) : data);
});

const createReceipt = asyncHandler(async (req, res) => {
  const created = await receiptSvc.createReceipt(req, req.body);
  ok(res, created, '收款水单登记成功');
});

const allocateReceipt = asyncHandler(async (req, res) => {
  const result = await receiptSvc.allocateReceipt(req, req.params.id, req.body);
  ok(
    res,
    result,
    `拆分核销 ${result.allocations.length} 笔应收，余未分配 ${result.remainingUnallocated} ${result.receipt.currency}`
  );
});

const reverseReceiptAllocation = asyncHandler(async (req, res) => {
  const result = await receiptSvc.reverseAllocation(
    req,
    req.params.id,
    req.params.allocationId,
    req.body || {}
  );
  ok(res, result, '已成功反核销并回退应收与水单余额');
});

// 通用反核销（覆盖 writeoff / batchWriteoff / createPayment 及应付付款产生的全部 PaymentAllocation）
const reverseAnyAllocation = asyncHandler(async (req, res) => {
  const alloc = await PaymentAllocation.findByPk(req.params.allocationId);
  if (!alloc) return fail(res, '核销明细不存在', 1, 404);
  if (alloc.receiptId) {
    const result = await receiptSvc.reverseAllocation(
      req,
      alloc.receiptId,
      alloc.id,
      req.body || {}
    );
    return ok(res, result, '已成功反核销并回退应收与水单余额');
  }
  const result = await receiptSvc.reverseStandaloneAllocation(req, alloc.id, req.body || {});
  ok(res, result, '已成功反核销并回退费用与收付款流水');
});

module.exports = {
  writeoff,
  batchWriteoff,
  createPayment,
  paymentList,
  listReceipts,
  getReceipt,
  createReceipt,
  allocateReceipt,
  reverseReceiptAllocation,
  reverseAnyAllocation,
};
