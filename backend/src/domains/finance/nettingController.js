'use strict';

const {
  NettingSettlement,
  Customer,
  Supplier,
  InvoiceTitle,
} = require('../../services/dataAccess');
const { ok, asyncHandler, getPagination } = require('../../utils/response');
const auditService = require('../../core/auditService');
const svc = require('./nettingService');

const list = asyncHandler(async (req, res) => {
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const { count, rows } = await NettingSettlement.findAndCountAll({
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'name', 'code'] },
      { model: Supplier, as: 'supplier', attributes: ['id', 'name', 'code'] },
      { model: InvoiceTitle, as: 'ourTitle', attributes: ['id', 'titleName'] },
    ],
    order: [['id', 'DESC']],
    offset,
    limit,
  });
  ok(res, { list: rows, total: count, page, pageSize });
});

const create = asyncHandler(async (req, res) => {
  const netting = await svc.createAndApproveNetting(req.body, req.user);
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'finance',
    action: 'netting_create',
    targetId: netting.id,
    summary: `执行客商应收应付对冲 ${netting.nettingNo}（AR ${netting.arCurrency} ${netting.arAmount} / AP ${netting.apCurrency} ${netting.apAmount}）`,
  });
  ok(res, netting, '客商对冲核销成功');
});

module.exports = { list, create };
