'use strict';

const crypto = require('crypto');
const axios = require('axios');
const { Invoice, VatApiClient, VatOperationLog } = require('../../models');
const { decryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const { round2 } = require('./vatRuleEngine');
const { getActiveProvider } = require('./vatProviderRegistry');

const MAX_WEBHOOK_ATTEMPTS = 5;

function buildWebhookPayload(invoice) {
  return {
    event: `vat_invoice.${invoice.vatStatus}`,
    timestamp: new Date().toISOString(),
    data: {
      id: invoice.id,
      invoiceNo: invoice.invoiceNo,
      idempotencyKey: invoice.idempotencyKey || null,
      taxInvoiceNo: invoice.taxInvoiceNo || null,
      taxSerialNo: invoice.taxSerialNo || null,
      vatInvoiceType: invoice.vatInvoiceType,
      invoiceKind: invoice.invoiceKind,
      vatStatus: invoice.vatStatus,
      amount: round2(invoice.amount),
      taxAmount: round2(invoice.taxAmount),
      totalAmount: round2(invoice.totalAmount),
      currency: invoice.currency,
      issuedAt: invoice.issuedAt || null,
      issueError: invoice.issueError || null,
      redConfirmNo: invoice.redConfirmNo || null,
      files: {
        pdf: invoice.pdfLocalPath
          ? `/api/v1/open/vat-invoices/${invoice.invoiceNo}/files/pdf`
          : invoice.pdfUrl || null,
        ofd: invoice.ofdLocalPath
          ? `/api/v1/open/vat-invoices/${invoice.invoiceNo}/files/ofd`
          : invoice.ofdUrl || null,
        xml: invoice.xmlLocalPath
          ? `/api/v1/open/vat-invoices/${invoice.invoiceNo}/files/xml`
          : invoice.xmlUrl || null,
      },
    },
  };
}

function signWebhookBody(bodyStr, secret) {
  return crypto
    .createHmac('sha256', secret || '')
    .update(bodyStr, 'utf8')
    .digest('hex');
}

async function dispatchClientWebhook(invoice) {
  if (!invoice || !invoice.webhookUrl) {
    return { sent: false, skipped: true };
  }
  const { config } = await getActiveProvider();
  const allowPrivate = Boolean(config.allowPrivateWebhook);
  let clientSecret = '';
  if (invoice.apiClientId) {
    const client = await VatApiClient.findByPk(invoice.apiClientId);
    if (client?.webhookSecretEnc) clientSecret = decryptSecret(client.webhookSecretEnc) || '';
  }

  const payload = buildWebhookPayload(invoice);
  const bodyStr = JSON.stringify(payload);
  const signature = signWebhookBody(bodyStr, clientSecret);
  const attempts = (Number(invoice.webhookAttempts) || 0) + 1;

  try {
    await assertSafeUrl(invoice.webhookUrl, { allowPrivate });
    const resp = await axios.post(invoice.webhookUrl, bodyStr, {
      timeout: 8000,
      headers: {
        'Content-Type': 'application/json',
        'X-Vat-Event': payload.event,
        'X-Vat-Signature': signature,
        'X-Vat-Timestamp': payload.timestamp,
      },
    });
    await invoice.update({
      webhookStatus: 'sent',
      webhookAttempts: attempts,
      webhookLastError: null,
      webhookNextRetryAt: null,
    });
    await VatOperationLog.create({
      invoiceId: invoice.id,
      action: 'client_webhook',
      channel: 'webhook',
      status: 'success',
      requestPayload: { url: invoice.webhookUrl, event: payload.event, attempt: attempts },
      responsePayload: { httpStatus: resp.status },
      apiClientId: invoice.apiClientId || null,
    });
    return { sent: true, status: resp.status };
  } catch (e) {
    const exhausted = attempts >= MAX_WEBHOOK_ATTEMPTS;
    const delayMin = Math.min(60, Math.pow(2, attempts));
    const nextRetry = exhausted ? null : new Date(Date.now() + delayMin * 60 * 1000);
    await invoice.update({
      webhookStatus: exhausted ? 'failed' : 'retrying',
      webhookAttempts: attempts,
      webhookLastError: e.message || '回调失败',
      webhookNextRetryAt: nextRetry,
    });
    await VatOperationLog.create({
      invoiceId: invoice.id,
      action: 'client_webhook',
      channel: 'webhook',
      status: 'failed',
      requestPayload: { url: invoice.webhookUrl, attempt: attempts },
      errorMessage: e.message,
      apiClientId: invoice.apiClientId || null,
    });
    return { sent: false, retrying: !exhausted, error: e.message };
  }
}

async function retryPendingWebhooks() {
  const { Op } = require('sequelize');
  const rows = await Invoice.findAll({
    where: {
      webhookStatus: 'retrying',
      webhookNextRetryAt: { [Op.lte]: new Date() },
    },
    limit: 20,
  });
  for (const inv of rows) {
    await dispatchClientWebhook(inv);
  }
  return rows.length;
}

module.exports = {
  buildWebhookPayload,
  signWebhookBody,
  dispatchClientWebhook,
  retryPendingWebhooks,
};
