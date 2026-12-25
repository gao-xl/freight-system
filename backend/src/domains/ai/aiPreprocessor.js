'use strict';

// 第 1 层 & 第 2 层本地化省 Token 预处理引擎：
// 1. SHA-256 指纹去重缓存
// 2. 轻量零 Chromium PDF 文字流抽取 + 提单背面免责条款废页剥离 + 页数上限保护
// 3. Excel/CSV 基于 exceljs + 别名字典 0 Token 直解（未知表头仅发前 3 行样本问 AI）
// 4. 标准单据本地正则锚点 + ISO 6346 箱号校验位预提

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const { AiResultCache } = require('../../services/dataAccess');
const { validateISO6346 } = require('../../utils/containerValidator');
const {
  BOILERPLATE_TERMS_PATTERNS,
  BUILTIN_EXCEL_HEADERS,
  BUILTIN_FEE_CATEGORY_ALIASES,
} = require('./aiConstants');

const SCHEMA_VERSION = 'v1';

function computeSha256(input) {
  return crypto
    .createHash('sha256')
    .update(input || '')
    .digest('hex');
}

function buildCacheKey({ sha256, moduleCode, dualVerifyEnabled }) {
  return `${SCHEMA_VERSION}:${moduleCode}:${dualVerifyEnabled ? 'dual' : 'single'}:${sha256}`;
}

async function getCachedResult(cacheKey) {
  const row = await AiResultCache.findOne({
    where: { cacheKey, expiresAt: { [Op.gt]: new Date() } },
  });
  if (!row) return null;
  await row.increment('hitCount').catch(() => {});
  return row.resultJson;
}

async function saveCachedResult(cacheKey, moduleCode, resultJson, ttlDays = 7) {
  const expiresAt = new Date(Date.now() + Math.max(1, ttlDays) * 24 * 60 * 60 * 1000);
  const existing = await AiResultCache.findOne({ where: { cacheKey } });
  if (existing) {
    await existing.update({ resultJson, expiresAt });
    return;
  }
  await AiResultCache.create({ cacheKey, moduleCode, resultJson, expiresAt }).catch(() => {});
}

function normalizeHeaderKey(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-()/（）：:]+/g, '');
}

// 剥离提单背面英文法律免责条款废页，大幅压缩输入 Token
function stripBoilerplatePages(pages) {
  const kept = [];
  let strippedCount = 0;
  for (const pageText of pages) {
    const text = String(pageText || '').trim();
    if (!text) continue;
    const hitCount = BOILERPLATE_TERMS_PATTERNS.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
    const hasContainerOrMoney =
      /\b[A-Z]{4}\d{7}\b/.test(text) || /\b(?:USD|CNY|EUR|RMB)\s*[\d,.]+/i.test(text);
    if (hitCount >= 2 && !hasContainerOrMoney) {
      strippedCount += 1;
      continue;
    }
    kept.push(text);
  }
  return { pages: kept, strippedCount };
}

// 零原生依赖轻量 PDF 文本流抽取（支持 FlateDecode 与明文 PDF 文本操作符 Tj/TJ）
function extractPdfTextLightweight(buffer, maxPages = 10) {
  const raw = buffer.toString('latin1');
  const streamChunks = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null && streamChunks.length < maxPages * 8) {
    const body = Buffer.from(match[1], 'latin1');
    let decoded = null;
    try {
      decoded = zlib.inflateSync(body).toString('utf8');
    } catch {
      const ascii = body.toString('utf8');
      if (ascii.includes('Tj') || ascii.includes('TJ')) decoded = ascii;
    }
    if (!decoded) continue;
    const texts = [];
    const tjRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m;
    while ((m = tjRegex.exec(decoded)) !== null) {
      texts.push(m[1].replace(/\\([()\\])/g, '$1'));
    }
    const tjArrRegex = /\[([\s\S]*?)\]\s*TJ/g;
    while ((m = tjArrRegex.exec(decoded)) !== null) {
      const inner = m[1];
      const parts = [];
      const pRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
      let pm;
      while ((pm = pRe.exec(inner)) !== null) {
        parts.push(pm[1].replace(/\\([()\\])/g, '$1'));
      }
      if (parts.length) texts.push(parts.join(''));
    }
    if (texts.length) streamChunks.push(texts.join(' ').replace(/\s+/g, ' ').trim());
  }
  const limited = streamChunks.slice(0, maxPages);
  const { pages, strippedCount } = stripBoilerplatePages(limited);
  return {
    text: pages.join('\n\n').trim(),
    pageCount: limited.length,
    strippedBoilerplatePages: strippedCount,
    isScannedOrEmpty: pages.join('').replace(/\s/g, '').length < 40,
  };
}

// 本地正则锚点快提（ISO 6346 箱号校验位 + 单号/金额/日期/船名航次）
function extractLocalAnchors(text) {
  const src = String(text || '');
  const containerSet = new Set();
  const cRe = /\b([A-Z]{4}\d{7})\b/g;
  let cm;
  while ((cm = cRe.exec(src.toUpperCase())) !== null) {
    const check = validateISO6346(cm[1]);
    if (check.valid) containerSet.add(cm[1]);
  }
  const bookingMatch = src.match(
    /(?:BOOKING\s*NO\.?|S\/O\s*NO\.?|订舱号|SO号)[：:\s#]*([A-Z0-9\-/]{5,30})/i
  );
  const blMatch = src.match(
    /(?:B\/L\s*NO\.?|MBL\s*NO\.?|提单号|主单号)[：:\s#]*([A-Z0-9\-/]{5,30})/i
  );
  const vesselMatch = src.match(
    /(?:VESSEL\s*(?:\/|&)?\s*VOYAGE|船名航次|VESSEL)[：:\s]*([A-Z0-9\s\-/]{3,45})/i
  );
  const amountMatch = src.match(
    /\b(USD|CNY|RMB|EUR|HKD|GBP)\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i
  );
  const dateMatch = src.match(/\b(20\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))\b/);
  const bankRefMatch = src.match(
    /(?:流水号|交易参考号|回单号|REF\.?\s*NO\.?|BANK\s*REF)[：:\s#]*([A-Z0-9\-]{6,40})/i
  );
  const payerMatch = src.match(/(?:付款人|付款单位|汇款人|PAYER|REMITTER)[：:\s]*([^\r\n]{2,80})/i);

  return {
    containerNos: [...containerSet],
    bookingNo: bookingMatch ? bookingMatch[1].trim() : null,
    blNo: blMatch ? blMatch[1].trim() : null,
    vesselVoyage: vesselMatch ? vesselMatch[1].trim() : null,
    currency: amountMatch ? amountMatch[1].toUpperCase().replace('RMB', 'CNY') : null,
    amount: amountMatch ? Number(amountMatch[2].replace(/,/g, '')) : null,
    date: dateMatch ? dateMatch[1].replace(/[/.]/g, '-') : null,
    bankRef: bankRefMatch ? bankRefMatch[1].trim() : null,
    payerName: payerMatch ? payerMatch[1].trim() : null,
  };
}

// 尝试 0 Token 本地直解（标准电子水单或单号要素极全的电子 S/O）
function tryLocalRuleExtraction(moduleCode, text) {
  const anchors = extractLocalAnchors(text);
  if (moduleCode === 'finance_receipt_extract') {
    if (anchors.amount > 0 && anchors.currency && (anchors.payerName || anchors.bankRef)) {
      return {
        matched: true,
        draft: {
          payerName: anchors.payerName || '',
          currency: anchors.currency,
          totalAmount: anchors.amount,
          receivedDate: anchors.date || new Date().toISOString().slice(0, 10),
          bankRef: anchors.bankRef || '',
          matchedRefNos: [anchors.blNo, anchors.bookingNo, ...anchors.containerNos].filter(Boolean),
          remark: '本地电子水单规则引擎 0 Token 提取',
        },
        anchors,
      };
    }
  }
  return { matched: false, draft: null, anchors };
}

// Excel / CSV 本地 0 Token 表头字典直解；若有未知表头仅返回前 3 行样本供小 Token AI 映射
async function parseExcelWithAliasHeaders(filePath, customHeaderAliases = {}) {
  const wb = new ExcelJS.Workbook();
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    await wb.csv.readFile(filePath);
  } else {
    await wb.xlsx.readFile(filePath);
  }
  const sheet = wb.worksheets[0];
  if (!sheet)
    return { headers: [], rows: [], mappedColumns: {}, unmappedHeaders: [], sampleRows: [] };

  const rawRows = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const vals = [];
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      let v = cell.value;
      if (v && typeof v === 'object') {
        if (v.text) v = v.text;
        else if (v.result !== undefined) v = v.result;
        else if (v instanceof Date) v = v.toISOString().slice(0, 10);
      }
      vals[colNumber - 1] = v === null || v === undefined ? '' : String(v).trim();
    });
    if (vals.some((x) => x !== '')) rawRows.push(vals);
  });
  if (!rawRows.length)
    return { headers: [], rows: [], mappedColumns: {}, unmappedHeaders: [], sampleRows: [] };

  const headerRowIdx = rawRows.findIndex((r) => r.filter(Boolean).length >= 2);
  const headers = rawRows[headerRowIdx >= 0 ? headerRowIdx : 0] || [];
  const dataRows = rawRows.slice((headerRowIdx >= 0 ? headerRowIdx : 0) + 1);

  const dict = { ...BUILTIN_EXCEL_HEADERS, ...customHeaderAliases };
  const mappedColumns = {};
  const unmappedHeaders = [];
  headers.forEach((h, idx) => {
    const norm = normalizeHeaderKey(h);
    if (!norm) return;
    if (dict[norm]) {
      mappedColumns[idx] = dict[norm];
    } else {
      unmappedHeaders.push({ colIndex: idx, header: h });
    }
  });

  const structuredRows = dataRows.map((cells, rIdx) => {
    const obj = { _rowIndex: rIdx + 2 };
    for (const [colIdx, field] of Object.entries(mappedColumns)) {
      obj[field] = cells[Number(colIdx)] ?? '';
    }
    if (obj.amount !== undefined && obj.amount !== '') {
      const n = Number(String(obj.amount).replace(/[,￥$¥\s]/g, ''));
      if (Number.isFinite(n)) obj.amount = n;
    }
    if (obj.description && !obj.category) {
      const descNorm = normalizeHeaderKey(obj.description);
      obj.category = BUILTIN_FEE_CATEGORY_ALIASES[descNorm] || 'other';
    }
    return obj;
  });

  return {
    headers,
    rows: structuredRows,
    rawDataRows: dataRows,
    mappedColumns,
    unmappedHeaders,
    sampleRows: dataRows.slice(0, 3),
    fullyMappedLocally:
      Object.keys(mappedColumns).length >= 2 &&
      (Object.values(mappedColumns).includes('amount') ||
        Object.values(mappedColumns).includes('containerNo')),
  };
}

// 将图片文件编码为标准 OpenAI image_url Data URL（大小上限 8MB 防内存抖动）
function encodeImageDataUrl(filePath, mimeType) {
  const stat = fs.statSync(filePath);
  if (stat.size > 8 * 1024 * 1024) {
    const err = new Error('单张图片超过 8MB 上限，请压缩后再上传');
    err.status = 400;
    throw err;
  }
  const buf = fs.readFileSync(filePath);
  const safeMime = mimeType && mimeType.startsWith('image/') ? mimeType : 'image/png';
  return `data:${safeMime};base64,${buf.toString('base64')}`;
}

module.exports = {
  computeSha256,
  buildCacheKey,
  getCachedResult,
  saveCachedResult,
  normalizeHeaderKey,
  stripBoilerplatePages,
  extractPdfTextLightweight,
  extractLocalAnchors,
  tryLocalRuleExtraction,
  parseExcelWithAliasHeaders,
  encodeImageDataUrl,
};
