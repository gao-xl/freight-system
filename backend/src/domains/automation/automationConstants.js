'use strict';

// 业务自动化中心：9 条默认规则与全局推送渠道常量定义

const AUTOMATION_CHANNELS_CODE = '__channels__';

const DEFAULT_CHANNELS_CONFIG = {
  useImManager: true,
  webhookEnabled: false,
  webhookType: 'wecom', // wecom | dingtalk | feishu | generic
  webhookUrlEnc: '',
  allowPrivateNetwork: false,
  emailEnabled: false,
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: '',
  smtpPassEnc: '',
  mailFrom: '',
  mailTo: '',
};

const AUTOMATION_RULES = [
  {
    ruleCode: 'cutoff_alert_push',
    name: '四截与免箱期定时分级推送',
    category: 'scheduled',
    defaultCron: '0 * * * *',
    eventName: null,
    description:
      '定时扫描未来 48h 内截单(SI)/截VGM/截报关/截港与免箱期预警，附带 0 Token 双语催单话术推送并幂等去重',
    defaultConfig: { windowHours: 48, urgentHours: 12, includeBilingualDraft: true },
  },
  {
    ruleCode: 'overdue_ar_push',
    name: '逾期应收定时巡检与催款提醒',
    category: 'scheduled',
    defaultCron: '30 9 * * *',
    eventName: null,
    description:
      '每日自动汇总未结清且已过到期日的客户应收款，附带 0 Token 双语催款模板提醒财务与业务跟进',
    defaultConfig: { topCustomers: 10, includeBilingualDraft: true },
  },
  {
    ruleCode: 'exchange_rate_guard',
    name: '月末下月固定汇率缺失预警',
    category: 'scheduled',
    defaultCron: '0 10 * * *',
    eventName: null,
    description:
      '月末提前数天自动检查下月 USD/EUR/HKD 对 CNY 固定汇率是否已录入，防止月初录费触发 HTTP 400 阻断',
    defaultConfig: { leadDays: 3, currencies: ['USD', 'EUR', 'HKD'], baseCurrency: 'CNY' },
  },
  {
    ruleCode: 'monthly_statement_prep',
    name: '月初客户月结对账与账龄汇总',
    category: 'scheduled',
    defaultCron: '0 9 1 * *',
    eventName: null,
    description: '每月 1 日自动汇总上月应收发生额、未结清余额及账龄分布，推送财务月结对账清单',
    defaultConfig: { topCustomers: 15 },
  },
  {
    ruleCode: 'mgmt_daily_digest',
    name: '老板/主管经营日报与周报',
    category: 'scheduled',
    defaultCron: '0 18 * * 1-5',
    eventName: null,
    description:
      '定时汇总在途/新增订单、箱量 TEU、营收毛利、逾期 Top5 与 AI 效能数据（可选启用 AI 简评，默认 0 Token）',
    defaultConfig: { useAiSummary: false, topOverdue: 5 },
  },
  {
    ruleCode: 'event_order_fee_template',
    name: '建单/报价转单自动套用费用模板',
    category: 'event',
    defaultCron: null,
    eventName: 'order.created,quotation.converted',
    description:
      '订单创建或报价转单且尚无费用时，自动按匹配模板生成 draft 草稿费用（缺汇率安全记录警告不阻断建单）',
    defaultConfig: { defaultTemplateId: null },
  },
  {
    ruleCode: 'event_booking_customs_advance',
    name: '订舱/报关自动推进订单节点',
    category: 'event',
    defaultCron: null,
    eventName: 'booking.created,booking.updated,customs.created,customs.updated',
    description: '订舱确认/装船或报关创建/放行时，自动推进订单对应流程节点，并可选初始化主提单草稿',
    defaultConfig: { autoInitBlDraft: false },
  },
  {
    ruleCode: 'event_receipt_settled_release',
    name: '款齐自动提醒放单',
    category: 'event',
    defaultCron: null,
    eventName: 'finance.receipt_allocated',
    description:
      '水单核销完成后自动评估应收结清状态，全额结清且未放单时提醒操作员（可选自动发起放单申请）',
    defaultConfig: { autoApplyRelease: false },
  },
  {
    ruleCode: 'event_release_pending_notify',
    name: '放单待审批实时推送',
    category: 'event',
    defaultCron: null,
    eventName: 'release.pending_approval',
    description: '有需要人工审批的放单申请产生时，即时通过已配置渠道通知经理处理并留存执行记录',
    defaultConfig: {},
  },
];

const AUTOMATION_RULE_MAP = Object.fromEntries(AUTOMATION_RULES.map((r) => [r.ruleCode, r]));

module.exports = {
  AUTOMATION_CHANNELS_CODE,
  DEFAULT_CHANNELS_CONFIG,
  AUTOMATION_RULES,
  AUTOMATION_RULE_MAP,
};
