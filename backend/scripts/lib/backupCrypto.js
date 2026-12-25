'use strict';

/**
 * 备份文件流式 AES-256-GCM 加密/解密与零依赖 AWS SigV4 S3 PutObject 上传助手
 *
 * 加密文件二进制格式：
 *   [6B Magic "FRBK01"] [12B IV] [Ciphertext...] [16B GCM AuthTag]
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAGIC = Buffer.from('FRBK01', 'ascii');
const IV_LEN = 12;
const TAG_LEN = 16;

function deriveKey(passphrase) {
  if (!passphrase || String(passphrase).length < 16) {
    throw new Error('BACKUP_ENCRYPT_KEY 缺失或长度不足 16 位');
  }
  return crypto.scryptSync(String(passphrase), 'freight-backup-aes-gcm-v1', 32);
}

function isEncryptedBackupFile(filePath) {
  if (!fs.existsSync(filePath)) return false;
  const fd = fs.openSync(filePath, 'r');
  try {
    const head = Buffer.alloc(MAGIC.length);
    const n = fs.readSync(fd, head, 0, MAGIC.length, 0);
    return n === MAGIC.length && head.equals(MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

function encryptBackupFile(srcPath, destPath, passphrase) {
  return new Promise((resolve, reject) => {
    const key = deriveKey(passphrase);
    const iv = crypto.randomBytes(IV_LEN);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const input = fs.createReadStream(srcPath);
    const output = fs.createWriteStream(destPath);

    output.write(MAGIC);
    output.write(iv);

    input.on('error', reject);
    cipher.on('error', reject);
    output.on('error', reject);

    cipher.on('end', () => {
      try {
        output.write(cipher.getAuthTag());
        output.end(() => resolve(destPath));
      } catch (e) {
        reject(e);
      }
    });

    input.pipe(cipher).pipe(output, { end: false });
  });
}

function decryptBackupFile(srcPath, destPath, passphrase) {
  return new Promise((resolve, reject) => {
    const stat = fs.statSync(srcPath);
    const minLen = MAGIC.length + IV_LEN + TAG_LEN;
    if (stat.size < minLen) {
      return reject(new Error('加密备份文件损坏（体积过小）'));
    }
    const fd = fs.openSync(srcPath, 'r');
    let magic;
    let iv;
    let tag;
    try {
      magic = Buffer.alloc(MAGIC.length);
      iv = Buffer.alloc(IV_LEN);
      tag = Buffer.alloc(TAG_LEN);
      fs.readSync(fd, magic, 0, MAGIC.length, 0);
      fs.readSync(fd, iv, 0, IV_LEN, MAGIC.length);
      fs.readSync(fd, tag, 0, TAG_LEN, stat.size - TAG_LEN);
    } finally {
      fs.closeSync(fd);
    }
    if (!magic.equals(MAGIC)) {
      return reject(new Error('不是有效的 FRBK01 加密备份文件'));
    }
    const key = deriveKey(passphrase);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);

    const input = fs.createReadStream(srcPath, {
      start: MAGIC.length + IV_LEN,
      end: stat.size - TAG_LEN - 1,
    });
    const output = fs.createWriteStream(destPath);
    let settled = false;
    const finishOnce = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };
    const cleanupAndReject = (err) => {
      if (settled) return;
      input.destroy();
      const unlinkAndReject = () => {
        try {
          fs.unlinkSync(destPath);
        } catch {
          /* ignore */
        }
        finishOnce(err);
      };
      if (output.closed || output.destroyed) {
        output.once('close', unlinkAndReject);
        if (output.closed) unlinkAndReject();
      } else {
        output.once('close', unlinkAndReject);
        output.destroy();
      }
    };

    input.on('error', (err) => cleanupAndReject(err));
    decipher.on('error', (err) => {
      cleanupAndReject(new Error(`解密校验失败（密钥错误或文件被篡改）: ${err.message}`));
    });
    output.on('error', (err) => cleanupAndReject(err));
    output.on('finish', () => finishOnce(null, destPath));

    input.pipe(decipher).pipe(output);
  });
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

/**
 * 零依赖 AWS SigV4 S3 兼容对象存储 PutObject 上传（支持 Cloudflare R2 / OSS / MinIO / COS / AWS S3）
 */
async function uploadToS3SigV4(filePath, cfg) {
  const {
    endpoint,
    region = 'auto',
    bucket,
    accessKey,
    secretKey,
    prefix = 'freight-backups/',
  } = cfg || {};
  if (!endpoint || !bucket || !accessKey || !secretKey) {
    throw new Error('S3 上传配置不完整');
  }
  const cleanEndpoint = endpoint.replace(/\/+$/, '');
  const cleanPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, '') + '/' : '';
  const objectKey = `${cleanPrefix}${path.basename(filePath)}`;
  const url = new URL(`${cleanEndpoint}/${bucket}/${objectKey}`);

  const body = fs.readFileSync(filePath);
  const payloadHash = sha256Hex(body);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const host = url.host;

  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    'PUT',
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const authHeader = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const resp = await fetch(url.toString(), {
    method: 'PUT',
    headers: {
      Host: host,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: authHeader,
      'Content-Type': 'application/octet-stream',
    },
    body,
    signal: AbortSignal.timeout(120000),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`S3 PutObject 失败 HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  return { url: url.toString(), objectKey, size: body.length };
}

module.exports = {
  MAGIC,
  isEncryptedBackupFile,
  encryptBackupFile,
  decryptBackupFile,
  uploadToS3SigV4,
};
