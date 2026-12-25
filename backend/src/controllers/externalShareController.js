'use strict';

const { ExternalShareLink } = require('../services/dataAccess');
const { ok, asyncHandler } = require('../utils/response');
const { resolveClientIp } = require('../middleware/networkZone');
const svc = require('../services/externalShareService');

const listShares = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.shareType) where.shareType = req.query.shareType;
  if (req.query.targetId) where.targetId = Number(req.query.targetId);
  const rows = await ExternalShareLink.findAll({
    where,
    attributes: { exclude: ['accessCodeHash'] },
    order: [['id', 'DESC']],
    limit: 50,
  });
  ok(res, rows);
});

const createShare = asyncHandler(async (req, res) => {
  const row = await svc.createShareLink(req.body, req.user);
  ok(
    res,
    {
      id: row.id,
      token: row.token,
      sharePath: `/share/${row.token}`,
      expiresAt: row.expiresAt,
      snapshotSha256: row.snapshotSha256,
    },
    '外部确认链接已生成'
  );
});

const revokeShare = asyncHandler(async (req, res) => {
  const row = await svc.revokeShareLink(req.params.id);
  ok(res, { id: row.id, status: row.status }, '分享链接已撤回');
});

const publicView = asyncHandler(async (req, res) => {
  const accessCode = String(req.query.code || req.headers['x-share-code'] || '');
  const data = await svc.viewShareLink(req.params.token, { accessCode });
  ok(res, data);
});

const publicConfirm = asyncHandler(async (req, res) => {
  const result = await svc.confirmShareLink(req.params.token, {
    accessCode: req.body?.accessCode || req.headers['x-share-code'] || '',
    name: req.body?.name,
    contact: req.body?.contact,
    remark: req.body?.remark,
    ip: resolveClientIp(req),
  });
  ok(res, result, '确认成功，系统已记录存证');
});

module.exports = { listShares, createShare, revokeShare, publicView, publicConfirm };
