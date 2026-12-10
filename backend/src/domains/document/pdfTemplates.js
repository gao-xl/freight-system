'use strict';

const { renderPdfBuffer } = require('../../services/pdfRenderer');

function str(val, fallback = '-') {
  if (val === null || val === undefined || val === '') return fallback;
  return String(val);
}

function fmtDate(val) {
  if (!val) return '-';
  return String(val).replace('T', ' ').slice(0, 16);
}

function fmtNum(val, digits = 2) {
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(digits) : '0.00';
}

function drawHeader(doc, titleCn, titleEn, rightMeta = []) {
  doc.fontSize(16).text(`${titleCn}`, { continued: false });
  doc.fontSize(10).fillColor('#555555').text(titleEn);
  doc.fillColor('#111111');
  if (rightMeta.length) {
    doc.moveDown(0.3);
    doc.fontSize(9);
    for (const line of rightMeta) {
      doc.text(line);
    }
  }
  doc.moveDown(0.5);
  doc
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .strokeColor('#cccccc')
    .stroke();
  doc.moveDown(0.6);
}

function drawKvGrid(doc, pairs = []) {
  doc.fontSize(9.5);
  for (const [k, v] of pairs) {
    doc.fillColor('#555555').text(`${k}: `, { continued: true });
    doc.fillColor('#111111').text(str(v));
  }
  doc.moveDown(0.5);
}

async function renderBookingPdf({ order = {}, customer = {}, containers = [] }) {
  return renderPdfBuffer((doc) => {
    drawHeader(doc, '订舱确认书', 'BOOKING CONFIRMATION', [
      `Order No: ${str(order.orderNo)}   |   S/O No: ${str(order.bookingNo)}`,
      `Printed At: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
    ]);

    drawKvGrid(doc, [
      ['委托客户 Customer', customer.name || order.customer?.name],
      ['起运港 POL -> 目的港 POD', `${str(order.originPort)} -> ${str(order.destPort)}`],
      ['船公司 / 船名航次', `${str(order.carrier)} / ${str(order.vessel)} ${str(order.voyage, '')}`.trim()],
      ['开船 ETD / 到港 ETA', `${fmtDate(order.etd)} / ${fmtDate(order.eta)}`],
      ['码头 Terminal', order.terminal],
      ['SI 截单 SI Cutoff', fmtDate(order.siCutoff)],
      ['VGM 截止 VGM Cutoff', fmtDate(order.vgmCutoff)],
      ['截关 Customs Cutoff', fmtDate(order.customsCutoff)],
      ['截港 Port Cutoff', fmtDate(order.portCutoff)],
      ['装柜工厂 / 拖车', `${str(order.loadingFactory)} / ${str(order.truckCompany)} ${str(order.truckPlate, '')}`.trim()],
      ['品名描述 Cargo', order.cargoDesc],
    ]);

    if (containers.length) {
      doc.fontSize(10.5).text('集装箱明细 / Containers:', { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(9);
      containers.forEach((c, idx) => {
        doc.text(
          `${idx + 1}. ${str(c.containerNo)} | ${str(c.sizeType, '40HQ')} | Seal: ${str(c.sealNo)} | VGM: ${fmtNum(c.vgmWeight || c.weight)}t`
        );
      });
    }
  });
}

async function renderBlConfirmPdf({ order = {}, customer = {}, bl = {}, containers = [] }) {
  return renderPdfBuffer((doc) => {
    drawHeader(doc, '海运提单确认件', 'BILL OF LADING CONFIRMATION', [
      `B/L No: ${str(bl.blNo || order.mblNo)}   |   Type: ${str(bl.blType, 'master').toUpperCase()}`,
      `Order No: ${str(order.orderNo)}   |   Release: ${bl.telexRelease ? 'TELEX RELEASE' : 'ORIGINAL'}`,
    ]);

    drawKvGrid(doc, [
      ['Shipper (发货人)', `${str(bl.shipperName || customer.name)} ${str(bl.shipperAddress, '')}`.trim()],
      ['Consignee (收货人)', `${str(bl.consigneeName)} ${str(bl.consigneeAddress, '')}`.trim()],
      ['Notify Party (通知人)', bl.notifyParty || 'SAME AS CONSIGNEE'],
      ['Vessel / Voyage', `${str(bl.vessel || order.vessel)} / ${str(bl.voyage || order.voyage)}`],
      ['POL / POD', `${str(bl.portOfLoading || order.originPort)} -> ${str(bl.portOfDischarge || order.destPort)}`],
      ['Freight Clause', bl.freightClause || 'FREIGHT PREPAID'],
      ['Marks & Numbers', bl.marksNumbers || 'N/M'],
      ['Description of Goods', bl.cargoDesc || order.cargoDesc],
      [
        'Packages / Weight / Volume',
        `${str(bl.packageCount || order.packageCount, '0')} PKGS / ${fmtNum(bl.grossWeight || order.cargoWeight)} t / ${fmtNum(bl.volume || order.cargoVolume)} CBM`,
      ],
      ['Container(s)', bl.containerNo || order.containerNo || containers.map((c) => c.containerNo).join(', ')],
    ]);
  });
}

async function renderDebitNotePdf({ order = {}, customer = {}, items = [], totalsByCurrency = {} }) {
  return renderPdfBuffer((doc) => {
    drawHeader(doc, '费用通知单 / 账单', 'DEBIT NOTE', [
      `Order No: ${str(order.orderNo)}   |   MBL: ${str(order.mblNo)}`,
      `Customer: ${str(customer.name || order.customer?.name)}`,
      `Route: ${str(order.originPort)} -> ${str(order.destPort)}   |   ETD: ${fmtDate(order.etd)}`,
    ]);

    doc.fontSize(10).text('应收费用明细 / Charge Details:');
    doc.moveDown(0.3);
    doc.fontSize(9);

    if (!items.length) {
      doc.text('暂无应收费用记录 (No receivable items).');
    } else {
      items.forEach((r, idx) => {
        const unitPart = r.unitPrice ? ` (${fmtNum(r.unitPrice)} x ${r.quantity || 1} ${r.unitType || ''})` : '';
        const open = Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0));
        doc.text(
          `${idx + 1}. ${str(r.description || r.category)}${unitPart} | ${str(r.currency, 'USD')} ${fmtNum(r.amount)} | Paid: ${fmtNum(r.paidAmount)} | Open: ${fmtNum(open)}`
        );
      });
    }

    doc.moveDown(0.6);
    doc.fontSize(10.5).text('分币种合计 / Totals By Currency:');
    doc.fontSize(9.5);
    for (const [cur, t] of Object.entries(totalsByCurrency)) {
      doc.text(`${cur}: Total ${fmtNum(t.total)} | Paid ${fmtNum(t.paid)} | Balance ${fmtNum(t.balance)}`);
    }
  });
}

async function renderStatementPdf({ customer = {}, month = '', items = [], totalsByCurrency = {} }) {
  return renderPdfBuffer((doc) => {
    drawHeader(doc, '客户对账单', 'CUSTOMER STATEMENT OF ACCOUNT', [
      `Customer: ${str(customer.name)} (${str(customer.code)})`,
      `Period: ${month || 'All Open Items'}   |   Generated: ${new Date().toISOString().slice(0, 10)}`,
    ]);

    doc.fontSize(10).text(`对账明细 (${items.length} items):`);
    doc.moveDown(0.3);
    doc.fontSize(9);

    if (!items.length) {
      doc.text('当期无应收明细 (No open receivable items).');
    } else {
      items.slice(0, 80).forEach((r, idx) => {
        const orderNo = r.order?.orderNo || `#${r.orderId}`;
        const open = Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0));
        doc.text(
          `${idx + 1}. [${orderNo}] ${str(r.description || r.category)} | Due: ${str(r.dueDate)} | ${str(r.currency, 'USD')} ${fmtNum(r.amount)} | Open: ${fmtNum(open)}`
        );
      });
    }

    doc.moveDown(0.6);
    doc.fontSize(10.5).text('币种汇总 / Summary:');
    doc.fontSize(9.5);
    for (const [cur, t] of Object.entries(totalsByCurrency)) {
      doc.text(`${cur}: Billed ${fmtNum(t.total)} | Received ${fmtNum(t.paid)} | Open ${fmtNum(t.balance)}`);
    }
  });
}

module.exports = {
  renderBookingPdf,
  renderBlConfirmPdf,
  renderDebitNotePdf,
  renderStatementPdf,
};
