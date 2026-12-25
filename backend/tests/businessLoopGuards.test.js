'use strict';

// 跨实体业务闭环守卫回归测试（纯函数，无需数据库）
// 覆盖：订单终态冻结 / 订单删除与取消守卫 / 核销币种校验 / 手工开票入参 / 客商删除守卫
const { test } = require('node:test');
const assert = require('node:assert/strict');

const integrity = require('../src/domains/order/orderIntegrity');
const guards = require('../src/domains/finance/settlementGuards');
const { assertPartiesRemovable } = require('../src/domains/crm/partyGuard');

const plain = (values) => ({
  ...values,
  get() {
    return { ...values };
  },
});

test('终态冻结：已放单/已交付/已完结/已取消的订单命中冻结，进行中订单不命中', () => {
  assert.equal(integrity.isOrderFrozen({ status: 'in_progress', releaseStatus: 'none' }), false);
  assert.equal(integrity.isOrderFrozen({ status: 'draft', releaseStatus: 'pending' }), false);
  assert.match(
    integrity.freezeReason({ status: 'draft', releaseStatus: 'approved' }),
    /已批准放单/
  );
  assert.match(integrity.freezeReason({ status: 'draft', releaseStatus: 'delivered' }), /已交付/);
  assert.match(integrity.freezeReason({ status: 'completed', releaseStatus: 'none' }), /已完结/);
  assert.match(integrity.freezeReason({ status: 'cancelled', releaseStatus: 'none' }), /已取消/);
  assert.throws(
    () =>
      integrity.assertOrderNotFrozen({ status: 'completed', releaseStatus: 'none' }, '删除提单'),
    (e) => e.status === 409 && /禁止删除提单/.test(e.message)
  );
});

test('订单改写：终态订单仅允许修改备注；原值回传不视为修改', () => {
  const order = plain({
    status: 'completed',
    releaseStatus: 'none',
    remark: '备注',
    mblNo: 'MBLU123',
    cargoWeight: '12.00',
    etd: '2026-01-02',
    siCutoff: new Date('2026-01-02T00:00:00.000Z'),
  });
  // 整表回传但未变化 → 放行
  integrity.assertOrderPatchAllowed(order, {
    remark: '备注',
    mblNo: 'MBLU123',
    cargoWeight: 12,
    etd: '2026-01-02',
    siCutoff: '2026-01-02T00:00:00.000Z',
    version: 3,
  });
  // 仅改备注 → 放行
  integrity.assertOrderPatchAllowed(order, { remark: '新备注' });
  // 改 MBL → 拒绝并指出字段
  assert.throws(
    () => integrity.assertOrderPatchAllowed(order, { mblNo: 'TAMPERED' }),
    (e) => e.status === 409 && /mblNo/.test(e.message)
  );
  // 已放单订单改毛重 → 拒绝
  assert.throws(
    () =>
      integrity.assertOrderPatchAllowed(
        plain({ status: 'in_progress', releaseStatus: 'approved', cargoWeight: 1 }),
        { cargoWeight: 99 }
      ),
    (e) => e.status === 409
  );
  // 进行中订单可自由修改
  integrity.assertOrderPatchAllowed(
    plain({ status: 'in_progress', releaseStatus: 'none', mblNo: 'A' }),
    { mblNo: 'B' }
  );
});

test('订单删除：终态订单或已关联费用/发票/核销明细的订单不可删除，干净订单可删除', () => {
  const clean = plain({ id: 1, orderNo: 'SO-CLEAN', status: 'draft', releaseStatus: 'none' });
  integrity.assertOrdersRemovable(clean, {});
  // 已取消但无任何下游引用 → 允许清理
  integrity.assertOrdersRemovable(
    plain({ id: 2, orderNo: 'SO-CANCEL', status: 'cancelled', releaseStatus: 'none' }),
    { 2: {} }
  );

  assert.throws(
    () =>
      integrity.assertOrdersRemovable(
        plain({ id: 3, orderNo: 'SO-BILL', status: 'draft', releaseStatus: 'none' }),
        { 3: { finance: 2, allocation: 1 } }
      ),
    (e) =>
      e.status === 409 &&
      /SO-BILL/.test(e.message) &&
      /费用记录 2 条/.test(e.message) &&
      /核销明细 1 条/.test(e.message)
  );
  assert.throws(
    () =>
      integrity.assertOrdersRemovable(
        [clean, plain({ id: 4, orderNo: 'SO-REL', status: 'draft', releaseStatus: 'approved' })],
        {}
      ),
    (e) => e.status === 409 && /SO-REL/.test(e.message) && !/SO-CLEAN/.test(e.message)
  );
  assert.throws(
    () =>
      integrity.assertOrdersRemovable(
        plain({ id: 5, orderNo: 'SO-DONE', status: 'completed', releaseStatus: 'none' }),
        {}
      ),
    (e) => e.status === 409 && /已完结/.test(e.message)
  );
});

test('订单取消：已放单、已有实收/实付、已开票的订单禁止直接取消', () => {
  integrity.assertOrderCancellable(plain({ status: 'in_progress', releaseStatus: 'none' }), {
    paidCount: 0,
    invoicedCount: 0,
  });
  assert.throws(
    () =>
      integrity.assertOrderCancellable(
        plain({ status: 'in_progress', releaseStatus: 'pending' }),
        {}
      ),
    (e) => e.status === 409
  );
  assert.throws(
    () =>
      integrity.assertOrderCancellable(
        plain({ status: 'in_progress', releaseStatus: 'delivered' }),
        {}
      ),
    (e) => e.status === 409
  );
  assert.throws(
    () =>
      integrity.assertOrderCancellable(plain({ status: 'in_progress', releaseStatus: 'none' }), {
        paidCount: 1,
      }),
    (e) => /实收\/实付/.test(e.message)
  );
  assert.throws(
    () =>
      integrity.assertOrderCancellable(plain({ status: 'in_progress', releaseStatus: 'none' }), {
        invoicedCount: 2,
      }),
    (e) => /发票/.test(e.message)
  );
  assert.throws(
    () =>
      integrity.assertOrderCancellable(plain({ status: 'in_progress', releaseStatus: 'none' }), {
        commissionCount: 1,
      }),
    (e) => e.status === 409 && /佣金/.test(e.message)
  );
});

test('核销币种：1000 CNY 不能核销 1000 USD 应收；同币种放行；未传币种时沿用费用币种', () => {
  const usd = [{ id: 1, currency: 'USD' }];
  assert.throws(
    () => guards.resolveSettlementCurrency({ currency: 'CNY', fees: usd }),
    (e) =>
      e.status === 400 &&
      /币种不一致/.test(e.message) &&
      /CNY/.test(e.message) &&
      /USD/.test(e.message)
  );
  assert.equal(guards.resolveSettlementCurrency({ currency: 'usd', fees: usd }), 'USD');
  assert.equal(guards.resolveSettlementCurrency({ currency: undefined, fees: usd }), 'USD');
  assert.throws(
    () =>
      guards.resolveSettlementCurrency({
        currency: 'USD',
        fees: [
          { id: 1, currency: 'USD' },
          { id: 2, currency: 'CNY' },
        ],
      }),
    (e) => /#2/.test(e.message)
  );
  assert.throws(
    () =>
      guards.resolveSettlementCurrency({
        fees: [
          { id: 1, currency: 'USD' },
          { id: 2, currency: 'CNY' },
        ],
      }),
    (e) => /多种币种/.test(e.message)
  );
  assert.throws(
    () => guards.resolveSettlementCurrency({ currency: 'US', fees: usd }),
    (e) => /3 位/.test(e.message)
  );
});

test('核销归属：收款不能核销其他客户订单的应收；付款不能核销其他供应商的应付', () => {
  const fees = [{ id: 7, orderId: 10, direction: 'receivable' }];
  const orders = [{ id: 10, orderNo: 'SO10', customerId: 1 }];
  guards.assertFeesBelongToParty({ direction: 'received', customerId: 1, fees, orders });
  assert.throws(
    () => guards.assertFeesBelongToParty({ direction: 'received', customerId: 2, fees, orders }),
    (e) => e.status === 400
  );
  const ap = [{ id: 8, orderId: 10, direction: 'payable', counterpartyId: 5 }];
  guards.assertFeesBelongToParty({ direction: 'paid', supplierId: 5, fees: ap, orders });
  assert.throws(
    () => guards.assertFeesBelongToParty({ direction: 'paid', supplierId: 6, fees: ap, orders }),
    (e) => e.status === 400
  );
});

test('手工开票：金额必须大于 0，税率必须在 0–100，开票对象必须与类型匹配', () => {
  assert.throws(
    () => guards.validateManualInvoiceInput({ invoiceType: 'receivable', amount: 0, taxRate: 0 }),
    /大于 0/
  );
  assert.throws(
    () =>
      guards.validateManualInvoiceInput({ invoiceType: 'receivable', amount: -100, taxRate: 0 }),
    /大于 0/
  );
  assert.throws(
    () =>
      guards.validateManualInvoiceInput({ invoiceType: 'receivable', amount: 100, taxRate: -1 }),
    /0–100/
  );
  assert.throws(
    () =>
      guards.validateManualInvoiceInput({ invoiceType: 'receivable', amount: 100, taxRate: 101 }),
    /0–100/
  );
  assert.throws(
    () => guards.validateManualInvoiceInput({ invoiceType: 'other', amount: 100, taxRate: 0 }),
    /类型/
  );
  const ok = guards.validateManualInvoiceInput({
    invoiceType: 'receivable',
    amount: 100,
    taxRate: 13,
    currency: 'cny',
  });
  assert.deepEqual(ok, {
    amount: 100,
    taxRate: 13,
    currency: 'CNY',
    taxAmount: 13,
    totalAmount: 113,
  });
  assert.throws(
    () =>
      guards.assertInvoiceCounterparty({
        invoiceType: 'receivable',
        customerId: null,
        supplierId: 3,
      }),
    /客户/
  );
  assert.throws(
    () =>
      guards.assertInvoiceCounterparty({ invoiceType: 'payable', customerId: 3, supplierId: null }),
    /供应商/
  );
});

test('客商删除：名下有订单/未结清应收的客户、有订舱/未结清应付的供应商不可删除', () => {
  assertPartiesRemovable('customer', [{ id: 1, name: '甲公司' }], { 1: {} });
  assert.throws(
    () =>
      assertPartiesRemovable('customer', [{ id: 1, name: '甲公司' }], {
        1: { orders: 2, openReceivables: 1 },
      }),
    (e) =>
      e.status === 409 &&
      /甲公司/.test(e.message) &&
      /2 张订单/.test(e.message) &&
      /未结清应收/.test(e.message)
  );
  assert.throws(
    () =>
      assertPartiesRemovable('supplier', [{ id: 2, name: '乙车队' }], {
        2: { bookings: 1, openPayables: 3 },
      }),
    (e) => e.status === 409 && /乙车队/.test(e.message) && /未结清应付/.test(e.message)
  );
  // 已结清（仅计数为 0）→ 放行
  assertPartiesRemovable('supplier', [{ id: 3, name: '丙' }], {
    3: { bookings: 0, openPayables: 0 },
  });
});

test('费用通用编辑：实收金额/核销状态/发票号/冲销标记/归属不能直接写入，原值回传与豁免切换放行', () => {
  const rec = plain({
    id: 5,
    status: 'unpaid',
    paidAmount: 0,
    invoiceNo: null,
    groupId: 1,
    ownerId: 2,
    amount: 100,
  });
  // 整表原值回传 + 改说明 → 放行
  guards.assertFinanceRecordPatchAllowed(rec, {
    description: '改说明',
    status: 'unpaid',
    paidAmount: 0,
    groupId: 1,
    ownerId: 2,
  });
  // 未核销 ↔ 豁免 → 放行
  guards.assertFinanceRecordPatchAllowed(rec, { status: 'waived' });
  guards.assertFinanceRecordPatchAllowed(plain({ status: 'waived', paidAmount: 0 }), {
    status: 'unpaid',
  });

  const blocked = (body) =>
    assert.throws(
      () => guards.assertFinanceRecordPatchAllowed(rec, body),
      (e) => e.status === 400
    );
  blocked({ paidAmount: 100 });
  blocked({ status: 'paid' });
  blocked({ invoiceNo: 'AR-1' });
  blocked({ reverseRef: 9 });
  blocked({ reversedAt: new Date() });
  blocked({ ownerId: 3 });
  blocked({ groupId: 7 });
  // 已结清记录不能被改回未结清
  assert.throws(
    () =>
      guards.assertFinanceRecordPatchAllowed(plain({ status: 'paid', paidAmount: 100 }), {
        status: 'unpaid',
      }),
    (e) => e.status === 400
  );

  // 新建：带实收金额 / 已结清 / 发票号 / 冲销标记 均被拒绝；正常新建放行
  assert.throws(
    () => guards.assertFinanceRecordPatchAllowed(null, { paidAmount: 10 }),
    (e) => e.status === 400
  );
  assert.throws(
    () => guards.assertFinanceRecordPatchAllowed(null, { status: 'paid' }),
    (e) => e.status === 400
  );
  assert.throws(
    () => guards.assertFinanceRecordPatchAllowed(null, { invoiceNo: 'AR-2' }),
    (e) => e.status === 400
  );
  // 新建：归属人必须等于登录用户本人（attachOwnership 注入值）；冒用他人归属被拒绝
  assert.throws(
    () => guards.assertFinanceRecordPatchAllowed(null, { ownerId: 99 }, { createOwnerId: 1 }),
    (e) => e.status === 400
  );
  guards.assertFinanceRecordPatchAllowed(
    null,
    { ownerId: 1, groupId: 3, direction: 'receivable', amount: 100 },
    { createOwnerId: 1 }
  );
  // 未提供登录人上下文的纯调用：新建不校验归属人
  guards.assertFinanceRecordPatchAllowed(null, { ownerId: 99 });
  guards.assertFinanceRecordPatchAllowed(null, {
    direction: 'receivable',
    amount: 100,
    status: 'unpaid',
  });
  guards.assertFinanceRecordPatchAllowed(null, { direction: 'payable', amount: 100 });
});
