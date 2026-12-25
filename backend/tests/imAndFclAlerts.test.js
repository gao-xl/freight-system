'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { collectFclCutoffAlerts } = require('../src/services/fclAlertScheduler');
const imManager = require('../src/integrations/im/imManager');

test('collectFclCutoffAlerts 正确识别 overdue / urgent / warn 并过滤已完成与超窗口订单', () => {
  const now = new Date('2026-12-20T08:00:00.000Z');
  const orders = [
    {
      id: 1,
      orderNo: 'JOB-001',
      status: 'in_progress',
      siCutoff: new Date('2026-12-20T06:00:00.000Z'), // -2h overdue
      vgmCutoff: new Date('2026-12-20T14:00:00.000Z'), // +6h urgent
      portCutoff: new Date('2026-12-21T16:00:00.000Z'), // +32h warn
      freeTimeExpireAt: new Date('2026-12-28T00:00:00.000Z'), // >48h ignore
    },
    {
      id: 2,
      orderNo: 'JOB-002',
      status: 'completed',
      siCutoff: new Date('2026-12-20T09:00:00.000Z'),
    },
  ];
  const alerts = collectFclCutoffAlerts(orders, now, { windowHours: 48, urgentHours: 12 });
  assert.equal(alerts.length, 3);
  assert.equal(alerts[0].severity, 'overdue');
  assert.equal(alerts[1].severity, 'urgent');
  assert.equal(alerts[2].severity, 'warn');
});

test('imManager.handleInteractiveCallback 验证签名、幂等去重与大额放单 TOTP 拦截', async () => {
  const seen = new Set();
  let decided = 0;
  const fakeProvider = {
    verifyCallback: (_cfg, req) =>
      req.headers.sig === 'good' ? { ok: true } : { ok: false, reason: 'bad sig' },
    parseCallbackEvent: (_cfg, req) => req.body,
  };
  const baseDeps = {
    provider: fakeProvider,
    channel: { platform: 'wecom', enabled: true, largeApprovalThresholdUsd: 5000 },
    findOrCreateLog: async (k) => {
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    },
    findBinding: async () => ({
      user: { id: 2, username: 'mgr', name: 'Manager', role: 'manager', status: 'active' },
    }),
    decide: async () => {
      decided += 1;
      return { id: 10 };
    },
  };

  // 1. 伪造签名拦截 403
  const badRes = await imManager.handleInteractiveCallback(
    'wecom',
    { method: 'POST', headers: { sig: 'bad' }, body: {} },
    baseDeps
  );
  assert.equal(badRes.status, 403);

  // 2. 正常小额审批通过
  const okReq = {
    method: 'POST',
    headers: { sig: 'good' },
    body: {
      type: 'approval_action',
      eventId: 'ev-1',
      externalUserId: 'u1',
      recordId: 10,
      approve: true,
    },
  };
  const okRes = await imManager.handleInteractiveCallback('wecom', okReq, {
    ...baseDeps,
    findRecord: async () => ({ id: 10, receivableBalance: 1200 }),
  });
  assert.equal(okRes.status, 200);
  assert.equal(decided, 1);

  // 3. 重复回调幂等忽略
  const dupRes = await imManager.handleInteractiveCallback('wecom', okReq, {
    ...baseDeps,
    findRecord: async () => ({ id: 10, receivableBalance: 1200 }),
  });
  assert.equal(dupRes.status, 200);
  assert.equal(decided, 1);

  // 4. 大额放单强制跳 /m/approvals 完成 TOTP 复核
  const bigReq = {
    method: 'POST',
    headers: { sig: 'good' },
    body: {
      type: 'approval_action',
      eventId: 'ev-2',
      externalUserId: 'u1',
      recordId: 11,
      approve: true,
    },
  };
  const bigRes = await imManager.handleInteractiveCallback('wecom', bigReq, {
    ...baseDeps,
    findRecord: async () => ({ id: 11, receivableBalance: 9800 }),
  });
  assert.equal(bigRes.body.requireTotp, true);
  assert.equal(decided, 1);
});

test('imManager 一次性绑定令牌只能消费一次', () => {
  const { bindToken } = imManager.createBindToken(7, 'dingtalk');
  const first = imManager.consumeBindToken(bindToken, 'dingtalk');
  assert.equal(first.userId, 7);
  const second = imManager.consumeBindToken(bindToken, 'dingtalk');
  assert.equal(second, null);
});
