'use strict';

const { Op } = require('sequelize');
const {
  PaymentReceipt,
  PaymentRecord,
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
const auditService = require('../../core/auditService');
const events = require('../../services/eventBus');

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

// 精确分（cents）整数化，避免浮点精度误差
function toCents(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  if (Math.abs(num * 100 - cents) > 1e-6) return null;
  return Number.isSafeInteger(cents) ? cents : null;
}

function centsToAmount(cents) {
  return Number((cents / 100).toFixed(2));
}

function createReceiptService(deps = {}) {
  const ReceiptModel = deps.PaymentReceipt || PaymentReceipt;
  const PayRecordModel = deps.PaymentRecord || PaymentRecord;
  const FinanceModel = deps.FinanceRecord || FinanceRecord;
  const OrderModel = deps.Order || Order;
  const CustomerModel = deps.Customer || Customer;
  const AccountModel = deps.CompanyAccount || CompanyAccount;
  const InvoiceModel = deps.Invoice || Invoice;
  const scopeWhere = deps.scopedWhere || scopedWhere;
  const scopeFindOne = deps.scopedFindOne || scopedFindOne;
  const attachOwner = deps.attachOwnership || attachOwnership;
  const checkBodyPeriod = deps.assertBodyEditable || assertBodyEditable;
  const checkRecordsPeriod = deps.assertRecordsEditable || assertRecordsEditable;
  const runWithOrdersLock = deps.withOrdersLock || withOrdersLock;
  const audit = deps.auditService || auditService;
  const emitEvent = deps.emit || events.emit;

  async function syncInvoicePaid(invoiceNo, t) {
    if (!invoiceNo || !InvoiceModel) return;
    const inv = await InvoiceModel.findOne({ where: { invoiceNo }, transaction: t });
    if (!inv || inv.status !== 'issued') return;
    let items = [];
    try {
      items = JSON.parse(inv.items || '[]');
    } catch {
      items = [];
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
      receivedDate: String(receivedDate).slice(0, 10),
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
        ? rows.filter((r) => Number(r.totalAmount) - Number(r.allocatedAmount) > 0.001)
        : rows;
    return { list, total: count, page, pageSize };
  }

  async function getReceipt(req, id) {
    const receipt = await scopeFindOne(req, ReceiptModel, { id }, [
      { model: CustomerModel, as: 'customer', attributes: ['id', 'code', 'name'] },
      {
        model: AccountModel,
        as: 'companyAccount',
        attributes: ['id', 'accountName', 'accountNo', 'bankName', 'currency'],
      },
      { model: PayRecordModel, as: 'paymentRecords' },
    ]);
    if (!receipt) throw reject('收款水单不存在或无权访问', 404);
    return receipt;
  }

  async function allocateReceipt(req, receiptId, { allocations, remark } = {}) {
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
      if (!amtCents || amtCents <= 0) {
        throw reject(`费用记录 #${feeId} 的分配金额必须为正数（精确到分）`, 400);
      }
      seenIds.add(feeId);
      reqTotalCents += amtCents;
      normalizedItems.push({
        financeRecordId: feeId,
        amountCents: amtCents,
        settlementRate: item?.settlementRate != null ? Number(item.settlementRate) : null,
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

      await checkBodyPeriod({ settleMonth: receipt.receivedDate });
      await checkRecordsPeriod(lockedFees);

      const receiptTotalCents = toCents(receipt.totalAmount);
      const receiptAllocatedCents = toCents(receipt.allocatedAmount || 0);
      const receiptRemainCents = receiptTotalCents - receiptAllocatedCents;
      if (reqTotalCents > receiptRemainCents) {
        throw reject(
          `水单可分配余额不足：剩余 ${centsToAmount(receiptRemainCents)} ${receipt.currency}，本次申请 ${centsToAmount(reqTotalCents)}`,
          400
        );
      }

      const receiptCur = String(receipt.currency || '').toUpperCase();
      const updatedSummary = [];
      for (const item of normalizedItems) {
        const fee = feeMap.get(item.financeRecordId);
        if (!fee) throw reject(`费用 #${item.financeRecordId} 不存在`, 404);
        if (fee.direction !== 'receivable') {
          throw reject(`费用 #${fee.id} 非应收记录，不能使用收款水单核销`, 400);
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
        if (!ownerOrder && fee.orderId) {
          ownerOrder = await OrderModel.findByPk(fee.orderId, { transaction: t });
        }
        if (ownerOrder && Number(ownerOrder.customerId) !== Number(receipt.customerId)) {
          throw reject(
            `费用 #${fee.id} 所属订单不属于水单客户，禁止跨客户错核`,
            400
          );
        }

        const feeTotalCents = toCents(fee.amount);
        const feePaidCents = toCents(fee.paidAmount || 0);
        const feeOpenCents = feeTotalCents - feePaidCents;
        if (item.amountCents > feeOpenCents) {
          throw reject(
            `费用 #${fee.id} 分配金额(${centsToAmount(item.amountCents)})超过未收余额(${centsToAmount(feeOpenCents)})`,
            400
          );
        }

        const nextPaidCents = feePaidCents + item.amountCents;
        const nextStatus = nextPaidCents >= feeTotalCents ? 'paid' : 'partial';
        const patch = {
          paidAmount: centsToAmount(nextPaidCents),
          status: nextStatus,
          paidAt: nextStatus === 'paid' ? new Date() : fee.paidAt,
        };
        if (item.settlementRate && feeCur !== 'CNY') {
          const bRate = Number(fee.exchangeRate || 1);
          patch.settlementRate = item.settlementRate;
          patch.realizedGainLoss = Number(
            ((item.settlementRate - bRate) * centsToAmount(item.amountCents)).toFixed(2)
          );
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
          remark: remark || `水单 ${receipt.receiptNo} 拆分核销`,
          groupId: req.user?.groupId || receipt.groupId || null,
          ownerId: req.user?.id || receipt.ownerId || null,
        },
        { transaction: t }
      );

      return {
        receipt: receipt.toJSON(),
        payment: payment.toJSON(),
        allocations: updatedSummary,
        remainingUnallocated: centsToAmount(receiptTotalCents - (receiptAllocatedCents + reqTotalCents)),
        updatedFees: lockedFees,
      };
    });

    for (const f of out.updatedFees) {
      emitEvent('finance.updated', { id: f.id, data: f.toJSON(), user: req.user });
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

  return { createReceipt, listReceipts, getReceipt, allocateReceipt };
}

const defaultService = createReceiptService();

module.exports = {
  createReceiptService,
  toCents,
  ...defaultService,
};
