// 文件文本提取 + AI 字段抽取管线（B5 + F7）
// Word(docx/doc)、PDF（文本层/扫描件 OCR）、Excel、图片 OCR → extractedText（全文检索）；
// 有文本且 AI 启用时再经 aiService.extract 抽取单据字段 → Document.aiResult / aiStatus。
// 依赖：mammoth / word-extractor / pdf-parse / xlsx / tesseract.js（均为 optional，缺装不影响启动）
const path = require('path');
const fs = require('fs');
const { logger } = require('../utils/logger');
const config = require('../config');

let mammoth = null,
  wordExtractor = null,
  pdfParse = null,
  xlsxLib = null;
try {
  mammoth = require('mammoth');
} catch (e) {
  /* optional */
}
try {
  wordExtractor = require('word-extractor');
} catch (e) {
  /* optional */
}
try {
  pdfParse = require('pdf-parse');
} catch (e) {
  /* optional */
}
try {
  xlsxLib = require('xlsx');
} catch (e) {
  /* optional */
}

const ocrService = require('./ocrService');
const aiService = require('./aiService');

// D9：提取上限 20MB，超出直接抛错（err.code='EXTRACT_TOO_LARGE'），避免大文件整读入内存导致 OOM
const MAX_EXTRACT_BYTES = 20 * 1024 * 1024;
// PDF 文本层短于此长度视为扫描件，转入 OCR 栅格化分支
const SCANNED_PDF_MIN_CHARS = 30;
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.webp']);

// 按扩展名提取文本，返回 { text, method }（method: 'text'|'ocr' 供 aiResult 记录取材来源）
async function extractFile(filePath, originalName = '') {
  const ext = path.extname(originalName || filePath).toLowerCase();
  const size = fs.statSync(filePath).size;
  if (size > MAX_EXTRACT_BYTES) {
    const e = new Error(`文件超过提取上限 ${MAX_EXTRACT_BYTES / 1024 / 1024}MB，跳过文本提取`);
    e.code = 'EXTRACT_TOO_LARGE';
    throw e;
  }
  const buf = fs.readFileSync(filePath);
  switch (ext) {
    case '.docx':
      if (!mammoth) throw new Error('mammoth 未安装，无法解析 .docx');
      return { text: (await mammoth.extractRawText({ buffer: buf })).value || '', method: 'text' };
    case '.doc': {
      if (!wordExtractor) throw new Error('word-extractor 未安装，无法解析 .doc');
      const doc = await wordExtractor().extract(buf);
      return { text: doc.getBody() || '', method: 'text' };
    }
    case '.pdf': {
      if (!pdfParse) throw new Error('pdf-parse 未安装，无法解析 .pdf');
      const pdf = await pdfParse(buf);
      const text = (pdf.text || '').trim();
      if (text.length >= SCANNED_PDF_MIN_CHARS) return { text, method: 'text' };
      // 文本层缺失 → 扫描件，转 OCR（pdftoppm 缺失时抛 OCR_PDF_RASTERIZE_UNAVAILABLE）
      if (!config.ocr.enabled) return { text: '', method: 'text' };
      const r = await ocrService.recognizePdf(filePath);
      return { text: r.text, method: 'ocr' };
    }
    case '.xlsx':
    case '.xls': {
      if (!xlsxLib) throw new Error('xlsx 未安装，无法解析 Excel');
      const wb = xlsxLib.read(buf, { type: 'buffer' });
      const parts = [];
      for (const name of wb.SheetNames) {
        const rows = xlsxLib.utils.sheet_to_json(wb.Sheets[name], { header: 1 });
        for (const row of rows) {
          if (Array.isArray(row))
            parts.push(row.filter((c) => c !== null && c !== undefined).join(' '));
        }
      }
      return { text: parts.join('\n'), method: 'text' };
    }
    case '.txt':
    case '.csv':
      return { text: buf.toString('utf8'), method: 'text' };
    case '.html':
    case '.htm':
      return { text: buf.toString('utf8').replace(/<[^>]+>/g, ' '), method: 'text' };
    default:
      if (IMAGE_EXTS.has(ext) && config.ocr.enabled) {
        const r = await ocrService.recognizeImage(buf);
        return { text: r.text, method: 'ocr' };
      }
      return { text: '', method: 'text' };
  }
}

// AI 字段抽取：失败/未启用返回 failed 结果（不抛错，OCR 文本本身已有全文检索价值）
async function runAiExtract(text, docType, method) {
  const base = { fields: {}, confidence: '', notes: '', method };
  if (!text || text.length < 20) {
    return { ...base, success: false, notes: '可识别文本过短，无法抽取字段' };
  }
  try {
    const r = await aiService.extract({ text, docType });
    return { ...r, method };
  } catch (e) {
    return {
      ...base,
      success: false,
      notes:
        e.code === 'AI_NOT_ENABLED'
          ? 'AI 未启用：已保存识别文本，启用 AI 后可手动重新识别'
          : `AI 抽取失败：${e.message}`,
    };
  }
}

// 提取并更新 Document 记录（异步调用，绝不影响上传主流程）
async function extractAndSave(document) {
  if (!document || !document.filePath) return;
  await document.update({ extractionStatus: 'pending', aiStatus: 'pending', aiResult: null });
  try {
    const filePath = path.resolve(__dirname, '../../uploads', document.filePath);
    if (!fs.existsSync(filePath)) {
      await document.update({
        extractionStatus: 'failed',
        extractedText: '',
        aiStatus: 'failed',
        aiResult: JSON.stringify({ success: false, notes: '文件不存在' }),
      });
      return;
    }
    const { text, method } = await extractFile(filePath, document.originalName);
    const ai = await runAiExtract(text, document.docType, method);
    const aiOk = !!ai.success;
    const update = {
      extractionStatus: 'done',
      extractedText: text,
      aiStatus: aiOk ? 'done' : 'failed',
      aiResult: JSON.stringify(ai),
    };
    await document.update(update);
    logger.info('[EXTRACT] 单证提取+AI抽取完成', {
      id: document.id,
      chars: text.length,
      method,
      aiOk,
    });
  } catch (e) {
    if (e.code === 'EXTRACT_TOO_LARGE') {
      // D9：超限文件不提取；extractionStatus 枚举无 'skipped'，用 'none' 表示未提取
      await document.update({ extractionStatus: 'none', extractedText: '', aiStatus: 'none' });
      return;
    }
    logger.error('[EXTRACT] 单证提取失败', { id: document.id, message: e.message });
    const note = e.code === 'OCR_PDF_RASTERIZE_UNAVAILABLE' ? e.message : `提取失败：${e.message}`;
    await document
      .update({
        extractionStatus: 'failed',
        extractedText: '',
        aiStatus: 'failed',
        aiResult: JSON.stringify({ success: false, notes: note }),
      })
      .catch(() => {});
  }
}

module.exports = { extractFile, extractAndSave };
