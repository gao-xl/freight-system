'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-accounting-close-secret';

const dateUtils = require('../src/utils/dateUtils');
const { resolveTaxRate } = require('../src/services/taxRateService');
const periodGuard = require('../src/services/periodGuard');
const { assertFinanceMutable } = require('../src/domains/finance/settlementGuards');
const financeService = require('../src/domains/finance/financeService');
const changeOrderService = require('../src/domains/finance/changeOrderService');
const { AccountingPeriod, FiscalYear } = require('../src/models');

test('dateUtils: 月末日期与跨年推导不受 UTC 偏移影响', () => {
  assert.equal(dateUtils.monthEndDate('2026-08'), '2026-08-31');
  assert.equal(dateUtils.monthEndDate('2024-02'), '2024-02-29');
  assert.equal(dateUtils.monthEndDate('2026-02'), '2026-02-28');
  assert.equal(dateUtils.monthEndDate('2026-12'), '2026-12-31');
  assert.equal(dateUtils.nextMonthCode('2026-12'), '2027-01');
  assert.equal(dateUtils.prevMonthCode('2027-01'), '2026-12');
  assert.equal(dateUtils.isValidPeriodCode('2026-12'), true);
  assert.equal(dateUtils.isValidPeriodCode('2026-13'), false);
  assert.equal(dateUtils.isValidPeriodCode('2026-00'), false);
});

test('periodGuard.buildPeriodDefaults: 正确生成 startDate / endDate', () => {
  const def = periodGuard.buildPeriodDefaults('2026-08');
  assert.equal(def.year, 2026);
  assert.equal(def.month, 8);
  assert.equal(def.startDate, '2026-08-01');
  assert.equal(def.endDate, '2026-08-31');
});

test('taxRateService.resolveTaxRate: 国际海空运免税、国内运输9%、其他6%', () => {
  assert.deepEqual(resolveTaxRate('ocean_freight'), {
    rate: 0,
    exempt: true,
    scope: 'international',
    label: '免税',
  });
  assert.deepEqual(resolveTaxRate('transport_fee'), {
    rate: 9,
    exempt: false,
    scope: 'domestic',
    label: '9%',
  });
  assert.deepEqual(resolveTaxRate('customs_fee'), {
    rate: 6,
    exempt: false,
    scope: null,
    label: '6%',
  });
});

test('periodGuard.summarize: 优先 localAmount 折算本币、排除 waived、保留分币种快照并支持负额红字', () => {
  const s = periodGuard.summarize([
    {
      direction: 'receivable',
      currency: 'USD',
      amount: 1000,
      paidAmount: 500,
      localAmount: 7200,
      exchangeRate: 7.2,
      status: 'partial',
    },
    {
      direction: 'receivable',
      currency: 'USD',
      amount: -200,
      paidAmount: 0,
      localAmount: -1440,
      exchangeRate: 7.2,
      status: 'unpaid',
    },
    {
      direction: 'payable',
      currency: 'CNY',
      amount: 3000,
      paidAmount: 3000,
      localAmount: 3000,
      exchangeRate: 1,
      status: 'paid',
    },
    {
      direction: 'receivable',
      currency: 'USD',
      amount: 999,
      paidAmount: 0,
      localAmount: 7192.8,
      exchangeRate: 7.2,
      status: 'waived',
    },
  ]);
  assert.equal(s.receivable, 5760);
  assert.equal(s.received, 3600);
  assert.equal(s.payable, 3000);
  assert.equal(s.paid, 3000);
  assert.equal(s.balance, 2160);
  assert.equal(s.profit, 2760);
  assert.equal(s.byCurrency.length, 2);
  const usd = s.byCurrency.find((c) => c.currency === 'USD');
  assert.equal(usd.receivable, 800);
  assert.equal(usd.received, 500);
});

test('periodGuard.isPeriodFrozen: closed 与 locked 均冻结', () => {
  assert.equal(periodGuard.isPeriodFrozen({ status: 'open' }), false);
  assert.equal(periodGuard.isPeriodFrozen({ status: 'closed' }), true);
  assert.equal(periodGuard.isPeriodFrozen({ status: 'locked' }), true);
  assert.equal(periodGuard.isPeriodFrozen(null), false);
});

test('periodGuard.assertCanUnlockPeriod: 已封账年度或下月已锁账时拒绝解锁', async () => {
  const origFyFindOne = FiscalYear.findOne;
  const origApFindOne = AccountingPeriod.findOne;
  try {
    FiscalYear.findOne = async () => ({ year: 2026, status: 'locked' });
    AccountingPeriod.findOne = async () => null;
    await assert.rejects(periodGuard.assertCanUnlockPeriod('2026-12'), /反年结/);

    FiscalYear.findOne = async () => ({ year: 2026, status: 'open' });
    AccountingPeriod.findOne = async () => ({ periodCode: '2026-11', status: 'locked' });
    await assert.rejects(periodGuard.assertCanUnlockPeriod('2026-10'), /倒序解锁/);

    AccountingPeriod.findOne = async () => ({ periodCode: '2026-11', status: 'open' });
    await periodGuard.assertCanUnlockPeriod('2026-10');
  } finally {
    FiscalYear.findOne = origFyFindOne;
    AccountingPeriod.findOne = origApFindOne;
  }
});

test('settlementGuards.assertFinanceMutable: 拦截已核销/已开票/调整记录改删', () => {
  const paidRec = {
    id: 1,
    amount: 1000,
    paidAmount: 500,
    currency: 'USD',
    direction: 'receivable',
    status: 'partial',
    invoiceNo: null,
  };
  assert.throws(() => assertFinanceMutable(paidRec, 'delete'), { status: 409 });
  assert.throws(() => assertFinanceMutable(paidRec, 'update', { amount: 1500 }), { status: 409 });
  assert.throws(() => assertFinanceMutable(paidRec, 'update', { currency: 'CNY' }), {
    status: 409,
  });
  // 允许只改备注
  assert.equal(assertFinanceMutable(paidRec, 'update', { remark: '备注更新' }), true);

  const invoicedRec = {
    id: 2,
    amount: 1000,
    paidAmount: 0,
    currency: 'USD',
    direction: 'receivable',
    status: 'unpaid',
    invoiceNo: 'AR-001',
  };
  assert.throws(() => assertFinanceMutable(invoicedRec, 'delete'), { status: 409 });
  assert.throws(() => assertFinanceMutable(invoicedRec, 'update', { amount: 800 }), {
    status: 409,
  });

  const adjRec = {
    id: 3,
    amount: -200,
    paidAmount: 0,
    currency: 'USD',
    direction: 'receivable',
    status: 'unpaid',
    recordType: 'adjustment',
  };
  assert.throws(() => assertFinanceMutable(adjRec, 'delete'), { status: 409 });
  assert.throws(() => assertFinanceMutable(adjRec, 'update', { amount: -100 }), { status: 409 });
});

test('financeService.bucketAgAging: settled.count 为精确笔数、排除 waived、负额贷项进入 creditTotal', () => {
  const now = new Date();
  const daysAgo = (d) => new Date(now.getTime() - d * 86400000).toISOString();
  const out = financeService.bucketAgAging([
    {
      direction: 'receivable',
      amount: 1000,
      paidAmount: 0,
      localAmount: 1000,
      status: 'unpaid',
      dueDate: daysAgo(15),
      createdAt: daysAgo(20),
      order: { customer: { id: 1, code: 'C1', name: 'A' } },
    },
    {
      direction: 'receivable',
      amount: -200,
      paidAmount: 0,
      localAmount: -200,
      status: 'unpaid',
      dueDate: daysAgo(5),
      createdAt: daysAgo(5),
      order: { customer: { id: 1, code: 'C1', name: 'A' } },
    },
    {
      direction: 'receivable',
      amount: 500,
      paidAmount: 500,
      localAmount: 500,
      status: 'paid',
      dueDate: daysAgo(10),
      createdAt: daysAgo(20),
      order: { customer: { id: 1, code: 'C1', name: 'A' } },
    },
    {
      direction: 'receivable',
      amount: 800,
      paidAmount: 0,
      localAmount: 800,
      status: 'waived',
      dueDate: daysAgo(40),
      createdAt: daysAgo(50),
      order: { customer: { id: 1, code: 'C1', name: 'A' } },
    },
  ]);
  assert.equal(out.buckets.settled.count, 1);
  assert.equal(out.creditTotal, -200);
  assert.equal(out.agedTotal, 1000);
  assert.equal(out.totalBalance, 800);
});

test('changeOrderService: 差额计算与毛利转亏/跨年升级判定', () => {
  assert.deepEqual(
    changeOrderService.computeChangeItemDelta({ action: 'add', targetAmount: 300 }),
    {
      originalAmount: 0,
      targetAmount: 300,
      deltaAmount: 300,
    }
  );
  assert.deepEqual(
    changeOrderService.computeChangeItemDelta({
      action: 'increase',
      originalAmount: 500,
      targetAmount: 800,
    }),
    {
      originalAmount: 500,
      targetAmount: 800,
      deltaAmount: 300,
    }
  );
  assert.deepEqual(
    changeOrderService.computeChangeItemDelta({
      action: 'decrease',
      originalAmount: 500,
      targetAmount: 350,
    }),
    {
      originalAmount: 500,
      targetAmount: 350,
      deltaAmount: -150,
    }
  );
  assert.deepEqual(
    changeOrderService.computeChangeItemDelta({ action: 'void', originalAmount: 500 }),
    {
      originalAmount: 500,
      targetAmount: 0,
      deltaAmount: -500,
    }
  );
  assert.throws(
    () =>
      changeOrderService.computeChangeItemDelta({
        action: 'decrease',
        originalAmount: 500,
        targetAmount: 600,
      }),
    { status: 400 }
  );

  const esc1 = changeOrderService.evaluateEscalation({
    beforeProfitLocal: 200,
    afterProfitLocal: -50,
    lockedYears: [],
  });
  assert.equal(esc1.requiresManagerApproval, true);
  assert.match(esc1.escalationReason, /由盈转亏/);

  const esc2 = changeOrderService.evaluateEscalation({
    beforeProfitLocal: 500,
    afterProfitLocal: 300,
    lockedYears: [2025],
  });
  assert.equal(esc2.requiresManagerApproval, true);
  assert.match(esc2.escalationReason, /2025/);

  const esc3 = changeOrderService.evaluateEscalation({
    beforeProfitLocal: 500,
    afterProfitLocal: 300,
    lockedYears: [],
  });
  assert.equal(esc3.requiresManagerApproval, false);
});

test('releasePolicy: 支持正负红字调减后净额归零自动放单', () => {
  const { assessReceivables, toCents } = require('../src/domains/order/releasePolicy');
  assert.equal(toCents('-200.50'), -20050);
  assert.equal(toCents('800.00'), 80000);

  // 原应收 1000（已收 800，partial）+ 更改单调减 -200（adjustment，unpaid）→ 净额 0
  const r1 = assessReceivables([
    {
      direction: 'receivable',
      currency: 'USD',
      amount: '1000.00',
      paidAmount: '800.00',
      status: 'partial',
      recordType: 'normal',
    },
    {
      direction: 'receivable',
      currency: 'USD',
      amount: '-200.00',
      paidAmount: '0.00',
      status: 'unpaid',
      recordType: 'adjustment',
    },
  ]);
  // 原应收未核销至 paid 仍需核销闭环
  assert.equal(r1.autoApproved, false);

  // 原应收已收 1000（paid）+ 更改单调减 -200（adjustment，unpaid 待抵扣/退款）→ 净额 <= 0 可自动放单
  const r2 = assessReceivables([
    {
      direction: 'receivable',
      currency: 'USD',
      amount: '1000.00',
      paidAmount: '1000.00',
      status: 'paid',
      recordType: 'normal',
    },
    {
      direction: 'receivable',
      currency: 'USD',
      amount: '-200.00',
      paidAmount: '0.00',
      status: 'unpaid',
      recordType: 'adjustment',
    },
  ]);
  assert.equal(r2.autoApproved, true);
  assert.equal(r2.receivableBalance, 0);

  // 负额非调整单（异常数据）仍阻断自动放单
  const r3 = assessReceivables([
    {
      direction: 'receivable',
      currency: 'USD',
      amount: '-100.00',
      paidAmount: '0.00',
      status: 'unpaid',
      recordType: 'normal',
    },
  ]);
  assert.equal(r3.autoApproved, false);
});

test('receiptService: 拦截拉负水单净额 & 支持非水单统一反核销回退发票/流水/汇兑', async () => {
  const { createReceiptService } = require('../src/domains/finance/receiptService');

  const receipt = {
    id: 1,
    totalAmount: '1000.00',
    allocatedAmount: '0.00',
    currency: 'USD',
    receivedDate: '2026-12-10',
    customerId: 7,
    async update(p) {
      Object.assign(this, p);
    },
    toJSON() {
      return { ...this };
    },
  };
  const negFee = {
    id: 201,
    orderId: 10,
    direction: 'receivable',
    currency: 'USD',
    amount: '-200.00',
    paidAmount: '0.00',
    status: 'unpaid',
    async update(p) {
      Object.assign(this, p);
    },
    toJSON() {
      return { ...this };
    },
  };

  const svcNeg = createReceiptService({
    PaymentReceipt: { findByPk: async () => receipt },
    FinanceRecord: { findAll: async () => [negFee] },
    Order: { findByPk: async () => ({ id: 10, customerId: 7 }) },
    PaymentRecord: { create: async (d) => ({ id: 1, ...d, toJSON: () => d }) },
    scopedWhere: async (_r, w) => w,
    scopedFindOne: async (_r, M, w) => M.findByPk(w.id),
    assertBodyEditable: async () => {},
    withOrdersLock: async (ids, fn) =>
      fn(
        { LOCK: { UPDATE: 'UPDATE' } },
        ids.map((id) => ({ id, customerId: 7 }))
      ),
    auditService: { record: async () => {} },
    emit: () => {},
  });
  await assert.rejects(
    svcNeg.allocateReceipt({ user: { id: 1 } }, 1, {
      allocations: [{ financeRecordId: 201, amount: -200 }],
    }),
    (e) => e.status === 400 && /不能为负数/.test(e.message)
  );

  // 非水单反核销回退费用 + 回退 paid 发票为 issued + 作废 PaymentRecord + 回退汇兑损益
  const posFee = {
    id: 301,
    orderId: 20,
    direction: 'receivable',
    currency: 'USD',
    amount: '500.00',
    paidAmount: '500.00',
    status: 'paid',
    invoiceNo: 'AR-999',
    realizedGainLoss: 25.0,
    async update(p) {
      Object.assign(this, p);
    },
    toJSON() {
      return { ...this };
    },
  };
  const inv = {
    invoiceNo: 'AR-999',
    status: 'paid',
    async update(p) {
      Object.assign(this, p);
    },
  };
  const payRec = {
    id: 88,
    paidAt: '2026-12-10',
    appliedCount: 1,
    appliedAmount: '500.00',
    status: 'active',
    async update(p) {
      Object.assign(this, p);
    },
    toJSON() {
      return { ...this };
    },
  };
  const alloc = {
    id: 77,
    receiptId: null,
    paymentRecordId: 88,
    orderId: 20,
    financeRecordId: 301,
    currency: 'USD',
    allocatedAmount: '500.00',
    realizedGainLoss: 25.0,
    status: 'active',
    async update(p) {
      Object.assign(this, p);
      if (p.status === 'reversed') alloc.status = 'reversed';
    },
    toJSON() {
      return { ...this };
    },
  };

  const svcRev = createReceiptService({
    PaymentReceipt: { findByPk: async () => null },
    FinanceRecord: { findByPk: async () => posFee },
    PaymentRecord: { findByPk: async () => payRec },
    PaymentAllocation: {
      findByPk: async () => alloc,
      count: async () => (alloc.status === 'active' ? 1 : 0),
    },
    Invoice: { findOne: async () => inv },
    scopedFindOne: async (_r, M, w) => M.findByPk(w.id),
    assertBodyEditable: async () => {},
    withOrdersLock: async (ids, fn) =>
      fn(
        { LOCK: { UPDATE: 'UPDATE' } },
        ids.map((id) => ({ id, releaseStatus: 'none' }))
      ),
    auditService: { record: async () => {} },
    emit: () => {},
  });
  await svcRev.reverseStandaloneAllocation({ user: { id: 1 } }, 77, { reason: '录错核销' });
  assert.equal(posFee.status, 'unpaid');
  assert.equal(posFee.paidAmount, 0);
  assert.equal(posFee.realizedGainLoss, 0);
  assert.equal(inv.status, 'issued');
  assert.equal(payRec.status, 'reversed');
  assert.equal(alloc.status, 'reversed');
});
