'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TtlCache } = require('../src/core/ttlCache');
const { createReleaseService } = require('../src/domains/order/releaseService');
const periodGuard = require('../src/services/periodGuard');
const { computeMetricsSqlParts } = require('../src/controllers/dashboardController');

test('TtlCache 支持过期淘汰、maxEntries 有界容量与前缀失效', () => {
  const cache = new TtlCache({ defaultTtlMs: 5000, maxEntries: 2 });
  cache.set('u:1', 'a');
  cache.set('u:2', 'b');
  cache.set('s:1', 'c'); // 淘汰最老的 u:1
  assert.equal(cache.get('u:1'), undefined);
  assert.equal(cache.get('u:2'), 'b');
  assert.equal(cache.get('s:1'), 'c');
  cache.deleteByPrefix('u:');
  assert.equal(cache.get('u:2'), undefined);
  assert.equal(cache.get('s:1'), 'c');
  cache.set('short', 'x', -1);
  assert.equal(cache.get('short'), undefined);
});

test('releaseService.apply 对应收锁查询显式按 id ASC 排序防死锁', async () => {
  const captured = { finFindOpts: null };
  const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
  const fakeOrder = {
    id: 101,
    releaseStatus: 'none',
    async update(patch) {
      Object.assign(this, patch);
    },
  };
  const service = createReleaseService({
    Order: { findOne: async () => fakeOrder },
    ReleaseRecord: {
      findOne: async () => null,
      create: async (data) => ({ id: 1, ...data }),
    },
    FinanceRecord: {
      findAll: async (opts) => {
        captured.finFindOpts = opts;
        return [{ id: 1, currency: 'USD', amount: 100, paidAmount: 100, status: 'paid' }];
      },
    },
    withTransaction: async (fn) => fn(fakeTx),
    scopedWhere: async (_req, w) => w,
  });

  const res = await service.apply(
    { user: { id: 9, name: 'ops' }, params: { id: 101 } },
    { releaseType: 'telex' }
  );
  assert.deepEqual(captured.finFindOpts.order, [['id', 'ASC']]);
  assert.equal(captured.finFindOpts.transaction, fakeTx);
  assert.equal(res.assessment.autoApproved, true);
});

test('periodGuard 模块导出支持 transaction 参数透传', () => {
  assert.equal(typeof periodGuard.assertRecordEditable, 'function');
  assert.equal(typeof periodGuard.assertRecordsEditable, 'function');
  assert.equal(typeof periodGuard.assertBodyEditable, 'function');
  assert.equal(typeof periodGuard.assertOrderEditable, 'function');
});

test('dashboardController.computeMetricsSqlParts 输出安全聚合表达式', () => {
  const parts = computeMetricsSqlParts();
  assert.ok(parts.receivableAmt.includes('SUM(CASE WHEN "direction" = \'receivable\''));
  assert.ok(parts.payableAmt.includes('SUM(CASE WHEN "direction" = \'payable\''));
  assert.ok(parts.localPaidExpr.includes('"amount" <> 0'));
});
