const { Op } = require('sequelize');
const { PortMaster } = require('../services/dataAccess');
const { crudController } = require('./baseController');

function conflict(message) {
  const error = new Error(message);
  error.status = 409;
  return error;
}

async function normalizeAndCheck(_req, item, body) {
  if (body.name !== undefined) body.name = String(body.name).trim();
  if (body.code !== undefined)
    body.code =
      String(body.code || '')
        .trim()
        .toUpperCase() || null;
  if (body.country !== undefined) body.country = String(body.country || '').trim() || null;
  if (body.remark !== undefined) body.remark = String(body.remark || '').trim() || null;

  const name = body.name === undefined ? item?.name : body.name;
  const code = body.code === undefined ? item?.code : body.code;
  const conflicts = [{ name }];
  if (code) conflicts.push({ code });
  const duplicate = await PortMaster.findOne({ where: { [Op.or]: conflicts } });
  if (duplicate && duplicate.id !== item?.id) {
    throw conflict(duplicate.name === name ? '港口名称已存在' : '港口编码已存在');
  }
}

module.exports = crudController({
  model: PortMaster,
  name: 'port-master',
  searchFields: ['name', 'code', 'country'],
  order: [
    ['sort', 'ASC'],
    ['name', 'ASC'],
  ],
  beforeWrite: normalizeAndCheck,
});
