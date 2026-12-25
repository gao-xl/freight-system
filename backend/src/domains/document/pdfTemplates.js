'use strict';

// 四大国际标准框线商务 PDF 模板（订舱确认书 / 海运提单 HBL 确认件 / Debit Note / 月结对账单）
// 兼容原有调用签名，并支持传入 ourTitle（中英文抬头/Logo/双章）与 bankAccounts（含 SWIFT 电汇路径）。
const { renderPdfBuffer } = require('../../services/pdfRenderer');
const { getLicenseState } = require('../../core/license/licenseService');
const {
  str,
  drawBrandedHeader,
  drawBoxedGrid,
  drawStyledTable,
  drawBankBlock,
  drawLicenseFooter,
} = require('./pdfBoxLayout');

function fmtDate(val) {
  if (!val) return '-';
  return String(val).replace('T', ' ').slice(0, 16);
}

function fmtNum(val, digits = 2) {
  const n = Number(val);
  return Number.isFinite(n) ? n.toFixed(digits) : '0.00';
}

async function resolveLicense(override) {
  if (override && typeof override === 'object') return override;
  try {
    return await getLicenseState();
  } catch {
    return { whiteLabel: false, brandName: 'Logix Lite', edition: 'community' };
  }
}

async function renderBookingPdf({
  order = {},
  customer = {},
  containers = [],
  ourTitle = null,
  bankAccounts = [],
  license = null,
}) {
  const lic = await resolveLicense(license);
  return renderPdfBuffer((doc) => {
    drawBrandedHeader(doc, {
      titleCn: '订舱确认书',
      titleEn: 'BOOKING CONFIRMATION',
      ourTitle,
      rightMeta: [
        `Order No: ${str(order.orderNo)} | S/O: ${str(order.bookingNo)}`,
        `Printed: ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      ],
    });

    drawBoxedGrid(doc, [
      [
        { label: 'Booking Party / 委托客户', value: customer.name || order.customer?.name },
        { label: 'Carrier / 船公司', value: order.carrier },
      ],
      [
        {
          label: 'Vessel / Voyage (船名航次)',
          value: `${str(order.vessel)} / ${str(order.voyage)}`,
        },
        { label: 'Terminal / 码头', value: order.terminal },
      ],
      [
        { label: 'POL / 起运港', value: order.originPort },
        { label: 'POD / 目的港', value: order.destPort },
      ],
      [
        { label: 'ETD / 预计开船', value: fmtDate(order.etd) },
        { label: 'ETA / 预计到港', value: fmtDate(order.eta) },
      ],
      [
        { label: 'SI Cutoff (截补料)', value: fmtDate(order.siCutoff) },
        { label: 'VGM Cutoff (截 VGM)', value: fmtDate(order.vgmCutoff) },
      ],
      [
        { label: 'Customs Cutoff (截关)', value: fmtDate(order.customsCutoff) },
        { label: 'Port Cutoff (截港)', value: fmtDate(order.portCutoff) },
      ],
      [{ label: 'Cargo Description / 品名描述', value: order.cargoDesc, minHeight: 34 }],
    ]);

    if (containers.length) {
      doc.moveDown(0.5);
      drawStyledTable(
        doc,
        [
          { label: '#', key: 'idx', widthRatio: 0.08 },
          { label: 'Container No', key: 'containerNo', widthRatio: 0.3 },
          { label: 'Size/Type', key: 'sizeType', widthRatio: 0.18 },
          { label: 'Seal No', key: 'sealNo', widthRatio: 0.24 },
          { label: 'VGM (t)', key: 'vgm', widthRatio: 0.2, align: 'right' },
        ],
        containers.map((c, i) => ({
          idx: i + 1,
          containerNo: c.containerNo,
          sizeType: c.sizeType || '40HQ',
          sealNo: c.sealNo,
          vgm: fmtNum(c.vgmWeight || c.weight),
        }))
      );
    }
    drawBankBlock(doc, bankAccounts, ourTitle);
    drawLicenseFooter(doc, lic);
  });
}

async function renderBlConfirmPdf({
  order = {},
  customer = {},
  bl = {},
  containers = [],
  ourTitle = null,
  license = null,
}) {
  const lic = await resolveLicense(license);
  return renderPdfBuffer((doc) => {
    drawBrandedHeader(doc, {
      titleCn: '海运提单确认件',
      titleEn: 'BILL OF LADING CONFIRMATION',
      ourTitle,
      rightMeta: [
        `B/L No: ${str(bl.blNo || order.mblNo)}`,
        `Type: ${str(bl.blType, 'house').toUpperCase()} | ${bl.telexRelease ? 'TELEX RELEASE' : 'ORIGINAL'}`,
      ],
    });

    drawBoxedGrid(doc, [
      [
        {
          label: 'Shipper / 发货人',
          value: `${str(bl.shipperName || customer.name)}\n${str(bl.shipperAddress, '')}`.trim(),
          minHeight: 54,
        },
        {
          label: 'Order / Booking No',
          value: `${str(order.orderNo)}\n${str(order.bookingNo)}`,
          minHeight: 54,
        },
      ],
      [
        {
          label: 'Consignee / 收货人',
          value: `${str(bl.consigneeName)}\n${str(bl.consigneeAddress, '')}`.trim(),
          minHeight: 54,
        },
        {
          label: 'Notify Party / 通知人',
          value: bl.notifyParty || 'SAME AS CONSIGNEE',
          minHeight: 54,
        },
      ],
      [
        {
          label: 'Vessel & Voyage',
          value: `${str(bl.vessel || order.vessel)} / ${str(bl.voyage || order.voyage)}`,
        },
        { label: 'Freight Clause', value: bl.freightClause || 'FREIGHT PREPAID' },
      ],
      [
        { label: 'Port of Loading', value: bl.portOfLoading || order.originPort },
        { label: 'Port of Discharge', value: bl.portOfDischarge || order.destPort },
      ],
      [
        { label: 'Marks & Numbers', value: bl.marksNumbers || 'N/M', minHeight: 46 },
        { label: 'Description of Goods', value: bl.cargoDesc || order.cargoDesc, minHeight: 46 },
      ],
      [
        { label: 'Packages', value: `${str(bl.packageCount || order.packageCount, '0')} PKGS` },
        { label: 'Gross Weight', value: `${fmtNum(bl.grossWeight || order.cargoWeight)} KGS` },
        { label: 'Measurement', value: `${fmtNum(bl.volume || order.cargoVolume)} CBM` },
      ],
      [
        {
          label: 'Container / Seal No',
          value:
            bl.containerNo || order.containerNo || containers.map((c) => c.containerNo).join(', '),
          minHeight: 36,
        },
      ],
    ]);
    drawLicenseFooter(doc, lic);
  });
}

async function renderDebitNotePdf({
  order = {},
  customer = {},
  items = [],
  totalsByCurrency = {},
  ourTitle = null,
  bankAccounts = [],
  license = null,
}) {
  const lic = await resolveLicense(license);
  return renderPdfBuffer((doc) => {
    drawBrandedHeader(doc, {
      titleCn: '费用通知单',
      titleEn: 'DEBIT NOTE / INVOICE',
      ourTitle,
      rightMeta: [`Order No: ${str(order.orderNo)}`, `MBL: ${str(order.mblNo)}`],
    });

    drawBoxedGrid(doc, [
      [
        { label: 'To / 委托客户', value: customer.name || order.customer?.name },
        { label: 'Route / 航线', value: `${str(order.originPort)} -> ${str(order.destPort)}` },
      ],
      [
        { label: 'Vessel / Voyage', value: `${str(order.vessel)} / ${str(order.voyage)}` },
        { label: 'ETD', value: fmtDate(order.etd) },
      ],
    ]);

    doc.moveDown(0.5);
    const tableRows = items.length
      ? items.map((r, idx) => ({
          idx: idx + 1,
          desc: `${str(r.description || r.category)}${r.unitPrice ? ` (${fmtNum(r.unitPrice)}x${r.quantity || 1})` : ''}`,
          cur: str(r.currency, 'USD'),
          amt: fmtNum(r.amount),
          paid: fmtNum(r.paidAmount),
          open: fmtNum(Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0))),
        }))
      : [
          {
            idx: '-',
            desc: '暂无应收费用 (No items)',
            cur: '-',
            amt: '0.00',
            paid: '0.00',
            open: '0.00',
          },
        ];

    drawStyledTable(
      doc,
      [
        { label: '#', key: 'idx', widthRatio: 0.06 },
        { label: 'Description / 费用项目', key: 'desc', widthRatio: 0.44 },
        { label: 'Cur', key: 'cur', widthRatio: 0.09 },
        { label: 'Amount', key: 'amt', widthRatio: 0.14, align: 'right' },
        { label: 'Paid', key: 'paid', widthRatio: 0.13, align: 'right' },
        { label: 'Open', key: 'open', widthRatio: 0.14, align: 'right' },
      ],
      tableRows
    );

    const summaryRows = Object.entries(totalsByCurrency).map(([cur, t]) => ({
      cur,
      total: fmtNum(t.total),
      paid: fmtNum(t.paid),
      balance: fmtNum(t.balance),
    }));
    if (summaryRows.length) {
      drawStyledTable(
        doc,
        [
          { label: 'Currency / 币种', key: 'cur', widthRatio: 0.25 },
          { label: 'Total / 应收合计', key: 'total', widthRatio: 0.25, align: 'right' },
          { label: 'Paid / 已收合计', key: 'paid', widthRatio: 0.25, align: 'right' },
          { label: 'Balance / 未收余额', key: 'balance', widthRatio: 0.25, align: 'right' },
        ],
        summaryRows
      );
    }

    drawBankBlock(doc, bankAccounts, ourTitle);
    drawLicenseFooter(doc, lic);
  });
}

async function renderStatementPdf({
  customer = {},
  month = '',
  items = [],
  totalsByCurrency = {},
  ourTitle = null,
  bankAccounts = [],
  license = null,
}) {
  const lic = await resolveLicense(license);
  return renderPdfBuffer((doc) => {
    drawBrandedHeader(doc, {
      titleCn: '客户对账单',
      titleEn: 'STATEMENT OF ACCOUNT',
      ourTitle,
      rightMeta: [
        `Period: ${month || 'All Open Items'}`,
        `Date: ${new Date().toISOString().slice(0, 10)}`,
      ],
    });

    drawBoxedGrid(doc, [
      [
        { label: 'Customer / 客户名称', value: `${str(customer.name)} (${str(customer.code)})` },
        { label: 'Items / 笔数', value: String(items.length) },
      ],
    ]);

    doc.moveDown(0.5);
    const tableRows = items.length
      ? items.slice(0, 80).map((r, idx) => ({
          idx: idx + 1,
          orderNo: r.order?.orderNo || `#${r.orderId}`,
          desc: str(r.description || r.category),
          due: str(r.dueDate),
          cur: str(r.currency, 'USD'),
          amt: fmtNum(r.amount),
          open: fmtNum(Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0))),
        }))
      : [
          {
            idx: '-',
            orderNo: '-',
            desc: '当期无应收明细',
            due: '-',
            cur: '-',
            amt: '0.00',
            open: '0.00',
          },
        ];

    drawStyledTable(
      doc,
      [
        { label: '#', key: 'idx', widthRatio: 0.05 },
        { label: 'Order No', key: 'orderNo', widthRatio: 0.18 },
        { label: 'Description', key: 'desc', widthRatio: 0.3 },
        { label: 'Due', key: 'due', widthRatio: 0.13 },
        { label: 'Cur', key: 'cur', widthRatio: 0.08 },
        { label: 'Amount', key: 'amt', widthRatio: 0.13, align: 'right' },
        { label: 'Open', key: 'open', widthRatio: 0.13, align: 'right' },
      ],
      tableRows
    );

    const summaryRows = Object.entries(totalsByCurrency).map(([cur, t]) => ({
      cur,
      total: fmtNum(t.total),
      paid: fmtNum(t.paid),
      balance: fmtNum(t.balance),
    }));
    if (summaryRows.length) {
      drawStyledTable(
        doc,
        [
          { label: 'Currency / 币种', key: 'cur', widthRatio: 0.25 },
          { label: 'Billed', key: 'total', widthRatio: 0.25, align: 'right' },
          { label: 'Received', key: 'paid', widthRatio: 0.25, align: 'right' },
          { label: 'Open Balance', key: 'balance', widthRatio: 0.25, align: 'right' },
        ],
        summaryRows
      );
    }

    drawBankBlock(doc, bankAccounts, ourTitle);
    drawLicenseFooter(doc, lic);
  });
}

module.exports = {
  renderBookingPdf,
  renderBlConfirmPdf,
  renderDebitNotePdf,
  renderStatementPdf,
};
