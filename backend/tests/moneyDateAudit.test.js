'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { round2, toCents, isValidAmount, AMOUNT_EPSILON } = require('../src/utils/money');
const { parseLocalDate, localDayDiff } = require('../src/utils/dateUtils');
const { periodOf, monthRange } = require('../src/services/rateLookupService');
const { summarizeMonthlyTrend } = require('../src/domains/finance/financeService');
const {
  buildARReconcile,
  buildAPReconcile,
} = require('../src/domains/finance/reconciliationService');
const { calcTotals } = require('../src/services/quotationService');
const { validateManualInvoiceInput } = require('../src/domains/finance/settlementGuards');
const { createIdempotentQueryInterface } = require('../src/services/migrateRunner');

test('金额舍入：统一为十进制四舍五入，严格分转换拒绝超过两位小数', () => {
  assert.equal(round2(2.675), 2.68);
  assert.equal(round2(1.005), 1.01);
  assert.equal(round2(-2.675), -2.68);
  assert.equal(toCents(1.005), null);
  assert.equal(toCents(12.34), 1234);
  assert.equal(isValidAmount(1e308), false);
  assert.equal(isValidAmount(99999999999999.99), true);
  assert.equal(AMOUNT_EPSILON, 0.001);
});

test('日期：严格解析拒绝非法输入，本地日差不受 UTC 偏移影响', () => {
  assert.equal(parseLocalDate('not-a-date'), null);
  assert.equal(parseLocalDate(''), null);
  assert.equal(parseLocalDate('2026-08-01T20:00:00+08:00'), '2026-08-01');
  const now = new Date(2026, 7, 1, 2, 0, 0); // 本地 8 月 1 日凌晨 2 点
  assert.equal(localDayDiff('2026-08-01', now), 0);
  assert.equal(localDayDiff('2026-07-31', now), 1);
  assert.equal(localDayDiff('2026-12-31', new Date(2027, 0, 1, 1, 0)), 1);
});

test('汇率期间：非法月份回退当前月，跨年月份区间正确', () => {
  const current = periodOf(undefined);
  assert.match(current, /^\d{4}-(0[1-9]|1[0-2])$/);
  assert.equal(periodOf('2026-13'), current);
  assert.equal(periodOf('2026-2'), '2026-02');
  assert.deepEqual(monthRange('2026-12'), { start: '2026-12-01', next: '2027-01-01' });
});

test('月度趋势：不同年份的同月不再合并', () => {
  const rows = [
    { direction: 'receivable', amount: 100, settleMonth: '2025-08-01', status: 'unpaid' },
    { direction: 'receivable', amount: 200, settleMonth: '2026-08-01', status: 'unpaid' },
  ];
  assert.equal(summarizeMonthlyTrend(rows, 2025)[7].receivable, 100);
  assert.equal(summarizeMonthlyTrend(rows, 2026)[7].receivable, 200);
});

test('对账：应收/应付按币种分组，跨币种合计为 null 且带 byCurrency 明细', () => {
  const fee = (orderId, currency, amount, direction = 'receivable') => ({
    id: orderId,
    orderId,
    order: { orderId, orderNo: `SO${orderId}` },
    currency,
    amount,
    paidAmount: 0,
    direction,
    status: 'unpaid',
  });
  const ar = buildARReconcile(
    [fee(1, 'USD', 1000), fee(1, 'CNY', 2000)],
    [{ id: 1, orderId: 1, currency: 'USD', amount: 1000, totalAmount: 1000, status: 'issued' }],
    []
  );
  assert.equal(ar.multiCurrency, true);
  assert.equal(ar.totalReceivable, null);
  assert.equal(ar.items.length, 2);
  assert.equal(ar.byCurrency.USD.receivable, 1000);
  assert.equal(ar.byCurrency.CNY.receivable, 2000);
  assert.equal(ar.items.find((i) => i.currency === 'USD').matched, true);
  assert.equal(ar.items.find((i) => i.currency === 'CNY').matched, false);

  const ap = buildAPReconcile(
    [fee(2, 'USD', 500, 'payable')],
    [
      {
        id: 1,
        supplierId: 2,
        supplier: { name: '甲' },
        currency: 'CNY',
        amount: 500,
        totalAmount: 500,
        status: 'issued',
      },
    ],
    []
  );
  assert.equal(ap.multiCurrency, true);
  assert.equal(ap.totalPayable, null);
  assert.equal(ap.items.find((i) => i.currency === 'USD').matched, false);
});

test('报价与开票：超大金额在本地计算入口即被拒绝', () => {
  assert.throws(
    () =>
      calcTotals([{ direction: 'revenue', name: '海运费', quantity: '1e308', unitPrice: '1e308' }]),
    (e) => e.status === 400
  );
  assert.throws(
    () =>
      validateManualInvoiceInput({ invoiceType: 'receivable', amount: '1e308', currency: 'USD' }),
    (e) => e.status === 400
  );
});

test('报价多币种汇总：单币种保持原语义，多币种禁止裸加且支持按汇率折算', () => {
  const single = calcTotals([
    { direction: 'revenue', name: '海运费', currency: 'USD', quantity: 1, unitPrice: 2000 },
    { direction: 'cost', name: '船司成本', currency: 'USD', quantity: 1, unitPrice: 1500 },
  ]);
  assert.equal(single.multiCurrency, false);
  assert.equal(single.totalAmount, 2000);
  assert.equal(single.costAmount, 1500);
  assert.equal(single.profitAmount, 500);
  assert.equal(single.profitRate, 25);

  const multiNoRate = calcTotals([
    { direction: 'revenue', name: '海运费', currency: 'USD', quantity: 1, unitPrice: 2000 },
    { direction: 'revenue', name: '港杂费', currency: 'CNY', quantity: 1, unitPrice: 1500 },
    { direction: 'cost', name: '拖车费', currency: 'CNY', quantity: 1, unitPrice: 1000 },
  ]);
  assert.equal(multiNoRate.multiCurrency, true);
  assert.equal(multiNoRate.totalAmount, null);
  assert.equal(multiNoRate.costAmount, null);
  assert.equal(multiNoRate.profitAmount, null);
  assert.equal(multiNoRate.profitRate, null);
  assert.equal(multiNoRate.byCurrency.USD.totalAmount, 2000);
  assert.equal(multiNoRate.byCurrency.CNY.totalAmount, 1500);
  assert.equal(multiNoRate.byCurrency.CNY.costAmount, 1000);

  const multiWithRate = calcTotals(
    [
      { direction: 'revenue', name: '海运费', currency: 'USD', quantity: 1, unitPrice: 1000 },
      { direction: 'revenue', name: '港杂费', currency: 'CNY', quantity: 1, unitPrice: 700 },
      { direction: 'cost', name: '成本', currency: 'CNY', quantity: 1, unitPrice: 350 },
    ],
    { defaultCurrency: 'USD', ratesToTarget: { USD: 1, CNY: 1 / 7 } }
  );
  assert.equal(multiWithRate.multiCurrency, true);
  assert.equal(multiWithRate.totalAmount, 1100);
  assert.equal(multiWithRate.costAmount, 50);
  assert.equal(multiWithRate.profitAmount, 1050);
});

test('migrateRunner 逐语句幂等包装：首条已存在不阻断后续 DDL，非重复错误照常抛出', async () => {
  const executed = [];
  const warns = [];
  const fakeQi = {
    async addColumn(_table, col) {
      executed.push(`addColumn:${col}`);
      if (col === 'col1') {
        const err = new Error('column col1 already exists');
        err.original = { code: '42701' };
        throw err;
      }
      if (col === 'boom') {
        const err = new Error('syntax error');
        err.original = { code: '42601' };
        throw err;
      }
    },
    async addIndex(_table, opts) {
      executed.push(`addIndex:${opts.name}`);
    },
  };
  const safeQi = createIdempotentQueryInterface(fakeQi, '0099-test.js', {
    warn: (m) => warns.push(m),
  });
  await safeQi.addColumn('Orders', 'col1');
  await safeQi.addColumn('Orders', 'col2');
  await safeQi.addIndex('Orders', { name: 'idx_col2' });
  assert.deepEqual(executed, ['addColumn:col1', 'addColumn:col2', 'addIndex:idx_col2']);
  assert.equal(warns.length, 1);

  await assert.rejects(() => safeQi.addColumn('Orders', 'boom'), /syntax error/);
});
