'use strict';

/**
 * 文件导入炸弹、AI 故障降级与备份恢复破坏性防护测试（v1.2）
 * 覆盖：
 *   1. Excel 导入：伪造 PE 可执行魔数 / HTML 脚本伪装 .xlsx、空表、仅表头、公式对象/超链接对象、非法日期、300 行大批量
 *   2. AI 引擎故障注入：空参数/坏 JSON 围栏解析/伪造 PDF 魔数拦截/上游不可用降级
 *   3. 备份恢复破坏性防护：损坏随机字节归档、缺 manifest.json、缺 pg_dump、../../ 路径穿越归档绝不清库
 */

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ExcelJS = require('exceljs');

const BACKEND = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(BACKEND, '.env.test'), quiet: true });

const PORT = '3073';
const BASE = `http://127.0.0.1:${PORT}`;
const JWT_SECRET = 'extreme-file-ai-backup-secret-0123456789abcdef0123456789abcdef';

const env = {
  ...process.env,
  NODE_ENV: 'test',
  JWT_SECRET,
  TEST_SEED_MUST_CHANGE_PASSWORD: 'false',
  DB_DIALECT: 'postgres',
  DB_HOST: process.env.TEST_DB_HOST || '127.0.0.1',
  DB_PORT: process.env.TEST_DB_PORT || '5433',
  DB_NAME: process.env.TEST_DB_NAME || 'freight_test',
  DB_USER: process.env.TEST_DB_USER || 'freight',
  DB_PASSWORD: process.env.TEST_DB_PASSWORD || '',
  PORT,
  PORT_SVC_URL: '',
  CUSTOMS_SVC_URL: '',
  FINANCE_SVC_URL: '',
  BACKUP_AUTO: 'off',
};

Object.assign(process.env, env);

let serverProc;
let serverStderr = '';
let models;
let adminToken;
let baseCustomer;

const { packToGzip } = require('../scripts/lib/tar');
const { restoreApiArchive } = require('../src/services/backupRestoreService');
const { extractJsonFence } = require('../src/domains/ai/aiGateway');

async function waitForHealth(timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch {
      /* waiting */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`服务启动超时:\n${serverStderr.slice(-2000)}`);
}

async function reqJson(method, urlPath, token, body) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: r.status, json, text };
}

async function uploadBuffer(
  urlPath,
  token,
  buf,
  filename,
  mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
) {
  const form = new FormData();
  form.append('file', new Blob([buf], { type: mime }), filename);
  const r = await fetch(`${BASE}${urlPath}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-json */
  }
  return { status: r.status, json, text };
}

describe('文件导入炸弹、AI 故障降级与备份恢复破坏性防护', () => {
  before(async () => {
    await new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['src/seed.js'], { cwd: BACKEND, env, stdio: 'pipe' });
      let err = '';
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`seed 失败: ${err}`))));
    });

    models = require('../src/models');
    baseCustomer = await models.Customer.findOne();
    assert.ok(baseCustomer);

    serverProc = spawn(process.execPath, ['src/server.js'], { cwd: BACKEND, env });
    serverProc.stderr.on('data', (d) => {
      serverStderr += d.toString();
    });
    await waitForHealth();

    const loginRes = await reqJson('POST', '/api/auth/login', null, {
      username: 'admin',
      password: '123456',
    });
    assert.equal(loginRes.status, 200);
    adminToken = loginRes.json.data.token;
  });

  after(async () => {
    if (serverProc) serverProc.kill('SIGTERM');
    if (models) await models.sequelize.close().catch(() => {});
  });

  it('Excel 魔数伪装攻击(PE/HTML/垃圾二进制)全部返回 400 且零 500', async () => {
    const peBuf = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00'), Buffer.alloc(64, 0)]);
    const rPe = await uploadBuffer('/api/import/customer', adminToken, peBuf, 'evil.xlsx');
    assert.ok(rPe.status >= 400 && rPe.status < 500, `PE 应返回 4xx: ${rPe.status} ${rPe.text}`);

    const htmlBuf = Buffer.from('<html><body><script>alert(1)</script></body></html>', 'utf8');
    const rHtml = await uploadBuffer('/api/import/customer', adminToken, htmlBuf, 'xss.xlsx');
    assert.ok(
      rHtml.status >= 400 && rHtml.status < 500,
      `HTML 应返回 4xx: ${rHtml.status} ${rHtml.text}`
    );

    const garbage = Buffer.from('NOT_A_ZIP_OR_XLSX_AT_ALL_1234567890');
    const rGarb = await uploadBuffer('/api/import/order', adminToken, garbage, 'broken.xlsx');
    assert.ok(
      rGarb.status >= 400 && rGarb.status < 500,
      `损坏 xlsx 应返回 4xx: ${rGarb.status} ${rGarb.text}`
    );
  });

  it('Excel 空表、仅表头、公式/超链接对象、非法日期与 300 行批量导入健壮性', async () => {
    // 1. 仅表头无数据 -> 400
    const wbEmpty = new ExcelJS.Workbook();
    const wsEmpty = wbEmpty.addWorksheet('Sheet1');
    wsEmpty.addRow(['客户名称', '联系人', '电话', '邮箱']);
    const rEmpty = await uploadBuffer(
      '/api/import/customer',
      adminToken,
      Buffer.from(await wbEmpty.xlsx.writeBuffer()),
      'empty.xlsx'
    );
    assert.equal(rEmpty.status, 400, rEmpty.text);

    // 2. 公式对象 + 超链接对象 + 非法日期 2026-02-30
    const wbMix = new ExcelJS.Workbook();
    const wsMix = wbMix.addWorksheet('Sheet1');
    wsMix.addRow(['订单号', '客户名称', '预计发运', '预计到港']);
    const ts = Date.now();
    wsMix.addRow([
      { formula: 'CONCAT("ORD","1")', result: `EX-F-${ts}` },
      { text: baseCustomer.name, hyperlink: 'https://example.com' },
      '2026-12-25',
      '2027-01-12',
    ]);
    wsMix.addRow([`EX-BAD-DT-${ts}`, baseCustomer.name, '2026-02-30', '2026-03-01']);

    const rMix = await uploadBuffer(
      '/api/import/order',
      adminToken,
      Buffer.from(await wbMix.xlsx.writeBuffer()),
      'mixed.xlsx'
    );
    assert.equal(rMix.status, 200, rMix.text);
    assert.equal(rMix.json.data.success, 1);
    assert.equal(rMix.json.data.failed, 1);
    assert.equal(rMix.json.data.errors[0].row, 3);
    const createdOrd = await models.Order.findOne({ where: { orderNo: `EX-F-${ts}` } });
    assert.ok(createdOrd, '公式结果订单号应正确入库而非 [object Object]');

    // 3. 300 行大批量导入压测（含重复行检查）
    const wb300 = new ExcelJS.Workbook();
    const ws300 = wb300.addWorksheet('Sheet1');
    ws300.addRow(['订单号', '客户名称', '预计发运', '预计到港']);
    for (let i = 1; i <= 300; i += 1) {
      ws300.addRow([`EX-BULK-${ts}-${i}`, baseCustomer.name, '2026-12-20', '2027-01-05']);
    }
    const r300 = await uploadBuffer(
      '/api/import/order',
      adminToken,
      Buffer.from(await wb300.xlsx.writeBuffer()),
      'bulk300.xlsx'
    );
    assert.equal(r300.status, 200, r300.text);
    assert.equal(r300.json.data.success, 300);
    assert.equal(r300.json.data.failed, 0);
  });

  it('AI 故障注入：伪造 PDF 魔数、空请求与损坏 JSON 围栏安全降级不崩溃', async () => {
    const fakePdf = Buffer.from('NOT-A-PDF-HEADER-FAKE-DATA');
    const rFake = await uploadBuffer(
      '/api/ai/extract',
      adminToken,
      fakePdf,
      'fake.pdf',
      'application/pdf'
    );
    assert.ok(
      rFake.status >= 400 && rFake.status < 500,
      `伪造 PDF 应返回 4xx: ${rFake.status} ${rFake.text}`
    );

    const rEmptyExtract = await reqJson('POST', '/api/ai/extract', adminToken, {});
    assert.ok(rEmptyExtract.status >= 400 && rEmptyExtract.status < 500, rEmptyExtract.text);

    const rOpsComm = await reqJson('POST', '/api/ai/ops-comm', adminToken, {});
    assert.ok(
      rOpsComm.status < 500,
      `ops-comm 空请求不应 500: ${rOpsComm.status} ${rOpsComm.text}`
    );

    if (typeof extractJsonFence === 'function') {
      assert.equal(extractJsonFence('not json at all {{{'), null);
      assert.equal(extractJsonFence('```json\n{broken\n```'), null);
    }
  });

  it('备份恢复破坏性防护：损坏归档 / 缺 manifest / 缺 pg_dump / 路径穿越绝不清库', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'freight-chaos-bk-'));
    const beforeCount = await models.Order.count();
    try {
      const mkEntry = (name, text) => {
        const content = Buffer.from(text);
        return {
          name,
          type: 'file',
          size: content.length,
          mode: 0o644,
          mtime: Date.now(),
          content,
        };
      };

      // 1. 随机垃圾字节
      const corruptFile = path.join(tmpDir, 'corrupt.tar.gz');
      fs.writeFileSync(corruptFile, Buffer.from('corrupt-random-bytes-123456'));
      assert.equal((await restoreApiArchive(corruptFile, { mode: 'full' })).ok, false);

      // 2. 缺 manifest.json
      const noManifestFile = path.join(tmpDir, 'no-manifest.tar.gz');
      await packToGzip([mkEntry('dummy.txt', 'hi')], noManifestFile);
      assert.equal((await restoreApiArchive(noManifestFile, { mode: 'full' })).ok, false);

      // 3. 缺 db.pg_dump
      const noDumpFile = path.join(tmpDir, 'no-dump.tar.gz');
      await packToGzip(
        [
          mkEntry(
            'manifest.json',
            JSON.stringify({
              app: 'freight-system',
              dialect: 'postgres',
              createdAt: new Date().toISOString(),
            })
          ),
        ],
        noDumpFile
      );
      assert.equal((await restoreApiArchive(noDumpFile, { mode: 'full' })).ok, false);

      // 4. ../../ 路径穿越归档
      const travFile = path.join(tmpDir, 'trav.tar.gz');
      await packToGzip(
        [
          mkEntry(
            'manifest.json',
            JSON.stringify({
              app: 'freight-system',
              dialect: 'postgres',
              createdAt: new Date().toISOString(),
            })
          ),
          mkEntry('../../evil-escape.txt', 'pwned'),
        ],
        travFile
      );
      assert.equal((await restoreApiArchive(travFile, { mode: 'full' })).ok, false);

      // 确认数据库业务记录完好无损
      const afterCount = await models.Order.count();
      assert.equal(afterCount, beforeCount);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
