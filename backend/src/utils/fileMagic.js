'use strict';

/**
 * 上传文件二进制文件头魔数（Magic Bytes）校验工具
 * 防止攻击者将 .exe / .elf / .html / <script> 恶意载荷改名为 .pdf / .png / .xlsx 上传。
 */
const fs = require('fs');
const path = require('path');

const SIGNATURES = {
  '.pdf': [[0x25, 0x50, 0x44, 0x46, 0x2d]], // %PDF-
  '.png': [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
  '.jpg': [[0xff, 0xd8, 0xff]],
  '.jpeg': [[0xff, 0xd8, 0xff]],
  '.gif': [
    [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], // GIF87a
    [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], // GIF89a
  ],
  '.docx': [[0x50, 0x4b, 0x03, 0x04]], // PK.. (OOXML ZIP)
  '.xlsx': [[0x50, 0x4b, 0x03, 0x04]],
  '.doc': [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]], // OLE2 Compound
  '.xls': [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]],
  '.gz': [[0x1f, 0x8b]], // GZIP (.tar.gz)
};

const FORBIDDEN_EXE_PREFIXES = [
  [0x4d, 0x5a], // Windows PE/EXE/DLL ("MZ")
  [0x7f, 0x45, 0x4c, 0x46], // Linux ELF
  [0xca, 0xfe, 0xba, 0xbe], // Mach-O / Java class
];

function startsWithBytes(buf, sig) {
  if (!Buffer.isBuffer(buf) || buf.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return false;
  }
  return true;
}

function verifyBufferMagic(buf, originalName) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, reason: '上传文件内容为空' };
  }
  for (const exeSig of FORBIDDEN_EXE_PREFIXES) {
    if (startsWithBytes(buf, exeSig)) {
      return { ok: false, reason: '检测到可执行二进制程序特征，拒绝上传' };
    }
  }
  const lower = String(originalName || '').toLowerCase();
  const ext = lower.endsWith('.tar.gz') ? '.gz' : path.extname(lower);

  if (SIGNATURES[ext]) {
    const matched = SIGNATURES[ext].some((sig) => startsWithBytes(buf, sig));
    if (!matched) {
      return {
        ok: false,
        reason: `文件真实二进制头与扩展名 ${ext} 不匹配，疑似伪造后缀`,
      };
    }
    return { ok: true };
  }

  if (ext === '.txt' || ext === '.csv' || ext === '.sql') {
    const headSample = buf.subarray(0, Math.min(buf.length, 4096));
    if (headSample.includes(0x00)) {
      return { ok: false, reason: `文本文件 ${ext} 包含非法二进制空字节` };
    }
    const textHead = headSample.toString('utf8').toLowerCase();
    if (
      (ext === '.txt' || ext === '.csv') &&
      (/<script\b/.test(textHead) || /<!doctype\s+html/.test(textHead) || /<html\b/.test(textHead))
    ) {
      return { ok: false, reason: '文本/CSV 附件禁止嵌入 HTML 或可执行脚本内容' };
    }
    return { ok: true };
  }

  return { ok: true };
}

function verifyFileMagic(filePath, originalName) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const sample = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, sample, 0, 4096, 0);
    return verifyBufferMagic(sample.subarray(0, bytesRead), originalName);
  } finally {
    fs.closeSync(fd);
  }
}

// Express 中间件：放在 multer 之后校验已接收的 req.file（不合法立即物理删除临时文件并抛 400）
function enforceUploadedFileMagic(req, res, next) {
  const file = req.file;
  if (!file) return next();
  try {
    const check = file.buffer
      ? verifyBufferMagic(file.buffer, file.originalname)
      : file.path
        ? verifyFileMagic(file.path, file.originalname)
        : { ok: true };
    if (!check.ok) {
      if (file.path && fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          /* ignore */
        }
      }
      const err = new Error(check.reason || '文件内容安全校验未通过');
      err.status = 400;
      return next(err);
    }
    return next();
  } catch (e) {
    return next(e);
  }
}

module.exports = {
  verifyBufferMagic,
  verifyFileMagic,
  enforceUploadedFileMagic,
};
