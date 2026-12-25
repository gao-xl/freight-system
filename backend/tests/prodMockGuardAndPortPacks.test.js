'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { executeConnectorPull } = require('../src/integrations/qingdao/depotConnectors');
const {
  instantiateProvider,
  getProviderByCode,
} = require('../src/domains/vat/vatProviderRegistry');
const {
  listAvailablePortPacks,
  getPortPackSummary,
  importPortPack,
  exportPortPackWorkbook,
} = require('../src/services/portPackService');

function makeMemoryModel(initialRows = []) {
  const rows = [...initialRows];
  return {
    rows,
    async findAll() {
      return rows.map((r) => ({ ...r }));
    },
    async bulkCreate(items) {
      for (const it of items) rows.push({ ...it });
      return items;
    },
  };
}

test('Production environment blocks mock depot connector pulls', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const res = await executeConnectorPull(
      { name: '仿真测试', providerType: 'mock', enabled: true },
      { blNo: 'COSU123456' }
    );
    assert.equal(res.ok, false);
    assert.equal(res.code, 'MOCK_DISABLED_IN_PROD');
    assert.equal(res.records.length, 0);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('Production environment blocks mock VAT provider instantiation', async () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.throws(
      () => instantiateProvider({ providerCode: 'mock' }),
      (err) => err.status === 400 && err.code === 'VAT_MOCK_DISABLED_IN_PROD'
    );
    await assert.rejects(
      () => getProviderByCode('mock'),
      (err) => err.status === 400 && err.code === 'VAT_MOCK_DISABLED_IN_PROD'
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('National port packs registry includes all 8 major seaports', () => {
  const list = listAvailablePortPacks();
  const codes = list.map((p) => p.packCode);
  assert.equal(list.length, 8);
  for (const expected of [
    'qingdao',
    'shanghai',
    'ningbo',
    'shenzhen',
    'guangzhou',
    'tianjin',
    'xiamen',
    'dalian',
  ]) {
    assert.ok(codes.includes(expected), `missing port pack: ${expected}`);
  }
});

test('Non-Qingdao port pack (shanghai) summarizes, imports idempotently, and exports Excel', async () => {
  const deps = {
    PortMaster: makeMemoryModel(),
    PortFacility: makeMemoryModel(),
    Supplier: makeMemoryModel(),
    FeeTemplate: makeMemoryModel(),
  };

  const before = await getPortPackSummary('shanghai', deps);
  assert.equal(before.meta.portCode, 'CNSHA');
  assert.ok(before.modules.terminals.remaining > 0);
  assert.ok(before.modules.depots.remaining > 0);
  assert.ok(before.modules.customsDistricts.remaining > 0);

  const first = await importPortPack('shanghai', {}, { ownerId: 1, groupId: null }, deps);
  assert.ok(first.addedTotal > 0);
  assert.equal(first.skippedTotal, 0);

  // Second import must be fully idempotent (0 added)
  const second = await importPortPack('shanghai', {}, { ownerId: 1, groupId: null }, deps);
  assert.equal(second.addedTotal, 0);
  assert.equal(second.skippedTotal, first.addedTotal);

  const buf = await exportPortPackWorkbook('shenzhen');
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 5000);
});
