'use strict';

const { PortFacility, User } = require('../services/dataAccess');
const { ok, asyncHandler } = require('../utils/response');
const { crudController } = require('./baseController');
const {
  listAvailablePortPacks,
  getPortPackSummary,
  importPortPack,
  exportPortPackWorkbook,
} = require('../services/portPackService');

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

function trimOrNull(value) {
  const s = String(value ?? '').trim();
  return s || null;
}

async function normalizeAndCheck(_req, item, body) {
  if (body.code !== undefined) {
    body.code = String(body.code || '')
      .trim()
      .toUpperCase();
  }
  if (body.name !== undefined) body.name = String(body.name || '').trim();
  if (body.portCode !== undefined) {
    body.portCode =
      String(body.portCode || '')
        .trim()
        .toUpperCase() || null;
  }
  for (const field of [
    'shortName',
    'platform',
    'serviceScope',
    'carriers',
    'area',
    'address',
    'customsCode',
    'contact',
    'phone',
    'remark',
  ]) {
    if (body[field] !== undefined) body[field] = trimOrNull(body[field]);
  }

  const code = body.code === undefined ? item?.code : body.code;
  if (code) {
    const duplicate = await PortFacility.findOne({ where: { code } });
    if (duplicate && duplicate.id !== item?.id) {
      throw conflict(`设施编码已存在：${code}`);
    }
  }
}

const base = crudController({
  model: PortFacility,
  name: 'port-facility',
  searchFields: ['name', 'shortName', 'code', 'portCode', 'area', 'carriers', 'customsCode'],
  order: [
    ['facilityType', 'ASC'],
    ['sort', 'ASC'],
    ['name', 'ASC'],
  ],
  beforeWrite: normalizeAndCheck,
});

const listPortPacksCtrl = asyncHandler(async (_req, res) => {
  ok(res, listAvailablePortPacks());
});

const portPackSummary = asyncHandler(async (req, res) => {
  const packCode = req.params.packCode || 'qingdao';
  const summary = await getPortPackSummary(packCode);
  ok(res, summary);
});

const importPortPackCtrl = asyncHandler(async (req, res) => {
  const packCode = req.params.packCode || 'qingdao';
  const modules = Array.isArray(req.body?.modules) ? req.body.modules : undefined;
  const me = await User.findByPk(req.user.id);
  const result = await importPortPack(
    packCode,
    { modules },
    { ownerId: req.user.id, groupId: me && me.groupId ? me.groupId : null }
  );
  ok(
    res,
    result,
    `${result.meta.portName}数据包引入完成：新增 ${result.addedTotal} 条，跳过已有 ${result.skippedTotal} 条`
  );
});

const exportPortPackCtrl = asyncHandler(async (req, res) => {
  const packCode = req.params.packCode || 'qingdao';
  const buf = await exportPortPackWorkbook(packCode);
  const safeCode = String(packCode).replace(/[^a-zA-Z0-9_-]/g, '');
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${safeCode}-port-master-pack.xlsx"`);
  res.send(buf);
});

module.exports = {
  ...base,
  listPortPacksCtrl,
  portPackSummary,
  importPortPackCtrl,
  exportPortPackCtrl,
  qingdaoPresetSummary: portPackSummary,
  importQingdaoPreset: importPortPackCtrl,
  exportQingdaoPreset: exportPortPackCtrl,
};
