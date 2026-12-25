'use strict';

const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const axios = require('axios');
const { assertSafeUrl } = require('../../utils/ssrf');
const { amountToChineseUpper, round2 } = require('./vatRuleEngine');

const ARCHIVE_ROOT = path.resolve(__dirname, '../../../uploads/vat-invoices');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function resolveArchiveFilePath(relPath) {
  if (!relPath || typeof relPath !== 'string') return null;
  const cleaned = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleaned.includes('..')) return null;
  const abs = path.resolve(ARCHIVE_ROOT, cleaned);
  if (!abs.startsWith(ARCHIVE_ROOT + path.sep) && abs !== ARCHIVE_ROOT) return null;
  return abs;
}

function xmlEscape(val) {
  return String(val == null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function parseItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// 生成数电票标准结构 XML
function buildInvoiceXml(invoice) {
  const items = parseItems(invoice.items);
  const typeText =
    invoice.vatInvoiceType === 'vat_special'
      ? '电子发票（增值税专用发票）'
      : '电子发票（普通发票）';
  const issueDate = invoice.issuedAt
    ? new Date(invoice.issuedAt).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const itemXml = items
    .map(
      (it, idx) => `    <IssuItemInformation>
      <LineNumber>${idx + 1}</LineNumber>
      <ItemName>${xmlEscape(it.itemName || it.description || '货运代理服务')}</ItemName>
      <TaxClassificationCode>${xmlEscape(it.taxCode || '3040407990000000000')}</TaxClassificationCode>
      <Unit>${xmlEscape(it.unit || '票')}</Unit>
      <Quantity>${xmlEscape(it.quantity ?? 1)}</Quantity>
      <UnitPrice>${xmlEscape(it.unitPrice ?? it.amount ?? 0)}</UnitPrice>
      <Amount>${xmlEscape(round2(it.netAmount ?? it.amount).toFixed(2))}</Amount>
      <TaxRate>${xmlEscape((Number(it.taxRate ?? it.sl ?? 0) / 100).toFixed(2))}</TaxRate>
      <TaxAmount>${xmlEscape(round2(it.taxAmount ?? 0).toFixed(2))}</TaxAmount>
      <TotalAmount>${xmlEscape(round2(it.totalAmount ?? Number(it.amount || 0) + Number(it.taxAmount || 0)).toFixed(2))}</TotalAmount>
      <PreferentialPolicy>${xmlEscape(it.preferentialPolicy || '')}</PreferentialPolicy>
    </IssuItemInformation>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<EInvoice>
  <Header>
    <EInvoiceNumber>${xmlEscape(invoice.taxInvoiceNo || '')}</EInvoiceNumber>
    <InvoiceSerialNo>${xmlEscape(invoice.taxSerialNo || invoice.invoiceNo || '')}</InvoiceSerialNo>
    <InvoiceType>${xmlEscape(typeText)}</InvoiceType>
    <InvoiceKind>${xmlEscape(invoice.invoiceKind || 'blue')}</InvoiceKind>
    <IssueDate>${xmlEscape(issueDate)}</IssueDate>
    <RedConfirmNo>${xmlEscape(invoice.redConfirmNo || '')}</RedConfirmNo>
  </Header>
  <SellerInformation>
    <SellerName>${xmlEscape(invoice.sellerName || '')}</SellerName>
    <SellerIdNum>${xmlEscape(invoice.sellerTaxNo || '')}</SellerIdNum>
    <SellerAddrTel>${xmlEscape(invoice.sellerAddressPhone || '')}</SellerAddrTel>
    <SellerBankAcc>${xmlEscape(invoice.sellerBankAccount || '')}</SellerBankAcc>
  </SellerInformation>
  <BuyerInformation>
    <BuyerName>${xmlEscape(invoice.buyerName || '')}</BuyerName>
    <BuyerIdNum>${xmlEscape(invoice.buyerTaxNo || '')}</BuyerIdNum>
    <BuyerAddrTel>${xmlEscape(invoice.buyerAddressPhone || '')}</BuyerAddrTel>
    <BuyerBankAcc>${xmlEscape(invoice.buyerBankAccount || '')}</BuyerBankAcc>
  </BuyerInformation>
  <BasicInformation>
    <Currency>CNY</Currency>
    <TotalAmWithoutTax>${xmlEscape(round2(invoice.amount).toFixed(2))}</TotalAmWithoutTax>
    <TotalTaxAm>${xmlEscape(round2(invoice.taxAmount).toFixed(2))}</TotalTaxAm>
    <TotalTaxIncludedAmount>${xmlEscape(round2(invoice.totalAmount).toFixed(2))}</TotalTaxIncludedAmount>
    <TotalTaxIncludedAmountInChinese>${xmlEscape(amountToChineseUpper(invoice.totalAmount))}</TotalTaxIncludedAmountInChinese>
    <Remark>${xmlEscape(invoice.invoiceRemark || invoice.remark || '')}</Remark>
  </BasicInformation>
  <IssuItemInformations>
${itemXml}
  </IssuItemInformations>
</EInvoice>`;
}

// 仿中国数电票 PDF 渲染（优先挂载系统常见中文字体；缺失时退回内置 Helvetica + 英文标签防乱码）
function findCjkFont() {
  const candidates = [
    'C:/Windows/Fonts/msyh.ttc',
    'C:/Windows/Fonts/simhei.ttf',
    'C:/Windows/Fonts/simsun.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function buildInvoicePdfBuffer(invoice) {
  const items = parseItems(invoice.items);
  const issueDate = invoice.issuedAt
    ? new Date(invoice.issuedAt).toISOString().slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const qrPayload = `01,${invoice.vatInvoiceType === 'vat_special' ? '01' : '04'},,${invoice.taxInvoiceNo || ''},${round2(invoice.amount).toFixed(2)},${issueDate.replace(/-/g, '')},,`;
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 0, width: 96 });
  const qrBuf = Buffer.from(qrDataUrl.split(',')[1], 'base64');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const cjkFont = findCjkFont();
    const hasCjk = Boolean(cjkFont);
    if (hasCjk) {
      try {
        doc.font(cjkFont);
      } catch {
        // 回退默认字体
      }
    }

    const title =
      invoice.vatInvoiceType === 'vat_special'
        ? hasCjk
          ? '电子发票（增值税专用发票）'
          : 'E-Invoice (VAT Special)'
        : hasCjk
          ? '电子发票（普通发票）'
          : 'E-Invoice (VAT Ordinary)';
    const redBadge = invoice.invoiceKind === 'red' ? (hasCjk ? '【红字】' : ' [RED]') : '';

    // 二维码
    doc.image(qrBuf, 40, 28, { width: 68, height: 68 });

    // 标题
    doc.fillColor('#9b1c1c').fontSize(18).text(`${title}${redBadge}`, 160, 42, {
      width: 480,
      align: 'center',
    });
    doc.moveTo(260, 72).lineTo(580, 72).lineWidth(1.5).strokeColor('#9b1c1c').stroke();
    doc.moveTo(260, 76).lineTo(580, 76).lineWidth(0.6).strokeColor('#9b1c1c').stroke();

    // 右上角发票号码与开票日期
    doc.fillColor('#1f2937').fontSize(9);
    doc.text(`${hasCjk ? '发票号码' : 'Invoice No'}: ${invoice.taxInvoiceNo || '-'}`, 600, 38);
    doc.text(`${hasCjk ? '开票日期' : 'Issue Date'}: ${issueDate}`, 600, 56);
    doc.text(`${hasCjk ? '内部单号' : 'Ref No'}: ${invoice.invoiceNo || '-'}`, 600, 74);

    // 购销方框
    const boxX = 40;
    const boxY = 108;
    const boxW = 762;
    doc.lineWidth(0.8).strokeColor('#9b1c1c').rect(boxX, boxY, boxW, 74).stroke();
    doc
      .moveTo(boxX + 381, boxY)
      .lineTo(boxX + 381, boxY + 74)
      .stroke();

    doc.fontSize(9).fillColor('#111827');
    doc.text(hasCjk ? '购买方信息' : 'Buyer', boxX + 10, boxY + 8);
    doc.text(`${hasCjk ? '名称' : 'Name'}: ${invoice.buyerName || '-'}`, boxX + 10, boxY + 24, {
      width: 360,
    });
    doc.text(
      `${hasCjk ? '统一社会信用代码/税号' : 'Tax ID'}: ${invoice.buyerTaxNo || '-'}`,
      boxX + 10,
      boxY + 42,
      { width: 360 }
    );
    doc.text(
      `${hasCjk ? '开户行/账号' : 'Bank'}: ${invoice.buyerBankAccount || '-'}`,
      boxX + 10,
      boxY + 56,
      { width: 360 }
    );

    doc.text(hasCjk ? '销售方信息' : 'Seller', boxX + 392, boxY + 8);
    doc.text(`${hasCjk ? '名称' : 'Name'}: ${invoice.sellerName || '-'}`, boxX + 392, boxY + 24, {
      width: 360,
    });
    doc.text(
      `${hasCjk ? '统一社会信用代码/税号' : 'Tax ID'}: ${invoice.sellerTaxNo || '-'}`,
      boxX + 392,
      boxY + 42,
      { width: 360 }
    );
    doc.text(
      `${hasCjk ? '开户行/账号' : 'Bank'}: ${invoice.sellerBankAccount || '-'}`,
      boxX + 392,
      boxY + 56,
      { width: 360 }
    );

    // 明细表
    const tblY = boxY + 82;
    const tblH = 190;
    doc.rect(boxX, tblY, boxW, tblH).stroke();
    doc.fontSize(8.5).fillColor('#9b1c1c');
    doc.text(hasCjk ? '项目名称' : 'Item', boxX + 8, tblY + 8);
    doc.text(hasCjk ? '税收分类编码' : 'Tax Code', boxX + 260, tblY + 8);
    doc.text(hasCjk ? '数量' : 'Qty', boxX + 410, tblY + 8);
    doc.text(hasCjk ? '单价' : 'Unit Price', boxX + 465, tblY + 8);
    doc.text(hasCjk ? '不含税金额' : 'Net Amount', boxX + 540, tblY + 8);
    doc.text(hasCjk ? '税率' : 'Rate', boxX + 625, tblY + 8);
    doc.text(hasCjk ? '税额' : 'Tax', boxX + 680, tblY + 8);

    let y = tblY + 26;
    doc.fillColor('#111827').fontSize(8.5);
    items.slice(0, 8).forEach((it) => {
      const rateTxt =
        it.isExempt || it.exempt ? (hasCjk ? '免税' : 'Exempt') : `${it.taxRate ?? it.sl ?? 0}%`;
      doc.text(String(it.itemName || it.description || '-'), boxX + 8, y, {
        width: 245,
        ellipsis: true,
      });
      doc.text(String(it.taxCode || '-'), boxX + 260, y, { width: 140 });
      doc.text(String(it.quantity ?? 1), boxX + 410, y);
      doc.text(String(round2(it.unitPrice ?? it.amount).toFixed(2)), boxX + 465, y);
      doc.text(String(round2(it.netAmount ?? it.amount).toFixed(2)), boxX + 540, y);
      doc.text(rateTxt, boxX + 625, y);
      doc.text(String(round2(it.taxAmount ?? 0).toFixed(2)), boxX + 680, y);
      y += 20;
    });

    // 合计行
    const sumY = tblY + tblH;
    doc.rect(boxX, sumY, boxW, 28).stroke();
    doc
      .fillColor('#9b1c1c')
      .fontSize(9.5)
      .text(hasCjk ? '价税合计（大写）' : 'Total (Upper)', boxX + 10, sumY + 8);
    doc
      .fillColor('#111827')
      .text(
        hasCjk
          ? amountToChineseUpper(invoice.totalAmount)
          : `CNY ${round2(invoice.totalAmount).toFixed(2)}`,
        boxX + 130,
        sumY + 8
      );
    doc
      .fillColor('#9b1c1c')
      .text(
        `${hasCjk ? '（小写）' : 'Total:'} ¥${round2(invoice.totalAmount).toFixed(2)}`,
        boxX + 540,
        sumY + 8
      );

    // 备注栏
    const remY = sumY + 34;
    doc.rect(boxX, remY, boxW, 56).stroke();
    doc
      .fillColor('#9b1c1c')
      .fontSize(9)
      .text(hasCjk ? '备注' : 'Remark', boxX + 10, remY + 8);
    doc
      .fillColor('#374151')
      .fontSize(8.5)
      .text(invoice.invoiceRemark || invoice.remark || '-', boxX + 55, remY + 8, {
        width: 690,
      });

    // 页脚沙箱水印提示
    if (invoice.providerCode === 'mock') {
      doc
        .fillColor('#dc2626')
        .fontSize(8)
        .text(
          hasCjk
            ? '【沙箱模拟发票 — 仅供系统联调测试使用，无税务效力】'
            : '[SANDBOX MOCK INVOICE - NOT VALID FOR TAX]',
          boxX,
          remY + 66,
          { width: boxW, align: 'center' }
        );
    }

    doc.end();
  });
}

// 将 Buffer 归档至 uploads/vat-invoices/<YYYYMM>/<name>
function saveArchiveFile(filename, buffer) {
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const dir = path.join(ARCHIVE_ROOT, ym);
  ensureDir(dir);
  const safeName = String(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const fullPath = path.join(dir, safeName);
  fs.writeFileSync(fullPath, buffer);
  return `${ym}/${safeName}`;
}

async function archiveMockBundle(invoice) {
  const baseName = `${invoice.taxInvoiceNo || invoice.invoiceNo}-${Date.now()}`;
  const xmlStr = buildInvoiceXml(invoice);
  const pdfBuf = await buildInvoicePdfBuffer(invoice);
  const ofdPlaceholder = Buffer.from(`<!-- OFD 归档容器（沙箱模拟） -->\n${xmlStr}`, 'utf8');

  const pdfLocalPath = saveArchiveFile(`${baseName}.pdf`, pdfBuf);
  const xmlLocalPath = saveArchiveFile(`${baseName}.xml`, Buffer.from(xmlStr, 'utf8'));
  const ofdLocalPath = saveArchiveFile(`${baseName}.ofd`, ofdPlaceholder);

  return { pdfLocalPath, xmlLocalPath, ofdLocalPath };
}

// 从外部通道下载版式文件到本地归档（经过 SSRF 防护）
async function downloadAndArchiveRemoteFile(url, ext, taxInvoiceNo) {
  if (!url) return null;
  await assertSafeUrl(url, { allowPrivate: false });
  const resp = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
  const safeNo = String(taxInvoiceNo || 'inv').replace(/[^a-zA-Z0-9_-]/g, '_');
  return saveArchiveFile(`${safeNo}-${Date.now()}.${ext}`, Buffer.from(resp.data));
}

module.exports = {
  ARCHIVE_ROOT,
  resolveArchiveFilePath,
  buildInvoiceXml,
  buildInvoicePdfBuffer,
  saveArchiveFile,
  archiveMockBundle,
  downloadAndArchiveRemoteFile,
};
