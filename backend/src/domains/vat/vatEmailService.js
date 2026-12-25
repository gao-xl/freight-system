'use strict';

const fs = require('fs');
const nodemailer = require('nodemailer');
const { CompanyProfile, VatOperationLog } = require('../../models');
const { decryptSecret } = require('../../utils/crypto');
const { resolveArchiveFilePath } = require('./vatArchiveService');
const { round2 } = require('./vatRuleEngine');

async function sendVatInvoiceEmail(invoice, { toEmail, operatorId } = {}) {
  const target = String(toEmail || invoice.buyerEmail || '').trim();
  if (!target) {
    return { sent: false, skipped: true, reason: '购买方未配置收票邮箱' };
  }
  const profile = await CompanyProfile.findOne();
  const host = String(profile?.smtpHost || '').trim();
  if (!host) {
    await invoice.update({ emailStatus: 'skipped', emailError: '系统尚未配置 SMTP 邮件服务器' });
    await VatOperationLog.create({
      invoiceId: invoice.id,
      action: 'send_email',
      channel: 'smtp',
      status: 'skipped',
      requestPayload: { to: target },
      errorMessage: 'SMTP 未配置',
      operatorId: operatorId || null,
    });
    return { sent: false, skipped: true, reason: '系统尚未配置 SMTP 邮件服务器' };
  }

  const port = Number(profile.smtpPort || 465);
  const user = String(profile.smtpUser || '').trim();
  const pass = profile.smtpPassEnc ? decryptSecret(profile.smtpPassEnc) : '';
  const from =
    String(profile.smtpFrom || '').trim() ||
    (user ? `${profile.companyName || '财务开票中心'} <${user}>` : '');

  const attachments = [];
  for (const [field, label] of [
    ['pdfLocalPath', 'pdf'],
    ['ofdLocalPath', 'ofd'],
    ['xmlLocalPath', 'xml'],
  ]) {
    const abs = resolveArchiveFilePath(invoice[field]);
    if (abs && fs.existsSync(abs)) {
      attachments.push({
        filename: `${invoice.taxInvoiceNo || invoice.invoiceNo}.${label}`,
        path: abs,
      });
    }
  }

  const typeText = invoice.vatInvoiceType === 'vat_special' ? '数电专票' : '数电普票';
  const kindText = invoice.invoiceKind === 'red' ? '红字' : '蓝字';
  const subject = `电子发票通知：${kindText}${typeText} ${invoice.taxInvoiceNo || invoice.invoiceNo}`;
  const text = [
    `尊敬的 ${invoice.buyerName || '客户'}：`,
    '',
    `您有一张新的增值税电子发票已开具，信息如下：`,
    `- 发票类型：${kindText}${typeText}`,
    `- 发票号码：${invoice.taxInvoiceNo || '-'}`,
    `- 开票日期：${invoice.issuedAt ? new Date(invoice.issuedAt).toISOString().slice(0, 10) : '-'}`,
    `- 价税合计：¥${round2(invoice.totalAmount).toFixed(2)}（不含税 ¥${round2(invoice.amount).toFixed(2)}，税额 ¥${round2(invoice.taxAmount).toFixed(2)}）`,
    invoice.invoiceRemark ? `- 备注：${invoice.invoiceRemark}` : '',
    '',
    attachments.length
      ? '发票版式文件已随本邮件附件发送，请查收并妥善保管。'
      : '如需版式文件请联系我司财务人员获取。',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: user ? { user, pass } : undefined,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
    });
    await transporter.sendMail({ from, to: target, subject, text, attachments });
    await invoice.update({
      emailStatus: 'sent',
      emailSentAt: new Date(),
      emailError: null,
    });
    await VatOperationLog.create({
      invoiceId: invoice.id,
      action: 'send_email',
      channel: 'smtp',
      status: 'success',
      requestPayload: { to: target, attachmentCount: attachments.length },
      operatorId: operatorId || null,
    });
    return { sent: true, to: target, attachmentCount: attachments.length };
  } catch (e) {
    await invoice.update({
      emailStatus: 'failed',
      emailError: e.message || '邮件发送失败',
    });
    await VatOperationLog.create({
      invoiceId: invoice.id,
      action: 'send_email',
      channel: 'smtp',
      status: 'failed',
      requestPayload: { to: target },
      errorMessage: e.message,
      operatorId: operatorId || null,
    });
    return { sent: false, skipped: false, reason: e.message };
  }
}

module.exports = { sendVatInvoiceEmail };
