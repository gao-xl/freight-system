'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createPaymentRequest,
  reviewPaymentRequest,
  payPaymentRequest,
} = require('../src/domains/finance/paymentRequestService');
const {
  computeNettingGainLoss,
  createAndApproveNetting,
} = require('../src/domains/finance/nettingService');
const {
  buildVoucherRows,
  buildVoucherExcelBuffer,
} = require('../src/domains/finance/voucherExportService');

function wrapRow(data, onUpdate) {
  return {
    ...data,
    async update(patch) {
      Object.assign(this, patch);
      if (onUpdate) onUpdate(this, patch);
      return this;
    },
  };
}

test('AP payment request: create, block self-approval, approve, and batch write-off', async () => {
  const fees = [
    wrapRow({
      id: 101,
      orderId: 1,
      direction: 'payable',
      counterpartyId: 8,
      currency: 'USD',
      amount: 1000,
      paidAmount: 0,
      version: 0,
    }),
    wrapRow({
      id: 102,
      orderId: 2,
      direction: 'payable',
      counterpartyId: 8,
      currency: 'USD',
      amount: 500,
      paidAmount: 100,
      version: 0,
    }),
  ];
  let savedReq = null;
  let savedItems = [];
  const paymentRecords = [];

  const deps = {
    FinanceRecord: {
      findAll: async ({ where }) =>
        fees.filter((f) => where.id[Object.getOwnPropertySymbols(where.id)[0]].includes(f.id)),
    },
    Invoice: { count: async () => 1 },
    PaymentRequest: {
      create: async (data) => {
        savedReq = wrapRow({ id: 1, version: 0, ...data });
        return savedReq;
      },
      findByPk: async () => savedReq,
    },
    PaymentRequestItem: {
      bulkCreate: async (items) => {
        savedItems = items.map((it, idx) => ({ id: idx + 1, ...it }));
        return savedItems;
      },
      findAll: async () => savedItems,
    },
    PaymentRecord: {
      create: async (data) => {
        const rec = { id: paymentRecords.length + 1, ...data };
        paymentRecords.push(rec);
        return rec;
      },
    },
    PaymentAllocation: { create: async () => ({}) },
    sequelize: null,
    assertPaymentDateEditable: async () => true,
  };

  const created = await createPaymentRequest(
    {
      supplierId: 8,
      ourTitleId: 2,
      items: [
        { financeRecordId: 101, amount: 1000 },
        { financeRecordId: 102, amount: 400 },
      ],
    },
    { id: 10 },
    deps
  );
  assert.equal(created.request.totalAmount, 1400);
  assert.equal(created.request.hasInputInvoice, true);
  assert.equal(created.request.status, 'pending_approval');

  // Self-approval MUST fail with 403
  await assert.rejects(
    () => reviewPaymentRequest(1, { approved: true }, { id: 10 }, deps),
    (err) => err.status === 403 && err.code === 'SELF_APPROVAL_FORBIDDEN'
  );

  // Manager approves
  const approved = await reviewPaymentRequest(
    1,
    { approved: true, remark: 'OK' },
    { id: 20 },
    deps
  );
  assert.equal(approved.status, 'approved');

  // Cashier pays and batch-settles both fees
  const paidRes = await payPaymentRequest(
    1,
    { paidAt: '2026-12-25', bankRef: 'SWIFT-9988' },
    { id: 30 },
    deps
  );
  assert.equal(paidRes.request.status, 'paid');
  assert.equal(fees[0].paidAmount, 1000);
  assert.equal(fees[0].status, 'paid');
  assert.equal(fees[1].paidAmount, 500);
  assert.equal(fees[1].status, 'paid');
  assert.equal(paymentRecords.length, 2);
});

test('AR/AP netting: validates linkedSupplierId and computes cross-currency gain/loss', async () => {
  const sameCur = computeNettingGainLoss({
    arAmount: 500,
    arCurrency: 'USD',
    apAmount: 500,
    apCurrency: 'USD',
  });
  assert.equal(sameCur.realizedGainLoss, 0);

  const crossCur = computeNettingGainLoss({
    arAmount: 720,
    arCurrency: 'CNY',
    apAmount: 100,
    apCurrency: 'USD',
    exchangeRate: 7.19,
  });
  assert.equal(crossCur.apInArCurrency, 719);
  assert.equal(crossCur.realizedGainLoss, 1);

  const arFee = wrapRow({
    id: 1,
    orderId: 10,
    direction: 'receivable',
    currency: 'USD',
    amount: 800,
    paidAmount: 0,
    version: 0,
  });
  const apFee = wrapRow({
    id: 2,
    orderId: 11,
    direction: 'payable',
    currency: 'USD',
    amount: 800,
    paidAmount: 0,
    version: 0,
  });
  const payLogs = [];

  const baseDeps = {
    Customer: {
      findByPk: async (id) => (Number(id) === 5 ? { id: 5, linkedSupplierId: 99 } : null),
    },
    FinanceRecord: { findAll: async () => [arFee, apFee] },
    NettingSettlement: { create: async (data) => ({ id: 1, ...data }) },
    PaymentRecord: { create: async (data) => payLogs.push(data) },
    sequelize: null,
    assertPaymentDateEditable: async () => true,
  };

  // Mismatched supplier blocked
  await assert.rejects(
    () =>
      createAndApproveNetting(
        {
          customerId: 5,
          supplierId: 12,
          arItems: [{ financeRecordId: 1, amount: 800 }],
          apItems: [{ financeRecordId: 2, amount: 800 }],
          nettingDate: '2026-12-25',
        },
        { id: 1 },
        baseDeps
      ),
    /linkedSupplierId/
  );

  // Valid same-currency netting settles both sides
  const net = await createAndApproveNetting(
    {
      customerId: 5,
      supplierId: 99,
      arItems: [{ financeRecordId: 1, amount: 800 }],
      apItems: [{ financeRecordId: 2, amount: 800 }],
      nettingDate: '2026-12-25',
    },
    { id: 1 },
    baseDeps
  );
  assert.equal(net.status, 'approved');
  assert.equal(arFee.status, 'paid');
  assert.equal(apFee.status, 'paid');
  assert.equal(payLogs.length, 2);
});

test('Kingdee & Yonyou voucher export produces balanced debit/credit rows and valid Excel', async () => {
  const fees = [
    {
      id: 1,
      orderId: 1,
      orderNo: 'ORD-001',
      direction: 'receivable',
      category: 'ocean_freight',
      currency: 'USD',
      amount: 1000,
      localAmount: 7200,
      exchangeRate: 7.2,
      counterpartyName: 'ACME',
    },
    {
      id: 2,
      orderId: 1,
      orderNo: 'ORD-001',
      direction: 'payable',
      category: 'ocean_freight',
      currency: 'USD',
      amount: 800,
      localAmount: 5760,
      exchangeRate: 7.2,
      counterpartyName: 'COSCO',
    },
  ];

  const rows = buildVoucherRows({
    fees,
    mappings: [],
    erpType: 'kingdee_cloud',
    periodCode: '2026-12',
    ourTitle: { id: 1, titleName: '上海测试物流' },
  });
  assert.equal(rows.length, 4);
  const sumDebit = rows.reduce((acc, r) => acc + r.debit, 0);
  const sumCredit = rows.reduce((acc, r) => acc + r.credit, 0);
  assert.equal(sumDebit, sumCredit);
  assert.equal(sumDebit, 12960);

  const kdBuf = await buildVoucherExcelBuffer(rows, 'kingdee_cloud');
  const yyBuf = await buildVoucherExcelBuffer(rows, 'yonyou_tplus');
  assert.ok(Buffer.isBuffer(kdBuf) && kdBuf.length > 3000);
  assert.ok(Buffer.isBuffer(yyBuf) && yyBuf.length > 3000);
});
