'use strict';

// PDF 渲染基础测试（纯 pdfkit，无需 Chromium）
const { test } = require('node:test');
const assert = require('node:assert');
const { renderPdfBuffer } = require('../src/services/pdfRenderer');
const {
  renderBookingPdf,
  renderBlConfirmPdf,
  renderDebitNotePdf,
  renderStatementPdf,
} = require('../src/domains/document/pdfTemplates');

function assertValidPdf(buf, label) {
  assert.ok(Buffer.isBuffer(buf) && buf.length > 400, `${label} PDF 体积异常: ${buf?.length}`);
  assert.equal(buf.subarray(0, 4).toString('ascii'), '%PDF', `${label} PDF 头校验失败`);
}

test('PDF-1: pdfkit 渲染基础 PDF Buffer 非空且为有效 PDF 头', async () => {
  const buf = await renderPdfBuffer((doc) => {
    doc.fontSize(16).text('DEBIT NOTE / 费用通知单', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(10).text('OCEAN FREIGHT USD 1,250.00 + CNY 300.00');
  });
  assertValidPdf(buf, 'base');
});

test('PDF-2: renderBookingPdf 生成有效订舱确认书 PDF', async () => {
  const buf = await renderBookingPdf({
    order: {
      orderNo: 'SO260101001',
      bookingNo: 'COSU998877',
      originPort: 'SHANGHAI',
      destPort: 'LOS ANGELES',
      carrier: 'COSCO',
      vessel: 'COSCO SHIPPING UNIVERSE',
      voyage: '024E',
      etd: '2026-05-01',
    },
    customer: { name: 'ABC TRADING CO.' },
    containers: [
      { containerNo: 'CSNU1234567', sizeType: '40HQ', sealNo: 'SL001', vgmWeight: 22.5 },
    ],
  });
  assertValidPdf(buf, 'booking');
});

test('PDF-3: renderBlConfirmPdf 生成有效提单确认件 PDF', async () => {
  const buf = await renderBlConfirmPdf({
    order: { orderNo: 'SO260101001', originPort: 'SHANGHAI', destPort: 'ROTTERDAM' },
    customer: { name: 'ABC TRADING CO.' },
    bl: {
      blNo: 'MBL2601001',
      blType: 'master',
      shipperName: 'ABC',
      consigneeName: 'XYZ',
      cargoDesc: 'MACHINERY',
    },
    containers: [],
  });
  assertValidPdf(buf, 'bl');
});

test('PDF-4: renderDebitNotePdf 生成有效账单 Debit Note PDF', async () => {
  const buf = await renderDebitNotePdf({
    order: {
      orderNo: 'SO260101001',
      mblNo: 'MBL2601001',
      originPort: 'SHANGHAI',
      destPort: 'HAMBURG',
    },
    customer: { name: 'ABC TRADING CO.' },
    items: [
      {
        description: 'Ocean Freight',
        unitPrice: 1200,
        quantity: 2,
        unitType: '箱',
        currency: 'USD',
        amount: 2400,
        paidAmount: 0,
      },
    ],
    totalsByCurrency: { USD: { total: 2400, paid: 0, balance: 2400 } },
  });
  assertValidPdf(buf, 'debit-note');
});

test('PDF-5: renderStatementPdf 生成有效客户月度对账单 PDF', async () => {
  const buf = await renderStatementPdf({
    customer: { code: 'C001', name: 'ABC TRADING CO.' },
    month: '2026-05',
    items: [
      {
        orderId: 1,
        order: { orderNo: 'SO260101001' },
        description: 'THC',
        currency: 'CNY',
        amount: 1500,
        paidAmount: 500,
        dueDate: '2026-05-20',
      },
    ],
    totalsByCurrency: { CNY: { total: 1500, paid: 500, balance: 1000 } },
  });
  assertValidPdf(buf, 'statement');
});
