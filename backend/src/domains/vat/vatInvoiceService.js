'use strict';

const { Op } = require('sequelize');
const {
  Invoice,
  FinanceRecord,
  Order,
  Customer,
  BillOfLading,
  InvoiceTitle,
  TaxClassificationCode,
  VatOperationLog,
  CompanyProfile,
  User,
  sequelize,
} = require('../../models');
const { withOrdersLock } = require('../../core/orderLock');
const { nextNumber } = require('../../services/numberingService');
const { assertPaymentDateEditable } = require('../../services/periodGuard');
const { getRate } = require('../../services/rateLookupService');
const { scopedFindOne, scopedWhere } = require('../../middleware/dataScope');
const { shouldMaskProfit } = require('../../services/profitMaskService');
const { genCode } = require('../../utils/response');
const auditService = require('../../core/auditService');
const {
  round2,
  reject,
  calcLineAmounts,
  validateVatCompliance,
  splitInvoicePlan,
  matchTaxClassification,
  buildFreightInvoiceRemark,
} = require('./vatRuleEngine');
const { getActiveProvider, getProviderByCode } = require('./vatProviderRegistry');
const { downloadAndArchiveRemoteFile } = require('./vatArchiveService');
const { sendVatInvoiceEmail } = require('./vatEmailService');
const {
  parseAndValidateImportBuffer,
  buildEtaxBatchExportBuffer,
  parseEtaxResultBuffer,
} = require('./vatExcelService');
const { dispatchClientWebhook } = require('./vatWebhookService');

async function genInvoiceNo(prefix = 'VAT', groupId = null, transaction = null) {
  const no = await nextNumber({ bizType: 'invoice_ar', groupId: groupId || null, transaction });
  if (no) return no;
  return `${prefix}-${genCode('').slice(-8)}-${Math.floor(1000 + Math.random() * 9000)}`;
}

function genTaxSerialNo(prefix = 'FP') {
  return `${prefix}${Date.now()}${Math.floor(1000 + Math.random() * 9000)}`;
}

async function resolveSellerSnapshot(sellerTitleId, providerConfig) {
  let title = null;
  if (sellerTitleId) {
    title = await InvoiceTitle.findByPk(sellerTitleId);
  }
  if (!title) {
    title = await InvoiceTitle.findOne({ where: { isDefault: true, status: 'active' } });
  }
  if (title) {
    return {
      sellerTitleId: title.id,
      sellerName: title.titleName,
      sellerTaxNo: title.taxNo || providerConfig?.taxNo || '',
      sellerAddressPhone: [title.address, title.phone].filter(Boolean).join(' '),
      sellerBankAccount: [title.bankName, title.accountNo].filter(Boolean).join(' '),
    };
  }
  const profile = await CompanyProfile.findByPk(1);
  return {
    sellerTitleId: null,
    sellerName: profile?.companyName || '默认销售方',
    sellerTaxNo: profile?.taxNo || providerConfig?.taxNo || '',
    sellerAddressPhone: [profile?.address, profile?.phone].filter(Boolean).join(' '),
    sellerBankAccount: '',
  };
}

async function loadActiveTaxCodes() {
  return TaxClassificationCode.findAll({ where: { status: 'active' }, order: [['id', 'ASC']] });
}

async function persistProviderFiles(invoice, result) {
  const updates = {};
  if (result.pdfLocalPath) updates.pdfLocalPath = result.pdfLocalPath;
  if (result.ofdLocalPath) updates.ofdLocalPath = result.ofdLocalPath;
  if (result.xmlLocalPath) updates.xmlLocalPath = result.xmlLocalPath;
  if (result.pdfUrl) updates.pdfUrl = result.pdfUrl;
  if (result.ofdUrl) updates.ofdUrl = result.ofdUrl;
  if (result.xmlUrl) updates.xmlUrl = result.xmlUrl;

  if (!updates.pdfLocalPath && result.pdfUrl) {
    try {
      updates.pdfLocalPath = await downloadAndArchiveRemoteFile(
        result.pdfUrl,
        'pdf',
        result.taxInvoiceNo || invoice.invoiceNo
      );
    } catch {
      /* 外链归档失败不阻断签发状态 */
    }
  }
  if (!updates.ofdLocalPath && result.ofdUrl) {
    try {
      updates.ofdLocalPath = await downloadAndArchiveRemoteFile(
        result.ofdUrl,
        'ofd',
        result.taxInvoiceNo || invoice.invoiceNo
      );
    } catch {
      /* ignore */
    }
  }
  if (!updates.xmlLocalPath && result.xmlUrl) {
    try {
      updates.xmlLocalPath = await downloadAndArchiveRemoteFile(
        result.xmlUrl,
        'xml',
        result.taxInvoiceNo || invoice.invoiceNo
      );
    } catch {
      /* ignore */
    }
  }
  return updates;
}

async function finalizeIssuedInvoice(
  invoice,
  result,
  { operatorId, providerConfig, channel } = {}
) {
  const fileUpdates = await persistProviderFiles(invoice, result);
  await invoice.update({
    status: 'issued',
    vatStatus: 'issued',
    taxInvoiceNo: result.taxInvoiceNo || invoice.taxInvoiceNo,
    issuedAt: result.issuedAt || new Date(),
    providerCode: channel || invoice.providerCode,
    providerRawResponse: result.raw || null,
    issueError: null,
    ...fileUpdates,
  });

  if (providerConfig?.autoSendEmail && invoice.buyerEmail) {
    await sendVatInvoiceEmail(invoice, { operatorId }).catch(() => {});
  }
  if (invoice.webhookUrl) {
    await dispatchClientWebhook(invoice).catch(() => {});
  }
}

// 1. 跨订单合票 / CNY 折算 / 自动拆票（支持 dryRun 预览 + autoIssue）
async function previewAndCreateFromFees(req, payload = {}) {
  const {
    customerId,
    feeIds = [],
    orderIds = [],
    sellerTitleId,
    vatInvoiceType,
    exchangeRateOverride,
    allowAutoSplit = true,
    autoIssue = false,
    customRemark = '',
    dryRun = false,
  } = payload;

  if (req?.user && (await shouldMaskProfit(req))) {
    throw reject('当前岗位已启用应收脱敏，禁止操作应收数电票', 403);
  }
  if (!Array.isArray(feeIds) || !feeIds.length) {
    throw reject('请至少勾选一条未开票应收费用', 400);
  }
  const uniqueFeeIds = [...new Set(feeIds.map(Number).filter((n) => n > 0))];
  const feeWhere = req?.user
    ? await scopedWhere(req, { id: { [Op.in]: uniqueFeeIds }, direction: 'receivable' })
    : { id: { [Op.in]: uniqueFeeIds }, direction: 'receivable' };
  const fees = await FinanceRecord.findAll({ where: feeWhere });
  if (!fees.length) throw reject('未找到匹配的应收费用记录', 404);
  if (req?.user && fees.length !== uniqueFeeIds.length) {
    throw reject('部分目标费用不存在或无权访问', 404);
  }

  const invalidFees = fees.filter(
    (f) =>
      f.invoiceNo ||
      Number(f.amount) <= 0 ||
      f.category === 'commission' ||
      f.reverseRef != null ||
      f.reversedAt != null
  );
  if (invalidFees.length) {
    throw reject(`费用 #${invalidFees[0].id} 已开票、已红冲、金额非正或属返佣记录，禁止开票`, 400);
  }

  const targetOrderIds = [
    ...new Set([...fees.map((f) => f.orderId), ...orderIds].map(Number).filter((n) => n > 0)),
  ];
  const orders = await Order.findAll({ where: { id: { [Op.in]: targetOrderIds } } });
  const cancelledOrder = orders.find((o) => o.status === 'cancelled');
  if (cancelledOrder) {
    throw reject(
      `订单 ${cancelledOrder.orderNo || `#${cancelledOrder.id}`} 已取消，禁止开具数电票`,
      409
    );
  }
  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const distinctCustomers = [...new Set(orders.map((o) => o.customerId).filter(Boolean))];
  if (distinctCustomers.length > 1) {
    throw reject('跨订单合票仅支持同一客户名下的费用', 400);
  }

  const finalCustomerId = Number(customerId || distinctCustomers[0]);
  const customer = await Customer.findByPk(finalCustomerId);
  if (!customer) throw reject('未找到对应的客户档案', 404);

  const { config: providerConfig } = await getActiveProvider();
  const seller = await resolveSellerSnapshot(sellerTitleId, providerConfig);
  const taxCodes = await loadActiveTaxCodes();
  const desiredType = vatInvoiceType || customer.defaultVatType || 'vat_special';

  const bls = await BillOfLading.findAll({
    where: { orderId: { [Op.in]: targetOrderIds } },
    attributes: ['blNo', 'vessel', 'voyage', 'orderId'],
  });

  // 解析每条费用的 CNY 折算与税收分类编码
  const periodStr = new Date().toISOString().slice(0, 7);
  const fxCache = new Map();
  const lines = [];
  const origCurSet = new Set();
  let origAmtTotal = 0;

  for (const f of fees) {
    const cur = String(f.currency || 'CNY').toUpperCase();
    origCurSet.add(cur);
    const origAmt = Number(f.amount);
    origAmtTotal += origAmt;

    let fx = 1;
    if (cur !== 'CNY') {
      if (Number(exchangeRateOverride) > 0) {
        fx = Number(exchangeRateOverride);
      } else if (fxCache.has(cur)) {
        fx = fxCache.get(cur);
      } else {
        const dbRate = await getRate(cur, 'CNY', periodStr);
        if (!dbRate || Number(dbRate) <= 0) {
          throw reject(`缺少 ${cur} → CNY 有效汇率，请在汇率表中维护或手动指定开票汇率`, 400);
        }
        fx = Number(dbRate);
        fxCache.set(cur, fx);
      }
    }

    const matched = matchTaxClassification({
      category: f.category,
      transportScope: f.transportScope,
      taxCodes,
    });
    const isExempt = Boolean(matched.isExempt);
    const cnyNetRaw = round2(origAmt * fx);
    const calc = calcLineAmounts({
      amount: cnyNetRaw,
      taxRate: isExempt ? 0 : Number(matched.defaultTaxRate),
      priceIncludesTax: false,
      isExempt,
    });
    const ord = orderMap.get(f.orderId);

    lines.push({
      financeId: f.id,
      orderId: f.orderId,
      orderNo: ord?.orderNo || '',
      itemName: matched.itemName,
      description: f.description || matched.itemName,
      taxCode: matched.code,
      category: f.category,
      transportScope: f.transportScope,
      unit: matched.unit || '票',
      quantity: 1,
      unitPrice: calc.netAmount,
      amount: calc.netAmount,
      netAmount: calc.netAmount,
      taxRate: calc.taxRate,
      sl: calc.taxRate,
      taxAmount: calc.taxAmount,
      totalAmount: calc.totalAmount,
      isExempt,
      exempt: isExempt,
      taxZeroFlag: isExempt ? '1' : matched.taxZeroFlag || null,
      preferentialPolicy: isExempt ? '免税' : matched.preferentialPolicy || null,
      originalCurrency: cur,
      originalAmount: origAmt,
      exchangeRate: fx,
    });
  }

  const singleInvoiceLimit = Number(providerConfig.singleInvoiceLimit || 99999.99);
  const plans = splitInvoicePlan({
    lines,
    desiredVatType: desiredType,
    singleInvoiceLimit,
    allowAutoSplit,
  });

  const singleOrigCur = origCurSet.size === 1 ? [...origCurSet][0] : 'MIX';
  const representativeFx =
    singleOrigCur !== 'CNY' && singleOrigCur !== 'MIX'
      ? fxCache.get(singleOrigCur) || Number(exchangeRateOverride) || 1
      : 1;

  const buyerSnap = {
    buyerName: customer.name,
    buyerTaxNo: customer.taxNo || '',
    buyerAddressPhone: [
      customer.invoiceAddress || customer.address,
      customer.invoicePhone || customer.phone,
    ]
      .filter(Boolean)
      .join(' '),
    buyerBankAccount: [customer.bankName, customer.bankAccount].filter(Boolean).join(' '),
    buyerEmail: customer.invoiceEmail || customer.email || '',
  };

  const enrichedPlans = plans.map((p) => {
    const planOrderIds = [...new Set(p.lines.map((l) => l.orderId).filter(Boolean))];
    const planOrderNos = [...new Set(p.lines.map((l) => l.orderNo).filter(Boolean))];
    const planBls = bls.filter((b) => planOrderIds.includes(b.orderId));
    const blNos = planBls.map((b) => b.blNo);
    const vesselVoyages = planBls
      .map((b) => [b.vessel, b.voyage].filter(Boolean).join('/'))
      .filter(Boolean);
    const planOrigAmt = round2(p.lines.reduce((s, l) => s + Number(l.originalAmount || 0), 0));
    const invoiceRemark = buildFreightInvoiceRemark({
      orderNos: planOrderNos,
      blNos,
      vesselVoyages,
      originalCurrency: singleOrigCur === 'MIX' ? null : singleOrigCur,
      originalAmount: singleOrigCur === 'MIX' ? null : planOrigAmt,
      exchangeRate: singleOrigCur === 'MIX' ? null : representativeFx,
      customRemark,
    });
    const compliance = validateVatCompliance({
      vatInvoiceType: p.vatInvoiceType,
      lines: p.lines,
      buyerName: buyerSnap.buyerName,
      buyerTaxNo: buyerSnap.buyerTaxNo,
    });
    return { ...p, orderIds: planOrderIds, invoiceRemark, compliance };
  });

  if (dryRun) {
    return {
      dryRun: true,
      planCount: enrichedPlans.length,
      buyer: buyerSnap,
      seller,
      plans: enrichedPlans,
    };
  }

  for (const ep of enrichedPlans) {
    if (!ep.compliance.ok) {
      throw reject(`开票合规校验未通过：${ep.compliance.errors.join('；')}`, 400);
    }
  }

  const me = await User.findByPk(req.user.id);
  const createdInvoices = await withOrdersLock(targetOrderIds, async (t) => {
    await assertPaymentDateEditable(new Date(), { transaction: t });
    const lockedFees = await FinanceRecord.findAll({
      where: { id: { [Op.in]: uniqueFeeIds } },
      order: [['id', 'ASC']],
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (lockedFees.some((f) => f.invoiceNo || f.reverseRef != null || f.reversedAt != null)) {
      throw reject('部分勾选费用已被其他操作开票或红冲，请刷新后重试', 409);
    }
    const feeById = new Map(lockedFees.map((f) => [f.id, f]));
    const batchNo = `BAT-${Date.now()}`;
    const out = [];

    for (const ep of enrichedPlans) {
      const invoiceNo = await genInvoiceNo('AR', me?.groupId, t);
      const planFeeIds = [...new Set(ep.lines.map((l) => l.financeId).filter(Boolean))];
      const inv = await Invoice.create(
        {
          invoiceNo,
          invoiceType: 'receivable',
          vatInvoiceType: ep.vatInvoiceType,
          invoiceKind: 'blue',
          vatStatus: 'not_submitted',
          source: 'from_fees',
          sourceBatchNo: batchNo,
          orderId: ep.orderIds[0] || null,
          orderIds: ep.orderIds,
          feeIds: planFeeIds,
          customerId: customer.id,
          amount: ep.amount,
          currency: 'CNY',
          taxRate: ep.taxRate,
          taxAmount: ep.taxAmount,
          totalAmount: ep.totalAmount,
          originalCurrency: singleOrigCur === 'MIX' ? 'MIX' : singleOrigCur,
          originalAmount: round2(origAmtTotal),
          exchangeRate: singleOrigCur === 'MIX' ? null : representativeFx,
          items: JSON.stringify(ep.lines),
          invoiceRemark: ep.invoiceRemark,
          ...seller,
          ...buyerSnap,
          status: 'draft',
          createdBy: req.user.id,
          groupId: me?.groupId || null,
          ownerId: req.user.id,
        },
        { transaction: t }
      );
      for (const fid of planFeeIds) {
        const feeRec = feeById.get(fid);
        if (feeRec && !feeRec.invoiceNo) {
          await feeRec.update({ invoiceNo: inv.invoiceNo }, { transaction: t });
        }
      }
      out.push(inv);
    }
    return out;
  });

  const issueResults = [];
  if (autoIssue) {
    for (const inv of createdInvoices) {
      issueResults.push(await submitToVatProvider(inv.id, { operatorId: req.user.id }));
    }
  }

  await auditService.record({
    userId: req.user.id,
    username: req.user.username,
    module: 'finance',
    action: 'vat_from_fees',
    targetId: createdInvoices.map((i) => i.id).join(','),
    summary: `跨订单合票/数电开票生成 ${createdInvoices.length} 张发票`,
    path: req.originalUrl,
    ip: req.ip,
  });

  return {
    count: createdInvoices.length,
    invoices: createdInvoices.map((i) => i.toJSON()),
    issueResults,
  };
}

// 2. 提交通道 API 开具蓝字发票（含风控阈值与幂等行锁）
async function submitToVatProvider(
  invoiceId,
  {
    operatorId = null,
    apiClientId = null,
    forceBypassThreshold = false,
    maxAutoIssueAmount = null,
  } = {}
) {
  const { provider, config: providerConfig } = await getActiveProvider();
  const limitThreshold =
    maxAutoIssueAmount != null
      ? Number(maxAutoIssueAmount)
      : Number(providerConfig.autoIssueMaxAmount || 50000);

  let invoice = await sequelize.transaction(async (t) => {
    const inv = await Invoice.findByPk(invoiceId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!inv) throw reject('发票不存在', 404);
    if (['issued', 'partial_red', 'red_reversed'].includes(inv.vatStatus)) {
      return { skip: true, reason: '发票已开具，请勿重复提交', inv };
    }
    if (inv.vatStatus === 'issuing') {
      return { skip: true, reason: '发票正在开具中，请等待异步回调或点击同步', inv };
    }
    if (inv.status === 'cancelled') {
      throw reject('已作废发票不可提交开具', 400);
    }

    await assertPaymentDateEditable(new Date(), { transaction: t });

    let items = [];
    try {
      items = typeof inv.items === 'string' ? JSON.parse(inv.items) : inv.items || [];
    } catch {
      items = [];
    }
    const compliance = validateVatCompliance({
      vatInvoiceType: inv.vatInvoiceType || 'vat_special',
      lines: items,
      buyerName: inv.buyerName,
      buyerTaxNo: inv.buyerTaxNo,
    });
    if (!compliance.ok) {
      throw reject(`开票合规校验失败：${compliance.errors.join('；')}`, 400);
    }

    if (!forceBypassThreshold && limitThreshold > 0 && Number(inv.totalAmount) > limitThreshold) {
      return {
        skip: true,
        thresholdBlocked: true,
        reason: `发票价税合计 ¥${round2(inv.totalAmount).toFixed(2)} 超过自动开票风控上限 ¥${round2(limitThreshold).toFixed(2)}，已保留草稿待人工复核`,
        inv,
      };
    }

    const taxSerialNo = inv.taxSerialNo || genTaxSerialNo('VAT');
    await inv.update(
      {
        vatStatus: 'issuing',
        taxSerialNo,
        providerCode: provider.providerCode,
        issueError: null,
      },
      { transaction: t }
    );
    return { skip: false, inv };
  });

  if (invoice.skip) {
    return {
      invoiceId,
      invoiceNo: invoice.inv.invoiceNo,
      vatStatus: invoice.inv.vatStatus,
      skipped: true,
      thresholdBlocked: Boolean(invoice.thresholdBlocked),
      reason: invoice.reason,
    };
  }

  const inv = invoice.inv;
  let result;
  try {
    result = await provider.issueBlue(inv);
  } catch (e) {
    result = {
      status: 'issue_failed',
      errorMessage: e.message || '通道异常',
      raw: { error: e.message },
    };
  }

  if (result.status === 'issued') {
    await finalizeIssuedInvoice(inv, result, {
      operatorId,
      providerConfig,
      channel: provider.providerCode,
    });
  } else if (result.status === 'issue_failed') {
    await inv.update({
      vatStatus: 'issue_failed',
      issueError: result.errorMessage || '开票失败',
      providerRawResponse: result.raw || null,
    });
    if (inv.webhookUrl) await dispatchClientWebhook(inv).catch(() => {});
  } else {
    await inv.update({
      vatStatus: 'issuing',
      taxSerialNo: result.taxSerialNo || inv.taxSerialNo,
      providerRawResponse: result.raw || null,
    });
  }

  await VatOperationLog.create({
    invoiceId: inv.id,
    action: 'api_issue_blue',
    channel: provider.providerCode,
    status:
      result.status === 'issue_failed'
        ? 'failed'
        : result.status === 'issued'
          ? 'success'
          : 'pending',
    requestPayload: { taxSerialNo: inv.taxSerialNo, totalAmount: Number(inv.totalAmount) },
    responsePayload: result.raw || null,
    errorMessage: result.errorMessage || null,
    operatorId,
    apiClientId,
  });

  return {
    invoiceId: inv.id,
    invoiceNo: inv.invoiceNo,
    taxInvoiceNo: inv.taxInvoiceNo,
    taxSerialNo: inv.taxSerialNo,
    vatStatus: inv.vatStatus,
    issueError: inv.issueError,
  };
}

// 3. 同步开票中发票状态
async function syncIssuingInvoice(invoiceId, { operatorId = null } = {}) {
  const inv = await Invoice.findByPk(invoiceId);
  if (!inv) throw reject('发票不存在', 404);
  if (inv.vatStatus !== 'issuing') {
    return { invoiceId: inv.id, vatStatus: inv.vatStatus, message: '当前状态无需同步' };
  }
  const { provider, config: providerConfig } = await getProviderByCode(inv.providerCode || 'mock');
  const result = await provider.queryStatus(inv);
  if (result.status === 'issued') {
    await finalizeIssuedInvoice(inv, result, {
      operatorId,
      providerConfig,
      channel: provider.providerCode,
    });
  } else if (result.status === 'issue_failed') {
    await inv.update({
      vatStatus: 'issue_failed',
      issueError: result.errorMessage || '开票失败',
      providerRawResponse: result.raw || null,
    });
    if (inv.webhookUrl) await dispatchClientWebhook(inv).catch(() => {});
  }
  await VatOperationLog.create({
    invoiceId: inv.id,
    action: 'sync_status',
    channel: provider.providerCode,
    status: result.status === 'issue_failed' ? 'failed' : 'success',
    responsePayload: result.raw || null,
    errorMessage: result.errorMessage || null,
    operatorId,
  });
  return { invoiceId: inv.id, vatStatus: inv.vatStatus, taxInvoiceNo: inv.taxInvoiceNo };
}

// 4. 全额 / 部分红冲（事务行锁预扣可冲余额，彻底杜绝并发双倍红冲）
async function redFlushInvoice(
  req,
  invoiceId,
  { redType = 'full', redReasonCode = '01', amount = null, remark = '' } = {}
) {
  if (req?.user && (await shouldMaskProfit(req))) {
    throw reject('当前岗位已启用应收脱敏，禁止红冲应收数电票', 403);
  }
  const visibleOrig = req?.user
    ? await scopedFindOne(req, Invoice, { id: invoiceId })
    : await Invoice.findByPk(invoiceId);
  if (!visibleOrig) throw reject('原蓝字发票不存在或无权访问', 404);
  await assertPaymentDateEditable(new Date());

  const me = req?.user?.id ? await User.findByPk(req.user.id) : null;
  const redInvoiceNo = await genInvoiceNo('RED', me?.groupId);
  const redSerialNo = genTaxSerialNo('RED');

  // 事务内锁定原蓝票、校验剩余可冲余额、预扣 redFlushedAmount 并创建红票草稿
  const { original, redInv, flushTotal, allFlushed } = await sequelize.transaction(async (t) => {
    const lockedOrig = await Invoice.findByPk(visibleOrig.id, {
      transaction: t,
      lock: t.LOCK.UPDATE,
    });
    if (!lockedOrig) throw reject('原蓝字发票不存在', 404);
    if (lockedOrig.invoiceKind === 'red') throw reject('红字发票不允许再次红冲', 400);
    if (!['issued', 'partial_red'].includes(lockedOrig.vatStatus)) {
      throw reject(
        `当前状态（${lockedOrig.vatStatus}）不支持红冲，仅已正式开具的蓝字发票可红冲`,
        400
      );
    }
    const origTotal = round2(lockedOrig.totalAmount);
    const prevFlushed = round2(lockedOrig.redFlushedAmount || 0);
    const remaining = round2(origTotal - prevFlushed);
    if (remaining <= 0.001) throw reject('该发票已全额红冲，无剩余可冲金额', 400);

    const isFull =
      redType === 'full' || (amount != null && Math.abs(round2(amount) - remaining) <= 0.01);
    const curFlushTotal = isFull ? remaining : round2(amount);
    if (
      !Number.isFinite(curFlushTotal) ||
      curFlushTotal <= 0 ||
      curFlushTotal > remaining + 0.001
    ) {
      throw reject(`红冲金额无效，当前剩余可冲金额 ¥${remaining.toFixed(2)}`, 400);
    }

    const ratio = origTotal > 0 ? curFlushTotal / origTotal : 1;
    const redNet = -round2(Number(lockedOrig.amount) * ratio);
    const redTax = -round2(curFlushTotal + redNet);
    const redTotal = -curFlushTotal;

    let origItems = [];
    try {
      origItems =
        typeof lockedOrig.items === 'string'
          ? JSON.parse(lockedOrig.items)
          : lockedOrig.items || [];
    } catch {
      origItems = [];
    }
    const redItems = origItems.map((it) => {
      const itNet = -round2(Number(it.netAmount ?? it.amount) * ratio);
      const itTax = -round2(Number(it.taxAmount ?? 0) * ratio);
      return {
        ...it,
        amount: itNet,
        netAmount: itNet,
        taxAmount: itTax,
        totalAmount: round2(itNet + itTax),
      };
    });

    const nextFlushed = round2(prevFlushed + curFlushTotal);
    const isAllFlushed = nextFlushed >= origTotal - 0.01;
    await lockedOrig.update(
      {
        redFlushedAmount: nextFlushed,
        vatStatus: isAllFlushed ? 'red_reversed' : 'partial_red',
        status: isAllFlushed ? 'cancelled' : lockedOrig.status,
      },
      { transaction: t }
    );

    const createdRed = await Invoice.create(
      {
        invoiceNo: redInvoiceNo,
        invoiceType: lockedOrig.invoiceType,
        vatInvoiceType: lockedOrig.vatInvoiceType,
        invoiceKind: 'red',
        vatStatus: 'issuing',
        taxSerialNo: redSerialNo,
        source: 'red_flush',
        originalInvoiceId: lockedOrig.id,
        redReasonCode: redReasonCode || '01',
        orderId: lockedOrig.orderId,
        orderIds: lockedOrig.orderIds,
        customerId: lockedOrig.customerId,
        amount: redNet,
        currency: 'CNY',
        taxRate: lockedOrig.taxRate,
        taxAmount: redTax,
        totalAmount: redTotal,
        items: JSON.stringify(redItems),
        sellerTitleId: lockedOrig.sellerTitleId,
        sellerName: lockedOrig.sellerName,
        sellerTaxNo: lockedOrig.sellerTaxNo,
        sellerAddressPhone: lockedOrig.sellerAddressPhone,
        sellerBankAccount: lockedOrig.sellerBankAccount,
        buyerName: lockedOrig.buyerName,
        buyerTaxNo: lockedOrig.buyerTaxNo,
        buyerAddressPhone: lockedOrig.buyerAddressPhone,
        buyerBankAccount: lockedOrig.buyerBankAccount,
        buyerEmail: lockedOrig.buyerEmail,
        invoiceRemark:
          `对应蓝字发票号码:${lockedOrig.taxInvoiceNo || lockedOrig.invoiceNo}；${remark || '红冲冲销'}`.slice(
            0,
            200
          ),
        providerCode: lockedOrig.providerCode || 'mock',
        status: 'draft',
        createdBy: req?.user?.id || null,
        groupId: me?.groupId || lockedOrig.groupId || null,
        ownerId: req?.user?.id || lockedOrig.ownerId || null,
      },
      { transaction: t }
    );

    return {
      original: lockedOrig,
      redInv: createdRed,
      flushTotal: curFlushTotal,
      flushedSoFar: prevFlushed,
      allFlushed: isAllFlushed,
    };
  });

  const rollbackReservation = async (errMsg) => {
    await sequelize.transaction(async (t) => {
      const freshOrig = await Invoice.findByPk(original.id, {
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      if (freshOrig) {
        const reverted = Math.max(0, round2(Number(freshOrig.redFlushedAmount || 0) - flushTotal));
        await freshOrig.update(
          {
            redFlushedAmount: reverted,
            vatStatus: reverted > 0.001 ? 'partial_red' : 'issued',
            status:
              allFlushed && reverted <= 0.001
                ? 'issued'
                : freshOrig.status === 'cancelled' && allFlushed
                  ? 'issued'
                  : freshOrig.status,
          },
          { transaction: t }
        );
      }
      await redInv.update({ vatStatus: 'issue_failed', issueError: errMsg }, { transaction: t });
    });
  };

  const useProviderCode =
    original.providerCode && original.providerCode !== 'etax_excel'
      ? original.providerCode
      : 'mock';
  const { provider, config: providerConfig } = await getProviderByCode(useProviderCode);
  let result;
  try {
    result = await provider.issueRed(redInv, original);
  } catch (e) {
    const errMsg = e.message || '红冲通道异常';
    await rollbackReservation(errMsg);
    throw reject(`红冲失败：${errMsg}`, 502);
  }

  if (result.status === 'issued') {
    await redInv.update({ redConfirmNo: result.redConfirmNo || null });
    await finalizeIssuedInvoice(redInv, result, {
      operatorId: req?.user?.id || null,
      providerConfig,
      channel: useProviderCode,
    });
  } else if (result.status === 'issue_failed') {
    const errMsg = result.errorMessage || '通道返回失败';
    await rollbackReservation(errMsg);
    throw reject(`红冲失败：${errMsg}`, 502);
  }

  // 全额红冲成功时释放关联费用勾稽
  if (allFlushed) {
    await sequelize.transaction(async (t) => {
      const fees = await FinanceRecord.findAll({
        where: { invoiceNo: original.invoiceNo },
        transaction: t,
        lock: t.LOCK.UPDATE,
      });
      for (const fee of fees) {
        await fee.update({ invoiceNo: null, invoiceAdjustStatus: 'done' }, { transaction: t });
      }
    });
  }

  await VatOperationLog.create({
    invoiceId: original.id,
    action: 'red_flush',
    channel: useProviderCode,
    status: 'success',
    requestPayload: { redType, redReasonCode, flushTotal, redInvoiceId: redInv.id },
    responsePayload: { redTaxInvoiceNo: redInv.taxInvoiceNo, redConfirmNo: redInv.redConfirmNo },
    operatorId: req?.user?.id || null,
  });

  return { original: original.toJSON(), redInvoice: redInv.toJSON(), fullyReversed: allFlushed };
}

// 5. 上传 Excel 批量导入待开票单（可选 autoIssue）
async function importInvoicesFromExcel(
  req,
  buffer,
  { autoIssue = false, sellerTitleId = null } = {}
) {
  if (req?.user && (await shouldMaskProfit(req))) {
    throw reject('当前岗位已启用应收脱敏，禁止导入应收数电票', 403);
  }
  const taxCodes = await loadActiveTaxCodes();
  const parsed = await parseAndValidateImportBuffer(buffer, { taxCodes });
  const { config: providerConfig } = await getActiveProvider();
  const seller = await resolveSellerSnapshot(sellerTitleId, providerConfig);
  const me = await User.findByPk(req.user.id);
  const batchNo = `IMP-${Date.now()}`;
  const created = [];
  const issued = [];
  const skippedAutoIssue = [];

  for (const g of parsed.groups) {
    const customer = await Customer.findOne({
      where: g.buyerTaxNo
        ? { [Op.or]: [{ taxNo: g.buyerTaxNo }, { name: g.buyerName }] }
        : { name: g.buyerName },
    });
    const order = g.orderNo
      ? req?.user
        ? await scopedFindOne(req, Order, { orderNo: g.orderNo })
        : await Order.findOne({ where: { orderNo: g.orderNo } })
      : null;
    const invoiceNo = await genInvoiceNo('IMP', me?.groupId);
    const inv = await Invoice.create({
      invoiceNo,
      invoiceType: 'receivable',
      vatInvoiceType: g.vatInvoiceType,
      invoiceKind: 'blue',
      vatStatus: 'not_submitted',
      source: 'excel_import',
      sourceBatchNo: batchNo,
      orderId: order?.id || null,
      orderIds: order ? [order.id] : [],
      customerId: customer?.id || null,
      amount: g.amount,
      currency: 'CNY',
      taxRate: g.taxRate,
      taxAmount: g.taxAmount,
      totalAmount: g.totalAmount,
      originalCurrency: g.originalCurrency,
      originalAmount: g.originalAmount,
      exchangeRate: g.exchangeRate,
      items: JSON.stringify(g.lines),
      invoiceRemark: buildFreightInvoiceRemark({
        orderNos: g.orderNo ? [g.orderNo] : [],
        originalCurrency: g.originalCurrency,
        originalAmount: g.originalAmount,
        exchangeRate: g.exchangeRate,
        customRemark: g.remark,
      }),
      ...seller,
      buyerName: g.buyerName,
      buyerTaxNo: g.buyerTaxNo,
      buyerAddressPhone: g.buyerAddressPhone,
      buyerBankAccount: g.buyerBankAccount,
      buyerEmail: g.buyerEmail || customer?.invoiceEmail || customer?.email || '',
      status: 'draft',
      createdBy: req.user.id,
      groupId: me?.groupId || null,
      ownerId: req.user.id,
    });
    created.push(inv);

    if (autoIssue) {
      const res = await submitToVatProvider(inv.id, { operatorId: req.user.id });
      if (res.thresholdBlocked || res.skipped) skippedAutoIssue.push(res);
      else issued.push(res);
    }
  }

  return {
    batchNo,
    summary: parsed.summary,
    createdCount: created.length,
    created: created.map((i) => ({
      id: i.id,
      invoiceNo: i.invoiceNo,
      buyerName: i.buyerName,
      totalAmount: i.totalAmount,
      vatStatus: i.vatStatus,
    })),
    issued,
    skippedAutoIssue,
    errors: parsed.errors,
  };
}

// 6. 导出电子税务局双 Sheet 批量开票 Excel
async function exportInvoicesToEtaxExcel(req, { ids = [] } = {}) {
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(Number).filter((n) => n > 0))];
  if (!cleanIds.length) throw reject('请选择要导出的发票', 400);
  const baseWhere = await scopedWhere(req, {
    id: { [Op.in]: cleanIds },
    vatStatus: { [Op.in]: ['not_submitted', 'exported', 'issue_failed'] },
    status: { [Op.ne]: 'cancelled' },
  });
  const masked = req ? await shouldMaskProfit(req) : false;
  if (masked) baseWhere.invoiceType = 'payable';
  const invoices = await Invoice.findAll({
    where: baseWhere,
    order: [['id', 'ASC']],
  });
  if (!invoices.length) throw reject('所选发票中没有可导出的待开票/导出/失败单据', 400);

  const exportBatchNo = `ETAX-${Date.now()}`;
  for (const inv of invoices) {
    if (!inv.taxSerialNo) {
      inv.taxSerialNo = genTaxSerialNo('ETX');
    }
  }
  const buffer = await buildEtaxBatchExportBuffer(invoices);
  for (const inv of invoices) {
    await inv.update({
      taxSerialNo: inv.taxSerialNo,
      vatStatus: 'exported',
      exportBatchNo,
      providerCode: 'etax_excel',
    });
    await VatOperationLog.create({
      invoiceId: inv.id,
      action: 'export_etax_excel',
      channel: 'etax_excel',
      status: 'success',
      requestPayload: { exportBatchNo },
      operatorId: req?.user?.id || null,
    });
  }
  return { buffer, exportBatchNo, count: invoices.length };
}

// 7. 回导电子税务局开具结果 Excel 自动回填
async function importEtaxResultExcel(req, buffer) {
  const rows = await parseEtaxResultBuffer(buffer);
  const masked = req ? await shouldMaskProfit(req) : false;
  const succeeded = [];
  const skipped = [];
  const errors = [];

  for (const r of rows) {
    const inv =
      req && req.user
        ? await scopedFindOne(req, Invoice, {
            [Op.or]: [{ taxSerialNo: r.serialNo }, { invoiceNo: r.serialNo }],
            ...(masked ? { invoiceType: 'payable' } : {}),
          })
        : await Invoice.findOne({
            where: {
              [Op.or]: [{ taxSerialNo: r.serialNo }, { invoiceNo: r.serialNo }],
            },
          });
    if (!inv) {
      errors.push({ row: r.row, serialNo: r.serialNo, message: '未找到匹配的内部发票' });
      continue;
    }
    if (inv.vatStatus === 'issued' && inv.taxInvoiceNo === r.taxInvoiceNo) {
      skipped.push({ row: r.row, invoiceNo: inv.invoiceNo, reason: '已回填相同发票号，跳过' });
      continue;
    }
    if (/失败|错误/.test(r.status)) {
      await inv.update({ vatStatus: 'issue_failed', issueError: r.reason || '税局返回失败' });
      errors.push({ row: r.row, serialNo: r.serialNo, message: r.reason || '税局返回失败' });
      continue;
    }
    if (r.totalAmount != null && Math.abs(round2(r.totalAmount) - round2(inv.totalAmount)) > 0.01) {
      errors.push({
        row: r.row,
        serialNo: r.serialNo,
        message: `金额核对不一致（系统 ¥${round2(inv.totalAmount).toFixed(2)}，结果表 ¥${round2(r.totalAmount).toFixed(2)}）`,
      });
      continue;
    }
    const dup = await Invoice.findOne({
      where: { taxInvoiceNo: r.taxInvoiceNo, id: { [Op.ne]: inv.id } },
    });
    if (dup) {
      errors.push({
        row: r.row,
        serialNo: r.serialNo,
        message: `全电发票号 ${r.taxInvoiceNo} 已被发票 ${dup.invoiceNo} 使用`,
      });
      continue;
    }
    await inv.update({
      taxInvoiceNo: r.taxInvoiceNo,
      issuedAt: r.issuedAt ? new Date(r.issuedAt) : new Date(),
      vatStatus: 'issued',
      status: 'issued',
      providerCode: 'etax_excel',
      issueError: null,
    });
    await VatOperationLog.create({
      invoiceId: inv.id,
      action: 'import_etax_result',
      channel: 'etax_excel',
      status: 'success',
      responsePayload: r,
      operatorId: req?.user?.id || null,
    });
    if (inv.webhookUrl) await dispatchClientWebhook(inv).catch(() => {});
    succeeded.push({
      row: r.row,
      invoiceId: inv.id,
      invoiceNo: inv.invoiceNo,
      taxInvoiceNo: r.taxInvoiceNo,
    });
  }

  return { succeeded, skipped, errors, total: rows.length };
}

// 8. 第三方通道异步回调处理
async function handleProviderWebhook(providerCode, req) {
  const { provider, config: providerConfig } = await getProviderByCode(providerCode);
  const check = provider.verifyWebhook(req);
  if (!check.ok) throw reject(check.reason || '回调验签失败', 401);

  const p = check.payload || {};
  const serialNo = p.taxSerialNo;
  if (!serialNo) throw reject('回调缺少流水号', 400);

  const inv = await Invoice.findOne({ where: { taxSerialNo: serialNo } });
  if (!inv) throw reject(`未找到流水号 ${serialNo} 对应的发票`, 404);
  if (inv.vatStatus === 'issued' || inv.vatStatus === 'red_reversed') {
    return { ok: true, idempotent: true, invoiceNo: inv.invoiceNo };
  }

  if (p.status === 'issued' && p.taxInvoiceNo) {
    await finalizeIssuedInvoice(inv, p, { providerConfig, channel: providerCode });
  } else if (p.status === 'issue_failed') {
    await inv.update({ vatStatus: 'issue_failed', issueError: p.errorMessage || '回调返回失败' });
    if (inv.webhookUrl) await dispatchClientWebhook(inv).catch(() => {});
  }
  await VatOperationLog.create({
    invoiceId: inv.id,
    action: 'provider_webhook',
    channel: providerCode,
    status: p.status === 'issue_failed' ? 'failed' : 'success',
    requestPayload: req.body || null,
  });
  return { ok: true, invoiceNo: inv.invoiceNo, vatStatus: inv.vatStatus };
}

module.exports = {
  genInvoiceNo,
  genTaxSerialNo,
  resolveSellerSnapshot,
  loadActiveTaxCodes,
  previewAndCreateFromFees,
  submitToVatProvider,
  syncIssuingInvoice,
  redFlushInvoice,
  importInvoicesFromExcel,
  exportInvoicesToEtaxExcel,
  importEtaxResultExcel,
  handleProviderWebhook,
};
