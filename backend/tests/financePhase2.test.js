'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-finance-p2-secret';

const { FinanceRecord } = require('../src/models');
const rateLookup = require('../src/services/rateLookupService');
const { withOrdersLock } = require('../src/core/orderLock');
const {
  assertFeeUnlockedForUser,
  assertFeeStatusTransitionAllowed,
  assertOrderNotReleaseLocked,
} = require('../src/domains/finance/financeGuards');
const { createReceiptService } = require('../src/domains/finance/receiptService');

test('FinanceRecord.computeAmountFromUnitPricing: 单价 × 数量自动计算金额', () => {
  const inst = {
    unitPrice: 1850.5,
    quantity: 3,
    amount: 0,
    changed: () => true,
  };
  FinanceRecord.computeAmountFromUnitPricing(inst);
  assert.equal(inst.amount, 5551.5);
});

test('FinanceRecord.resolveLocalAmount: 缺少汇率直接抛 HTTP 400（禁止静默 7.2 兜底）', async () => {
  const origGetRate = rateLookup.getRate;
  rateLookup.getRate = async () => null;
  try {
    await assert.rejects(
      FinanceRecord.resolveLocalAmount({
        orderId: null,
        amount: 1000,
        currency: 'USD',
        exchangeRate: null,
        exchangeRateMode: 'invoice',
      }),
      (err) => err && err.status === 400 && /缺少 USD → CNY 有效汇率/.test(err.message)
    );
  } finally {
    rateLookup.getRate = origGetRate;
  }
});

test('锁费防护：locked 费用禁止普通操作员修改，允许解锁权限角色', async () => {
  const lockedFee = { id: 1, feeStatus: 'locked' };
  await assert.rejects(
    assertFeeUnlockedForUser({ user: { id: 10, role: 'operator' } }, lockedFee, {
      hasPermission: async () => false,
    }),
    { status: 403 }
  );
  await assertFeeUnlockedForUser({ user: { id: 11, role: 'finance' } }, lockedFee, {
    hasPermission: async () => true,
  });
  await assert.rejects(
    assertFeeStatusTransitionAllowed(
      { user: { id: 10, role: 'operator' } },
      { feeStatus: 'locked' },
      { hasPermission: async () => false }
    ),
    { status: 403 }
  );
});

test('放单锁定防护：approved/delivered 订单禁止新增、上调或删除/红冲应收，须先撤销', () => {
  const approvedOrder = { id: 1, releaseStatus: 'approved' };
  assert.throws(
    () => assertOrderNotReleaseLocked(approvedOrder, 'create', null, { direction: 'receivable' }),
    { status: 409 }
  );
  assert.throws(
    () => assertOrderNotReleaseLocked(approvedOrder, 'delete', { direction: 'receivable' }),
    { status: 409 }
  );
  assert.throws(
    () => assertOrderNotReleaseLocked(approvedOrder, 'reverse', { direction: 'receivable' }),
    { status: 409 }
  );
  assert.throws(
    () =>
      assertOrderNotReleaseLocked(
        approvedOrder,
        'update',
        {
          id: 2,
          direction: 'receivable',
          amount: 1000,
          paidAmount: 1000,
          currency: 'USD',
          status: 'paid',
        },
        { amount: 1200 }
      ),
    { status: 409 }
  );
  // 应付费用或已批准后调低/补充备注不受应收锁定阻断
  assertOrderNotReleaseLocked(approvedOrder, 'create', null, { direction: 'payable' });
});

test('core/orderLock.withOrdersLock: 多单并发强制按 orderId 升序加排他锁', async () => {
  const acquired = [];
  await withOrdersLock(
    [30, 10, 20, 10],
    async (_t, orders) => {
      assert.deepEqual(
        orders.map((o) => o.id),
        [10, 20, 30]
      );
    },
    {
      withTransaction: (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } }),
      Order: {
        async findByPk(id, opts) {
          assert.equal(opts.lock, 'UPDATE');
          acquired.push(id);
          return { id };
        },
      },
    }
  );
  assert.deepEqual(acquired, [10, 20, 30]);
});

test('receiptService.allocateReceipt: 跨多票订单拆分核销、超额/异币种/锁账拦截', async () => {
  const makeFixture = ({ periodLocked = false, receiptAllocated = 0 } = {}) => {
    const receipt = {
      id: 1,
      receiptNo: 'RCPT-001',
      customerId: 7,
      currency: 'USD',
      totalAmount: '1000.00',
      allocatedAmount: String(receiptAllocated),
      receivedDate: '2026-08-15',
      async update(patch) {
        Object.assign(this, patch);
      },
      toJSON() {
        const { update, toJSON, ...rest } = this;
        return rest;
      },
    };
    const fees = [
      {
        id: 101,
        orderId: 20,
        direction: 'receivable',
        currency: 'USD',
        amount: '600.00',
        paidAmount: '0.00',
        status: 'unpaid',
        async update(patch) {
          Object.assign(this, patch);
        },
        toJSON() {
          const { update, toJSON, ...rest } = this;
          return rest;
        },
      },
      {
        id: 102,
        orderId: 10,
        direction: 'receivable',
        currency: 'USD',
        amount: '500.00',
        paidAmount: '100.00',
        status: 'partial',
        async update(patch) {
          Object.assign(this, patch);
        },
        toJSON() {
          const { update, toJSON, ...rest } = this;
          return rest;
        },
      },
      {
        id: 103,
        orderId: 10,
        direction: 'receivable',
        currency: 'CNY',
        amount: '3000.00',
        paidAmount: '0.00',
        status: 'unpaid',
        async update(patch) {
          Object.assign(this, patch);
        },
        toJSON() {
          const { update, toJSON, ...rest } = this;
          return rest;
        },
      },
    ];
    const lockOrderTrace = [];
    const createdPayments = [];
    const svc = createReceiptService({
      PaymentReceipt: {
        async findByPk(id) {
          return id === 1 ? receipt : null;
        },
      },
      FinanceRecord: {
        async findAll(opts) {
          const inIds = opts?.where?.id?.[require('sequelize').Op.in] || [];
          return fees.filter((f) => inIds.includes(f.id));
        },
      },
      Order: {
        async findByPk(id) {
          return { id, customerId: 7 };
        },
      },
      Invoice: null,
      PaymentRecord: {
        async create(data) {
          const row = { id: 500, ...data, toJSON: () => row };
          createdPayments.push(row);
          return row;
        },
      },
      scopedWhere: async (_r, w) => w,
      scopedFindOne: async (_r, Model, where) => Model.findByPk(where.id),
      assertBodyEditable: async () => {
        if (periodLocked) throw Object.assign(new Error('账期已锁'), { status: 400 });
      },
      assertRecordsEditable: async () => {},
      withOrdersLock: async (orderIds, fn) => {
        lockOrderTrace.push(...orderIds);
        return fn(
          { LOCK: { UPDATE: 'UPDATE' } },
          orderIds.map((id) => ({ id, customerId: 7 }))
        );
      },
      auditService: { async record() {} },
      emit: () => {},
    });
    return { svc, receipt, fees, lockOrderTrace, createdPayments };
  };

  // 1. 正常跨单拆分核销：600 + 300 = 900 <= 1000，剩余 100
  const f1 = makeFixture();
  const res = await f1.svc.allocateReceipt({ user: { id: 1 } }, 1, {
    allocations: [
      { financeRecordId: 101, amount: 600 },
      { financeRecordId: 102, amount: 300 },
    ],
  });
  assert.deepEqual(f1.lockOrderTrace, [10, 20], '跨单核销必须按 orderId 升序加锁');
  assert.equal(f1.fees[0].status, 'paid');
  assert.equal(f1.fees[0].paidAmount, 600);
  assert.equal(f1.fees[1].status, 'partial');
  assert.equal(f1.fees[1].paidAmount, 400);
  assert.equal(f1.receipt.allocatedAmount, 900);
  assert.equal(res.remainingUnallocated, 100);
  assert.equal(f1.createdPayments[0].receiptId, 1);

  // 2. 超水单余额禁止
  await assert.rejects(
    f1.svc.allocateReceipt({ user: { id: 1 } }, 1, {
      allocations: [{ financeRecordId: 102, amount: 150 }],
    }),
    { status: 400 }
  );

  // 3. 超单笔应收余额禁止
  const f2 = makeFixture();
  await assert.rejects(
    f2.svc.allocateReceipt({ user: { id: 1 } }, 1, {
      allocations: [{ financeRecordId: 102, amount: 450 }],
    }),
    { status: 400 }
  );

  // 4. 跨币种禁止
  await assert.rejects(
    f2.svc.allocateReceipt({ user: { id: 1 } }, 1, {
      allocations: [{ financeRecordId: 103, amount: 100 }],
    }),
    { status: 400 }
  );

  // 5. 账期锁账拦截
  const f3 = makeFixture({ periodLocked: true });
  await assert.rejects(
    f3.svc.allocateReceipt({ user: { id: 1 } }, 1, {
      allocations: [{ financeRecordId: 101, amount: 100 }],
    }),
    { status: 400 }
  );
});
