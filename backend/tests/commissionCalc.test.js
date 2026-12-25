'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildCommissions,
  isRuleEffective,
  round2,
} = require('../src/domains/commission/commissionCalc');

const order = { id: 1, createdAt: '2026-06-15', salesId: 7, status: 'booked' };
const fees = [
  {
    direction: 'receivable',
    category: 'ocean_freight',
    currency: 'USD',
    amount: 1000,
    counterpartyId: 3,
  },
  {
    direction: 'receivable',
    category: 'local_charge',
    currency: 'CNY',
    amount: 800,
    counterpartyId: 3,
  },
  {
    direction: 'payable',
    category: 'ocean_freight',
    currency: 'USD',
    amount: 500,
    counterpartyId: 9,
  },
  { direction: 'payable', category: 'truck_fee', currency: 'USD', amount: 100, counterpartyId: 9 },
];

test('返佣：按付给指定供应商的成本计算，可按费用类别过滤', () => {
  const rules = [
    { id: 1, direction: 'rebate', supplierId: 9, calcType: 'percent', rate: 5, status: 'active' },
  ];
  const out = buildCommissions({ order, fees, rules });
  assert.equal(out.length, 1);
  assert.equal(out[0].counterpartyId, 9);
  assert.equal(out[0].baseAmount, 600);
  assert.equal(out[0].amount, 30);
  assert.equal(out[0].currency, 'USD');
  assert.equal(out[0].dedupeKey, '1:1:9:USD');

  const filtered = buildCommissions({
    order,
    fees,
    rules: [
      {
        id: 2,
        direction: 'rebate',
        supplierId: 9,
        baseCategory: 'ocean_freight',
        calcType: 'percent',
        rate: 5,
        status: 'active',
      },
    ],
  });
  assert.equal(filtered[0].baseAmount, 500);
  assert.equal(filtered[0].amount, 25);
});

test('返佣规则不指定供应商时，按订单上每个有应付的供应商分别生成', () => {
  const mixed = fees.concat([
    {
      direction: 'payable',
      category: 'warehouse_fee',
      currency: 'USD',
      amount: 200,
      counterpartyId: 12,
    },
  ]);
  const out = buildCommissions({
    order,
    fees: mixed,
    rules: [{ id: 3, direction: 'rebate', calcType: 'percent', rate: 10, status: 'active' }],
  });
  assert.deepEqual(
    out.map((o) => [o.counterpartyId, o.amount]).sort((a, b) => a[0] - b[0]),
    [
      [9, 60],
      [12, 20],
    ]
  );
});

test('应付佣金与销售提成：按应收/应付/毛利分币种计算，固定金额每单一条', () => {
  const out = buildCommissions({
    order,
    fees,
    rules: [
      {
        id: 4,
        direction: 'payable',
        supplierId: 20,
        baseType: 'revenue',
        calcType: 'percent',
        rate: 2,
        status: 'active',
      },
      {
        id: 5,
        direction: 'bonus',
        baseType: 'profit',
        calcType: 'percent',
        rate: 10,
        status: 'active',
      },
    ],
  });
  const payable = out.filter((o) => o.direction === 'payable');
  assert.deepEqual(payable.map((o) => [o.currency, o.amount]).sort(), [
    ['CNY', 16],
    ['USD', 20],
  ]);
  assert.ok(payable.every((o) => o.counterpartyId === 20));
  const bonus = out.filter((o) => o.direction === 'bonus');
  // USD 毛利 1000-600=400；CNY 没有应付，毛利 800
  assert.deepEqual(bonus.map((o) => [o.currency, o.baseAmount, o.amount]).sort(), [
    ['CNY', 800, 80],
    ['USD', 400, 40],
  ]);
  assert.ok(bonus.every((o) => o.salesUserId === 7 && o.counterpartyId === null));

  const fixed = buildCommissions({
    order,
    fees,
    rules: [
      {
        id: 6,
        direction: 'payable',
        supplierId: 20,
        calcType: 'fixed',
        fixedAmount: 50,
        currency: 'CNY',
        status: 'active',
      },
    ],
  });
  assert.equal(fixed.length, 1);
  assert.equal(fixed[0].amount, 50);
  assert.equal(fixed[0].currency, 'CNY');
});

test('规则优先级、有效期、停用与去重', () => {
  const rules = [
    { id: 7, direction: 'bonus', calcType: 'percent', rate: 1, status: 'active', priority: 1 },
    { id: 8, direction: 'bonus', calcType: 'percent', rate: 3, status: 'active', priority: 5 },
  ];
  const out = buildCommissions({ order, fees, rules });
  assert.ok(
    out.every((o) => o.ruleId === 8),
    '同方向应只采用优先级最高的规则'
  );
  assert.equal(
    buildCommissions({ order, fees, rules, existingKeys: out.map((o) => o.dedupeKey) }).length,
    0,
    '已生成的不再重复'
  );

  assert.equal(isRuleEffective({ status: 'inactive', direction: 'bonus' }, order), false);
  assert.equal(
    isRuleEffective({ status: 'active', direction: 'bonus', effectiveFrom: '2026-07-01' }, order),
    false
  );
  assert.equal(
    isRuleEffective({ status: 'active', direction: 'bonus', effectiveTo: '2026-06-30' }, order),
    true
  );
  assert.equal(
    buildCommissions({ order: { ...order, status: 'cancelled' }, fees, rules }).length,
    0,
    '已取消订单不生成'
  );
  assert.equal(
    buildCommissions({
      order,
      fees,
      rules: [{ id: 9, direction: 'payable', calcType: 'percent', rate: 2, status: 'active' }],
    }).length,
    0,
    '应付佣金缺少受佣方不生成'
  );
  assert.equal(round2(1.5), 1.5);
});

test('有效期本地 Date 边界：起止当天全天均应生效，次日失效', () => {
  const fromRule = { status: 'active', direction: 'bonus', effectiveFrom: '2026-06-15' };
  const toRule = { status: 'active', direction: 'bonus', effectiveTo: '2026-06-30' };
  // 本地 2026-06-15 00:30（东八区对应 UTC 2026-06-14T16:30）
  assert.equal(
    isRuleEffective(fromRule, { ...order, createdAt: new Date(2026, 5, 15, 0, 30, 0) }),
    true
  );
  // 本地 2026-06-14 23:59
  assert.equal(
    isRuleEffective(fromRule, { ...order, createdAt: new Date(2026, 5, 14, 23, 59, 0) }),
    false
  );
  // 本地 2026-06-30 15:00（东八区对应 UTC 2026-06-30T07:00，旧代码误判过期）
  assert.equal(
    isRuleEffective(toRule, { ...order, createdAt: new Date(2026, 5, 30, 15, 0, 0) }),
    true
  );
  // 本地 2026-07-01 00:01
  assert.equal(
    isRuleEffective(toRule, { ...order, createdAt: new Date(2026, 6, 1, 0, 1, 0) }),
    false
  );
});

test('销售提成规则按 salesUserId 精准匹配业务员，不串给其他业务员', () => {
  const rules = [
    {
      id: 10,
      direction: 'bonus',
      salesUserId: 99,
      baseType: 'revenue',
      calcType: 'percent',
      rate: 20,
      priority: 10,
      status: 'active',
    },
    {
      id: 11,
      direction: 'bonus',
      salesUserId: null,
      baseType: 'revenue',
      calcType: 'percent',
      rate: 5,
      priority: 1,
      status: 'active',
    },
  ];
  const outB = buildCommissions({ order, fees, rules }); // order.salesId = 7
  assert.equal(outB.length, 2);
  assert.ok(outB.every((o) => o.ruleId === 11 && o.salesUserId === 7));

  const outA = buildCommissions({ order: { ...order, salesId: 99 }, fees, rules });
  assert.ok(outA.every((o) => o.ruleId === 10 && o.salesUserId === 99));
});

test('固定金额返佣：无应付不生成，通用规则按供应商分别带 counterpartyId 生成', () => {
  // 指定供应商但订单无该供应商应付
  const noCost = buildCommissions({
    order,
    fees,
    rules: [
      {
        id: 12,
        direction: 'rebate',
        supplierId: 999,
        calcType: 'fixed',
        fixedAmount: 100,
        currency: 'CNY',
        status: 'active',
      },
    ],
  });
  assert.equal(noCost.length, 0, '无该供应商应付时不应凭空生成固定金额返佣');

  // 通用固定金额返佣：订单有两个供应商应付
  const mixed = fees.concat([
    {
      direction: 'payable',
      category: 'warehouse_fee',
      currency: 'USD',
      amount: 200,
      counterpartyId: 12,
    },
  ]);
  const out = buildCommissions({
    order,
    fees: mixed,
    rules: [
      {
        id: 13,
        direction: 'rebate',
        calcType: 'fixed',
        fixedAmount: 50,
        currency: 'CNY',
        status: 'active',
      },
    ],
  });
  assert.deepEqual(
    out.map((o) => [o.counterpartyId, o.amount, o.currency]).sort((a, b) => a[0] - b[0]),
    [
      [9, 50, 'CNY'],
      [12, 50, 'CNY'],
    ]
  );
});

test('已豁免费用不计入佣金基数', () => {
  const withWaived = fees.concat([
    { direction: 'receivable', category: 'other', currency: 'USD', amount: 500, status: 'waived' },
    {
      direction: 'payable',
      category: 'other',
      currency: 'USD',
      amount: 300,
      counterpartyId: 9,
      status: 'waived',
    },
  ]);
  const out = buildCommissions({
    order,
    fees: withWaived,
    rules: [
      {
        id: 14,
        direction: 'rebate',
        supplierId: 9,
        calcType: 'percent',
        rate: 5,
        status: 'active',
      },
      {
        id: 15,
        direction: 'bonus',
        baseType: 'revenue',
        calcType: 'percent',
        rate: 10,
        status: 'active',
      },
    ],
  });
  const rebate = out.find((o) => o.direction === 'rebate');
  const bonusUsd = out.find((o) => o.direction === 'bonus' && o.currency === 'USD');
  assert.equal(rebate.baseAmount, 600);
  assert.equal(rebate.amount, 30);
  assert.equal(bonusUsd.baseAmount, 1000);
  assert.equal(bonusUsd.amount, 100);
});

test('多供应商返佣规则互不吞掉，同供应商高优先级规则胜出', () => {
  const mixed = fees.concat([
    {
      direction: 'payable',
      category: 'ocean_freight',
      currency: 'CNY',
      amount: 1000,
      counterpartyId: 9,
    },
    {
      direction: 'payable',
      category: 'warehouse_fee',
      currency: 'USD',
      amount: 200,
      counterpartyId: 12,
    },
  ]);
  const rules = [
    {
      id: 16,
      direction: 'rebate',
      supplierId: 9,
      calcType: 'percent',
      rate: 5,
      priority: 10,
      status: 'active',
    },
    {
      id: 17,
      direction: 'rebate',
      supplierId: 12,
      calcType: 'percent',
      rate: 3,
      priority: 5,
      status: 'active',
    },
    {
      id: 18,
      direction: 'rebate',
      supplierId: null,
      calcType: 'percent',
      rate: 1,
      priority: 1,
      status: 'active',
    },
  ];
  const out = buildCommissions({ order, fees: mixed, rules });
  assert.deepEqual(
    out
      .map((o) => [o.counterpartyId, o.currency, o.ruleId, o.amount])
      .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1])),
    [
      [9, 'CNY', 16, 50],
      [9, 'USD', 16, 30],
      [12, 'USD', 17, 6],
    ]
  );
  // 同一供应商再次生成时已命中高优先级规则，低优先级通用规则不应补生
  assert.equal(
    buildCommissions({ order, fees: mixed, rules, existingKeys: out.map((o) => o.dedupeKey) })
      .length,
    0
  );
});
