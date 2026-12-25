'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ExcelJS = require('exceljs');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-vat-auto-secret';

const {
  validateTaxNo,
  calcLineAmounts,
  validateVatCompliance,
  splitInvoicePlan,
  matchTaxClassification,
  buildFreightInvoiceRemark,
  amountToChineseUpper,
  generateMockTaxInvoiceNo,
} = require('../src/domains/vat/vatRuleEngine');
const {
  buildImportTemplateBuffer,
  parseAndValidateImportBuffer,
  buildEtaxBatchExportBuffer,
  parseEtaxResultBuffer,
} = require('../src/domains/vat/vatExcelService');
const MockVatProvider = require('../src/domains/vat/providers/mockProvider');
const { resolveArchiveFilePath } = require('../src/domains/vat/vatArchiveService');
const { computeSignature, verifyClientRequest } = require('../src/middleware/openApiAuth');

test('vatRuleEngine: 税号校验（数电专票必填，普票可选，格式 15/18/20 位）', () => {
  assert.equal(validateTaxNo('', 'vat_special').valid, false);
  assert.equal(validateTaxNo('', 'vat_normal').valid, true);
  assert.equal(validateTaxNo('91370200MA3DEMO01X', 'vat_special').valid, true);
  assert.equal(validateTaxNo('12345', 'vat_special').valid, false);
});

test('vatRuleEngine: 价税分离与正算精确到分', () => {
  const excl = calcLineAmounts({ amount: 1000, taxRate: 6, priceIncludesTax: false });
  assert.deepEqual(excl, { netAmount: 1000, taxAmount: 60, totalAmount: 1060, taxRate: 6 });

  const incl = calcLineAmounts({ amount: 1060, taxRate: 6, priceIncludesTax: true });
  assert.equal(incl.totalAmount, 1060);
  assert.equal(incl.netAmount, 1000);
  assert.equal(incl.taxAmount, 60);

  const exempt = calcLineAmounts({ amount: 500, taxRate: 6, isExempt: true });
  assert.deepEqual(exempt, { netAmount: 500, taxAmount: 0, totalAmount: 500, taxRate: 0 });
});

test('vatRuleEngine: 免税项禁止开具数电专票，开启自动拆票时拆为专票+普票', () => {
  const lines = [
    {
      description: '代理报关费',
      taxCode: '3040407020000000000',
      netAmount: 1000,
      taxRate: 6,
      taxAmount: 60,
      totalAmount: 1060,
      isExempt: false,
    },
    {
      description: '国际海运代理',
      taxCode: '3040407040000000000',
      netAmount: 2000,
      taxRate: 0,
      taxAmount: 0,
      totalAmount: 2000,
      isExempt: true,
    },
  ];

  const bad = validateVatCompliance({
    vatInvoiceType: 'vat_special',
    lines,
    buyerName: '青岛贸易公司',
    buyerTaxNo: '91370200MA3DEMO01X',
  });
  assert.equal(bad.ok, false);
  assert.match(bad.errors.join('；'), /免税/);

  assert.throws(
    () => splitInvoicePlan({ lines, desiredVatType: 'vat_special', allowAutoSplit: false }),
    { status: 400 }
  );

  const plans = splitInvoicePlan({ lines, desiredVatType: 'vat_special', allowAutoSplit: true });
  assert.equal(plans.length, 2);
  assert.equal(plans[0].vatInvoiceType, 'vat_special');
  assert.equal(plans[0].totalAmount, 1060);
  assert.equal(plans[1].vatInvoiceType, 'vat_normal');
  assert.equal(plans[1].totalAmount, 2000);
});

test('vatRuleEngine: 单张限额自动拆票（含单行超限拆分，总金额守恒）', () => {
  const lines = [
    {
      description: '大额运费',
      taxCode: '3010101020200000000',
      quantity: 10,
      netAmount: 100000,
      taxRate: 9,
      taxAmount: 9000,
      totalAmount: 109000,
      isExempt: false,
    },
  ];
  const plans = splitInvoicePlan({
    lines,
    desiredVatType: 'vat_special',
    singleInvoiceLimit: 50000,
    allowAutoSplit: true,
  });
  assert.equal(plans.length, 3);
  const sumTotal = Number(plans.reduce((s, p) => s + p.totalAmount, 0).toFixed(2));
  assert.equal(sumTotal, 109000);
  for (const p of plans) assert.ok(p.totalAmount <= 50000);
});

test('vatRuleEngine: 货代备注栏拼装与税收分类编码匹配', () => {
  const intl = matchTaxClassification({
    category: 'ocean_freight',
    transportScope: 'international',
  });
  assert.equal(intl.code, '3040407040000000000');
  assert.equal(intl.isExempt, true);

  const domestic = matchTaxClassification({
    category: 'transport_fee',
    transportScope: 'domestic',
  });
  assert.equal(domestic.code, '3010101020200000000');
  assert.equal(domestic.defaultTaxRate, 9);

  const remark = buildFreightInvoiceRemark({
    orderNos: ['ORD-001', 'ORD-002'],
    blNos: ['BL12345'],
    vesselVoyages: ['COSCO/001E'],
    originalCurrency: 'USD',
    originalAmount: 1000,
    exchangeRate: 7.2,
  });
  assert.match(remark, /订单:ORD-001,ORD-002/);
  assert.match(remark, /提单:BL12345/);
  assert.match(remark, /原币:USD 1000.00 汇率:7.2000/);

  assert.equal(amountToChineseUpper(1060), '壹仟零陆拾元整');
  assert.match(generateMockTaxInvoiceNo(), /^\d{20}$/);
});

test('vatExcelService: 导入模板生成解析回环 + 电子税务局双 Sheet 导出与结果回导', async () => {
  const tplBuf = await buildImportTemplateBuffer();
  assert.ok(tplBuf.length > 0);

  const parsed = await parseAndValidateImportBuffer(tplBuf);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.groups.length, 2);
  assert.equal(parsed.groups[0].vatInvoiceType, 'vat_special');
  assert.equal(parsed.groups[0].totalAmount, 1060);
  assert.equal(parsed.groups[1].vatInvoiceType, 'vat_normal');
  assert.equal(parsed.groups[1].totalAmount, 14400); // 2000 USD * 7.2

  const exportBuf = await buildEtaxBatchExportBuffer([
    {
      invoiceNo: 'AR-001',
      taxSerialNo: 'ETX001',
      vatInvoiceType: 'vat_special',
      buyerName: '青岛测试贸易',
      buyerTaxNo: '91370200MA3DEMO01X',
      amount: 1000,
      taxRate: 6,
      items: JSON.stringify([
        {
          itemName: '*经纪代理服务*代理报关服务',
          taxCode: '3040407020000000000',
          unit: '票',
          quantity: 1,
          unitPrice: 1000,
          netAmount: 1000,
          taxRate: 6,
        },
      ]),
    },
  ]);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(exportBuf);
  assert.equal(wb.worksheets[0].name, '1-发票基本信息');
  assert.equal(wb.worksheets[1].name, '2-发票明细信息');
  assert.equal(wb.worksheets[0].rowCount, 2);
  assert.equal(wb.worksheets[1].rowCount, 2);

  // 构造结果回导 Excel
  const resWb = new ExcelJS.Workbook();
  const rws = resWb.addWorksheet('开具结果');
  rws.addRow(['发票流水号', '数电票号码', '开票日期', '价税合计', '开票状态']);
  rws.addRow(['ETX001', '26372000000000000001', '2026-12-22', 1060, '开具成功']);
  const resBuf = Buffer.from(await resWb.xlsx.writeBuffer());
  const results = await parseEtaxResultBuffer(resBuf);
  assert.equal(results.length, 1);
  assert.equal(results[0].serialNo, 'ETX001');
  assert.equal(results[0].taxInvoiceNo, '26372000000000000001');
  assert.equal(results[0].totalAmount, 1060);
});

test('MockVatProvider: 蓝字签发生成真实 PDF/XML/OFD、[MOCK_FAIL]/[MOCK_ASYNC] 与红冲', async () => {
  const provider = new MockVatProvider({ providerCode: 'mock' });
  const baseInv = {
    invoiceNo: 'AR-MOCK-1',
    taxSerialNo: 'SER-MOCK-1',
    vatInvoiceType: 'vat_special',
    invoiceKind: 'blue',
    buyerName: '青岛模拟客户有限公司',
    buyerTaxNo: '91370200MA3DEMO01X',
    sellerName: '青岛货代有限公司',
    sellerTaxNo: '91370200MA3SELLER1',
    amount: 1000,
    taxAmount: 60,
    totalAmount: 1060,
    invoiceRemark: '订单:ORD-MOCK',
    items: JSON.stringify([
      {
        itemName: '*经纪代理服务*代理报关服务',
        taxCode: '3040407020000000000',
        quantity: 1,
        unitPrice: 1000,
        netAmount: 1000,
        taxRate: 6,
        taxAmount: 60,
        totalAmount: 1060,
      },
    ]),
  };

  const issued = await provider.issueBlue(baseInv);
  assert.equal(issued.status, 'issued');
  assert.match(issued.taxInvoiceNo, /^\d{20}$/);

  const createdFiles = [issued.pdfLocalPath, issued.xmlLocalPath, issued.ofdLocalPath];
  for (const rel of createdFiles) {
    const abs = resolveArchiveFilePath(rel);
    assert.ok(abs && fs.existsSync(abs), `应生成归档文件: ${rel}`);
  }

  const failed = await provider.issueBlue({ ...baseInv, remark: '[MOCK_FAIL]' });
  assert.equal(failed.status, 'issue_failed');

  const asyncRes = await provider.issueBlue({ ...baseInv, remark: '[MOCK_ASYNC]' });
  assert.equal(asyncRes.status, 'issuing');

  const red = await provider.issueRed(
    { ...baseInv, invoiceKind: 'red', amount: -1000, taxAmount: -60, totalAmount: -1060 },
    { taxInvoiceNo: issued.taxInvoiceNo }
  );
  assert.equal(red.status, 'issued');
  assert.match(red.redConfirmNo, /^HZQRD-/);
  assert.match(red.taxInvoiceNo, /^\d{20}$/);

  // 清理测试生成的临时归档文件
  for (const rel of [...createdFiles, red.pdfLocalPath, red.xmlLocalPath, red.ofdLocalPath]) {
    const abs = resolveArchiveFilePath(rel);
    if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
  }
});

test('openApiAuth: HMAC-SHA256 签名校验、防重放与密钥直验', () => {
  const secret = 'sk_test_secret_123456';
  const nowSec = String(Math.floor(Date.now() / 1000));
  const body = { idempotencyKey: 'KEY-1', buyerName: '测试公司' };
  const sig = computeSignature(secret, {
    method: 'POST',
    path: '/api/v1/open/vat-invoices',
    timestamp: nowSec,
    body,
  });

  const okRes = verifyClientRequest({}, secret, {
    method: 'POST',
    originalUrl: '/api/v1/open/vat-invoices',
    headers: { 'x-signature': sig, 'x-timestamp': nowSec },
    body,
  });
  assert.equal(okRes.ok, true);

  const expiredRes = verifyClientRequest({}, secret, {
    method: 'POST',
    originalUrl: '/api/v1/open/vat-invoices',
    headers: { 'x-signature': sig, 'x-timestamp': String(Number(nowSec) - 600) },
    body,
  });
  assert.equal(expiredRes.ok, false);

  const directRes = verifyClientRequest({}, secret, {
    method: 'POST',
    originalUrl: '/api/v1/open/vat-invoices',
    headers: { 'x-api-secret': secret },
    body,
  });
  assert.equal(directRes.ok, true);

  const badRes = verifyClientRequest({}, secret, {
    method: 'POST',
    originalUrl: '/api/v1/open/vat-invoices',
    headers: { 'x-api-secret': 'wrong-secret' },
    body,
  });
  assert.equal(badRes.ok, false);
});

test('vatArchiveService: 路径穿越防护', () => {
  assert.equal(resolveArchiveFilePath('../../.env'), null);
  assert.equal(resolveArchiveFilePath('..\\..\\package.json'), null);
});
