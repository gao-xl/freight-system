'use strict';

const { Op } = require('sequelize');
const {
  PaymentReceipt,
  PaymentRecord,
  PaymentAllocation,
  FinanceRecord,
  Order,
  Customer,
  CompanyAccount,
  Invoice,
} = require('../../models');
const { scopedWhere, scopedFindOne, attachOwnership } = require('../../middleware/dataScope');
const { assertBodyEditable, assertRecordsEditable } = require('../../services/periodGuard');
const { withOrdersLock } = require('../../core/orderLock');
const { genCode, getPagination } = require('../../utils/response');
const { toLocalDateString } = require('../../utils/dateUtils');
const { toCents, fromCents } = require('../../utils/money');
const { AMOUNT_EPSILON } = require('../../utils/money');
const { getBaseCurrency } = require('../../services/currencyService');
const auditService = require('../../core/auditService');
const events = require('../../services/eventBus');
const { autoUnlockPendingReleases } = require('./releaseAutoUnlock');
const { shouldMaskProfit } = require('../../services/profitMaskService');

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function centsToAmount(cents) {
  return fromCents(cents);
}

function createReceiptService(deps = {}) {
  const isMocked = Boolean(deps.PaymentReceipt || deps.FinanceRecord || deps.PaymentRecord);
  const ReceiptModel = deps.PaymentReceipt || PaymentReceipt;
  const PayRecordModel = deps.PaymentRecord || PaymentRecord;
  const AllocationModel = deps.PaymentAllocation || (isMocked ? null : PaymentAllocation);
  const FinanceModel = deps.FinanceRecord || FinanceRecord;
  const OrderModel = deps.Order || Order;
  const CustomerModel = deps.Customer || Customer;
  const AccountModel = deps.CompanyAccount || CompanyAccount;
  const InvoiceModel = deps.Invoice || Invoice;
  const scopeWhere = deps.scopedWhere || scopedWhere;
  const scopeFindOne = deps.scopedFindOne || scopedFindOne;
  const attachOwner = deps.attachOwnership || attachOwnership;
  const checkBodyPeriod = deps.assertBodyEditable || assertBodyEditable;
  const runWithOrdersLock = deps.withOrdersLock || withOrdersLock;
  const audit = deps.auditService || auditService;
  const emitEvent = deps.emit || events.emit;

  async function reopenInvoiceIfPaid(invoiceNo, t) {
    if (!invoiceNo || !InvoiceModel) return;
    const inv = await InvoiceModel.findOne({ where: { invoiceNo }, transaction: t });
    if (inv && inv.status === 'paid') {
      await inv.update({ status: 'issued' }, { transaction: t });
    }
  }

  async function syncInvoicePaid(invoiceNo, t) {
    if (!invoiceNo || !InvoiceModel) return;
    const inv = await InvoiceModel.findOne({ where: { invoiceNo }, transaction: t });
    if (!inv || inv.status !== 'issued') return;
    let items = [];
    if (Array.isArray(inv.items)) {
      items = inv.items;
    } else {
      try {
        items = JSON.parse(inv.items || '[]');
      } catch {
        items = [];
      }
    }
    if (!Array.isArray(items) || !items.length) return;
    const feeIds = items.map((i) => i.financeId).filter(Boolean);
    if (!feeIds.length) return;
    const fees = await FinanceModel.findAll({
      where: { id: { [Op.in]: feeIds } },
      transaction: t,
    });
    if (fees.length && fees.every((f) => f.status === 'paid' || f.status === 'waived')) {
      await inv.update({ status: 'paid' }, { transaction: t });
    }
  }

  async function createReceipt(req, body) {
    const {
      receiptNo,
      customerId,
      companyAccountId,
      currency,
      totalAmount,
      receivedDate,
      bankRef,
      remark,
    } = body || {};

    const totalCents = toCents(totalAmount);
    if (!customerId) throw reject('请选择收款客户', 400);
    if (!totalCents || totalCents <= 0) throw reject('水单到账金额必须大于 0', 400);
    const cur = String(currency || '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{3}$/.test(cur)) throw reject('币种必须为 3 位大写代码', 400);
    if (!receivedDate) throw reject('请填写到账日期', 400);

    await checkBodyPeriod({ settleMonth: receivedDate });

    const customer = await scopeFindOne(req, CustomerModel, { id: customerId });
    if (!customer) throw reject('客户不存在或无权访问', 404);

    if (companyAccountId != null) {
      const account = await AccountModel.findByPk(companyAccountId);
      if (!account) throw reject('收款银行账户不存在', 404);
    }

    const payload = {
      receiptNo: String(receiptNo || '').trim() || genCode('RCPT'),
      customerId: customer.id,
      companyAccountId: companyAccountId || null,
      currency: cur,
      totalAmount: centsToAmount(totalCents),
      allocatedAmount: 0,
      receivedDate: toLocalDateString(receivedDate),
      bankRef: bankRef ? String(bankRef).trim().slice(0, 100) : null,
      remark: remark || null,
    };
    await attachOwner(req, payload);

    const created = await ReceiptModel.create(payload);
    await audit.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'receipt_create',
      targetId: created.id,
      summary: `登记收款水单 ${created.receiptNo}（客户 #${customer.id}，${created.currency} ${created.totalAmount}）`,
    });
    return created;
  }

  async function listReceipts(req, query = {}) {
    const { page, pageSize, offset, limit } = getPagination(query);
    const where = {};
    if (query.customerId) where.customerId = Number(query.customerId);
    if (query.currency) where.currency = String(query.currency).toUpperCase();
    const finalWhere = await scopeWhere(req, where);
    const { rows, count } = await ReceiptModel.findAndCountAll({
      where: finalWhere,
      include: [
        { model: CustomerModel, as: 'customer', attributes: ['id', 'code', 'name'] },
        {
          model: AccountModel,
          as: 'companyAccount',
          attributes: ['id', 'accountName', 'accountNo', 'bankName', 'currency'],
        },
      ],
      order: [['id', 'DESC']],
      offset,
      limit,
      distinct: true,
    });
    const list =
      query.unallocatedOnly === '1'
        ? rows.filter((r) => Number(r.totalAmount) - Number(r.allocatedAmount) > AMOUNT_EPSILON)
        : rows;
    return { list, total: count, page, pageSize };
  }

  async function getReceipt(req, id) {
    const includes = [
      { model: CustomerModel, as: 'customer', attributes: ['id', 'code', 'name'] },
      {
        model: AccountModel,
        as: 'companyAccount',
        attributes: ['id', 'accountName', 'accountNo', 'bankName', 'currency'],
      },
      { model: PayRecordModel, as: 'paymentRecords' },
    ];
    if (AllocationModel) {
      includes.push({
        model: AllocationModel,
        as: 'allocationItems',
        include: [
          {
            model: FinanceModel,
            as: 'financeRecord',
            attributes: [
              'id',
              'orderId',
              'category',
              'description',
              'amount',
              'paidAmount',
              'currency',
              'status',
            ],
          },
          { model: OrderModel, as: 'order', attributes: ['id', 'orderNo', 'mblNo'] },
        ],
      });
    }
    const receipt = await scopeFindOne(req, ReceiptModel, { id }, includes);
    if (!receipt) throw reject('收款水单不存在或无权访问', 404);
    return receipt;
  }

  async function allocateReceipt(req, receiptId, { allocations, remark } = {}) {
    if (!isMocked && (await shouldMaskProfit(req))) {
      throw reject('当前岗位已启用应收脱敏，禁止核销收款水单', 403);
    }
    if (!Array.isArray(allocations) || !allocations.length) {
      throw reject('请至少选择一条应收费用分配金额', 400);
    }

    const seenIds = new Set();
    const normalizedItems = [];
    let reqTotalCents = 0;
    for (const item of allocations) {
      const feeId = Number(item?.financeRecordId);
      const amtCents = toCents(item?.amount);
      if (!Number.isSafeInteger(feeId) || feeId <= 0) {
        throw reject('分配明细包含无效的费用记录 ID', 400);
      }
      if (seenIds.has(feeId)) {
        throw reject(`费用记录 #${feeId} 重复出现在同一次分配中`, 400);
      }
      if (!amtCents || amtCents === 0) {
        throw reject(`费用记录 #${feeId} 的分配金额不能为 0（精确到分）`, 400);
      }
      seenIds.add(feeId);
      reqTotalCents += amtCents;
      const rawRate = item?.settlementRate;
      const rate = rawRate != null && rawRate !== '' ? Number(rawRate) : null;
      if (rate != null && (!Number.isFinite(rate) || rate <= 0 || rate > 1000000)) {
        throw reject(`费用 #${feeId} 的结算汇率必须为 0 到 1000000 之间的正数`, 400);
      }
      normalizedItems.push({
        financeRecordId: feeId,
        amountCents: amtCents,
        settlementRate: rate,
      });
    }

    const visibleReceipt = await scopeFindOne(req, ReceiptModel, { id: receiptId });
    if (!visibleReceipt) throw reject('收款水单不存在或无权访问', 404);

    const feeWhere = await scopeWhere(req, { id: { [Op.in]: [...seenIds] } });
    const preFees = await FinanceModel.findAll({ where: feeWhere });
    if (preFees.length !== normalizedItems.length) {
      throw reject('部分目标费用记录不存在或无权访问', 404);
    }

    const sortedOrderIds = [...new Set(preFees.map((f) => f.orderId).filter(Boolean))].sort(
      (a, b) => a - b
    );
    const feeIdsSorted = [...seenIds].sort((a, b) => a - b);

    const out = await runWithOrdersLock(sortedOrderIds, async (t, lockedOrders) => {
      const orderMap = new Map((lockedOrders || []).map((o) => [o.id, o]));
      const lockedFees = await FinanceModel.findAll({
        where: { id: { [Op.in]: feeIdsSorted } },
        order: [['id', 'ASC']],
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const feeMap = new Map(lockedFees.map((f) => [f.id, f]));
      if (feeMap.size !== normalizedItems.length) {
        throw reject('目标费用记录不存在', 404);
      }

      const receipt = await ReceiptModel.findByPk(visibleReceipt.id, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!receipt) throw reject('收款水单不存在', 404);

      // 权责与收付分离：仅校验水单到账日期所在账期是否开放，允许次月水单核销上月未结清应收
      await checkBodyPeriod({ settleMonth: receipt.receivedDate }, { transaction: t });

      const receiptTotalCents = toCents(receipt.totalAmount);
      const receiptAllocatedCents = toCents(receipt.allocatedAmount || 0);
      const receiptRemainCents = receiptTotalCents - receiptAllocatedCents;
      if (reqTotalCents < 0) {
        throw reject(
          '水单本次净核销金额不能为负数（如需单独抵扣负额贷项请使用收付款净额抵扣入口）',
          400
        );
      }
      if (reqTotalCents > receiptRemainCents) {
        throw reject(
          `水单可分配余额不足：剩余 ${centsToAmount(receiptRemainCents)} ${receipt.currency}，本次申请 ${centsToAmount(reqTotalCents)}`,
          400
        );
      }
      if (receiptAllocatedCents + reqTotalCents < 0) {
        throw reject('水单已分配金额不能小于 0', 400);
      }

      const receiptCur = String(receipt.currency || '').toUpperCase();
      const updatedSummary = [];
      for (const item of normalizedItems) {
        const fee = feeMap.get(item.financeRecordId);
        if (!fee) throw reject(`费用 #${item.financeRecordId} 不存在`, 404);
        if (fee.direction !== 'receivable') {
          throw reject(`费用 #${fee.id} 非应收记录，不能使用收款水单核销`, 400);
        }
        if (fee.category === 'commission') {
          throw reject(
            `费用 #${fee.id} 为供应商返佣，不能使用客户收款水单核销，请在佣金模块登记返佣到账`,
            400
          );
        }
        if (fee.reverseRef != null || fee.reversedAt != null) {
          throw reject(`费用 #${fee.id} 涉及红字冲销，不能核销`, 400);
        }
        if (fee.status === 'paid' || fee.status === 'waived') {
          throw reject(`费用 #${fee.id} 已结清或豁免，无需核销`, 400);
        }
        const feeCur = String(fee.currency || '').toUpperCase();
        if (feeCur !== receiptCur) {
          throw reject(
            `币种不一致：水单为 ${receiptCur}，费用 #${fee.id} 为 ${feeCur}，禁止跨币种强行核销`,
            400
          );
        }
        let ownerOrder = orderMap.get(fee.orderId);
        if (ownerOrder && ownerOrder.status === 'cancelled') {
          throw reject(`订单 ${ownerOrder.orderNo || `#${ownerOrder.id}`} 已取消，禁止核销`, 409);
        }
        if (!ownerOrder && fee.orderId) {
          ownerOrder = await OrderModel.findByPk(fee.orderId, { transaction: t });
        }
        if (ownerOrder && Number(ownerOrder.customerId) !== Number(receipt.customerId)) {
          throw reject(`费用 #${fee.id} 所属订单不属于水单客户，禁止跨客户错核`, 400);
        }

        const feeTotalCents = toCents(fee.amount);
        const feePaidCents = toCents(fee.paidAmount || 0);
        const feeOpenCents = feeTotalCents - feePaidCents;
        const isNegFee = feeTotalCents < 0;
        if (!isNegFee && item.amountCents < 0) {
          throw reject(`费用 #${fee.id} 为正额应收，分配金额必须为正数`, 400);
        }
        if (isNegFee && item.amountCents > 0) {
          throw reject(`费用 #${fee.id} 为负额红字贷项，抵扣金额必须为负数`, 400);
        }
        if (Math.abs(item.amountCents) > Math.abs(feeOpenCents)) {
          throw reject(
            `费用 #${fee.id} 分配金额(${centsToAmount(item.amountCents)})超过未结清余额(${centsToAmount(feeOpenCents)})`,
            400
          );
        }

        const nextPaidCents = feePaidCents + item.amountCents;
        const nextStatus = Math.abs(feeTotalCents - nextPaidCents) <= 0 ? 'paid' : 'partial';
        const patch = {
          paidAmount: centsToAmount(nextPaidCents),
          status: nextStatus,
          paidAt: nextStatus === 'paid' ? new Date() : fee.paidAt,
        };
        let rowGainLoss = null;
        const baseCurrency = await getBaseCurrency();
        if (item.settlementRate && feeCur !== baseCurrency && !isNegFee) {
          const bRate = Number(fee.exchangeRate || 1);
          patch.settlementRate = item.settlementRate;
          rowGainLoss = Number(
            ((item.settlementRate - bRate) * centsToAmount(item.amountCents)).toFixed(2)
          );
          const prevGain = Number(fee.realizedGainLoss || 0);
          patch.realizedGainLoss = Number((prevGain + rowGainLoss).toFixed(2));
        }

        await fee.update(patch, { transaction: t });
        if (nextStatus === 'paid' && fee.invoiceNo) {
          await syncInvoicePaid(fee.invoiceNo, t);
        }
        updatedSummary.push({
          financeRecordId: fee.id,
          orderId: fee.orderId,
          allocated: centsToAmount(item.amountCents),
          status: nextStatus,
          paidAmount: patch.paidAmount,
          gainLoss: rowGainLoss,
          allocationType: isNegFee ? 'credit_offset' : 'cash',
        });
      }

      const nextReceiptAlloc = centsToAmount(receiptAllocatedCents + reqTotalCents);
      await receipt.update({ allocatedAmount: nextReceiptAlloc }, { transaction: t });

      const payment = await PayRecordModel.create(
        {
          code: genCode('REC'),
          direction: 'received',
          customerId: receipt.customerId,
          supplierId: null,
          receiptId: receipt.id,
          amount: centsToAmount(reqTotalCents),
          currency: receipt.currency,
          paidAt: receipt.receivedDate,
          appliedCount: normalizedItems.length,
          appliedAmount: centsToAmount(reqTotalCents),
          remark:
            remark ||
            `水单 ${receipt.receiptNo} 拆分核销（到账 ${centsToAmount(reqTotalCents)}，分摊 ${centsToAmount(reqTotalCents)} ${receipt.currency}）`,
          groupId: req.user?.groupId || receipt.groupId || null,
          ownerId: req.user?.id || receipt.ownerId || null,
        },
        { transaction: t }
      );

      if (AllocationModel) {
        for (const idxItem of normalizedItems) {
          const summaryItem = updatedSummary.find(
            (u) => u.financeRecordId === idxItem.financeRecordId
          );
          const fee = feeMap.get(idxItem.financeRecordId);
          const createdAlloc = await AllocationModel.create(
            {
              receiptId: receipt.id,
              paymentRecordId: payment.id,
              orderId: fee?.orderId || null,
              financeRecordId: idxItem.financeRecordId,
              currency: receipt.currency,
              allocatedAmount: centsToAmount(idxItem.amountCents),
              allocationType: summaryItem?.allocationType || 'cash',
              settlementRate: idxItem.settlementRate ?? null,
              realizedGainLoss: summaryItem?.gainLoss ?? null,
              status: 'active',
              createdBy: req.user?.id || null,
            },
            { transaction: t }
          );
          if (summaryItem && createdAlloc?.id) {
            summaryItem.allocationId = createdAlloc.id;
          }
        }
      }

      return {
        receipt: receipt.toJSON(),
        payment: payment.toJSON(),
        allocations: updatedSummary,
        remainingUnallocated: centsToAmount(
          receiptTotalCents - (receiptAllocatedCents + reqTotalCents)
        ),
        updatedFees: lockedFees,
      };
    });

    for (const f of out.updatedFees) {
      emitEvent('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
    }
    const allocatedOrderIds = [
      ...new Set(out.allocations.map((a) => a.orderId).filter((id) => id != null)),
    ];
    emitEvent('finance.receipt_allocated', {
      receiptId: visibleReceipt.id,
      receiptNo: out.receipt.receiptNo,
      customerId: out.receipt.customerId,
      orderIds: allocatedOrderIds,
    });
    // v1.2 反向联动：水单核销后自动复核相关订单挂起的待审批放单，若全部应收已清零则自动解锁批准
    // 与旧入口直接核销（writeoff / batchWriteoff / payments）共用同一联动入口
    if (!isMocked && allocatedOrderIds.length) {
      try {
        await autoUnlockPendingReleases(
          allocatedOrderIds,
          {
            remark: '水单全额核销完成，系统自动联动解锁放单',
            event: 'release.auto_unlocked_by_receipt',
            meta: { receiptNo: out.receipt.receiptNo },
          },
          { emit: emitEvent }
        );
      } catch {
        // 反向联动失败不回滚已提交的水单核销事务
      }
    }
    await audit.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'receipt_allocate',
      targetId: visibleReceipt.id,
      summary: `水单 ${out.receipt.receiptNo} 拆分核销 ${out.allocations.length} 笔费用，合计 ${centsToAmount(reqTotalCents)} ${out.receipt.currency}`,
    });

    const { updatedFees, ...result } = out;
    return result;
  }

  // 一键反核销：撤销单笔水单分配明细，回退应收已收余额与水单已分配余额（严格遵守 Order → FinanceRecord → PaymentReceipt 锁序）
  async function reverseAllocation(req, receiptId, allocationId, { reason } = {}) {
    if (!AllocationModel) throw reject('当前运行模式未启用核销明细表', 501);
    if (!isMocked && (await shouldMaskProfit(req))) {
      throw reject('当前岗位已启用应收脱敏，禁止反核销水单', 403);
    }
    const revReason = String(reason || '财务手动反核销')
      .trim()
      .slice(0, 255);
    const visibleReceipt = await scopeFindOne(req, ReceiptModel, { id: receiptId });
    if (!visibleReceipt) throw reject('收款水单不存在或无权访问', 404);

    const preAlloc = await AllocationModel.findOne({
      where: { id: Number(allocationId), receiptId: visibleReceipt.id },
    });
    if (!preAlloc) throw reject('核销分配明细不存在', 404);
    if (preAlloc.status === 'reversed') throw reject('该笔核销明细已撤销，请勿重复操作', 400);

    const orderIds = preAlloc.orderId ? [preAlloc.orderId] : [];
    const out = await runWithOrdersLock(orderIds, async (t, lockedOrders) => {
      const lockedOrder = (lockedOrders && lockedOrders[0]) || null;
      if (lockedOrder && ['approved', 'delivered'].includes(lockedOrder.releaseStatus)) {
        throw reject(
          `关联订单 ${lockedOrder.orderNo} 已处于已放单/已交付状态，禁止反核销回退应收，请先由经理撤销放单`,
          409
        );
      }
      const fee = await FinanceModel.findByPk(preAlloc.financeRecordId, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!fee) throw reject('关联费用记录不存在', 404);
      const receipt = await ReceiptModel.findByPk(visibleReceipt.id, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      const alloc = await AllocationModel.findByPk(preAlloc.id, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!alloc || alloc.status === 'reversed') {
        throw reject('该笔核销明细已撤销，请勿重复操作', 400);
      }

      // 权责与收付分离：反核销仅校验水单到账日所在账期是否开放
      await checkBodyPeriod({ settleMonth: receipt.receivedDate }, { transaction: t });

      const allocCents = toCents(alloc.allocatedAmount) || 0;
      const receiptTotalCents = toCents(receipt.totalAmount) || 0;
      const receiptAllocatedCents = toCents(receipt.allocatedAmount || 0);
      const nextAllocCents = receiptAllocatedCents - allocCents;
      if (nextAllocCents < 0 || nextAllocCents > receiptTotalCents) {
        throw reject(
          `单笔撤销该${allocCents < 0 ? '负额抵扣' : '核销'}会导致水单已分配金额(${centsToAmount(nextAllocCents)})越界，请先反核销对应的正额核销明细`,
          409
        );
      }
      const feeTotalCents = toCents(fee.amount) || 0;
      const feePaidCents = toCents(fee.paidAmount || 0);
      const nextPaidCents = feePaidCents - allocCents;
      const nextFeeStatus =
        Math.abs(nextPaidCents) <= 0
          ? 'unpaid'
          : Math.abs(feeTotalCents - nextPaidCents) <= 0
            ? 'paid'
            : 'partial';

      const feePatch = {
        paidAmount: centsToAmount(nextPaidCents),
        status: nextFeeStatus,
        paidAt: nextFeeStatus === 'paid' ? fee.paidAt : null,
      };
      // 1) 回退本次核销产生的汇兑损益
      if (alloc.realizedGainLoss != null) {
        const curGain = Number(fee.realizedGainLoss || 0);
        feePatch.realizedGainLoss = Number((curGain - Number(alloc.realizedGainLoss)).toFixed(2));
      }
      await fee.update(feePatch, { transaction: t });

      // 2) 若费用从已结清回退，同步将已 paid 的发票回退为 issued
      if (nextFeeStatus !== 'paid' && fee.invoiceNo) {
        await reopenInvoiceIfPaid(fee.invoiceNo, t);
      }

      await receipt.update({ allocatedAmount: centsToAmount(nextAllocCents) }, { transaction: t });
      await alloc.update(
        {
          status: 'reversed',
          reversedAt: new Date(),
          reversedBy: req.user?.id || null,
          reverseReason: revReason,
        },
        { transaction: t }
      );

      // 3) 同步回退或作废关联的 PaymentRecord 流水（加行锁防止并发反核销竞态）
      if (alloc.paymentRecordId && PayRecordModel) {
        const payRec = await PayRecordModel.findByPk(alloc.paymentRecordId, {
          transaction: t,
          lock: t.LOCK.UPDATE,
        });
        if (payRec) {
          const remainingActive = await AllocationModel.count({
            where: { paymentRecordId: payRec.id, status: 'active' },
            transaction: t,
          });
          const nextAppliedAmt = Number(
            ((Number(payRec.appliedAmount || 0) * 100 - allocCents) / 100).toFixed(2)
          );
          if (remainingActive === 0) {
            await payRec.update(
              {
                status: 'reversed',
                appliedCount: 0,
                appliedAmount: 0,
                reversedAt: new Date(),
                reversedBy: req.user?.id || null,
                reverseReason: revReason,
              },
              { transaction: t }
            );
          } else {
            await payRec.update(
              {
                appliedCount: remainingActive,
                appliedAmount: nextAppliedAmt,
              },
              { transaction: t }
            );
          }
        }
      }

      return { receipt: receipt.toJSON(), fee: fee.toJSON(), allocation: alloc.toJSON() };
    });

    emitEvent('finance.updated', { id: out.fee.id, data: out.fee, user: req.user });
    await audit.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'receipt_unallocate',
      targetId: visibleReceipt.id,
      summary: `水单 ${out.receipt.receiptNo} 反核销撤销 #${allocationId}（回退 ${out.allocation.allocatedAmount} ${out.receipt.currency}）：${revReason}`,
    });
    return out;
  }

  // 非水单核销（writeoff / batchWriteoff / createPayment / 全部应付付款）统一反核销
  async function reverseStandaloneAllocation(req, allocationId, { reason } = {}) {
    if (!AllocationModel) throw reject('当前运行模式未启用核销明细表', 501);
    const revReason = String(reason || '财务手动反核销')
      .trim()
      .slice(0, 255);
    const preAlloc = await AllocationModel.findByPk(Number(allocationId));
    if (!preAlloc) throw reject('核销分配明细不存在', 404);
    const visibleFee = await scopeFindOne(req, FinanceModel, { id: preAlloc.financeRecordId });
    if (!visibleFee) throw reject('核销分配明细不存在或无权访问', 404);
    if (!isMocked && visibleFee.direction === 'receivable' && (await shouldMaskProfit(req))) {
      throw reject('当前岗位已启用应收脱敏，禁止反核销应收记录', 403);
    }
    if (preAlloc.receiptId) {
      return reverseAllocation(req, preAlloc.receiptId, preAlloc.id, { reason: revReason });
    }
    if (preAlloc.status === 'reversed') throw reject('该笔核销明细已撤销，请勿重复操作', 400);

    const orderIds = preAlloc.orderId ? [preAlloc.orderId] : [];
    const out = await runWithOrdersLock(orderIds, async (t, lockedOrders) => {
      const lockedOrder = (lockedOrders && lockedOrders[0]) || null;
      const fee = await FinanceModel.findByPk(preAlloc.financeRecordId, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!fee) throw reject('关联费用记录不存在', 404);
      if (
        fee.direction === 'receivable' &&
        lockedOrder &&
        ['approved', 'delivered'].includes(lockedOrder.releaseStatus)
      ) {
        throw reject(
          `关联订单 ${lockedOrder.orderNo} 已放单/已交付，禁止反核销回退应收，请先由经理撤销放单`,
          409
        );
      }
      const alloc = await AllocationModel.findByPk(preAlloc.id, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (!alloc || alloc.status === 'reversed') {
        throw reject('该笔核销明细已撤销，请勿重复操作', 400);
      }
      const payRec =
        alloc.paymentRecordId && PayRecordModel
          ? await PayRecordModel.findByPk(alloc.paymentRecordId, {
              transaction: t,
              lock: t.LOCK.UPDATE,
            })
          : null;
      if (payRec && payRec.paidAt) {
        await checkBodyPeriod({ settleMonth: payRec.paidAt }, { transaction: t });
      }

      const allocCents = toCents(alloc.allocatedAmount) || 0;
      const feeTotalCents = toCents(fee.amount) || 0;
      const feePaidCents = toCents(fee.paidAmount || 0);
      const nextPaidCents = feePaidCents - allocCents;
      const nextFeeStatus =
        Math.abs(nextPaidCents) <= 0
          ? 'unpaid'
          : Math.abs(feeTotalCents - nextPaidCents) <= 0
            ? 'paid'
            : 'partial';
      const feePatch = {
        paidAmount: centsToAmount(nextPaidCents),
        status: nextFeeStatus,
        paidAt: nextFeeStatus === 'paid' ? fee.paidAt : null,
      };
      if (alloc.realizedGainLoss != null) {
        const curGain = Number(fee.realizedGainLoss || 0);
        feePatch.realizedGainLoss = Number((curGain - Number(alloc.realizedGainLoss)).toFixed(2));
      }
      await fee.update(feePatch, { transaction: t });
      if (nextFeeStatus !== 'paid' && fee.invoiceNo) {
        await reopenInvoiceIfPaid(fee.invoiceNo, t);
      }
      await alloc.update(
        {
          status: 'reversed',
          reversedAt: new Date(),
          reversedBy: req.user?.id || null,
          reverseReason: revReason,
        },
        { transaction: t }
      );
      if (payRec) {
        const remainingActive = await AllocationModel.count({
          where: { paymentRecordId: payRec.id, status: 'active' },
          transaction: t,
        });
        const nextAppliedAmt = Number(
          ((Number(payRec.appliedAmount || 0) * 100 - allocCents) / 100).toFixed(2)
        );
        if (remainingActive === 0) {
          await payRec.update(
            {
              status: 'reversed',
              appliedCount: 0,
              appliedAmount: 0,
              reversedAt: new Date(),
              reversedBy: req.user?.id || null,
              reverseReason: revReason,
            },
            { transaction: t }
          );
        } else {
          await payRec.update(
            { appliedCount: remainingActive, appliedAmount: nextAppliedAmt },
            { transaction: t }
          );
        }
      }
      return {
        fee: fee.toJSON(),
        allocation: alloc.toJSON(),
        payment: payRec ? payRec.toJSON() : null,
      };
    });

    emitEvent('finance.updated', { id: out.fee.id, data: out.fee, user: req.user });
    await audit.record({
      userId: req.user?.id,
      username: req.user?.username,
      module: 'finance',
      action: 'payment_unallocate',
      targetId: preAlloc.id,
      summary: `反核销明细 #${preAlloc.id}（回退 ${out.allocation.allocatedAmount} ${out.allocation.currency}）：${revReason}`,
    });
    return out;
  }

  return {
    createReceipt,
    listReceipts,
    getReceipt,
    allocateReceipt,
    reverseAllocation,
    reverseStandaloneAllocation,
  };
}

const defaultService = createReceiptService();

module.exports = {
  createReceiptService,
  toCents,
  ...defaultService,
};
