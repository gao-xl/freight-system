const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createReleaseService } = require('../src/domains/order/releaseService');

const req = (id = 2) => ({ user: { id, name: `用户${id}` }, params: { id: 10 } });
const decision = { approve: true, remark: '已核对收款凭证' };

function fixture({ rows = [], status = 'none', records = [], visible = true } = {}) {
  const calls = [];
  const recordMap = new Map();
  function model(data) {
    return {
      ...data,
      toJSON() {
        const { update, toJSON, ...values } = this;
        return values;
      },
      async update(values, options) {
        assert.ok(options.transaction);
        calls.push({ kind: 'write', values });
        Object.assign(this, values);
      },
    };
  }
  for (const record of records) recordMap.set(record.id, model({ orderId: 10, ...record }));
  const order = model({ id: 10, releaseStatus: status });
  // 模拟锁竞争时事务的串行调度；真实 PostgreSQL 锁行为仍须隔离库验收。
  let tail = Promise.resolve();
  const service = createReleaseService({
    scopedWhere: async (request, where) => ({ ...where, visibleTo: request.user.id }),
    withTransaction(fn) {
      const operation = tail.then(() => fn({ LOCK: { UPDATE: 'UPDATE' } }));
      tail = operation.catch(() => {});
      return operation;
    },
    Order: {
      async findOne(options) {
        assert.equal(options.lock, 'UPDATE');
        assert.ok(options.transaction);
        assert.ok(options.where.visibleTo);
        calls.push({ kind: 'orderLock' });
        return visible ? order : null;
      },
    },
    ReleaseRecord: {
      async findOne(options) {
        assert.equal(options.lock, 'UPDATE');
        const targetStatus = options?.where?.approvalStatus || 'pending';
        return [...recordMap.values()].find((record) => record.approvalStatus === targetStatus);
      },
      async findByPk(id, options) {
        assert.ok(options.transaction);
        if (options.lock) {
          assert.equal(options.lock, 'UPDATE');
          assert.ok(calls.some((call) => call.kind === 'orderLock'));
          calls.push({ kind: 'recordLock' });
        }
        return recordMap.get(id);
      },
      async create(values, options) {
        assert.ok(options.transaction);
        const record = model({ id: recordMap.size + 1, ...values });
        recordMap.set(record.id, record);
        calls.push({ kind: 'create' });
        return record;
      },
    },
    FinanceRecord: {
      async findAll(options) {
        assert.equal(options.lock, 'UPDATE');
        assert.equal(options.where.direction, 'receivable');
        assert.ok(options.transaction);
        return rows;
      },
    },
  });
  return { service, order, recordMap, calls };
}

test('无应收申请进入人工审批，快照保留未知值', async () => {
  const f = fixture();
  const result = await f.service.apply(req(), { releaseType: 'telex', remark: '申请备注' });
  assert.equal(result.record.approvalStatus, 'pending');
  assert.equal(result.record.receivableBalance, null);
  assert.equal(f.order.releaseStatus, 'pending');
});

test('逐笔正常核销完成自动批准但不标记已交付', async () => {
  const f = fixture({
    rows: [{ amount: '100.00', paidAmount: '100.00', currency: 'CNY', status: 'paid' }],
  });
  await f.service.apply(req(), {});
  assert.equal(f.order.releaseStatus, 'approved');
});

test('申请人即使有审批权也不能审批自己的申请', async () => {
  const f = fixture({
    status: 'pending',
    records: [{ id: 1, operatorId: 2, approvalStatus: 'pending' }],
  });
  await assert.rejects(f.service.decide(req(), 1, decision), { status: 403 });
  assert.equal(f.calls.filter((call) => call.kind === 'write').length, 0);
});

test('审批保留申请备注与审批人、意见、时间；驳回也留时间', async () => {
  for (const approve of [true, false]) {
    const f = fixture({
      status: 'pending',
      records: [{ id: 1, operatorId: 1, approvalStatus: 'pending', remark: '申请备注' }],
    });
    const record = await f.service.decide(req(), 1, { ...decision, approve });
    assert.equal(record.approverId, 2);
    assert.ok(record.approvedAt instanceof Date);
    assert.ok(record.remark.startsWith('申请备注\n'));
    assert.ok(record.remark.includes(decision.remark));
    assert.equal(f.order.releaseStatus, approve ? 'approved' : 'none');
  }
});

test('两名审批人在锁竞争后只有一次决定成功', async () => {
  const f = fixture({
    status: 'pending',
    records: [{ id: 1, operatorId: 1, approvalStatus: 'pending' }],
  });
  const results = await Promise.allSettled([
    f.service.decide(req(2), 1, decision),
    f.service.decide(req(3), 1, { ...decision, approve: false }),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const failed = results.find((result) => result.status === 'rejected');
  assert.equal(failed.reason.status, 409);
  assert.equal(f.recordMap.get(1).approverId, 2);
  assert.equal(f.calls.filter((call) => call.kind === 'write').length, 2);
});

test('重复申请不创建第二条待审批记录', async () => {
  const f = fixture();
  const results = await Promise.allSettled([
    f.service.apply(req(), {}),
    f.service.apply(req(), {}),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(f.recordMap.size, 1);
});

test('不可见订单、已交付订单、申请人未知记录均拒绝且不写入', async () => {
  const cases = [
    { visible: false },
    { status: 'delivered' },
    { records: [{ id: 1, approvalStatus: 'pending' }] },
  ];
  for (const options of cases) {
    const f = fixture({
      records: [{ id: 1, operatorId: 1, approvalStatus: 'pending' }],
      ...options,
    });
    await assert.rejects(f.service.decide(req(), 1, decision));
    assert.equal(f.calls.filter((call) => call.kind === 'write').length, 0);
  }
});

test('审批必须有意见且结果不能用字符串伪造', async () => {
  const f = fixture();
  await assert.rejects(f.service.decide(req(), 1, { approve: 'false', remark: '测试' }), {
    status: 400,
  });
  await assert.rejects(f.service.decide(req(), 1, { approve: true }), { status: 400 });
  await assert.rejects(f.service.decide(req(), 1, { approve: true, remark: 'x'.repeat(256) }), {
    status: 400,
  });
  assert.equal(f.calls.length, 0);
});

test('结构化字段：applyRemark / reviewRemark / snapshotByCurrency 正确写入', async () => {
  const f = fixture({
    rows: [{ amount: '200.00', paidAmount: '50.00', currency: 'USD', status: 'partial' }],
  });
  const res = await f.service.apply(req(1), { releaseType: 'telex', remark: '部分收款申请特批' });
  assert.equal(res.record.applyRemark, '部分收款申请特批');
  assert.deepEqual(JSON.parse(res.record.snapshotByCurrency), { USD: 150 });
  const dec = await f.service.decide(req(2), res.record.id, {
    approve: true,
    remark: '总助特批放行',
  });
  assert.equal(dec.reviewRemark, '总助特批放行');
  assert.equal(dec.reviewedBy, 2);
  assert.ok(dec.reviewedAt instanceof Date);
});

test('撤销放单批准与实际交付登记：approved 可撤销/可交付，delivered 不可撤销', async () => {
  const f = fixture({
    status: 'approved',
    records: [{ id: 1, operatorId: 1, approvalStatus: 'approved', releaseType: 'telex' }],
  });
  await assert.rejects(f.service.revoke(req(2), 10, { reason: '   ' }), { status: 400 });
  const rev = await f.service.revoke(req(2), 10, { reason: '客户追加目的港滞箱费应收' });
  assert.equal(rev.record.approvalStatus, 'revoked');
  assert.equal(rev.record.revokeReason, '客户追加目的港滞箱费应收');
  assert.equal(rev.record.revokedBy, 2);
  assert.equal(f.order.releaseStatus, 'none');

  // 重新置为 approved 后测试交付，再尝试撤销应拒绝
  const f2 = fixture({
    status: 'approved',
    records: [{ id: 2, operatorId: 1, approvalStatus: 'approved', releaseType: 'original' }],
  });
  const deliv = await f2.service.deliver(req(3), 10, {
    deliveryMethod: 'original',
    deliveryRef: 'SF1234567890',
    deliveryRemark: '正本顺丰寄出',
  });
  assert.equal(f2.order.releaseStatus, 'delivered');
  assert.equal(deliv.record.deliveryMethod, 'original');
  assert.equal(deliv.record.deliveryRef, 'SF1234567890');
  assert.equal(deliv.record.deliveredBy, 3);
  assert.ok(deliv.record.deliveredAt instanceof Date);

  await assert.rejects(f2.service.revoke(req(2), 10, { reason: '尝试撤销已交付' }), {
    status: 409,
  });
});
