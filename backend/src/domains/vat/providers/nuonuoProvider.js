'use strict';

const crypto = require('crypto');
const axios = require('axios');
const BaseVatProvider = require('./baseProvider');
const { assertSafeUrl } = require('../../../utils/ssrf');
const { round2 } = require('../vatRuleEngine');

// 诺诺网（Nuonuo）数电票开放平台标准协议适配器骨架
class NuonuoVatProvider extends BaseVatProvider {
  constructor(config = {}) {
    super({ ...config, providerCode: 'nuonuo' });
  }

  getEndpoint() {
    return (
      this.config.apiBaseUrl ||
      (this.config.environment === 'prod'
        ? 'https://sdk.nuonuo.com/open/v1/services'
        : 'https://sandbox.nuonuocs.cn/open/v1/services')
    );
  }

  assertCredentials() {
    if (!this.config.appKey || !this.config.appSecret) {
      throw new Error('诺诺网通道尚未配置 AppKey / AppSecret');
    }
    if (!this.config.taxNo) {
      throw new Error('诺诺网通道尚未配置销方税号（taxNo）');
    }
  }

  buildSign({ method, senid, nonce, timestamp, bodyStr }) {
    const raw = `a=services&l=v1&p=open&k=${this.config.appKey}&i=${senid}&n=${nonce}&t=${timestamp}&f=${bodyStr}`;
    return crypto
      .createHmac('sha1', this.config.appSecret || '')
      .update(raw)
      .digest('base64');
  }

  buildBluePayload(invoice) {
    let items = [];
    try {
      items = typeof invoice.items === 'string' ? JSON.parse(invoice.items) : invoice.items || [];
    } catch {
      items = [];
    }
    return {
      order: {
        buyerName: invoice.buyerName,
        buyerTaxNum: invoice.buyerTaxNo || '',
        buyerTel: '',
        buyerAddress: invoice.buyerAddressPhone || '',
        buyerAccount: invoice.buyerBankAccount || '',
        email: invoice.buyerEmail || '',
        salerTaxNum: invoice.sellerTaxNo || this.config.taxNo,
        salerTel: '',
        salerAddress: invoice.sellerAddressPhone || '',
        salerAccount: invoice.sellerBankAccount || '',
        orderNo: invoice.taxSerialNo,
        invoiceDate: new Date().toISOString().slice(0, 19).replace('T', ' '),
        clerk: this.config.drawer || '开票员',
        checker: this.config.checker || '',
        payee: this.config.payee || '',
        invoiceType: '1', // 蓝票
        invoiceLine: invoice.vatInvoiceType === 'vat_special' ? 'bs' : 'pc', // bs=数电专票 pc=数电普票
        remark: invoice.invoiceRemark || invoice.remark || '',
        invoiceDetail: items.map((it) => ({
          goodsName: it.itemName || it.description || '货运代理服务',
          goodsCode: it.taxCode || '3040407990000000000',
          withTaxFlag: '0',
          taxRate: it.isExempt ? '0' : String((Number(it.taxRate ?? it.sl ?? 0) / 100).toFixed(2)),
          price: String(round2(it.unitPrice ?? it.amount).toFixed(2)),
          num: String(it.quantity ?? 1),
          taxExcludedAmount: String(round2(it.netAmount ?? it.amount).toFixed(2)),
          tax: String(round2(it.taxAmount ?? 0).toFixed(2)),
          taxIncludedAmount: String(
            round2(it.totalAmount ?? Number(it.amount || 0) + Number(it.taxAmount || 0)).toFixed(2)
          ),
          favouredPolicyFlag: it.isExempt ? '1' : '0',
          zeroRateFlag: it.taxZeroFlag || (it.isExempt ? '1' : ''),
          unit: it.unit || '票',
        })),
      },
    };
  }

  async callApi(method, content) {
    this.assertCredentials();
    const url = this.getEndpoint();
    await assertSafeUrl(url, { allowPrivate: Boolean(this.config.allowPrivateWebhook) });
    const bodyStr = JSON.stringify(content);
    const senid = crypto.randomUUID().replace(/-/g, '');
    const nonce = String(Math.floor(10000000 + Math.random() * 89999999));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sign = this.buildSign({ method, senid, nonce, timestamp, bodyStr });

    const resp = await axios.post(url, bodyStr, {
      timeout: 15000,
      params: { senid, nonce, timestamp, appkey: this.config.appKey },
      headers: {
        'Content-Type': 'application/json',
        'X-Nuonuo-Sign': sign,
        accessToken: this.config.authToken || '',
        userTax: this.config.taxNo,
        method: method,
      },
    });
    return resp.data;
  }

  async issueBlue(invoice) {
    try {
      const data = await this.callApi(
        'nuonuo.ElectronInvoice.requestBillingNew',
        this.buildBluePayload(invoice)
      );
      if (data?.code === 'E0000') {
        return {
          status: 'issuing',
          taxSerialNo: data.result?.invoiceSerialNum || invoice.taxSerialNo,
          raw: data,
        };
      }
      return {
        status: 'issue_failed',
        errorMessage: data?.describe || '诺诺开票受理失败',
        raw: data,
      };
    } catch (e) {
      return {
        status: 'issue_failed',
        errorMessage: e.message || '诺诺接口请求失败',
        raw: { error: e.message },
      };
    }
  }

  async queryStatus(invoice) {
    const data = await this.callApi('nuonuo.ElectronInvoice.queryInvoiceResult', {
      serialNos: [invoice.taxSerialNo],
      orderNos: [invoice.invoiceNo],
    });
    const item = Array.isArray(data?.result) ? data.result[0] : null;
    if (item && String(item.status) === '2') {
      return {
        status: 'issued',
        taxInvoiceNo: item.allElectronicInvoiceNumber || item.invoiceNo,
        issuedAt: item.invoiceTime ? new Date(Number(item.invoiceTime)) : new Date(),
        pdfUrl: item.pdfUrl || null,
        ofdUrl: item.ofdUrl || null,
        xmlUrl: item.xmlUrl || null,
        raw: data,
      };
    }
    if (item && ['22', '24'].includes(String(item.status))) {
      return { status: 'issue_failed', errorMessage: item.failCause || '诺诺开票失败', raw: data };
    }
    return { status: 'issuing', raw: data };
  }

  async issueRed(redInvoice, originalInvoice) {
    try {
      const data = await this.callApi('nuonuo.ElectronInvoice.saveInvoiceRedConfirm', {
        applySource: '0',
        blueInvoiceNumber: originalInvoice?.taxInvoiceNo || '',
        sellerTaxNo: this.config.taxNo,
        redReason: redInvoice.redReasonCode || '01',
        detail: [],
      });
      if (data?.code === 'E0000') {
        return {
          status: 'issuing',
          redConfirmNo: data.result?.billNo || null,
          taxSerialNo: data.result?.serialNo || redInvoice.taxSerialNo,
          raw: data,
        };
      }
      return {
        status: 'issue_failed',
        errorMessage: data?.describe || '诺诺红字申请失败',
        raw: data,
      };
    } catch (e) {
      return { status: 'issue_failed', errorMessage: e.message, raw: { error: e.message } };
    }
  }

  verifyWebhook(req) {
    const secret = String(this.config.appSecret || '').trim();
    if (!secret) return { ok: false, reason: '诺诺回调密钥未配置' };
    const sig = req.headers?.['x-nuonuo-sign'] || req.headers?.['x-webhook-signature'];
    if (!sig) return { ok: false, reason: '缺少诺诺回调签名' };
    const body = req.body || {};
    const expected = crypto.createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: '诺诺回调签名无效' };
    }
    const serialNo = body.invoiceSerialNum || body.c_fpqqlsh || body.serialNo;
    if (!serialNo) return { ok: false, reason: '缺少诺诺回调流水号' };
    return {
      ok: true,
      payload: {
        taxSerialNo: serialNo,
        status: body.c_status === '2' || body.status === '2' ? 'issued' : 'issuing',
        taxInvoiceNo: body.allElectronicInvoiceNumber || body.c_fphm || body.invoiceNo,
        pdfUrl: body.pdfUrl || body.c_url || null,
        ofdUrl: body.ofdUrl || null,
        xmlUrl: body.xmlUrl || null,
        errorMessage: body.failCause || null,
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
        message: `诺诺网配置校验通过（${this.config.environment}），实际开票将请求 ${url}`,
        providerCode: 'nuonuo',
      };
    } catch (e) {
      return { ok: false, message: e.message, providerCode: 'nuonuo' };
    }
  }
}

module.exports = NuonuoVatProvider;
