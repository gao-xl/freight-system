const { ImapFlow } = require('imapflow');
const simpleParser = require('mailparser').simpleParser;
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { logger } = require('../utils/logger');
const aiService = require('./aiService');
const eventBus = require('./eventBus');
const orderService = require('./orderService');
const { Order, Customer, EmailTask, sequelize } = require('./dataAccess');
const { genCode } = require('../utils/response');

// 邮件附件落盘目录（与单证上传同级的 uploads/email/ 子目录，uuid 命名保留扩展名）
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads/email');
// 附件扩展名白名单（与 documentController 一致，防存可执行文件）
const ALLOWED_EXT = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.txt',
  '.csv',
]);

// 订单字段组中至少一项有值才视为"具备建单信号"
function hasOrderSignal(order = {}) {
  return [
    'originPort',
    'destPort',
    'cargoDesc',
    'containerNo',
    'packageCount',
    'shipperName',
    'consigneeName',
  ].some((k) => order[k] != null && order[k] !== '');
}

// 只取 AI 抽取里合法的订单字段（防字段注入/脏数据进订单）
function pickOrderFields(order = {}) {
  const out = {};
  const strFields = [
    'originPort',
    'destPort',
    'shipperName',
    'consigneeName',
    'cargoDesc',
    'containerNo',
  ];
  for (const k of strFields) {
    const v = order[k];
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  const numFields = {
    cargoWeight: Number(order.cargoWeight),
    cargoVolume: Number(order.cargoVolume),
  };
  for (const [k, v] of Object.entries(numFields)) {
    if (Number.isFinite(v) && v > 0) out[k] = v;
  }
  if (Number.isInteger(order.packageCount) && order.packageCount > 0)
    out.packageCount = order.packageCount;
  for (const k of ['type', 'mode', 'serviceType']) {
    if (typeof order[k] === 'string' && order[k]) out[k] = order[k];
  }
  for (const k of ['etd', 'eta']) {
    const v = order[k];
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) out[k] = v;
  }
  return out;
}

class EmailListenerService {
  constructor() {
    this.client = null;
    this.timer = null;
    this.polling = false;
  }

  get autoCreateThreshold() {
    const v = Number(process.env.EMAIL_AUTO_CREATE_THRESHOLD);
    return Number.isFinite(v) && v > 0 && v <= 1 ? v : 0.85;
  }

  async init() {
    let host = process.env.IMAP_HOST || 'imap.gmail.com';
    let port = Number(process.env.IMAP_PORT) || 993;
    let user = process.env.IMAP_USER;
    let pass = process.env.IMAP_PASS;
    let enabled = process.env.EMAIL_LISTENER_ENABLED === 'true';

    try {
      const { IntegrationConfig } = require('../models');
      const { decryptSecret } = require('../utils/crypto');
      const cfg = await IntegrationConfig.findOne({ where: { code: 'email_listener' } });
      if (cfg) {
        enabled = !!cfg.enabled;
        const configJson = cfg.config ? JSON.parse(cfg.config) : {};
        if (configJson.host) host = configJson.host;
        if (configJson.port) port = Number(configJson.port);
        if (configJson.user) user = configJson.user;
        if (cfg.apiKey) pass = decryptSecret(cfg.apiKey);
      }
    } catch (e) {
      logger.error('[Email] 读取邮件监听器配置失败', e);
    }

    if (!enabled) {
      logger.info('[Email] 邮件监听器未开启');
      return;
    }

    if (!user || !pass) {
      logger.warn('[Email] 邮件监听器已开启，但缺少账号或密码，放弃启动');
      return;
    }

    this.client = new ImapFlow({
      host,
      port,
      secure: true,
      auth: { user, pass },
      logger: false,
    });

    try {
      await this.client.connect();
      logger.info('[Email] IMAP 连接成功，开始监听收件箱...');

      const intervalSec = Math.max(Number(process.env.EMAIL_POLL_SECONDS) || 300, 30);
      this.timer = setInterval(() => this.pollEmails(), intervalSec * 1000);
      this.pollEmails();
    } catch (e) {
      logger.error('[Email] IMAP 连接失败', e);
    }
  }

  // 单封邮件处理：解析 → AI 抽取 → 去重落库 →（订舱确认 / 自动建单 / 待人工确认）
  async processOne(msg, mail, uidValidity) {
    const messageId = `${uidValidity}-${msg.uid}`;
    const exists = await EmailTask.findOne({ where: { messageId }, attributes: ['id'] });
    if (exists) return; // 已处理过，去重

    const from = (mail.from && mail.from.addresses && mail.from.addresses[0]) || {};
    const fromEmail = (from.address || 'unknown@unknown').toLowerCase();
    const fromName = from.name || '';
    const subject = mail.subject || '(无主题)';
    const bodyText =
      mail.text ||
      (mail.html
        ? String(mail.html)
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
        : '');
    const receivedAt = mail.date || new Date();

    const ai = await aiService.parseIncomingEmail(subject, bodyText);
    logger.info(`[Email] 解析邮件: ${subject} intent=${ai.intent} confidence=${ai.confidence}`);

    // 发件人匹配客户（大小写不敏感）
    const customer = await Customer.findOne({
      where: { email: fromEmail, status: 'active' },
    }).catch(() => null);

    // 订舱确认：命中已有订单 → 推进订舱节点（复用状态机，含跟踪节点与状态派生）
    if (ai.intent === 'booking_confirmation' && ai.orderNo) {
      const order = await Order.findOne({ where: { orderNo: ai.orderNo } });
      if (order) {
        const r = await orderService.advanceOne(order, 'booked', '邮件系统', { strict: false });
        logger.info(`[Email] 订舱确认推进订单 ${order.orderNo}: ${r.ok ? '成功' : r.message}`);
        await this.saveTask({
          messageId,
          fromEmail,
          fromName,
          subject,
          bodyText,
          receivedAt,
          ai,
          customer,
          status: 'converted',
          orderId: order.id,
          attachmentsMeta: this.saveAttachments(mail.attachments),
        });
        await this.client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true });
        return;
      }
      // 订单号未命中 → 落待确认队列走人工
    }

    // 自动建单：置信度达标 + 匹配到客户 + 有建单信号 → 建 draft 订单
    const orderFields = pickOrderFields(ai.order);
    const canAutoCreate =
      ai.confidence >= this.autoCreateThreshold && customer && hasOrderSignal(orderFields);

    let status = 'pending';
    let orderId = null;
    if (canAutoCreate) {
      const t = await sequelize.transaction();
      try {
        const order = await Order.create(
          {
            ...orderFields,
            customerId: customer.id,
            orderNo: genCode('SO'),
            status: 'draft',
            groupId: customer.groupId,
            remark: `邮件自动建单：${subject}`,
          },
          { transaction: t }
        );
        orderId = order.id;
        status = 'auto_created';
        await t.commit();
        logger.info(`[Email] 自动建单成功 ${order.orderNo}（客户 ${customer.name}）`);
      } catch (e) {
        await t.rollback();
        logger.error('[Email] 自动建单失败，转人工确认', e);
        status = 'pending';
        orderId = null;
      }
    }

    await this.saveTask({
      messageId,
      fromEmail,
      fromName,
      subject,
      bodyText,
      receivedAt,
      ai,
      customer,
      status,
      orderId,
      attachmentsMeta: this.saveAttachments(mail.attachments),
    });
    await this.client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true });
  }

  // 附件落盘（扩展名白名单过滤），返回元数据 JSON 字符串
  saveAttachments(attachments) {
    if (!Array.isArray(attachments) || !attachments.length) return null;
    const meta = [];
    try {
      if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      for (const att of attachments) {
        if (!att.content) continue;
        const ext = path.extname(att.filename || '').toLowerCase();
        if (!ALLOWED_EXT.has(ext)) continue;
        const filename = `${uuidv4()}${ext || '.bin'}`;
        fs.writeFileSync(path.join(UPLOAD_DIR, filename), att.content);
        meta.push({
          filename: att.filename || filename,
          size: att.size || att.content.length,
          path: path.join(UPLOAD_DIR, filename),
          contentType: att.contentType || '',
        });
      }
    } catch (e) {
      logger.error('[Email] 附件保存失败', e);
    }
    return meta.length ? JSON.stringify(meta) : null;
  }

  async saveTask({
    messageId,
    fromEmail,
    fromName,
    subject,
    bodyText,
    receivedAt,
    ai,
    customer,
    status,
    orderId,
    attachmentsMeta,
  }) {
    try {
      const task = await EmailTask.create({
        messageId,
        fromEmail,
        fromName,
        subject: String(subject).slice(0, 200),
        bodyText,
        receivedAt,
        intent: ai.intent,
        confidence: ai.confidence,
        extractResult: JSON.stringify({ orderNo: ai.orderNo, order: ai.order }),
        status,
        customerId: customer ? customer.id : null,
        orderId,
        attachments: attachmentsMeta,
        groupId: customer ? customer.groupId : null,
      });
      eventBus.emit('email.task_created', { emailTaskId: task.id, intent: ai.intent, status });
    } catch (e) {
      logger.error('[Email] 邮件任务落库失败', e);
    }
  }

  async pollEmails() {
    if (!this.client || !this.client.usable) return;
    if (this.polling) return; // 上轮未完成时跳过，防重入
    this.polling = true;

    let lock;
    try {
      lock = await this.client.getMailboxLock('INBOX');
      const uidValidity = lock.mailbox && lock.mailbox.uidValidity;
      const messages = await this.client.fetch({ seen: false }, { uid: true, source: true });
      for await (let msg of messages) {
        try {
          const mail = await simpleParser(msg.source);
          await this.processOne(msg, mail, uidValidity);
        } catch (e) {
          // 单封失败不影响整批
          logger.error('[Email] 单封邮件处理失败', e);
        }
      }
    } catch (e) {
      logger.error('[Email] 收取邮件错误', e);
    } finally {
      this.polling = false;
      if (lock) lock.release();
    }
  }

  async reload() {
    logger.info('[Email] 热重载邮件监听器...');
    await this.stop();
    this.polling = false;
    await this.init();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.client) {
      try {
        await this.client.logout();
      } catch (e) {
        /* 连接已断开时忽略 */
      }
      this.client = null;
    }
  }
}

module.exports = new EmailListenerService();
