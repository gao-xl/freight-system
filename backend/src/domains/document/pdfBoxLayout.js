'use strict';

// 国际标准框线商务 PDF 排版组件（支持我方多抬头中英文、Logo/公章、SWIFT 多币种账户与授权水印）
const fs = require('fs');

function str(val, fallback = '-') {
  if (val === null || val === undefined || val === '') return fallback;
  return String(val);
}

function drawBrandedHeader(doc, { titleCn, titleEn, ourTitle = null, rightMeta = [] }) {
  const left = doc.page.margins.left;
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const startY = doc.y;

  // 可选嵌入公司 Logo（仅本地存在且可读）
  let textOffsetX = 0;
  if (ourTitle?.logoPath && fs.existsSync(ourTitle.logoPath)) {
    try {
      doc.image(ourTitle.logoPath, left, startY, { fit: [48, 36] });
      textOffsetX = 56;
    } catch {
      textOffsetX = 0;
    }
  }

  // 左侧：公司抬头 + 单证标题
  doc
    .fillColor('#0f172a')
    .fontSize(14)
    .text(str(ourTitle?.titleName, '国际货运代理有限公司'), left + textOffsetX, startY, {
      width: width * 0.62 - textOffsetX,
    });
  if (ourTitle?.enName) {
    doc
      .fillColor('#475569')
      .fontSize(8.5)
      .text(ourTitle.enName, left + textOffsetX, doc.y + 1, {
        width: width * 0.62 - textOffsetX,
      });
  }
  const leftBottom = doc.y;

  // 右侧：单证名称与编号元信息
  doc
    .fillColor('#0f52ba')
    .fontSize(14)
    .text(titleCn, left + width * 0.62, startY, {
      width: width * 0.38,
      align: 'right',
    });
  doc
    .fillColor('#64748b')
    .fontSize(8.5)
    .text(titleEn, left + width * 0.62, doc.y + 1, {
      width: width * 0.38,
      align: 'right',
    });
  doc.fillColor('#334155').fontSize(7.8);
  for (const line of rightMeta) {
    doc.text(line, left + width * 0.58, doc.y + 1, { width: width * 0.42, align: 'right' });
  }
  const rightBottom = doc.y;

  const barY = Math.max(leftBottom, rightBottom) + 8;
  doc
    .moveTo(left, barY)
    .lineTo(left + width, barY)
    .lineWidth(1.5)
    .strokeColor('#0f52ba')
    .stroke();
  doc.lineWidth(0.5).strokeColor('#cbd5e1');
  doc.y = barY + 10;
}

function drawBoxedGrid(doc, rows = []) {
  const left = doc.page.margins.left;
  const totalWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  for (const row of rows) {
    const cols = Array.isArray(row) ? row : [row];
    const colWidth = totalWidth / cols.length;
    const rowY = doc.y;
    let rowHeight = 28;

    for (const c of cols) {
      const h = c.minHeight || 28;
      if (h > rowHeight) rowHeight = h;
    }

    cols.forEach((c, idx) => {
      const x = left + idx * colWidth;
      doc.rect(x, rowY, colWidth, rowHeight).strokeColor('#94a3b8').lineWidth(0.6).stroke();
      doc
        .fillColor('#64748b')
        .fontSize(6.8)
        .text(String(c.label || '').toUpperCase(), x + 5, rowY + 3.5, {
          width: colWidth - 10,
          lineBreak: false,
        });
      doc
        .fillColor('#0f172a')
        .fontSize(c.fontSize || 8.5)
        .text(str(c.value), x + 5, rowY + 13, {
          width: colWidth - 10,
          height: rowHeight - 15,
        });
    });

    doc.y = rowY + rowHeight;
  }
}

function drawStyledTable(doc, columns, rows) {
  const left = doc.page.margins.left;
  const totalWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const headerH = 20;
  let y = doc.y;

  // Header background
  doc.rect(left, y, totalWidth, headerH).fillColor('#f1f5f9').fill();
  doc.rect(left, y, totalWidth, headerH).strokeColor('#94a3b8').lineWidth(0.6).stroke();

  let x = left;
  columns.forEach((col) => {
    const w = col.widthRatio * totalWidth;
    doc
      .fillColor('#1e293b')
      .fontSize(8)
      .text(col.label, x + 4, y + 6, {
        width: w - 8,
        align: col.align || 'left',
        lineBreak: false,
      });
    x += w;
  });
  y += headerH;

  rows.forEach((r) => {
    const rowH = 18;
    if (y + rowH > doc.page.height - doc.page.margins.bottom - 50) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    doc.rect(left, y, totalWidth, rowH).strokeColor('#cbd5e1').lineWidth(0.4).stroke();
    let cx = left;
    columns.forEach((col) => {
      const w = col.widthRatio * totalWidth;
      doc
        .fillColor('#0f172a')
        .fontSize(7.8)
        .text(str(r[col.key]), cx + 4, y + 5, {
          width: w - 8,
          align: col.align || 'left',
          lineBreak: false,
        });
      cx += w;
    });
    y += rowH;
  });

  doc.y = y + 8;
}

function drawBankBlock(doc, bankAccounts = [], ourTitle = null) {
  if (!Array.isArray(bankAccounts) || !bankAccounts.length) return;
  const left = doc.page.margins.left;
  const totalWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const boxTop = doc.y + 4;
  if (boxTop > doc.page.height - doc.page.margins.bottom - 90) {
    doc.addPage();
  }
  const y0 = doc.y + 4;
  doc.fillColor('#0f52ba').fontSize(8.5).text('REMITTANCE / 汇款银行账户信息', left, y0);
  let y = doc.y + 4;

  for (const acc of bankAccounts.slice(0, 2)) {
    const lines = [
      `Currency: ${str(acc.currency)}  |  Beneficiary: ${str(acc.beneficiaryEnName || acc.accountName)}`,
      `Bank: ${str(acc.bankEnName || acc.bankName)} ${str(acc.bankBranch, '')}`.trim(),
      `Account No: ${str(acc.accountNo)}${acc.swiftCode ? `  |  SWIFT: ${acc.swiftCode}` : ''}`,
    ];
    if (acc.intermediaryBank) lines.push(`Intermediary Bank: ${acc.intermediaryBank}`);
    const blockH = lines.length * 11 + 8;
    doc.rect(left, y, totalWidth, blockH).fillColor('#f8fafc').fill();
    doc.rect(left, y, totalWidth, blockH).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
    doc.fillColor('#334155').fontSize(7.5);
    lines.forEach((line, i) => {
      doc.text(line, left + 8, y + 5 + i * 11, { width: totalWidth - 16, lineBreak: false });
    });
    y += blockH + 6;
  }

  // 可选电子公章/财务章槽位
  const sealPath = ourTitle?.finSealPath || ourTitle?.bizSealPath;
  if (sealPath && fs.existsSync(sealPath)) {
    try {
      doc.image(sealPath, left + totalWidth - 78, y - 56, { fit: [64, 64] });
    } catch {
      // 忽略损坏的签章文件
    }
  }
  doc.y = y;
}

function drawLicenseFooter(doc, license) {
  if (license && license.whiteLabel) return;
  const brand = (license && license.brandName) || 'Logix Lite';
  const y = doc.page.height - doc.page.margins.bottom - 14;
  doc.save();
  doc
    .fontSize(7.5)
    .fillColor('#94a3b8')
    .text(`Powered by ${brand} · 社区免费版`, doc.page.margins.left, y, {
      align: 'center',
      width: doc.page.width - doc.page.margins.left - doc.page.margins.right,
      lineBreak: false,
    });
  doc.restore();
}

module.exports = {
  str,
  drawBrandedHeader,
  drawBoxedGrid,
  drawStyledTable,
  drawBankBlock,
  drawLicenseFooter,
};
