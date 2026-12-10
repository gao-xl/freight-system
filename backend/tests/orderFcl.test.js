'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-fcl-secret';

const {
  computeFreeTimeExpireAt,
  buildDuplicateOrderPayload,
} = require('../src/controllers/orderController');
const { buildV1FclSampleBundle } = require('../src/seedData/fclSamples');
const {
  normalizeContainerItem,
  summarizeContainers,
} = require('../src/controllers/containerController');

test('computeFreeTimeExpireAt: ATA + 免箱天数正确推导到期日', () => {
  assert.equal(computeFreeTimeExpireAt('2026-08-10', 14), '2026-08-24');
  assert.equal(computeFreeTimeExpireAt('2026-08-30T10:00:00Z', 5), '2026-09-04');
  assert.equal(computeFreeTimeExpireAt('2026-08-10', 0), '2026-08-10');
  assert.equal(computeFreeTimeExpireAt(null, 14), null);
  assert.equal(computeFreeTimeExpireAt('2026-08-10', null), null);
  assert.equal(computeFreeTimeExpireAt('invalid-date', 7), null);
});

test('buildDuplicateOrderPayload: 复制建单继承航线/客户并彻底清空 SO/MBL/船期/四截/放单口径', () => {
  const src = {
    id: 88,
    orderNo: 'SO202608001',
    customerId: 12,
    type: 'import',
    mode: 'sea',
    serviceType: 'fcl',
    status: 'completed',
    releaseStatus: 'delivered',
    originPort: 'SGSIN',
    destPort: 'CNTAO',
    originPortCode: 'SGSIN',
    destPortCode: 'CNTAO',
    originPlace: '新加坡',
    destPlace: '青岛',
    incoterms: 'FOB',
    carrier: 'COSCO',
    cargoDesc: '电子配件',
    currency: 'USD',
    freeTimeDays: 14,
    freeTimeExpireAt: '2026-09-10',
    loadingFactory: '工厂A',
    truckCompany: '顺丰冷链',
    loadingTime: '2026-08-01T08:00:00Z',
    truckPlate: '鲁B12345',
    driverPhone: '13800000000',
    bookingNo: 'SO-OLD-999',
    mblNo: 'COSU999888777',
    vessel: 'COSCO SHIPPING UNIVERSE',
    voyage: '024E',
    containerNo: 'CSNU1234567',
    etd: '2026-08-05',
    eta: '2026-08-20',
    atd: '2026-08-06',
    ata: '2026-08-21',
    siCutoff: '2026-08-03T12:00:00Z',
    vgmCutoff: '2026-08-03T16:00:00Z',
    customsCutoff: '2026-08-04T10:00:00Z',
    portCutoff: '2026-08-04T18:00:00Z',
    totalAmount: 9800,
    quotationId: 5,
    remark: '老客户固定航线',
  };

  const dup = buildDuplicateOrderPayload(src);
  assert.equal(dup.customerId, 12);
  assert.equal(dup.type, 'import');
  assert.equal(dup.incoterms, 'FOB');
  assert.equal(dup.carrier, 'COSCO');
  assert.equal(dup.freeTimeDays, 14);
  assert.equal(dup.loadingFactory, '工厂A');
  assert.equal(dup.truckCompany, '顺丰冷链');
  assert.equal(dup.status, 'draft');
  assert.equal(dup.releaseStatus, 'none');
  assert.equal(dup.totalAmount, 0);

  for (const cleared of [
    'bookingNo',
    'mblNo',
    'vessel',
    'voyage',
    'containerNo',
    'etd',
    'eta',
    'atd',
    'ata',
    'siCutoff',
    'vgmCutoff',
    'customsCutoff',
    'portCutoff',
    'freeTimeExpireAt',
    'loadingTime',
    'truckPlate',
    'driverPhone',
    'quotationId',
  ]) {
    assert.equal(dup[cleared], null, `${cleared} 复制时必须清空`);
  }
  assert.equal(dup.orderNo, undefined);
});

test('normalizeContainerItem & summarizeContainers: 标准化箱型、自动算 VGM 与汇总回写', () => {
  const c1 = normalizeContainerItem({
    containerNo: 'MSCU1234567',
    sizeType: '40',
    weight: 18.5,
    tareWeight: 3.7,
    volume: 55.2,
    packageCount: 300,
  });
  const c2 = normalizeContainerItem({
    containerNo: 'CSNU7654321',
    sizeType: '45',
    weight: 20,
    tareWeight: 4.1,
    vgmWeight: 25,
    volume: 68,
    packageCount: 400,
  });

  assert.equal(c1.sizeType, '40GP');
  assert.equal(c1.vgmWeight, 22.2);
  assert.equal(c2.sizeType, '45HQ');
  assert.equal(c2.vgmWeight, 25);

  const rollup = summarizeContainers([c1, c2]);
  assert.equal(rollup.containerNo, 'MSCU1234567,CSNU7654321');
  assert.equal(rollup.cargoWeight, 38.5);
  assert.equal(rollup.cargoVolume, 123.2);
  assert.equal(rollup.packageCount, 700);
});

test('buildV1FclSampleBundle: 生成出口两箱+水单与进口免箱+待放单完整样本', () => {
  const bundle = buildV1FclSampleBundle({ now: new Date('2026-09-01T00:00:00Z'), ownerId: 3 });
  assert.equal(bundle.exportOrder.serviceType, 'fcl');
  assert.equal(bundle.exportOrder.type, 'export');
  assert.equal(bundle.importOrder.type, 'import');
  assert.equal(bundle.importOrder.releaseStatus, 'pending');

  const expRel = bundle.buildExportRelated(101);
  assert.equal(expRel.containers.length, 2);
  assert.equal(expRel.containers[0].vgmWeight, 15.4);
  assert.equal(expRel.billOfLading.blType, 'master');
  assert.ok(expRel.finances.some((f) => f.feeStatus === 'locked' && f.unitPrice === 2850));
  assert.equal(expRel.receipt.totalAmount, 5000);
  assert.equal(expRel.receipt.allocatedAmount, 3000);

  const impRel = bundle.buildImportRelated(102);
  assert.equal(impRel.containers.length, 1);
  assert.equal(impRel.release.approvalStatus, 'pending');
});
