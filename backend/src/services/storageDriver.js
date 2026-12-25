'use strict';

// 统一对象存储驱动：本地 YYYY/MM 分片存储（防路径穿越） + 零依赖 AWS SigV4 S3/OSS/COS 兼容存储
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const DEFAULT_UPLOAD_ROOT = path.resolve(__dirname, '../../uploads');

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function getStorageMode() {
  return (process.env.STORAGE_DRIVER || 'local').trim().toLowerCase() === 's3' ? 's3' : 'local';
}

function makeShardedRelativePath(ext = '.bin', now = new Date()) {
  const safeExt =
    String(ext || '.bin')
      .toLowerCase()
      .replace(/[^a-z0-9.]/g, '') || '.bin';
  const yyyy = String(now.getUTCFullYear());
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const id = crypto.randomUUID();
  return path.posix.join(yyyy, mm, `${id}${safeExt.startsWith('.') ? safeExt : `.${safeExt}`}`);
}

function resolveSafeLocalPath(relPath, uploadRoot = DEFAULT_UPLOAD_ROOT) {
  const clean = String(relPath || '').trim();
  if (!clean || clean.includes('\0')) return null;
  const root = path.resolve(uploadRoot);
  const full = path.resolve(root, clean);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

async function saveLocalFile(
  buffer,
  { ext = '.bin', uploadRoot = DEFAULT_UPLOAD_ROOT, now = new Date() } = {}
) {
  const relPath = makeShardedRelativePath(ext, now);
  const absPath = resolveSafeLocalPath(relPath, uploadRoot);
  if (!absPath) throw new Error('非法存储路径');
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, buffer);
  return { driver: 'local', key: relPath, absPath, size: buffer.length };
}

function buildSigV4Headers({
  method = 'PUT',
  endpoint,
  region = 'auto',
  bucket,
  key,
  accessKey,
  secretKey,
  body = Buffer.alloc(0),
  contentType = 'application/octet-stream',
  now = new Date(),
}) {
  const url = new URL(
    `${String(endpoint).replace(/\/+$/, '')}/${bucket}/${String(key).replace(/^\/+/, '')}`
  );
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(body);
  const host = url.host;
  const canonicalHeaders = `content-type:${contentType}\nhost:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = [
    method,
    url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    url: url.toString(),
    headers: {
      Host: host,
      'Content-Type': contentType,
      'x-amz-date': amzDate,
      'x-amz-content-sha256': payloadHash,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function readS3Config(override = {}) {
  return {
    endpoint:
      override.endpoint ||
      process.env.STORAGE_S3_ENDPOINT ||
      process.env.OPS_SYNC_S3_ENDPOINT ||
      '',
    region:
      override.region || process.env.STORAGE_S3_REGION || process.env.OPS_SYNC_S3_REGION || 'auto',
    bucket:
      override.bucket || process.env.STORAGE_S3_BUCKET || process.env.OPS_SYNC_S3_BUCKET || '',
    accessKey:
      override.accessKey ||
      process.env.STORAGE_S3_ACCESS_KEY ||
      process.env.OPS_SYNC_S3_ACCESS_KEY ||
      '',
    secretKey:
      override.secretKey ||
      process.env.STORAGE_S3_SECRET_KEY ||
      process.env.OPS_SYNC_S3_SECRET_KEY ||
      '',
  };
}

async function putObject(buffer, opts = {}) {
  const driver = opts.driver || getStorageMode();
  if (driver === 's3') {
    const cfg = readS3Config(opts.s3Config);
    if (!cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) {
      throw new Error('S3/OSS 存储配置不完整，请检查 endpoint / bucket / accessKey / secretKey');
    }
    const key = opts.key || makeShardedRelativePath(opts.ext || '.bin');
    const signed = buildSigV4Headers({
      method: 'PUT',
      ...cfg,
      key,
      body: buffer,
      contentType: opts.contentType || 'application/octet-stream',
    });
    const client = opts.httpClient || axios;
    await client.put(signed.url, buffer, { headers: signed.headers, timeout: 30000 });
    return { driver: 's3', key, url: signed.url, size: buffer.length };
  }
  return saveLocalFile(buffer, opts);
}

module.exports = {
  DEFAULT_UPLOAD_ROOT,
  getStorageMode,
  makeShardedRelativePath,
  resolveSafeLocalPath,
  saveLocalFile,
  buildSigV4Headers,
  readS3Config,
  putObject,
};
