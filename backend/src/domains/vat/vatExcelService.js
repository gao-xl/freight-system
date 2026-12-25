'use strict';

const ExcelJS = require('exceljs');
const {
  DEFAULT_TAX_CODES,
  round2,
  calcLineAmounts,
  validateTaxNo,
  matchTaxClassification,
  TAX_CODE_REGEX,
} = require('./vatRuleEngine');

function cellToString(val) {
  if (val == null) return '';
  if (typeof val === 'object') {
    if (val.text != null) return String(val.text).trim();
    if (Array.isArray(val.richText))
      return val.richText
        .map((r) => r.text || '')
        .join('')
        .trim();
    if (val.result != null) return String(val.result).trim();
  }
  return String(val).trim();
}

function parseBoolFlag(val) {
  const s = cellToString(val).toLowerCase();
  return ['是', '1', 'true', 'yes', 'y', '含税', '免税'].includes(s);
}

function parseVatType(val) {
  const s = cellToString(val).toLowerCase();
  if (!s) return 'vat_special';
  if (s.includes('普') || s === 'vat_normal' || s === 'normal' || s === '02') return 'vat_normal';
  return 'vat_special';
}

function parseInvoiceItems(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// 1. 生成「待开票数据批量导入模板.xlsx」
async function buildImportTemplateBuffer() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('待开票数据导入');

  const columns = [
    { header: '单据分组号*', key: 'groupKey', width: 16 },
    { header: '购买方名称*', key: 'buyerName', width: 28 },
    { header: '购买方税号', key: 'buyerTaxNo', width: 22 },
    { header: '购买方地址电话', key: 'buyerAddressPhone', width: 26 },
    { header: '购买方开户行及账号', key: 'buyerBankAccount', width: 28 },
    { header: '购买方邮箱', key: 'buyerEmail', width: 22 },
    { header: '发票类型(数电专票/数电普票)', key: 'vatInvoiceType', width: 24 },
    { header: '项目名称*', key: 'itemName', width: 28 },
    { header: '税收分类编码(19位可留空)', key: 'taxCode', width: 24 },
    { header: '费用类别', key: 'feeCategory', width: 16 },
    { header: '国内外(domestic/international)', key: 'transportScope', width: 22 },
    { header: '单位', key: 'unit', width: 8 },
    { header: '数量', key: 'quantity', width: 10 },
    { header: '金额(原币)*', key: 'amount', width: 14 },
    { header: '是否含税(是/否)', key: 'priceIncludesTax', width: 14 },
    { header: '税率%(免税填0)', key: 'taxRate', width: 14 },
    { header: '是否免税(是/否)', key: 'isExempt', width: 14 },
    { header: '原币种(默认CNY)', key: 'currency', width: 14 },
    { header: '折算汇率', key: 'exchangeRate', width: 12 },
    { header: '关联订单号', key: 'orderNo', width: 18 },
    { header: '票面备注', key: 'remark', width: 28 },
  ];
  ws.columns = columns;
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F0FE' } };

  // 示例数据
  ws.addRow({
    groupKey: 'IMP-001',
    buyerName: '青岛示范国际贸易有限公司',
    buyerTaxNo: '91370200MA3DEMO01X',
    buyerAddressPhone: '青岛市市南区示例路88号 0532-88888888',
    buyerBankAccount: '中国银行青岛分行 200012345678',
    buyerEmail: 'finance@example.com',
    vatInvoiceType: '数电专票',
    itemName: '*经纪代理服务*代理报关服务',
    taxCode: '3040407020000000000',
    feeCategory: 'customs_fee',
    transportScope: 'domestic',
    unit: '票',
    quantity: 1,
    amount: 1000,
    priceIncludesTax: '否',
    taxRate: 6,
    isExempt: '否',
    currency: 'CNY',
    exchangeRate: 1,
    orderNo: '',
    remark: '示例报关费（导入前请替换或删除示例行）',
  });
  ws.addRow({
    groupKey: 'IMP-002',
    buyerName: '青岛示范国际贸易有限公司',
    buyerTaxNo: '91370200MA3DEMO01X',
    buyerAddressPhone: '',
    buyerBankAccount: '',
    buyerEmail: 'finance@example.com',
    vatInvoiceType: '数电普票',
    itemName: '*经纪代理服务*国际货物运输代理服务',
    taxCode: '3040407040000000000',
    feeCategory: 'ocean_freight',
    transportScope: 'international',
    unit: '票',
    quantity: 1,
    amount: 2000,
    priceIncludesTax: '是',
    taxRate: 0,
    isExempt: '是',
    currency: 'USD',
    exchangeRate: 7.2,
    orderNo: '',
    remark: '国际海运代理免税示例',
  });

  // 说明 Sheet
  const guide = wb.addWorksheet('填写说明与常用编码');
  guide.columns = [
    { header: '费用类别(feeCategory)', key: 'feeCategory', width: 22 },
    { header: '国内外(transportScope)', key: 'transportScope', width: 20 },
    { header: '19位税收分类编码', key: 'code', width: 24 },
    { header: '标准项目名称', key: 'itemName', width: 34 },
    { header: '默认税率%', key: 'defaultTaxRate', width: 12 },
    { header: '免税', key: 'exempt', width: 10 },
    { header: '说明', key: 'remark', width: 34 },
  ];
  guide.getRow(1).font = { bold: true };
  DEFAULT_TAX_CODES.forEach((c) => {
    guide.addRow({
      feeCategory: c.feeCategory,
      transportScope: c.transportScope || '不限',
      code: c.code,
      itemName: c.itemName,
      defaultTaxRate: c.defaultTaxRate,
      exempt: c.isExempt ? '是' : '否',
      remark: c.remark,
    });
  });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

// 2. 解析并校验批量导入待开票 Excel
async function parseAndValidateImportBuffer(buffer, { taxCodes = [] } = {}) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw Object.assign(new Error('Excel 文件缺少工作表'), { status: 400 });

  const headerRow = ws.getRow(1);
  const colIndex = {};
  headerRow.eachCell((cell, colNum) => {
    const label = cellToString(cell.value).replace(/\*/g, '').replace(/\s+/g, '');
    if (label.includes('分组') || label.includes('单据号') || label === 'groupKey')
      colIndex.groupKey = colNum;
    else if (label.includes('购买方名称') || label.includes('购方名称') || label === 'buyerName')
      colIndex.buyerName = colNum;
    else if (
      label.includes('购买方税号') ||
      label.includes('购方税号') ||
      label.includes('纳税人识别号')
    )
      colIndex.buyerTaxNo = colNum;
    else if (label.includes('地址电话')) colIndex.buyerAddressPhone = colNum;
    else if (label.includes('开户行')) colIndex.buyerBankAccount = colNum;
    else if (label.includes('邮箱')) colIndex.buyerEmail = colNum;
    else if (label.includes('发票类型') || label.includes('票种')) colIndex.vatInvoiceType = colNum;
    else if (label.includes('项目名称') || label.includes('货物或应税劳务'))
      colIndex.itemName = colNum;
    else if (label.includes('税收分类编码')) colIndex.taxCode = colNum;
    else if (label.includes('费用类别') || label === 'feeCategory') colIndex.feeCategory = colNum;
    else if (label.includes('国内外')) colIndex.transportScope = colNum;
    else if (label === '单位') colIndex.unit = colNum;
    else if (label === '数量') colIndex.quantity = colNum;
    else if (label.includes('金额')) colIndex.amount = colNum;
    else if (label.includes('是否含税')) colIndex.priceIncludesTax = colNum;
    else if (label.includes('税率')) colIndex.taxRate = colNum;
    else if (label.includes('是否免税') || label.includes('免税')) colIndex.isExempt = colNum;
    else if (label.includes('原币种') || label.includes('币种')) colIndex.currency = colNum;
    else if (label.includes('汇率')) colIndex.exchangeRate = colNum;
    else if (label.includes('订单号')) colIndex.orderNo = colNum;
    else if (label.includes('备注')) colIndex.remark = colNum;
  });

  if (!colIndex.buyerName || !colIndex.amount) {
    throw Object.assign(new Error('模板表头缺少必填列：「购买方名称」或「金额」'), { status: 400 });
  }

  const get = (row, key) => (colIndex[key] ? cellToString(row.getCell(colIndex[key]).value) : '');
  const groupMap = new Map();
  const errors = [];
  let rowCount = 0;

  ws.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const buyerName = get(row, 'buyerName');
    const amountRaw = get(row, 'amount');
    if (!buyerName && !amountRaw) return; // 空行跳过
    rowCount += 1;

    const groupKey = get(row, 'groupKey') || `${buyerName}|${rowNum}`;
    const vatInvoiceType = parseVatType(get(row, 'vatInvoiceType'));
    const buyerTaxNo = get(row, 'buyerTaxNo').toUpperCase();
    const taxCheck = validateTaxNo(buyerTaxNo, vatInvoiceType);
    if (!buyerName) {
      errors.push({ row: rowNum, message: '购买方名称不能为空' });
      return;
    }
    if (!taxCheck.valid) {
      errors.push({ row: rowNum, message: taxCheck.message });
      return;
    }

    const origAmt = Number(amountRaw);
    if (!Number.isFinite(origAmt) || origAmt <= 0) {
      errors.push({ row: rowNum, message: `金额无效（${amountRaw}），必须大于 0` });
      return;
    }

    const feeCategory = get(row, 'feeCategory') || 'other';
    const transportScope = get(row, 'transportScope') || null;
    const matched = matchTaxClassification({ category: feeCategory, transportScope, taxCodes });

    const taxCodeRaw = get(row, 'taxCode') || matched.code;
    if (!TAX_CODE_REGEX.test(taxCodeRaw)) {
      errors.push({ row: rowNum, message: `税收分类编码无效（${taxCodeRaw}），须为 19 位数字` });
      return;
    }

    const isExempt = get(row, 'isExempt')
      ? parseBoolFlag(get(row, 'isExempt'))
      : Boolean(matched.isExempt);
    const rateRaw = get(row, 'taxRate');
    const taxRate = isExempt
      ? 0
      : rateRaw !== ''
        ? Number(rateRaw)
        : Number(matched.defaultTaxRate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      errors.push({ row: rowNum, message: `税率无效（${rateRaw}）` });
      return;
    }

    if (vatInvoiceType === 'vat_special' && isExempt) {
      errors.push({
        row: rowNum,
        message: '免税项目严禁开具数电专票，请将发票类型改为「数电普票」',
      });
      return;
    }

    const currency = (get(row, 'currency') || 'CNY').toUpperCase();
    const rateFxRaw = get(row, 'exchangeRate');
    const fxRate = currency === 'CNY' ? 1 : rateFxRaw ? Number(rateFxRaw) : null;
    if (currency !== 'CNY' && (!Number.isFinite(fxRate) || fxRate <= 0)) {
      errors.push({ row: rowNum, message: `外币 ${currency} 必须填写有效的折算汇率` });
      return;
    }

    const cnyRawAmt = round2(origAmt * fxRate);
    const priceIncludesTax = parseBoolFlag(get(row, 'priceIncludesTax'));
    const calc = calcLineAmounts({ amount: cnyRawAmt, taxRate, priceIncludesTax, isExempt });
    const qty = Number(get(row, 'quantity')) > 0 ? Number(get(row, 'quantity')) : 1;

    const line = {
      itemName: get(row, 'itemName') || matched.itemName,
      description: get(row, 'itemName') || matched.itemName,
      taxCode: taxCodeRaw,
      category: feeCategory,
      transportScope,
      unit: get(row, 'unit') || matched.unit || '票',
      quantity: qty,
      unitPrice: Number((calc.netAmount / qty).toFixed(4)),
      amount: calc.netAmount,
      netAmount: calc.netAmount,
      taxRate: calc.taxRate,
      sl: calc.taxRate,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount,
      isExempt,
      exempt: isExempt,
      taxZeroFlag: isExempt ? '1' : null,
      preferentialPolicy: isExempt ? '免税' : null,
      originalCurrency: currency,
      originalAmount: origAmt,
      exchangeRate: fxRate,
    };

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        groupKey,
        buyerName,
        buyerTaxNo: taxCheck.value || '',
        buyerAddressPhone: get(row, 'buyerAddressPhone'),
        buyerBankAccount: get(row, 'buyerBankAccount'),
        buyerEmail: get(row, 'buyerEmail'),
        vatInvoiceType,
        orderNo: get(row, 'orderNo'),
        remark: get(row, 'remark'),
        originalCurrency: currency,
        exchangeRate: fxRate,
        lines: [],
      });
    }
    groupMap.get(groupKey).lines.push(line);
  });

  const groups = [...groupMap.values()].map((g) => {
    const amount = round2(g.lines.reduce((s, l) => s + l.netAmount, 0));
    const taxAmount = round2(g.lines.reduce((s, l) => s + l.taxAmount, 0));
    const totalAmount = round2(amount + taxAmount);
    const originalAmount = round2(g.lines.reduce((s, l) => s + l.originalAmount, 0));
    const distinctRates = new Set(g.lines.map((l) => (l.isExempt ? 0 : l.taxRate)));
    return {
      ...g,
      amount,
      taxAmount,
      totalAmount,
      originalAmount,
      taxRate: distinctRates.size === 1 ? [...distinctRates][0] : 0,
    };
  });

  return {
    groups,
    errors,
    summary: { totalRows: rowCount, groupCount: groups.length, errorCount: errors.length },
  };
}

// 3. 导出符合国家税务总局电子税务局规范的双 Sheet「数电票批量开票 Excel」
async function buildEtaxBatchExportBuffer(invoices = []) {
  const wb = new ExcelJS.Workbook();

  const basicSheet = wb.addWorksheet('1-发票基本信息');
  basicSheet.columns = [
    { header: '发票流水号', key: 'serialNo', width: 26 },
    { header: '发票类型', key: 'invoiceType', width: 22 },
    { header: '特定业务类型', key: 'specialBiz', width: 16 },
    { header: '是否含税', key: 'withTax', width: 10 },
    { header: '受票方自然人标识', key: 'isNatural', width: 16 },
    { header: '购买方名称', key: 'buyerName', width: 28 },
    { header: '证件类型', key: 'idType', width: 14 },
    { header: '购买方纳税人识别号', key: 'buyerTaxNo', width: 24 },
    { header: '购买方地址', key: 'buyerAddr', width: 24 },
    { header: '购买方电话', key: 'buyerTel', width: 16 },
    { header: '购买方开户银行', key: 'buyerBank', width: 22 },
    { header: '购买方银行账号', key: 'buyerAcc', width: 22 },
    { header: '备注', key: 'remark', width: 32 },
    { header: '是否展示购买方银行账号', key: 'showBank', width: 22 },
    { header: '购买方邮箱', key: 'buyerEmail', width: 22 },
    { header: '购买方经办人姓名', key: 'handler', width: 16 },
  ];
  basicSheet.getRow(1).font = { bold: true };
  basicSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } };

  const detailSheet = wb.addWorksheet('2-发票明细信息');
  detailSheet.columns = [
    { header: '发票流水号', key: 'serialNo', width: 26 },
    { header: '项目名称', key: 'itemName', width: 30 },
    { header: '商品和服务税收分类编码', key: 'taxCode', width: 24 },
    { header: '规格型号', key: 'spec', width: 14 },
    { header: '单位', key: 'unit', width: 10 },
    { header: '数量', key: 'quantity', width: 12 },
    { header: '单价', key: 'unitPrice', width: 14 },
    { header: '金额', key: 'amount', width: 14 },
    { header: '税率', key: 'taxRate', width: 10 },
    { header: '折扣金额', key: 'discount', width: 12 },
    { header: '优惠政策类型', key: 'policy', width: 16 },
  ];
  detailSheet.getRow(1).font = { bold: true };
  detailSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } };

  for (const inv of invoices) {
    const serialNo = inv.taxSerialNo || inv.invoiceNo;
    const typeText = inv.vatInvoiceType === 'vat_special' ? '增值税专用发票' : '普通发票';
    basicSheet.addRow({
      serialNo,
      invoiceType: typeText,
      specialBiz: '',
      withTax: '否',
      isNatural: inv.buyerTaxNo ? '否' : '是',
      buyerName: inv.buyerName || '',
      idType: '',
      buyerTaxNo: inv.buyerTaxNo || '',
      buyerAddr: inv.buyerAddressPhone || '',
      buyerTel: '',
      buyerBank: inv.buyerBankAccount || '',
      buyerAcc: '',
      remark: inv.invoiceRemark || inv.remark || '',
      showBank: inv.buyerBankAccount ? '是' : '否',
      buyerEmail: inv.buyerEmail || '',
      handler: '',
    });

    const items = parseInvoiceItems(inv.items);
    if (items.length) {
      for (const it of items) {
        const rateNum = Number(it.taxRate ?? it.sl ?? 0);
        detailSheet.addRow({
          serialNo,
          itemName: it.itemName || it.description || '货运代理服务',
          taxCode: it.taxCode || '3040407990000000000',
          spec: '',
          unit: it.unit || '票',
          quantity: Number(it.quantity ?? 1),
          unitPrice: round2(it.unitPrice ?? it.netAmount ?? it.amount),
          amount: round2(it.netAmount ?? it.amount),
          taxRate: it.isExempt || it.exempt ? 0 : Number((rateNum / 100).toFixed(2)),
          discount: 0,
          policy: it.isExempt || it.exempt ? '免税' : it.preferentialPolicy || '',
        });
      }
    } else {
      detailSheet.addRow({
        serialNo,
        itemName: '*经纪代理服务*其他货运代理服务',
        taxCode: '3040407990000000000',
        spec: '',
        unit: '票',
        quantity: 1,
        unitPrice: round2(inv.amount),
        amount: round2(inv.amount),
        taxRate: Number((Number(inv.taxRate || 0) / 100).toFixed(2)),
        discount: 0,
        policy: '',
      });
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

// 4. 解析电子税务局开具结果 Excel（智能兼容常见表头别名）
async function parseEtaxResultBuffer(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw Object.assign(new Error('Excel 文件缺少工作表'), { status: 400 });

  const colIndex = {};
  ws.getRow(1).eachCell((cell, colNum) => {
    const label = cellToString(cell.value).replace(/\s+/g, '');
    if (/流水号|自定义编号|内部单号|订单号/.test(label)) colIndex.serialNo = colNum;
    else if (/数电票号码|全电发票号|发票号码/.test(label)) colIndex.taxInvoiceNo = colNum;
    else if (/开票日期|开具日期/.test(label)) colIndex.issuedAt = colNum;
    else if (/价税合计|合计金额/.test(label)) colIndex.totalAmount = colNum;
    else if (/开票状态|状态/.test(label)) colIndex.status = colNum;
    else if (/失败原因|错误信息|备注/.test(label)) colIndex.reason = colNum;
  });

  if (!colIndex.serialNo || !colIndex.taxInvoiceNo) {
    throw Object.assign(
      new Error(
        '无法识别表头：请确保结果文件包含「发票流水号/自定义编号」和「数电票号码/发票号码」列'
      ),
      { status: 400 }
    );
  }

  const get = (row, key) => (colIndex[key] ? cellToString(row.getCell(colIndex[key]).value) : '');
  const results = [];
  ws.eachRow((row, rowNum) => {
    if (rowNum === 1) return;
    const serialNo = get(row, 'serialNo');
    const taxInvoiceNo = get(row, 'taxInvoiceNo');
    if (!serialNo && !taxInvoiceNo) return;
    const amtRaw = get(row, 'totalAmount');
    results.push({
      row: rowNum,
      serialNo,
      taxInvoiceNo,
      issuedAt: get(row, 'issuedAt') || null,
      totalAmount: amtRaw !== '' ? Number(amtRaw) : null,
      status: get(row, 'status') || '成功',
      reason: get(row, 'reason') || '',
    });
  });

  return results;
}

module.exports = {
  buildImportTemplateBuffer,
  parseAndValidateImportBuffer,
  buildEtaxBatchExportBuffer,
  parseEtaxResultBuffer,
};
