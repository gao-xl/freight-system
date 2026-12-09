'use strict';

// 固定模板 PDF 渲染器（纯 pdfkit，移除无头 Chromium / puppeteer-core 依赖）
const fs = require('fs');
const PDFDocument = require('pdfkit');

const CJK_FONT_CANDIDATES = [
  process.env.PDF_FONT_PATH,
  '/usr/share/fonts/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  'C:\\Windows\\Fonts\\msyh.ttc',
  'C:\\Windows\\Fonts\\simsun.ttc',
  '/System/Library/Fonts/PingFang.ttc',
].filter(Boolean);

function findCjkFont() {
  for (const p of CJK_FONT_CANDIDATES) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      /* ignore */
    }
  }
  return null;
}

// 通用 pdfkit 文档生成辅助：返回 Buffer
function renderPdfBuffer(buildFn, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: options.size || 'A4',
      margin: options.margin ?? 40,
      info: options.info || { Title: 'Freight Document' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fontPath = findCjkFont();
    if (fontPath) {
      try {
        doc.font(fontPath);
      } catch {
        /* 字体加载失败时保留默认字体 */
      }
    }

    Promise.resolve(buildFn(doc, { fontPath }))
      .then(() => doc.end())
      .catch(reject);
  });
}

module.exports = { renderPdfBuffer, findCjkFont };
