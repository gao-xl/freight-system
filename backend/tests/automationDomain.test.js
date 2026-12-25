'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cron = require('node-cron');

const { allowedTables } = require('../src/services/backupModules');
const { buildPermissions, buildRolePermissionMap } = require('../src/seedData/rbac');
const { computeMissingNextMonthRates } = require('../src/domains/automation/scheduledJobs');
const { handleOrderCreatedOrConverted } = require('../src/domains/automation/eventHandlers');
const {
  sendCustomWebhook,
  formatWebhookPayload,
} = require('../src/domains/automation/automationNotifier');
const { AUTOMATION_RULES } = require('../src/domains/automation/automationConstants');

test('AUTOMATION_RULES: 默认 9 条规则 Cron 合法且包含定时与事件类', () => {
  assert.equal(AUTOMATION_RULES.length, 9);
  const scheduled = AUTOMATION_RULES.filter((r) => r.category === 'scheduled');
  const events = AUTOMATION_RULES.filter((r) => r.category === 'event');
  assert.equal(scheduled.length, 5);
  assert.equal(events.length, 4);
  for (const r of scheduled) {
    assert.equal(
      cron.validate(r.defaultCron),
      true,
      `非法默认 Cron: ${r.ruleCode} -> ${r.defaultCron}`
    );
  }
  assert.equal(cron.validate('not-a-cron'), false);
});

test('computeMissingNextMonthRates: 月底 3 天内准确检测下月缺失固定汇率', () => {
  // 2026-12-29 距月底 2 天（窗口内），缺 EUR 与 HKD
  const rates = [
    { baseCurrency: 'USD', targetCurrency: 'CNY', rateDate: '2027-01-01', rate: 7.2 },
    { baseCurrency: 'EUR', targetCurrency: 'CNY', rateDate: '2026-12-01', rate: 7.8 },
  ];
  const res = computeMissingNextMonthRates(rates, new Date(2026, 11, 29), {
    leadDays: 3,
    currencies: ['USD', 'EUR', 'HKD'],
    baseCurrency: 'CNY',
  });
  assert.equal(res.inWindow, true);
  assert.equal(res.nextMonthStart, '2027-01-01');
  assert.deepEqual(res.missing, ['EUR', 'HKD']);

  // 非窗口期跳过
  const outside = computeMissingNextMonthRates(rates, new Date(2026, 11, 10), { leadDays: 3 });
  assert.equal(outside.inWindow, false);
  assert.deepEqual(outside.missing, []);

  // 手动试跑 forceCheck 强制检测
  const forced = computeMissingNextMonthRates(rates, new Date(2026, 11, 10), {
    leadDays: 3,
    currencies: ['USD', 'EUR'],
    baseCurrency: 'CNY',
    forceCheck: true,
  });
  assert.equal(forced.inWindow, true);
  assert.deepEqual(forced.missing, ['EUR']);

  // 全部补齐时 missing 为空
  const complete = computeMissingNextMonthRates(
    [
      { baseCurrency: 'USD', targetCurrency: 'CNY', rateDate: '2027-01-01' },
      { baseCurrency: 'EUR', targetCurrency: 'CNY', rateDate: '2027-01-01' },
    ],
    new Date(2026, 11, 30),
    { leadDays: 3, currencies: ['USD', 'EUR'], baseCurrency: 'CNY' }
  );
  assert.deepEqual(complete.missing, []);
});

test('backupModules 与 RBAC: 包含自动化表及严格最小权限分配', () => {
  const tables = allowedTables();
  assert.ok(tables.has('AutomationRules'));
  assert.ok(tables.has('AutomationRunLogs'));

  const perms = buildPermissions();
  const map = buildRolePermissionMap(perms);
  assert.ok(map.admin.includes('automation:manage'));
  assert.ok(map.admin.includes('automation:read'));
  assert.ok(map.manager.includes('automation:read'));
  assert.ok(!map.manager.includes('automation:manage'));
  assert.ok(!map.operator.includes('automation:read'));
  assert.ok(!map.finance.includes('automation:read'));
  assert.ok(!map.viewer.includes('automation:read'));
});

test('handleOrderCreatedOrConverted: 订单已有费用时幂等跳过', async () => {
  let createCalled = 0;
  const res = await handleOrderCreatedOrConverted(
    { orderId: 99 },
    {},
    {
      FinanceRecord: {
        count: async () => 2,
        create: async () => {
          createCalled += 1;
        },
      },
      Order: { findByPk: async () => ({ id: 99, orderNo: 'FCL99' }) },
    }
  );
  assert.equal(res.status, 'skipped');
  assert.equal(res.affectedCount, 0);
  assert.equal(createCalled, 0);
});

test('automationNotifier: 自定义 Webhook SSRF 拦截云元数据地址 + 消息格式正确', async () => {
  await assert.rejects(
    () =>
      sendCustomWebhook(
        {
          webhookUrl: 'http://169.254.169.254/latest/meta-data',
          webhookType: 'wecom',
          allowPrivateNetwork: true,
        },
        '测试',
        ['内容']
      ),
    /云元数据/
  );

  const wecom = formatWebhookPayload('wecom', '预警', ['行1']);
  assert.equal(wecom.msgtype, 'markdown');
  const ding = formatWebhookPayload('dingtalk', '预警', ['行1']);
  assert.equal(ding.msgtype, 'markdown');
  const feishu = formatWebhookPayload('feishu', '预警', ['行1']);
  assert.equal(feishu.msg_type, 'text');
});
