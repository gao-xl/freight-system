'use strict';

const fs = require('fs');
const { Op } = require('sequelize');
const { Invoice, Customer } = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { assertSafeUrl } = require('../../utils/ssrf');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const {
  round2,
  calcLineAmounts,
  validateVatCompliance,
  matchTaxClassification,
  buildFreightInvoiceRemark,
} = require('./vatRuleEngine');
const { getActiveProvider } = require('./vatProviderRegistry');
const { resolveArchiveFilePath } = require('./vatArchiveService');
const vatSvc = require('./vatInvoiceService');

function formatPublicInvoice(inv) {
  const obj = typeof inv.toJSON === 'function' ? inv.toJSON() : inv;
  return {
    id: obj.id,
    invoiceNo: obj.invoiceNo,
    idempotencyKey: obj.idempotencyKey || null,
    taxInvoiceNo: obj.taxInvoiceNo || null,
    taxSerialNo: obj.taxSerialNo || null,
    vatInvoiceType: obj.vatInvoiceType,
    invoiceKind: obj.invoiceKind,
    vatStatus: obj.vatStatus,
    buyerName: obj.buyerName,
    buyerTaxNo: obj.buyerTaxNo,
    amount: round2(obj.amount),
    taxAmount: round2(obj.taxAmount),
    totalAmount: round2(obj.totalAmount),
    currency: obj.currency,
    issuedAt: obj.issuedAt || null,
    issueError: obj.issueError || null,
    redConfirmNo: obj.redConfirmNo || null,
    redFlushedAmount: round2(obj.redFlushedAmount || 0),
    invoiceRemark: obj.invoiceRemark || null,
    files: {
      pdf: obj.pdfLocalPath
        ? `/api/v1/open/vat-invoices/${obj.invoiceNo}/files/pdf`
        : obj.pdfUrl || null,
      ofd: obj.ofdLocalPath
        ? `/api/v1/open/vat-invoices/${obj.invoiceNo}/files/ofd`
        : obj.ofdUrl || null,
      xml: obj.xmlLocalPath
        ? `/api/v1/open/vat-invoices/${obj.invoiceNo}/files/xml`
        : obj.xmlUrl || null,
    },
  };
}

async function findByIdentifier(identifier, apiClientId) {
  const clean = String(identifier || '').trim();
  const orConds = [{ invoiceNo: clean }, { taxInvoiceNo: clean }, { idempotencyKey: clean }];
  if (/^\d+$/.test(clean)) orConds.push({ id: Number(clean) });
  return Invoice.findOne({
    where: {
      [Op.or]: orConds,
      apiClientId,
    },
  });
}

// POST /api/v1/open/vat-invoices
const createOpenInvoice = asyncHandler(async (req, res) => {
  const client = req.apiClient;
  const body = req.body || {};
  const idempotencyKey = body.idempotencyKey ? String(body.idempotencyKey).trim() : null;

  // 幂等性保护：同一 idempotencyKey 仅允许同一租户 apiClientId 复用；跨租户冲突返回 409 防数据泄露
  if (idempotencyKey) {
    const existing = await Invoice.findOne({ where: { idempotencyKey } });
    if (existing) {
      if (Number(existing.apiClientId) !== Number(client.id)) {
        return fail(res, '幂等键已被占用，请更换 idempotencyKey', 1, 409);
      }
      return ok(
        res,
        { ...formatPublicInvoice(existing), idempotent: true },
        '命中幂等键，返回已有发票记录'
      );
    }
  }

  const buyer = body.buyer || {};
  const buyerName = String(buyer.name || body.buyerName || '').trim();
  const buyerTaxNo = String(buyer.taxNo || body.buyerTaxNo || '')
    .trim()
    .toUpperCase();
  const vatInvoiceType = body.vatInvoiceType || 'vat_special';
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length) return fail(res, 'items 明细行不能为空', 1, 400);

  const { config: providerConfig } = await getActiveProvider();
  const webhookUrl = body.webhookUrl || client.defaultWebhookUrl || null;
  if (webhookUrl) {
    try {
      await assertSafeUrl(webhookUrl, {
        allowPrivate: Boolean(providerConfig.allowPrivateWebhook),
      });
    } catch (e) {
      return fail(res, `webhookUrl 校验失败：${e.message}`, 1, 400);
    }
  }

  const taxCodes = await vatSvc.loadActiveTaxCodes();
  const lines = rawItems.map((it) => {
    const matched = matchTaxClassification({
      category: it.feeCategory || it.category || 'other',
      transportScope: it.transportScope || null,
      taxCodes,
    });
    const isExempt = it.isExempt !== undefined ? Boolean(it.isExempt) : Boolean(matched.isExempt);
    const rate = isExempt
      ? 0
      : it.taxRate !== undefined
        ? Number(it.taxRate)
        : Number(matched.defaultTaxRate);
    const calc = calcLineAmounts({
      amount: Number(it.amount),
      taxRate: rate,
      priceIncludesTax: Boolean(it.priceIncludesTax),
      isExempt,
    });
    const qty = Number(it.quantity) > 0 ? Number(it.quantity) : 1;
    return {
      itemName: it.itemName || it.description || matched.itemName,
      description: it.description || it.itemName || matched.itemName,
      taxCode: it.taxCode || matched.code,
      unit: it.unit || matched.unit || '票',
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
    };
  });

  const compliance = validateVatCompliance({ vatInvoiceType, lines, buyerName, buyerTaxNo });
  if (!compliance.ok) {
    return fail(res, `合规校验未通过：${compliance.errors.join('；')}`, 1, 400);
  }

  const amount = round2(lines.reduce((s, l) => s + l.netAmount, 0));
  const taxAmount = round2(lines.reduce((s, l) => s + l.taxAmount, 0));
  const totalAmount = round2(amount + taxAmount);
  if (!(amount > 0) || !(totalAmount > 0)) {
    return fail(res, '发票金额与价税合计必须大于 0', 1, 400);
  }
  await assertPaymentDateEditable(new Date());
  const seller = await vatSvc.resolveSellerSnapshot(body.sellerTitleId || null, providerConfig);
  const customer = buyerTaxNo ? await Customer.findOne({ where: { taxNo: buyerTaxNo } }) : null;
  const invoiceNo = await vatSvc.genInvoiceNo('API');

  const inv = await Invoice.create({
    invoiceNo,
    invoiceType: 'receivable',
    vatInvoiceType,
    invoiceKind: 'blue',
    vatStatus: 'not_submitted',
    idempotencyKey,
    source: 'openapi',
    apiClientId: client.id,
    webhookUrl,
    customerId: customer?.id || null,
    amount,
    currency: 'CNY',
    taxRate: lines.length === 1 ? lines[0].taxRate : 0,
    taxAmount,
    totalAmount,
    items: JSON.stringify(lines),
    invoiceRemark: buildFreightInvoiceRemark({
      orderNos: body.orderNo ? [body.orderNo] : [],
      blNos: body.blNo ? [body.blNo] : [],
      customRemark: body.remark || '',
    }),
    ...seller,
    buyerName,
    buyerTaxNo,
    buyerAddressPhone: buyer.addressPhone || [buyer.address, buyer.phone].filter(Boolean).join(' '),
    buyerBankAccount:
      buyer.bankAccount || [buyer.bankName, buyer.accountNo].filter(Boolean).join(' '),
    buyerEmail: buyer.email || customer?.invoiceEmail || '',
    status: 'draft',
  });

  let issueResult = null;
  const wantAutoIssue = Boolean(body.autoIssue) && Boolean(client.allowAutoIssue);
  if (wantAutoIssue) {
    issueResult = await vatSvc.submitToVatProvider(inv.id, {
      apiClientId: client.id,
      maxAutoIssueAmount: client.maxAutoIssueAmount,
    });
    await inv.reload();
  }

  ok(
    res,
    {
      ...formatPublicInvoice(inv),
      thresholdBlocked: Boolean(issueResult?.thresholdBlocked),
      issueNote: issueResult?.reason || null,
    },
    issueResult?.vatStatus === 'issued'
      ? '数电票已自动开具'
      : issueResult?.thresholdBlocked
        ? issueResult.reason
        : '开票请求已受理'
  );
});

// GET /api/v1/open/vat-invoices/:identifier
const getOpenInvoice = asyncHandler(async (req, res) => {
  const inv = await findByIdentifier(req.params.identifier, req.apiClient.id);
  if (!inv) return fail(res, '未找到对应的发票记录', 1, 404);
  ok(res, formatPublicInvoice(inv));
});

// POST /api/v1/open/vat-invoices/:identifier/red-flush
const redFlushOpenInvoice = asyncHandler(async (req, res) => {
  const inv = await findByIdentifier(req.params.identifier, req.apiClient.id);
  if (!inv) return fail(res, '未找到对应的发票记录', 1, 404);
  try {
    const result = await vatSvc.redFlushInvoice(null, inv.id, req.body || {});
    ok(
      res,
      {
        original: formatPublicInvoice(result.original),
        redInvoice: formatPublicInvoice(result.redInvoice),
        fullyReversed: result.fullyReversed,
      },
      '红冲处理完成'
    );
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

// GET /api/v1/open/vat-invoices/:identifier/files/:format
const downloadOpenInvoiceFile = asyncHandler(async (req, res) => {
  const format = String(req.params.format || '').toLowerCase();
  if (!['pdf', 'ofd', 'xml'].includes(format)) return fail(res, '不支持的文件格式', 1, 400);
  const inv = await findByIdentifier(req.params.identifier, req.apiClient.id);
  if (!inv) return fail(res, '未找到对应的发票记录', 1, 404);
  const abs = resolveArchiveFilePath(inv[`${format}LocalPath`]);
  if (!abs || !fs.existsSync(abs))
    return fail(res, `暂无 ${format.toUpperCase()} 版式文件`, 1, 404);
  const mimeMap = { pdf: 'application/pdf', ofd: 'application/ofd', xml: 'application/xml' };
  res.setHeader('Content-Type', mimeMap[format]);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${inv.taxInvoiceNo || inv.invoiceNo}.${format}"`
  );
  fs.createReadStream(abs).pipe(res);
});

module.exports = {
  createOpenInvoice,
  getOpenInvoice,
  redFlushOpenInvoice,
  downloadOpenInvoiceFile,
  formatPublicInvoice,
};
