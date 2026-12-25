'use strict';

// 自动化统一通知派发器：复用 imManager + 可选自定义群机器人 Webhook + SMTP 邮件
const axios = require('axios');
const nodemailer = require('nodemailer');
const { AutomationRule } = require('../../services/dataAccess');
const { decryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const { logger } = require('../../utils/logger');
const { AUTOMATION_CHANNELS_CODE, DEFAULT_CHANNELS_CONFIG } = require('./automationConstants');

function hydrateChannelsConfig(rawCfg = {}) {
  const cfg = { ...DEFAULT_CHANNELS_CONFIG, ...(rawCfg || {}) };
  return {
    useImManager: cfg.useImManager !== false,
    webhookEnabled: Boolean(cfg.webhookEnabled),
    webhookType: cfg.webhookType || 'wecom',
    webhookUrl: cfg.webhookUrlEnc ? decryptSecret(cfg.webhookUrlEnc) || '' : '',
    webhookUrlSet: Boolean(cfg.webhookUrlEnc),
    allowPrivateNetwork: Boolean(cfg.allowPrivateNetwork),
    emailEnabled: Boolean(cfg.emailEnabled),
    smtpHost: String(cfg.smtpHost || '').trim(),
    smtpPort: Number(cfg.smtpPort) || 465,
    smtpSecure: cfg.smtpSecure !== false,
    smtpUser: String(cfg.smtpUser || '').trim(),
    smtpPass: cfg.smtpPassEnc ? decryptSecret(cfg.smtpPassEnc) || '' : '',
    smtpPassSet: Boolean(cfg.smtpPassEnc),
    mailFrom: String(cfg.mailFrom || '').trim(),
    mailTo: String(cfg.mailTo || '').trim(),
  };
}

async function loadChannelsConfig() {
  try {
    const row = await AutomationRule.findOne({
      where: { ruleCode: AUTOMATION_CHANNELS_CODE },
      raw: true,
    });
    return hydrateChannelsConfig(row?.configJson || {});
  } catch {
    return hydrateChannelsConfig({});
  }
}

function formatWebhookPayload(webhookType, title, lines = []) {
  const text = [title, ...lines].join('\n');
  if (webhookType === 'dingtalk') {
    return {
      msgtype: 'markdown',
      markdown: { title, text: `### ${title}\n${lines.map((l) => `- ${l}`).join('\n')}` },
    };
  }
  if (webhookType === 'feishu') {
    return { msg_type: 'text', content: { text } };
  }
  if (webhookType === 'generic') {
    return { title, lines, text, sentAt: new Date().toISOString() };
  }
  // wecom 默认格式
  return {
    msgtype: 'markdown',
    markdown: { content: `**${title}**\n${lines.join('\n')}` },
  };
}

async function sendCustomWebhook({ webhookUrl, webhookType, allowPrivateNetwork }, title, lines) {
  await assertSafeUrl(webhookUrl, { allowPrivate: Boolean(allowPrivateNetwork) });
  const payload = formatWebhookPayload(webhookType, title, lines);
  await axios.post(webhookUrl, payload, { timeout: 10000 });
}

async function sendEmailAlert(cfg, title, lines) {
  const recipients = cfg.mailTo
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!cfg.smtpHost || !recipients.length) {
    throw new Error('SMTP 主机或收件人未配置');
  }
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: cfg.smtpUser ? { user: cfg.smtpUser, pass: cfg.smtpPass } : undefined,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
  });
  await transporter.sendMail({
    from: cfg.mailFrom || cfg.smtpUser || 'no-reply@freight-system.local',
    to: recipients.join(', '),
    subject: title,
    text: lines.join('\n'),
  });
}

async function dispatchAutomationAlert({
  title,
  lines = [],
  category = 'automation',
  dryRun = false,
}) {
  if (dryRun) {
    return { dryRun: true, dispatched: [], skipped: ['dryRun'], preview: { title, lines } };
  }
  const cfg = await loadChannelsConfig();
  const dispatched = [];
  const errors = [];

  if (cfg.useImManager) {
    try {
      const imManager = require('../../integrations/im/imManager');
      await imManager.broadcastMarkdownAlert({ title, lines, category });
      dispatched.push('imManager');
    } catch (e) {
      errors.push({ channel: 'imManager', error: e.message });
      logger.warn('[AUTOMATION] imManager 推送跳过', { message: e.message });
    }
  }

  if (cfg.webhookEnabled && cfg.webhookUrl) {
    try {
      await sendCustomWebhook(cfg, title, lines);
      dispatched.push(`webhook:${cfg.webhookType}`);
    } catch (e) {
      errors.push({ channel: 'webhook', error: e.message });
      logger.warn('[AUTOMATION] 自定义 Webhook 推送失败', { message: e.message });
    }
  }

  if (cfg.emailEnabled && cfg.smtpHost && cfg.mailTo) {
    try {
      await sendEmailAlert(cfg, title, lines);
      dispatched.push('email');
    } catch (e) {
      errors.push({ channel: 'email', error: e.message });
      logger.warn('[AUTOMATION] SMTP 邮件推送失败', { message: e.message });
    }
  }

  return { dispatched, errors, preview: { title, lines } };
}

async function testNotificationChannel(inputCfg = {}) {
  const saved = await loadChannelsConfig();
  const cfg = {
    ...saved,
    ...inputCfg,
    webhookUrl: inputCfg.webhookUrl || saved.webhookUrl,
    smtpPass: inputCfg.smtpPass || saved.smtpPass,
  };
  const title = '【自动化中心】通知渠道连通性测试';
  const lines = [
    `发送时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    '这是一条来自 Freight System 业务自动化中心的测试消息。',
  ];
  const sent = [];
  const errors = [];

  if (cfg.webhookEnabled && cfg.webhookUrl) {
    try {
      await sendCustomWebhook(cfg, title, lines);
      sent.push(`webhook:${cfg.webhookType}`);
    } catch (e) {
      errors.push({ channel: 'webhook', error: e.message });
    }
  }
  if (cfg.emailEnabled && cfg.smtpHost && cfg.mailTo) {
    try {
      await sendEmailAlert(cfg, title, lines);
      sent.push('email');
    } catch (e) {
      errors.push({ channel: 'email', error: e.message });
    }
  }
  if (cfg.useImManager) {
    try {
      const imManager = require('../../integrations/im/imManager');
      await imManager.broadcastMarkdownAlert({ title, lines, category: 'automation_test' });
      sent.push('imManager');
    } catch (e) {
      errors.push({ channel: 'imManager', error: e.message });
    }
  }
  return { sent, errors };
}

module.exports = {
  hydrateChannelsConfig,
  loadChannelsConfig,
  formatWebhookPayload,
  sendCustomWebhook,
  dispatchAutomationAlert,
  testNotificationChannel,
};
