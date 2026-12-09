'use strict';

// PDF 渲染基础测试（纯 pdfkit，无需 Chromium）
const { test } = require('node:test');
const assert = require('node:assert');
const { renderPdfBuffer } = require('../src/services/pdfRenderer');

test('PDF-1: pdfkit 渲染基础 PDF Buffer 非空且为有效 PDF 头', async () => {
  const buf = await renderPdfBuffer((doc) => {
    doc.fontSize(16).text('DEBIT NOTE / 费用通知单', { align: 'left' });
    doc.moveDown(0.5);
    doc.fontSize(10).text('OCEAN FREIGHT USD 1,250.00 + CNY 300.00');
  });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 500, `PDF 体积异常: ${buf?.length}`);
  assert.equal(buf.subarray(0, 4).toString('ascii'), '%PDF');
});
