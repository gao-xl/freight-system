'use strict';

// 金蝶 / 用友标准财务凭证导出服务（支持金蝶云星空 / KIS、用友 T+ / 好会计）
const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const defaultModels = require('../../models');
const { round2 } = require('../../utils/money');
const { genCode } = require('../../utils/response');

const DEFAULT_ACCOUNTS = {
  ar: { accountCode: '1122', accountName: '应收账款', auxType: 'customer' },
  ap: { accountCode: '2202', accountName: '应付账款', auxType: 'supplier' },
  revenue: { accountCode: '6001', accountName: '主营业务收入', auxType: '' },
  cost: { accountCode: '6401', accountName: '主营业务成本', auxType: '' },
  vat: { accountCode: '222101', accountName: '应交税费-应交增值税', auxType: '' },
  bank: { accountCode: '1002', accountName: '银行存款', auxType: 'bank' },
  fx_gain_loss: { accountCode: '6603', accountName: '财务费用-汇兑损益', auxType: '' },
};

const ERP_META = {
  kingdee_cloud: { label: '金蝶云星空', sheetName: 'Voucher' },
  kingdee_kis: { label: '金蝶 KIS 专业版', sheetName: '凭证导入' },
  yonyou_tplus: { label: '用友畅捷通 T+', sheetName: '凭证' },
  yonyou_haokuaiji: { label: '用友畅捷通好会计', sheetName: '凭证导入模板' },
};

function resolveAccount(mappings, mappingType, feeCategory, ourTitleId) {
  const match =
    mappings.find(
      (m) =>
        m.mappingType === mappingType &&
        (feeCategory ? m.feeCategory === feeCategory : true) &&
        (ourTitleId ? Number(m.ourTitleId) === Number(ourTitleId) : true)
    ) ||
    mappings.find((m) => m.mappingType === mappingType && !m.feeCategory) ||
    DEFAULT_ACCOUNTS[mappingType];
  return match || DEFAULT_ACCOUNTS.revenue;
}

// 纯函数：按会计期费用生成借贷严格平衡的凭证分录行
function buildVoucherRows({
  fees = [],
  mappings = [],
  erpType = 'kingdee_cloud',
  periodCode = '',
  ourTitle = null,
}) {
  const rows = [];
  let voucherSeq = 1;
  const voucherDate = periodCode ? `${periodCode}-28` : new Date().toISOString().slice(0, 10);
  const titleLabel = ourTitle?.titleName || '默认账套主体';

  for (const fee of fees) {
    const localAmt = round2(Math.abs(Number(fee.localAmount ?? fee.amount ?? 0)));
    if (localAmt <= 0) continue;
    const isNeg = Number(fee.localAmount ?? fee.amount ?? 0) < 0;
    const currency = String(fee.currency || 'CNY').toUpperCase();
    const origAmt = round2(Math.abs(Number(fee.amount || localAmt)));
    const rate = Number(fee.exchangeRate || 1);
    const summary =
      `[${titleLabel}] ${fee.orderNo || `#${fee.orderId || ''}`} ${fee.description || fee.category || '货代费用'}`.trim();
    const voucherNo = `记-${String(voucherSeq).padStart(4, '0')}`;

    const arAcc = resolveAccount(mappings, 'ar', null, ourTitle?.id);
    const apAcc = resolveAccount(mappings, 'ap', null, ourTitle?.id);
    const revAcc = resolveAccount(mappings, 'revenue', fee.category, ourTitle?.id);
    const costAcc = resolveAccount(mappings, 'cost', fee.category, ourTitle?.id);

    if (fee.direction === 'receivable') {
      rows.push({
        voucherDate,
        voucherWord: '记',
        voucherNo,
        summary,
        accountCode: isNeg ? revAcc.accountCode : arAcc.accountCode,
        accountName: isNeg ? revAcc.accountName : arAcc.accountName,
        currency,
        exchangeRate: rate,
        origAmount: origAmt,
        debit: localAmt,
        credit: 0,
        auxInfo: fee.counterpartyName || '',
        erpType,
      });
      rows.push({
        voucherDate,
        voucherWord: '记',
        voucherNo,
        summary,
        accountCode: isNeg ? arAcc.accountCode : revAcc.accountCode,
        accountName: isNeg ? arAcc.accountName : revAcc.accountName,
        currency,
        exchangeRate: rate,
        origAmount: origAmt,
        debit: 0,
        credit: localAmt,
        auxInfo: '',
        erpType,
      });
    } else {
      rows.push({
        voucherDate,
        voucherWord: '记',
        voucherNo,
        summary,
        accountCode: isNeg ? apAcc.accountCode : costAcc.accountCode,
        accountName: isNeg ? apAcc.accountName : costAcc.accountName,
        currency,
        exchangeRate: rate,
        origAmount: origAmt,
        debit: localAmt,
        credit: 0,
        auxInfo: '',
        erpType,
      });
      rows.push({
        voucherDate,
        voucherWord: '记',
        voucherNo,
        summary,
        accountCode: isNeg ? costAcc.accountCode : apAcc.accountCode,
        accountName: isNeg ? costAcc.accountName : apAcc.accountName,
        currency,
        exchangeRate: rate,
        origAmount: origAmt,
        debit: 0,
        credit: localAmt,
        auxInfo: fee.counterpartyName || '',
        erpType,
      });
    }
    voucherSeq++;
  }
  return rows;
}

async function buildVoucherExcelBuffer(rows, erpType = 'kingdee_cloud') {
  const meta = ERP_META[erpType] || ERP_META.kingdee_cloud;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Logix Lite';
  const ws = wb.addWorksheet(meta.sheetName);

  const isYonyou = erpType.startsWith('yonyou');
  ws.columns = isYonyou
    ? [
        { header: '制单日期', key: 'voucherDate', width: 14 },
        { header: '凭证类别', key: 'voucherWord', width: 10 },
        { header: '凭证号', key: 'voucherNo', width: 12 },
        { header: '摘要', key: 'summary', width: 38 },
        { header: '科目编码', key: 'accountCode', width: 14 },
        { header: '科目名称', key: 'accountName', width: 22 },
        { header: '币种', key: 'currency', width: 8 },
        { header: '汇率', key: 'exchangeRate', width: 10 },
        { header: '原币金额', key: 'origAmount', width: 14 },
        { header: '借方金额', key: 'debit', width: 14 },
        { header: '贷方金额', key: 'credit', width: 14 },
        { header: '辅助核算', key: 'auxInfo', width: 22 },
      ]
    : [
        { header: '日期(FDate)', key: 'voucherDate', width: 14 },
        { header: '凭证字(FVoucherGroup)', key: 'voucherWord', width: 12 },
        { header: '凭证号(FVoucherNo)', key: 'voucherNo', width: 14 },
        { header: '摘要(FExplanation)', key: 'summary', width: 38 },
        { header: '科目代码(FAccountID)', key: 'accountCode', width: 16 },
        { header: '科目名称', key: 'accountName', width: 22 },
        { header: '币别(FCurrencyID)', key: 'currency', width: 10 },
        { header: '汇率(FExchangeRate)', key: 'exchangeRate', width: 12 },
        { header: '原币金额(FAmountFor)', key: 'origAmount', width: 14 },
        { header: '借方本位币(FDebit)', key: 'debit', width: 14 },
        { header: '贷方本位币(FCredit)', key: 'credit', width: 14 },
        { header: '核算维度(FDetail)', key: 'auxInfo', width: 22 },
      ];

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F52BA' } };
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function exportVoucherWorkbook(
  { erpType = 'kingdee_cloud', periodCode, ourTitleId = null, includeExported = false },
  actor = {},
  deps = {}
) {
  const FinanceRecord = deps.FinanceRecord || defaultModels.FinanceRecord;
  const AccountingMapping = deps.AccountingMapping || defaultModels.AccountingMapping;
  const VoucherExportLog = deps.VoucherExportLog || defaultModels.VoucherExportLog;
  const InvoiceTitle = deps.InvoiceTitle || defaultModels.InvoiceTitle;

  const targetPeriod = String(periodCode || new Date().toISOString().slice(0, 7)).slice(0, 7);
  const where = {};
  if (ourTitleId) where.ourTitleId = Number(ourTitleId);
  where.settleMonth = {
    [Op.gte]: `${targetPeriod}-01`,
    [Op.lte]: `${targetPeriod}-31`,
  };

  let exportedIds = new Set();
  if (!includeExported && VoucherExportLog) {
    const prevLogs = await VoucherExportLog.findAll({
      where: {
        periodCode: targetPeriod,
        ...(ourTitleId ? { ourTitleId: Number(ourTitleId) } : {}),
      },
      attributes: ['feeIds'],
      raw: true,
    });
    for (const lg of prevLogs) {
      for (const id of Array.isArray(lg.feeIds) ? lg.feeIds : []) exportedIds.add(Number(id));
    }
  }

  const allFees = await FinanceRecord.findAll({ where, order: [['id', 'ASC']], raw: true });
  const fees = allFees.filter((f) => includeExported || !exportedIds.has(Number(f.id)));
  const mappings = AccountingMapping ? await AccountingMapping.findAll({ raw: true }) : [];
  const ourTitle =
    ourTitleId && InvoiceTitle ? await InvoiceTitle.findByPk(ourTitleId, { raw: true }) : null;

  const rows = buildVoucherRows({ fees, mappings, erpType, periodCode: targetPeriod, ourTitle });
  const buffer = await buildVoucherExcelBuffer(rows, erpType);
  const batchNo = genCode('VCH');

  if (VoucherExportLog && fees.length) {
    await VoucherExportLog.create({
      batchNo,
      erpType,
      ourTitleId: ourTitleId || null,
      periodCode: targetPeriod,
      recordCount: fees.length,
      feeIds: fees.map((f) => Number(f.id)),
      exportedBy: actor.id || null,
      exportedAt: new Date(),
    });
  }

  return {
    batchNo,
    erpType,
    periodCode: targetPeriod,
    feeCount: fees.length,
    rowCount: rows.length,
    buffer,
  };
}

module.exports = {
  DEFAULT_ACCOUNTS,
  ERP_META,
  buildVoucherRows,
  buildVoucherExcelBuffer,
  exportVoucherWorkbook,
};
