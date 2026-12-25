'use strict';

const crypto = require('crypto');
const axios = require('axios');
const BaseVatProvider = require('./baseProvider');
const { assertSafeUrl } = require('../../../utils/ssrf');
const { round2 } = require('../vatRuleEngine');

// 百望云（Baiwang）数电票开放平台标准协议适配器骨架
class BaiwangVatProvider extends BaseVatProvider {
  constructor(config = {}) {
    super({ ...config, providerCode: 'baiwang' });
  }

  getEndpoint() {
    return (
      this.config.apiBaseUrl ||
      (this.config.environment === 'prod'
        ? 'https://openapi.baiwang.com/router/rest'
        : 'https://sandbox-openapi.baiwang.com/router/rest')
    );
  }

  assertCredentials() {
    if (!this.config.appKey || !this.config.appSecret) {
      throw new Error('百望云通道尚未配置 AppKey / AppSecret');
    }
    if (!this.config.taxNo) {
      throw new Error('百望云通道尚未配置销方税号（taxNo）');
    }
  }

  buildSign(params, bodyStr) {
    const keys = Object.keys(params).sort();
    const kv = keys.map((k) => `${k}${params[k]}`).join('');
    const raw = `${this.config.appSecret}${kv}${bodyStr}${this.config.appSecret}`;
    return crypto.createHash('md5').update(raw, 'utf8').digest('hex').toUpperCase();
  }

  async callApi(method, payload) {
    this.assertCredentials();
    const url = this.getEndpoint();
    await assertSafeUrl(url, { allowPrivate: Boolean(this.config.allowPrivateWebhook) });
    const bodyStr = JSON.stringify(payload);
    const params = {
      method,
      appKey: this.config.appKey,
      token: this.config.authToken || '',
      timestamp: String(Date.now()),
      format: 'json',
      version: '1.0',
      type: 'sync',
    };
    params.sign = this.buildSign(params, bodyStr);

    const resp = await axios.post(url, bodyStr, {
      timeout: 15000,
      params,
      headers: { 'Content-Type': 'application/json' },
    });
    return resp.data;
  }

  async issueBlue(invoice) {
    try {
      let items = [];
      try {
        items = typeof invoice.items === 'string' ? JSON.parse(invoice.items) : invoice.items || [];
      } catch {
        items = [];
      }
      const data = await this.callApi('baiwang.s.output.invoice.issue', {
        sellerTaxNo: invoice.sellerTaxNo || this.config.taxNo,
        serialNo: invoice.taxSerialNo,
        invoiceTypeCode: invoice.vatInvoiceType === 'vat_special' ? '01' : '02',
        buyerName: invoice.buyerName,
        buyerTaxNo: invoice.buyerTaxNo || '',
        buyerAddressPhone: invoice.buyerAddressPhone || '',
        buyerBankAccount: invoice.buyerBankAccount || '',
        buyerEmail: invoice.buyerEmail || '',
        drawer: this.config.drawer || '开票员',
        checker: this.config.checker || '',
        payee: this.config.payee || '',
        remarks: invoice.invoiceRemark || invoice.remark || '',
        invoiceDetailsList: items.map((it) => ({
          goodsName: it.itemName || it.description || '货运代理服务',
          goodsCode: it.taxCode || '3040407990000000000',
          goodsUnit: it.unit || '票',
          goodsQuantity: String(it.quantity ?? 1),
          goodsPrice: String(round2(it.unitPrice ?? it.amount).toFixed(2)),
          goodsTotalPrice: String(round2(it.netAmount ?? it.amount).toFixed(2)),
          goodsTotalTax: String(round2(it.taxAmount ?? 0).toFixed(2)),
          goodsTaxRate: it.isExempt
            ? '0'
            : String((Number(it.taxRate ?? it.sl ?? 0) / 100).toFixed(2)),
          preferentialMarkFlag: it.isExempt ? '1' : '0',
        })),
      });
      if (data?.success && data?.model?.invoiceNo) {
        return {
          status: 'issued',
          taxInvoiceNo: data.model.invoiceNo,
          issuedAt: new Date(),
          pdfUrl: data.model.pdfUrl || null,
          ofdUrl: data.model.ofdUrl || null,
          xmlUrl: data.model.xmlUrl || null,
          raw: data,
        };
      }
      if (data?.success) {
        return { status: 'issuing', taxSerialNo: invoice.taxSerialNo, raw: data };
      }
      return {
        status: 'issue_failed',
        errorMessage: data?.errorResponse?.subMessage || '百望云开票失败',
        raw: data,
      };
    } catch (e) {
      return {
        status: 'issue_failed',
        errorMessage: e.message || '百望云接口请求失败',
        raw: { error: e.message },
      };
    }
  }

  async queryStatus(invoice) {
    const data = await this.callApi('baiwang.s.output.invoice.query', {
      sellerTaxNo: this.config.taxNo,
      serialNo: invoice.taxSerialNo,
    });
    const m = data?.model;
    if (m && m.invoiceNo) {
      return {
        status: 'issued',
        taxInvoiceNo: m.invoiceNo,
        issuedAt: m.invoiceDate ? new Date(m.invoiceDate) : new Date(),
        pdfUrl: m.pdfUrl || null,
        ofdUrl: m.ofdUrl || null,
        xmlUrl: m.xmlUrl || null,
        raw: data,
      };
    }
    return { status: 'issuing', raw: data };
  }

  async issueRed(redInvoice, originalInvoice) {
    try {
      const data = await this.callApi('baiwang.s.output.red.issue', {
        sellerTaxNo: this.config.taxNo,
        originalInvoiceNo: originalInvoice?.taxInvoiceNo || '',
        serialNo: redInvoice.taxSerialNo,
        redReason: redInvoice.redReasonCode || '01',
      });
      if (data?.success) {
        return {
          status: data?.model?.invoiceNo ? 'issued' : 'issuing',
          taxInvoiceNo: data?.model?.invoiceNo || null,
          redConfirmNo: data?.model?.redConfirmNo || null,
          raw: data,
        };
      }
      return {
        status: 'issue_failed',
        errorMessage: data?.errorResponse?.subMessage || '百望云红冲失败',
        raw: data,
      };
    } catch (e) {
      return { status: 'issue_failed', errorMessage: e.message, raw: { error: e.message } };
    }
  }

  verifyWebhook(req) {
    const secret = String(this.config.appSecret || '').trim();
    if (!secret) return { ok: false, reason: '百望云回调密钥未配置' };
    const sig = req.headers?.['x-baiwang-sign'] || req.headers?.['x-webhook-signature'];
    if (!sig) return { ok: false, reason: '缺少百望云回调签名' };
    const body = req.body || {};
    const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: '百望云回调签名无效' };
    }
    const serialNo = body.serialNo || body.taxSerialNo;
    if (!serialNo) return { ok: false, reason: '缺少百望云回调流水号' };
    return {
      ok: true,
      payload: {
        taxSerialNo: serialNo,
        status: body.invoiceNo ? 'issued' : 'issuing',
        taxInvoiceNo: body.invoiceNo || null,
        pdfUrl: body.pdfUrl || null,
        ofdUrl: body.ofdUrl || null,
        xmlUrl: body.xmlUrl || null,
      },
    };
  }

  async testConnection() {
    try {
      this.assertCredentials();
      const url = this.getEndpoint();
      await assertSafeUrl(url, { allowPrivate: Boolean(this.config.allowPrivateWebhook) });
      return {
        ok: true,
        message: `百望云配置校验通过（${this.config.environment}），实际开票将请求 ${url}`,
        providerCode: 'baiwang',
      };
    } catch (e) {
      return { ok: false, message: e.message, providerCode: 'baiwang' };
    }
  }
}

module.exports = BaiwangVatProvider;
