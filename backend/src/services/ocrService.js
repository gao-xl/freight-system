// OCR 单据识别服务（F7）
// 图片（jpg/png/bmp/webp）→ tesseract.js（wasm，chi_sim+eng）识别；
// 扫描 PDF → pdftoppm（poppler-utils）栅格化后逐页识别，工具缺失时抛
// OCR_PDF_RASTERIZE_UNAVAILABLE 供上层优雅降级。
// 设计约束：识别失败只记日志/抛错给上层标记，绝不影响上传主流程；
// worker 单例 + 超时自动重建，避免卡死的 worker 阻塞后续请求。
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { logger } = require('../utils/logger');
const config = require('../config');

const LANG = config.ocr.lang;
const TIMEOUT_MS = config.ocr.timeoutMs;

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    const { createWorker } = require('tesseract.js');
    const opts = { logger: () => {} };
    if (config.ocr.langPath) opts.langPath = config.ocr.langPath;
    workerPromise = createWorker(LANG, 1, opts).catch((e) => {
      workerPromise = null; // 失败不留半初始化的 Promise，下次重试
      throw e;
    });
  }
  return workerPromise;
}

// 超时保护：到点未完成则终止 worker 并重建，防止卡死占住单例
function withTimeout(promise) {
  let timer = null;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        const e = new Error(`OCR 识别超时（${TIMEOUT_MS}ms）`);
        e.code = 'OCR_TIMEOUT';
        reject(e);
      }, TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function resetWorker() {
  const w = workerPromise;
  workerPromise = null;
  if (w) {
    try {
      await (await w).terminate();
    } catch (e) {
      /* 已终止 */
    }
  }
}

// 识别单张图片：Buffer 或文件路径
async function recognizeImage(input) {
  const worker = await getWorker();
  try {
    const { data } = await withTimeout(worker.recognize(input));
    return {
      text: (data.text || '').trim(),
      confidence: typeof data.confidence === 'number' ? data.confidence : 0,
    };
  } catch (e) {
    if (e.code === 'OCR_TIMEOUT') await resetWorker();
    throw e;
  }
}

// ---- 扫描 PDF 栅格化（依赖 poppler-utils 的 pdftoppm）----

let pdftoppmAvailable = null; // 探测结果缓存（进程级）
function hasPdftoppm() {
  if (pdftoppmAvailable !== null) return Promise.resolve(pdftoppmAvailable);
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const p = spawn(cmd, ['pdftoppm'], { stdio: 'ignore' });
    p.on('close', (code) => {
      pdftoppmAvailable = code === 0;
      resolve(pdftoppmAvailable);
    });
    p.on('error', () => {
      pdftoppmAvailable = false;
      resolve(false);
    });
  });
}

function rasterizePdf(pdfPath) {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
  const prefix = path.join(outDir, 'page');
  return new Promise((resolve, reject) => {
    const p = spawn('pdftoppm', ['-png', '-r', '150', pdfPath, prefix], { stdio: 'ignore' });
    p.on('close', (code) =>
      code === 0 ? resolve(outDir) : reject(new Error(`pdftoppm 退出码 ${code}`))
    );
    p.on('error', reject);
  });
}

// 扫描 PDF 整本识别：栅格化 → 逐页 OCR → 合并文本
async function recognizePdf(pdfPath) {
  if (!(await hasPdftoppm())) {
    const e = new Error('扫描件 PDF 需服务器安装 poppler-utils（pdftoppm）后才能栅格化识别');
    e.code = 'OCR_PDF_RASTERIZE_UNAVAILABLE';
    throw e;
  }
  const outDir = await rasterizePdf(pdfPath);
  try {
    const pages = fs
      .readdirSync(outDir)
      .filter((f) => f.startsWith('page') && f.endsWith('.png'))
      .sort()
      .map((f) => path.join(outDir, f));
    const texts = [];
    let confSum = 0;
    for (const page of pages) {
      const r = await recognizeImage(fs.readFileSync(page));
      if (r.text) texts.push(r.text);
      confSum += r.confidence;
    }
    return {
      text: texts.join('\n\n'),
      confidence: pages.length ? Math.round(confSum / pages.length) : 0,
    };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

// 优雅停机：server.js shutdown 时调用
async function terminate() {
  const w = workerPromise;
  workerPromise = null;
  if (w) {
    try {
      await (await w).terminate();
    } catch (e) {
      /* 已终止 */
    }
  }
  logger.info('[OCR] tesseract worker 已终止');
}

module.exports = { recognizeImage, recognizePdf, terminate };
