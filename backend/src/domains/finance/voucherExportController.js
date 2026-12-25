'use strict';

const { AccountingMapping, VoucherExportLog, InvoiceTitle } = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { DEFAULT_ACCOUNTS, ERP_META, exportVoucherWorkbook } = require('./voucherExportService');

const listMappings = asyncHandler(async (_req, res) => {
  const rows = await AccountingMapping.findAll({
    include: [{ model: InvoiceTitle, as: 'ourTitle', attributes: ['id', 'titleName'] }],
    order: [
      ['mappingType', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  ok(res, { list: rows, defaults: DEFAULT_ACCOUNTS, erpOptions: ERP_META });
});

const saveMapping = asyncHandler(async (req, res) => {
  const {
    id,
    ourTitleId,
    mappingType,
    feeCategory,
    currency,
    companyAccountId,
    accountCode,
    accountName,
    auxType,
    remark,
  } = req.body || {};
  if (!mappingType || !accountCode || !accountName) {
    return fail(res, '映射类型、科目编码和科目名称必填');
  }
  const payload = {
    ourTitleId: ourTitleId || null,
    mappingType,
    feeCategory: feeCategory || null,
    currency: currency || null,
    companyAccountId: companyAccountId || null,
    accountCode: String(accountCode).trim(),
    accountName: String(accountName).trim(),
    auxType: auxType || null,
    remark: remark || null,
  };
  let row;
  if (id) {
    row = await AccountingMapping.findByPk(id);
    if (!row) return fail(res, '科目映射不存在', 1, 404);
    await row.update(payload);
  } else {
    row = await AccountingMapping.create(payload);
  }
  ok(res, row, '科目映射保存成功');
});

const deleteMapping = asyncHandler(async (req, res) => {
  const row = await AccountingMapping.findByPk(req.params.id);
  if (!row) return fail(res, '科目映射不存在', 1, 404);
  await row.destroy();
  ok(res, null, '已删除');
});

const exportVouchers = asyncHandler(async (req, res) => {
  const {
    erpType = 'kingdee_cloud',
    periodCode,
    ourTitleId = null,
    includeExported = false,
  } = req.body || {};
  const result = await exportVoucherWorkbook(
    { erpType, periodCode, ourTitleId, includeExported },
    req.user
  );
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="vouchers-${result.erpType}-${result.periodCode}.xlsx"`
  );
  res.setHeader('X-Voucher-Batch-No', result.batchNo);
  res.send(result.buffer);
});

const exportLogs = asyncHandler(async (_req, res) => {
  const rows = await VoucherExportLog.findAll({
    include: [{ model: InvoiceTitle, as: 'ourTitle', attributes: ['id', 'titleName'] }],
    order: [['id', 'DESC']],
    limit: 50,
  });
  ok(res, rows);
});

module.exports = { listMappings, saveMapping, deleteMapping, exportVouchers, exportLogs };
