'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { allocateMasterCost } = require('../src/domains/order/consolidationService');
const {
  createShareLink,
  viewShareLink,
  confirmShareLink,
  revokeShareLink,
} = require('../src/services/externalShareService');
const {
  makeShardedRelativePath,
  resolveSafeLocalPath,
  saveLocalFile,
  buildSigV4Headers,
} = require('../src/services/storageDriver');
const {
  collectByokDiagnostics,
  buildSanitizedSupportBundle,
} = require('../src/services/diagnosticsService');
const { renderDebitNotePdf } = require('../src/domains/document/pdfTemplates');

test('Consolidation cost allocation preserves exact-cent sum across methods', () => {
  const children = [
    { id: 1, orderNo: 'HBL-1', cargoVolume: 10, cargoWeight: 100, chargeableWeight: 100 },
    { id: 2, orderNo: 'HBL-2', cargoVolume: 10, cargoWeight: 100, chargeableWeight: 100 },
    { id: 3, orderNo: 'HBL-3', cargoVolume: 10, cargoWeight: 100, chargeableWeight: 100 },
  ];
  const res = allocateMasterCost({ totalAmount: 100, method: 'volume', childOrders: children });
  const sum = res.reduce((acc, r) => acc + r.amount, 0);
  assert.equal(Number(sum.toFixed(2)), 100);
  assert.equal(res[0].amount, 33.33);
  assert.equal(res[1].amount, 33.33);
  assert.equal(res[2].amount, 33.34);

  const byWeight = allocateMasterCost({
    totalAmount: 1000,
    method: 'weight',
    childOrders: [
      { id: 1, orderNo: 'A', cargoWeight: 250 },
      { id: 2, orderNo: 'B', cargoWeight: 750 },
    ],
  });
  assert.equal(byWeight[0].amount, 250);
  assert.equal(byWeight[1].amount, 750);
});

test('External share link lifecycle: create, access-code gate, confirm with SHA-256, revoke', async () => {
  let saved = null;
  const deps = {
    ExternalShareLink: {
      create: async (data) => {
        saved = {
          id: 1,
          ...data,
          async update(patch) {
            Object.assign(this, patch);
            return this;
          },
        };
        return saved;
      },
      findOne: async ({ where }) => (saved && saved.token === where.token ? saved : null),
      findByPk: async () => saved,
    },
    getLicenseState: async () => ({ whiteLabel: false, brandName: 'Logix Lite' }),
  };

  const link = await createShareLink(
    {
      shareType: 'bl_draft',
      targetId: 42,
      accessCode: '8866',
      snapshot: { blNo: 'HBL2026001', shipper: 'ACME' },
    },
    { id: 1 },
    deps
  );
  assert.equal(link.token.length, 64);
  assert.equal(link.snapshotSha256.length, 64);

  // Missing access code returns gate without leaking snapshot
  const gated = await viewShareLink(link.token, { accessCode: '' }, deps);
  assert.equal(gated.requiresAccessCode, true);
  assert.equal(gated.snapshot, undefined);

  // Correct access code reveals snapshot and increments viewCount
  const viewed = await viewShareLink(link.token, { accessCode: '8866' }, deps);
  assert.equal(viewed.requiresAccessCode, false);
  assert.equal(viewed.snapshot.blNo, 'HBL2026001');
  assert.equal(viewed.viewCount, 1);
  assert.equal(viewed.whiteLabel, false);

  // Confirm stores name/ip/timestamp
  const conf = await confirmShareLink(
    link.token,
    {
      accessCode: '8866',
      name: '张经理',
      contact: '13800001111',
      remark: '核对无误',
      ip: '1.2.3.4',
    },
    deps
  );
  assert.equal(conf.status, 'confirmed');
  assert.equal(conf.confirmedByName, '张经理');
  assert.equal(saved.confirmedIp, '1.2.3.4');

  // Revoke blocks subsequent access
  await revokeShareLink(1, deps);
  await assert.rejects(
    () => viewShareLink(link.token, { accessCode: '8866' }, deps),
    (err) => err.status === 410 && err.code === 'SHARE_REVOKED'
  );
});

test('Storage driver handles local YYYY/MM sharding, path-traversal blocking, and S3 SigV4 signing', async () => {
  const rel = makeShardedRelativePath('.pdf', new Date('2026-12-25T00:00:00Z'));
  assert.match(rel, /^2026\/12\/.+\.pdf$/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-store-'));
  try {
    assert.equal(resolveSafeLocalPath('../../etc/passwd', tmpDir), null);
    const saved = await saveLocalFile(Buffer.from('hello'), { ext: '.pdf', uploadRoot: tmpDir });
    assert.equal(fs.readFileSync(saved.absPath, 'utf8'), 'hello');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const signed = buildSigV4Headers({
    method: 'PUT',
    endpoint: 'https://oss-cn-shanghai.aliyuncs.com',
    region: 'cn-shanghai',
    bucket: 'freight-docs',
    key: '2026/12/test.pdf',
    accessKey: 'AKTEST',
    secretKey: 'SKTEST',
    body: Buffer.from('abc'),
    now: new Date('2026-12-25T01:00:00Z'),
  });
  assert.ok(
    signed.headers.Authorization.startsWith(
      'AWS4-HMAC-SHA256 Credential=AKTEST/20261225/cn-shanghai/s3/aws4_request'
    )
  );
});

test('BYOK diagnostics and sanitized support bundle never leak secrets', async () => {
  const deps = {
    VatProviderConfig: {
      findAll: async () => [
        {
          providerCode: 'nuonuo',
          isActive: true,
          environment: 'prod',
          taxNo: '91310000',
          appKey: 'KEY123',
        },
      ],
    },
    AiProvider: { findAll: async () => [] },
    ImChannelConfig: { findAll: async () => [] },
    DepotConnector: { findAll: async () => [] },
    CompanyProfile: {
      findByPk: async () => ({ smtpHost: 'smtp.exmail.qq.com', smtpUser: 'fin@test.com' }),
    },
    getLicenseState: async () => ({
      edition: 'commercial',
      maxSeats: 10,
      activeSeats: 3,
      readOnly: false,
      inGrace: false,
      seatExceeded: false,
    }),
  };
  const diag = await collectByokDiagnostics(deps);
  assert.equal(diag.items.length, 7);
  const bundle = await buildSanitizedSupportBundle(deps);
  assert.equal(bundle.sanitized, true);
  assert.equal(JSON.stringify(bundle).includes('SKTEST'), false);
  assert.equal(JSON.stringify(bundle).includes('appSecret'), false);
});

test('Branded boxed Debit Note PDF renders cleanly with offshore title & SWIFT account', async () => {
  const buf = await renderDebitNotePdf({
    order: {
      orderNo: 'ORD-2026-01',
      mblNo: 'COSU888999',
      originPort: 'CNSHA',
      destPort: 'USLAX',
      vessel: 'COSCO HOPE',
      voyage: '001E',
    },
    customer: { name: 'ACME TRADING LTD' },
    items: [{ description: 'Ocean Freight 40HQ', currency: 'USD', amount: 2500, paidAmount: 500 }],
    totalsByCurrency: { USD: { total: 2500, paid: 500, balance: 2000 } },
    ourTitle: { titleName: '上海海远国际物流有限公司', enName: 'SHANGHAI HAIYUAN LOGISTICS LTD' },
    bankAccounts: [
      {
        currency: 'USD',
        accountName: 'HAIYUAN HK LTD',
        bankEnName: 'HSBC HK',
        accountNo: '808-123456-838',
        swiftCode: 'HSBCHKHHHKH',
      },
    ],
    license: { whiteLabel: true, brandName: 'HaiYuan ERP' },
  });
  assert.ok(Buffer.isBuffer(buf) && buf.length > 1000);
  assert.equal(buf.slice(0, 4).toString('ascii'), '%PDF');
});

test('documentController resolves both legacy flat and YYYY/MM sharded upload paths safely', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-doc-'));
  try {
    const legacy = resolveSafeLocalPath('abcd-1234.pdf', tmpDir);
    const sharded = resolveSafeLocalPath('2026/12/abcd-1234.pdf', tmpDir);
    assert.ok(legacy && legacy.endsWith('abcd-1234.pdf'));
    assert.ok(sharded && sharded.includes(path.join('2026', '12', 'abcd-1234.pdf')));
    assert.equal(resolveSafeLocalPath('../secret.txt', tmpDir), null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
