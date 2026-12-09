'use strict';

// Excel 批量导入工具（统一使用 exceljs）
const ExcelJS = require('exceljs');
const { logger } = require('../utils/logger');

// 规范化单元格原始值为基础 JS 值（兼容富文本/公式/超链接对象）
function unwrapCellValue(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (v.result !== undefined) return v.result;
    if (v.text !== undefined) return v.text;
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text || '').join('');
    if (v.hyperlink && v.text) return v.text;
  }
  return v;
}

// 解析上传的 Excel 文件为对象数组
// opts: { buffer, sheetName }
async function parseExcel(buffer, sheetName) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = sheetName ? wb.getWorksheet(sheetName) : wb.worksheets[0];
  if (!ws) throw new Error('未找到工作表');

  const headerRow = ws.getRow(1);
  const headers = [];
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    headers[colNumber] = cleanStr(unwrapCellValue(cell.value));
  });

  const rows = [];
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const obj = {};
    let hasValue = false;
    headers.forEach((h, colIdx) => {
      if (!h) return;
      const val = unwrapCellValue(row.getCell(colIdx).value);
      if (val !== '' && val !== null && val !== undefined) hasValue = true;
      obj[h] = val;
    });
    if (hasValue) rows.push(obj);
  }
  return rows;
}

// 生成供前端下载的导入模板（Excel buffer）
async function buildTemplate(headers, sheetName = 'Sheet1') {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  ws.columns = headers.map((h) => ({
    header: h.header || h.key,
    key: h.key,
    width: h.width || Math.max((h.header || h.key).length + 6, 16),
  }));
  ws.getRow(1).font = { bold: true };
  const buf = await wb.xlsx.writeBuffer();
  logger.info('[IMPORT] 模板生成', { sheet: sheetName, cols: headers.length });
  return Buffer.from(buf);
}

// 通用单行清洗：去除多余的空白字符
function cleanStr(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

module.exports = { parseExcel, buildTemplate, cleanStr };
