'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  signLicensePayload,
  verifyLicenseToken,
  getCommunityState,
} = require('../src/core/license/licenseVerifier');
const {
  getLicenseState,
  assertSeatAvailable,
  assertUserWithinSeatQuota,
  activateLicense,
  clearLicense,
  invalidateLicenseCache,
} = require('../src/core/license/licenseService');
const { createLicenseReadOnlyGuard } = require('../src/middleware/licenseGuard');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const otherPair = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

test('Ed25519 license sign & verify happy path', () => {
  const futureIso = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
  const token = signLicensePayload(
    {
      customerName: '上海海远国际物流有限公司',
      maxSeats: 15,
      whiteLabel: true,
      brandName: 'HaiYuan ERP',
      expiresAt: futureIso,
      graceDays: 15,
    },
    privateKey
  );
  const state = verifyLicenseToken(token, { publicKeyPem: publicKey });
  assert.equal(state.edition, 'commercial');
  assert.equal(state.status, 'active');
  assert.equal(state.customerName, '上海海远国际物流有限公司');
  assert.equal(state.maxSeats, 15);
  assert.equal(state.whiteLabel, true);
  assert.equal(state.readOnly, false);
  assert.equal(state.inGrace, false);
});

test('Tampered payload, bad signature, and wrong key are rejected', () => {
  const token = signLicensePayload(
    { customerName: 'Test Co', maxSeats: 5, whiteLabel: true },
    privateKey
  );
  const [prefix, payloadB64, sigB64] = token.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ customerName: 'Test Co', maxSeats: 999, whiteLabel: true }),
    'utf8'
  ).toString('base64url');

  assert.throws(
    () => verifyLicenseToken(`${prefix}.${tamperedPayload}.${sigB64}`, { publicKeyPem: publicKey }),
    /签名校验失败/
  );
  assert.throws(
    () => verifyLicenseToken(`${prefix}.${payloadB64}.AAAA`, { publicKeyPem: publicKey }),
    /签名校验失败/
  );
  assert.throws(
    () => verifyLicenseToken(token, { publicKeyPem: otherPair.publicKey }),
    /签名校验失败/
  );
  assert.throws(() => verifyLicenseToken('INVALID'), /格式无效/);
});

test('Community free defaults to 2 seats with brand watermark', () => {
  const comm = getCommunityState();
  assert.equal(comm.edition, 'community');
  assert.equal(comm.maxSeats, 2);
  assert.equal(comm.whiteLabel, false);
  assert.equal(comm.readOnly, false);
});

test('Grace period and expired_readonly states evaluate correctly', () => {
  const baseMs = Date.UTC(2026, 5, 1, 0, 0, 0);
  const expiresAt = new Date(baseMs).toISOString();
  const token = signLicensePayload(
    { customerName: 'Expire Corp', maxSeats: 10, whiteLabel: true, expiresAt, graceDays: 15 },
    privateKey
  );

  // Within active period
  const active = verifyLicenseToken(token, { publicKeyPem: publicKey, now: baseMs - 1000 });
  assert.equal(active.status, 'active');
  assert.equal(active.readOnly, false);
  assert.equal(active.whiteLabel, true);

  // Inside 15-day grace window (day 5 after expiry -> 10 days left)
  const grace = verifyLicenseToken(token, {
    publicKeyPem: publicKey,
    now: baseMs + 5 * 24 * 3600 * 1000,
  });
  assert.equal(grace.status, 'grace');
  assert.equal(grace.inGrace, true);
  assert.equal(grace.graceRemainingDays, 10);
  assert.equal(grace.readOnly, false);

  // Past grace window -> readonly + watermark restored
  const expired = verifyLicenseToken(token, {
    publicKeyPem: publicKey,
    now: baseMs + 16 * 24 * 3600 * 1000,
  });
  assert.equal(expired.status, 'expired_readonly');
  assert.equal(expired.readOnly, true);
  assert.equal(expired.whiteLabel, false);
});

test('Seat limit guard blocks 3rd user in community mode and allows within commercial quota', async () => {
  const mockUsers = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const fakeUserModel = {
    count: async () => mockUsers.length,
    findAll: async ({ limit }) => mockUsers.slice(0, limit),
  };

  // Community mode: activeSeats=3, maxSeats=2
  await assert.rejects(
    () =>
      assertSeatAvailable(1, {
        rawToken: '',
        activeSeats: 2,
        forceEnforce: true,
      }),
    (err) => err.status === 402 && err.code === 'LICENSE_SEAT_LIMIT_EXCEEDED'
  );

  // First 2 users allowed; 3rd user blocked on login
  await assertUserWithinSeatQuota(1, {
    rawToken: '',
    User: fakeUserModel,
    forceEnforce: true,
  });
  await assert.rejects(
    () =>
      assertUserWithinSeatQuota(3, {
        rawToken: '',
        User: fakeUserModel,
        forceEnforce: true,
      }),
    (err) => err.status === 402 && err.code === 'LICENSE_SEAT_LIMIT_EXCEEDED'
  );

  // Commercial license with 10 seats allows creating more users
  const token = signLicensePayload({ customerName: 'Big Co', maxSeats: 10 }, privateKey);
  const okState = await assertSeatAvailable(1, {
    rawToken: token,
    publicKeyPem: publicKey,
    activeSeats: 5,
    forceEnforce: true,
  });
  assert.equal(okState.maxSeats, 10);
});

test('Read-only middleware allows GET, exports, and license activation; blocks mutations with 402', async () => {
  const expiredIso = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
  const expiredToken = signLicensePayload(
    { customerName: 'Old Co', maxSeats: 5, expiresAt: expiredIso, graceDays: 15 },
    privateKey
  );
  const guard = createLicenseReadOnlyGuard({
    rawToken: expiredToken,
    publicKeyPem: publicKey,
    activeSeats: 2,
    forceEnforce: true,
  });

  const runGuard = (method, reqPath) =>
    new Promise((resolve) => {
      let calledNext = false;
      const res = {
        statusCode: 200,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          resolve({ calledNext, statusCode: this.statusCode, body: this.body });
        },
      };
      guard({ method, path: reqPath, originalUrl: reqPath }, res, () => {
        calledNext = true;
        resolve({ calledNext, statusCode: 200, body: null });
      });
    });

  assert.equal((await runGuard('GET', '/orders')).calledNext, true);
  assert.equal((await runGuard('POST', '/orders/export')).calledNext, true);
  assert.equal((await runGuard('POST', '/system/license/activate')).calledNext, true);
  assert.equal((await runGuard('POST', '/auth/login')).calledNext, true);

  const blocked = await runGuard('POST', '/orders');
  assert.equal(blocked.calledNext, false);
  assert.equal(blocked.statusCode, 402);
  assert.equal(blocked.body.errorCode, 'LICENSE_EXPIRED_READONLY');
});

test('activateLicense and clearLicense persist and round-trip cleanly using temp file', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-lic-'));
  const licenseFilePath = path.join(tmpDir, 'license.lic');
  let storedToken = null;
  const fakeCompanyProfile = {
    findByPk: async () => ({
      licenseToken: storedToken,
      update: async (patch) => {
        storedToken = patch.licenseToken;
      },
    }),
  };

  try {
    const token = signLicensePayload(
      { customerName: 'Persist Co', maxSeats: 8, whiteLabel: true },
      privateKey
    );
    const activated = await activateLicense(token, {
      publicKeyPem: publicKey,
      licenseFilePath,
      CompanyProfile: fakeCompanyProfile,
      activeSeats: 2,
    });
    assert.equal(activated.edition, 'commercial');
    assert.equal(activated.maxSeats, 8);
    assert.equal(storedToken, token);
    assert.equal(fs.readFileSync(licenseFilePath, 'utf8'), token);

    const cleared = await clearLicense({
      licenseFilePath,
      CompanyProfile: fakeCompanyProfile,
      activeSeats: 2,
    });
    assert.equal(cleared.edition, 'community');
    assert.equal(cleared.maxSeats, 2);
    assert.equal(storedToken, null);
    assert.equal(fs.existsSync(licenseFilePath), false);

    const fallback = await getLicenseState({
      licenseFilePath,
      CompanyProfile: fakeCompanyProfile,
      activeSeats: 1,
    });
    assert.equal(fallback.status, 'community_free');
  } finally {
    invalidateLicenseCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
