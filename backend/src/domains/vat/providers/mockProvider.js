'use strict';

const crypto = require('crypto');
const BaseVatProvider = require('./baseProvider');
const { generateMockTaxInvoiceNo, round2 } = require('../vatRuleEngine');
const { archiveMockBundle } = require('../vatArchiveService');

// 沙箱模拟通道：完整实现蓝字/异步轮询/失败触发/红冲/真实版式文件生成/Webhook HMAC 验签
class MockVatProvider extends BaseVatProvider {
  constructor(config = {}) {
    super({ ...config, providerCode: 'mock' });
  }

  async issueBlue(invoice) {
    const marker = `${invoice.remark || ''} ${invoice.invoiceRemark || ''} ${invoice.buyerName || ''}`;
    if (marker.includes('[MOCK_FAIL]')) {
      return {
        status: 'issue_failed',
        errorMessage: '沙箱模拟开票失败（命中 [MOCK_FAIL] 测试标记）',
        raw: { mock: true, code: 'E_MOCK_FAIL', message: 'simulated failure' },
      };
    }

    if (marker.includes('[MOCK_ASYNC]')) {
      return {
        status: 'issuing',
        taxSerialNo: invoice.taxSerialNo,
        raw: { mock: true, code: 'MOCK_PROCESSING', message: '开票受理中，等待回调或轮询' },
      };
    }

    const taxInvoiceNo = generateMockTaxInvoiceNo(new Date());
    const issuedAt = new Date();
    const files = await archiveMockBundle({
      ...(typeof invoice.toJSON === 'function' ? invoice.toJSON() : invoice),
      taxInvoiceNo,
      issuedAt,
      providerCode: 'mock',
    });

    return {
      status: 'issued',
      taxInvoiceNo,
      issuedAt,
      pdfLocalPath: files.pdfLocalPath,
      ofdLocalPath: files.ofdLocalPath,
      xmlLocalPath: files.xmlLocalPath,
      raw: { mock: true, code: '0000', message: '沙箱模拟签发成功', taxInvoiceNo },
    };
  }

  async queryStatus(invoice) {
    const taxInvoiceNo = invoice.taxInvoiceNo || generateMockTaxInvoiceNo(new Date());
    const issuedAt = invoice.issuedAt || new Date();
    const files = await archiveMockBundle({
      ...(typeof invoice.toJSON === 'function' ? invoice.toJSON() : invoice),
      taxInvoiceNo,
      issuedAt,
      providerCode: 'mock',
    });

    return {
      status: 'issued',
      taxInvoiceNo,
      issuedAt,
      pdfLocalPath: files.pdfLocalPath,
      ofdLocalPath: files.ofdLocalPath,
      xmlLocalPath: files.xmlLocalPath,
      raw: { mock: true, code: '0000', message: '异步轮询已签发', taxInvoiceNo },
    };
  }

  async issueRed(redInvoice, originalInvoice) {
    const taxInvoiceNo = generateMockTaxInvoiceNo(new Date());
    const redConfirmNo = `HZQRD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.floor(100000 + Math.random() * 900000)}`;
    const issuedAt = new Date();
    const files = await archiveMockBundle({
      ...(typeof redInvoice.toJSON === 'function' ? redInvoice.toJSON() : redInvoice),
      taxInvoiceNo,
      redConfirmNo,
      issuedAt,
      invoiceKind: 'red',
      providerCode: 'mock',
    });

    return {
      status: 'issued',
      taxInvoiceNo,
      redConfirmNo,
      issuedAt,
      pdfLocalPath: files.pdfLocalPath,
      ofdLocalPath: files.ofdLocalPath,
      xmlLocalPath: files.xmlLocalPath,
      raw: {
        mock: true,
        code: '0000',
        message: '沙箱模拟红冲成功',
        taxInvoiceNo,
        redConfirmNo,
        originalTaxInvoiceNo: originalInvoice?.taxInvoiceNo || null,
        totalAmount: round2(redInvoice.totalAmount),
      },
    };
  }

  verifyWebhook(req) {
    const secret = String(this.config.appSecret || 'mock-webhook-secret').trim();
    const sig = req.headers?.['x-mock-signature'];
    if (!secret) {
      return { ok: false, reason: 'Mock 回调密钥未配置' };
    }
    if (!sig) {
      return { ok: false, reason: '缺少 Mock 回调签名' };
    }
    const expected = crypto
      .createHmac('sha256', secret)
      .update(JSON.stringify(req.body || {}))
      .digest('hex');
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, reason: 'Mock 回调签名无效' };
    }
    return { ok: true, payload: req.body || {} };
  }

  async testConnection() {
    return {
      ok: true,
      message: '沙箱模拟通道连接正常（本地签发 + 真实 PDF/XML/OFD 归档）',
      providerCode: 'mock',
      environment: 'sandbox',
    };
  }
}

module.exports = MockVatProvider;
