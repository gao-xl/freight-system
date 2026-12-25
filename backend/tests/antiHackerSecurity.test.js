'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const fs = require('fs');
const path = require('path');
const {
  normalizeIp,
  isDockerBridgeRange,
  isIntranetIp,
  resolveClientIp,
} = require('../src/middleware/networkZone');
const { verifyBufferMagic } = require('../src/utils/fileMagic');
const { stripDangerousFields } = require('../src/middleware/validate');
const {
  encryptBackupFile,
  decryptBackupFile,
  isEncryptedBackupFile,
} = require('../scripts/lib/backupCrypto');

test('networkZone 严格识别可信内网并拒绝 Docker 桥接段 172.16-31.*', () => {
  assert.equal(normalizeIp('::ffff:192.168.1.10'), '192.168.1.10');
  assert.equal(isDockerBridgeRange('172.17.0.2'), true);
  assert.equal(isDockerBridgeRange('172.31.255.1'), true);
  assert.equal(isDockerBridgeRange('192.168.1.10'), false);
  assert.equal(isIntranetIp('192.168.1.10', ['192.168.0.0/16']), true);
  assert.equal(isIntranetIp('172.17.0.2', ['172.16.0.0/12', '192.168.0.0/16']), false);
  assert.equal(isIntranetIp('8.8.8.8', ['192.168.0.0/16']), false);

  const req = {
    ip: '::ffff:203.0.113.5',
    headers: { 'x-forwarded-for': '192.168.1.1, 203.0.113.5' },
  };
  assert.equal(resolveClientIp(req), '203.0.113.5');
});

test('fileMagic 校验真实二进制魔数并拦截伪造后缀/可执行程序/HTML脚本', () => {
  assert.equal(verifyBufferMagic(Buffer.from('%PDF-1.7 test'), 'bill.pdf').ok, true);
  assert.equal(verifyBufferMagic(Buffer.from('MZ\x90\x00fake'), 'bill.pdf').ok, false);
  assert.equal(
    verifyBufferMagic(Buffer.from('<html><script>alert(1)</script></html>'), 'note.txt').ok,
    false
  );
  assert.equal(verifyBufferMagic(Buffer.from('plain text ok'), 'note.txt').ok, true);
  assert.equal(verifyBufferMagic(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02]), 'a.xlsx').ok, false);
});

test('validate.stripDangerousFields 递归剥离原型污染与鉴权安全字段', () => {
  const obj = JSON.parse(
    '{"name":"ok","tokenVersion":99,"totpSecretEnc":"hack","nested":{"loginFails":0,"__proto__":{"polluted":true},"keep":1}}'
  );
  const clean = stripDangerousFields(obj);
  assert.equal(clean.name, 'ok');
  assert.equal('tokenVersion' in clean, false);
  assert.equal('totpSecretEnc' in clean, false);
  assert.equal('loginFails' in clean.nested, false);
  assert.equal(Object.prototype.hasOwnProperty.call(clean.nested, '__proto__'), false);
  assert.equal(clean.nested.keep, 1);
  assert.equal({}.polluted, undefined);
});

test('backupCrypto 流式 AES-256-GCM 往返加解密与篡改检测', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frbk-test-'));
  const src = path.join(dir, 'plain.tar.gz');
  const enc = path.join(dir, 'plain.tar.gz.enc');
  const dec = path.join(dir, 'restored.tar.gz');
  const content = Buffer.from('freight-system-backup-payload-0123456789'.repeat(20));
  fs.writeFileSync(src, content);

  const key = 'test-strong-backup-encrypt-key-32bytes';
  await encryptBackupFile(src, enc, key);
  assert.equal(isEncryptedBackupFile(enc), true);
  assert.equal(isEncryptedBackupFile(src), false);

  await decryptBackupFile(enc, dec, key);
  assert.deepEqual(fs.readFileSync(dec), content);

  // 错误密钥必须失败
  await assert.rejects(() => decryptBackupFile(enc, dec + '.bad', 'wrong-key-1234567890'));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('audit.inferModule 正确跳过 /api 与 /api/v1 版本前缀', () => {
  const { inferModule } = require('../src/middleware/audit');
  assert.equal(inferModule('/api/v1/orders/1'), 'orders');
  assert.equal(inferModule('/api/orders/1'), 'orders');
  assert.equal(inferModule('/api/v2/finance/receipts?page=1'), 'finance');
});

test('server.js 双前缀登录限流与 adminOnlyInProd 生产 fail-closed 护栏', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../src/server.js'), 'utf8');
  assert.match(
    src,
    /app\.use\(\s*\[\s*'\/api\/auth\/login'\s*,\s*'\/api\/v1\/auth\/login'\s*\]\s*,\s*loginLimiter\s*\)/,
    'loginLimiter 必须同时覆盖 /api/auth/login 与 /api/v1/auth/login'
  );
  const adminFn = src.match(/function adminOnlyInProd\([\s\S]*?\n\}/);
  assert.ok(adminFn, '应存在 adminOnlyInProd 函数');
  assert.ok(
    !adminFn[0].includes('intranet'),
    'adminOnlyInProd 生产环境不得因 req.networkZone === intranet 直接放行'
  );
});
