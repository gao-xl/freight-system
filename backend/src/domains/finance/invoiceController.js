const {
  FinanceRecord,
  Order,
  Customer,
  Supplier,
  Invoice,
  AccountingPeriod,
  PaymentRecord,
  CompanyProfile,
  CompanyAccount,
  InvoiceTitle,
  User,
} = require('../../services/dataAccess');
const { crudController } = require('../../controllers/baseController');
const { ok, fail, asyncHandler, genCode } = require('../../utils/response');
const { Op } = require('sequelize');
const { scopedWhere, scopedFindOne } = require('../../middleware/dataScope');
const { exportBuffer } = require('../../services/exportService');
const { sequelize } = require('../../services/dataAccess');
const { financeSummaryByCurrency, checkCustomerCredit } = require('../../services/currencyService');
const currencySvc = require('../../services/currencyService');
const finance = require('./financeService');
const {
  buildDigitalTaxExcel,
  validateInvoice,
  countRemarkChars,
  getTaxInfo,
  TAX_CODE_MAP,
  TRANSPORT_MODE_MAP,
} = require('../../services/digitalTaxInvoiceService');
const {
  periodCodeFromDate,
  getOrCreatePeriod,
  buildPeriodDefaults,
  recordsOfPeriod,
  summarize,
  computePeriodSummary,
  assertRecordEditable,
  assertRecordsEditable,
  assertBodyEditable,
  assertOrderEditable,
} = require('../../services/periodGuard');
const reconciliation = require('./reconciliationService');
const { nextNumber } = require('../../services/numberingService');
const events = require('../../services/eventBus');
const { resolveTaxRate } = require('../../services/taxRateService');
const auditService = require('../../core/auditService'); // A1/A2 加固：财务合规操作审计留痕

// 发票号：优先按配置号段顺序发号，未配置则回退随机号（AR/AP 前缀）
async function issueInvoiceNo(invoiceType, groupId, transaction) {
  const bizType = invoiceType === 'receivable' ? 'invoice_ar' : 'invoice_ap';
  const prefix = invoiceType === 'receivable' ? 'AR' : 'AP';
  const no = await nextNumber({ bizType, groupId: groupId || null, transaction });
  if (no) return no;
  return `${prefix}-${genCode('').slice(-8)}-${Math.floor(Math.random() * 9000) + 1000}`;
}

// 构建数电票 CNY 明细行：原币 CNY 直接取，非 CNY 取费用本币折算；无明细时用发票金额兜底
// 税率按「费用类别 + 国内外标志」自动带出（明细行已显式指定 sl 则优先，支持人工修改）
function enrichInvoiceItems(inv, rawItems, fees) {
  const feeMap = {};
  for (const f of fees) feeMap[f.id] = f;

  const items = rawItems.map((item) => {
    const fee = feeMap[item.financeId];
    const cnyAmount =
      inv.currency === 'CNY'
        ? Number(item.amount || 0)
        : fee
          ? Number(fee.localAmount || 0)
          : Number(item.amount || 0);
    const category = fee?.category || item.category || 'other';
    const transportScope = fee?.transportScope || item.transportScope || null;
    const taxInfo = getTaxInfo(category);
    const resolved = resolveTaxRate(category, transportScope);
    return {
      financeId: item.financeId || null,
      description: item.description || '',
      amount: Number(cnyAmount.toFixed(2)),
      currency: 'CNY',
      originalAmount: Number(item.amount || 0),
      originalCurrency: item.currency || inv.currency || 'CNY',
      category,
      transportScope,
      sl: item.sl != null && item.sl !== '' ? Number(item.sl) : resolved.rate,
      exempt: item.exempt != null ? !!item.exempt : resolved.exempt,
      spmc: taxInfo.name,
      spbm: taxInfo.code,
      spsl: 1,
      dw: '次',
      ggxh: '',
    };
  });

  // 无明细时用发票金额兜底（仅 CNY 发票）
  if (!items.length && inv.currency === 'CNY') {
    const taxInfo = getTaxInfo('transport_fee');
    const resolved = resolveTaxRate('transport_fee', 'domestic');
    items.push({
      financeId: null,
      description: '货物运输服务',
      amount: Number(inv.amount) || 0,
      currency: 'CNY',
      category: 'transport_fee',
      transportScope: 'domestic',
      sl: resolved.rate,
      exempt: resolved.exempt,
      spmc: taxInfo.name,
      spbm: taxInfo.code,
      spsl: 1,
      dw: '次',
      ggxh: '',
    });
  }
  return items;
}

// 从订单自定义字段提取车牌号（缺失/非法 JSON 时返回空串）
function extractVehiclePlate(order) {
  if (!order?.customFields) return '';
  try {
    const cf = JSON.parse(order.customFields);
    return cf.vehiclePlate || cf.车牌号 || '';
  } catch {
    return '';
  }
}

async function loadSellerInfo() {
  const profile = await CompanyProfile.findByPk(1);
  const account = await CompanyAccount.findOne({
    where: { isDefault: true, currency: 'CNY' },
    order: [['id', 'ASC']],
  });
  const defaultTitle = await InvoiceTitle.findOne({
    where: { isDefault: true, status: 'active' },
    order: [['id', 'ASC']],
  });
  return {
    name: profile?.companyName || defaultTitle?.titleName || '',
    taxNo: profile?.taxNo || defaultTitle?.taxNo || '',
    address: profile?.address || defaultTitle?.address || '',
    phone: profile?.phone || defaultTitle?.phone || '',
    bankName: account?.bankName || defaultTitle?.bankName || '',
    bankAccount: account?.accountNo || defaultTitle?.accountNo || '',
  };
}

async function loadInvoiceForDigitalTax(req, invoiceId) {
  const inv = await scopedFindOne(req, Invoice, { id: invoiceId });
  if (!inv) return null;

  // 购方信息
  let customer = null;
  if (inv.customerId) customer = await Customer.findByPk(inv.customerId);

  // 订单信息（运输信息来源）
  let order = null;
  if (inv.orderId) order = await Order.findByPk(inv.orderId);

  // 明细行：从 Invoice.items(JSON) 解析 + 补全 FinanceRecord
  const rawItems = parseJsonArray(inv.items);
  const feeIds = rawItems.map((i) => i.financeId).filter(Boolean);
  const fees = feeIds.length
    ? await FinanceRecord.findAll({ where: { id: { [Op.in]: feeIds } } })
    : [];
  const enrichedItems = enrichInvoiceItems(inv, rawItems, fees);

  // 判断是否货物运输（有订单且运输方式为 sea/air/land/rail）
  const isFreight = !!order && ['sea', 'air', 'land', 'rail'].includes(order.mode);
  const transportMode = order ? TRANSPORT_MODE_MAP[order.mode] : null;

  // 车牌号：从 customFields JSON 读取
  const vehiclePlate = extractVehiclePlate(order);

  // 购方银行信息（Customer 无银行字段，留空由用户在对话框填写）
  const buyer = {
    name: customer?.name || '',
    taxNo: customer?.taxNo || '',
    address: customer?.address || '',
    phone: customer?.phone || '',
    bankName: '',
    bankAccount: '',
  };

  // CNY 金额汇总（税额按明细行各自税率逐行计算：混合税率/免税均正确）
  const totalJe = Number(enrichedItems.reduce((s, i) => s + Number(i.amount), 0).toFixed(2));
  const totalSe = Number(
    enrichedItems
      .reduce((s, i) => {
        const rate = i.sl != null && i.sl !== '' ? Number(i.sl) : 0;
        return s + Number(((Number(i.amount) * rate) / 100).toFixed(2));
      }, 0)
      .toFixed(2)
  );
  const taxRate = Number(inv.taxRate) || 0; // 发票层税率（信息性，沿用历史字段）
  const totalJshj = Number((totalJe + totalSe).toFixed(2));

  return {
    id: inv.id,
    invoiceNo: inv.invoiceNo,
    originalCurrency: inv.currency,
    taxRate,
    buyer,
    order: order
      ? {
          orderNo: order.orderNo,
          mode: order.mode,
          originPlace: order.originPlace || '',
          destPlace: order.destPlace || '',
          cargoDesc: order.cargoDesc || '',
          vehiclePlate,
        }
      : null,
    items: enrichedItems,
    isFreight,
    transport: isFreight
      ? {
          qyd: order.originPlace || '',
          ddd: order.destPlace || '',
          ysgjzl: transportMode || '',
          ysgjhp: vehiclePlate || '',
          yshwmc: order.cargoDesc || '',
        }
      : null,
    remark: '',
    amount: totalJe,
    taxAmount: totalSe,
    totalAmount: totalJshj,
    // 非人民币发票无法转换时标记
    currencyWarning:
      inv.currency !== 'CNY' && !enrichedItems.length
        ? `发票原币 ${inv.currency}，需关联费用记录才能折算人民币`
        : null,
  };
}

// 安全解析 JSON 数组（缺失/非法 JSON 回退为空数组）
function parseJsonArray(str) {
  try {
    const v = JSON.parse(str || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// 开票记录列表
// V4 加固：分页参数钳制到安全区间，防止客户端以极大 pageSize 拉取全表/耗尽内存
const invoiceList = asyncHandler(async (req, res) => {
  const { page = 1, pageSize = 10, orderId, status, invoiceType } = req.query;
  const pageNum = Math.max(parseInt(page) || 1, 1);
  const pageLimit = Math.min(parseInt(pageSize) || 10, 500);
  let where = {};
  if (orderId) where.orderId = orderId;
  if (status) where.status = status;
  if (invoiceType) where.invoiceType = invoiceType;
  where = await scopedWhere(req, where);
  const { rows, count } = await Invoice.findAndCountAll({
    where,
    include: [
      { model: Order, as: 'order', attributes: ['id', 'orderNo'] },
      { model: Customer, as: 'customer', attributes: ['id', 'name'] },
      { model: Supplier, as: 'supplier', attributes: ['id', 'name'] },
    ],
    order: [['id', 'DESC']],
    limit: pageLimit,
    offset: (pageNum - 1) * pageLimit,
  });
  ok(res, { list: rows, total: count, page: pageNum, pageSize: pageLimit });
});

// 创建开票记录（含税率计算）
// B2 数据隔离：订单须在用户可见范围内；D13 发票号并发冲突自动重试
const createInvoice = asyncHandler(async (req, res) => {
  const { invoiceType, orderId, customerId, supplierId, amount, currency, taxRate, remark } =
    req.body;
  if (!invoiceType) return fail(res, '请选择开票类型', 1, 400);
  const amt = Number(amount || 0);
  const tax = taxRate ? (amt * Number(taxRate)) / 100 : 0;
  // 有订单时自动填充收付对象（不可见订单视为不存在）
  let cid = customerId,
    sid = supplierId;
  if (orderId && !cid && !sid) {
    const order = await scopedFindOne(req, Order, { id: orderId });
    if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
    cid = order.customerId;
  }
  await assertOrderEditable(orderId);
  const me = await User.findByPk(req.user.id);
  const t = await sequelize.transaction();
  try {
    const invoiceNo = await issueInvoiceNo(invoiceType, me?.groupId, t);
    const inv = await Invoice.create(
      {
        invoiceNo,
        invoiceType,
        orderId,
        customerId: cid,
        supplierId: sid,
        amount: amt,
        currency: currency || 'USD',
        taxRate: taxRate || 0,
        taxAmount: tax,
        totalAmount: amt + tax,
        status: 'draft',
        remark,
        createdBy: req.user?.id,
        groupId: me?.groupId || null,
        ownerId: req.user.id,
      },
      { transaction: t }
    );
    await t.commit();
    ok(res, inv, '开票记录已创建');
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 开票（草稿 → 已开）
const issueInvoice = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertOrderEditable(inv.orderId);
  if (inv.status !== 'draft') return fail(res, '仅草稿状态可开票', 1, 400);
  await inv.update({ status: 'issued', issuedAt: new Date() });
  ok(res, inv, '已开票');
});

// 批量开票：POST /finance/invoices/batch-issue { ids: [] }
const batchIssueInvoice = asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : String(req.body?.ids || '').split(','))
    .map(Number)
    .filter((n) => n > 0);
  if (!ids.length) return fail(res, '请选择要开具的发票', 1, 400);
  const succeeded = [];
  const failed = [];
  for (const id of ids) {
    const inv = await scopedFindOne(req, Invoice, { id });
    if (!inv) {
      failed.push({ id, reason: '发票不存在' });
      continue;
    }
    try {
      await assertOrderEditable(inv.orderId);
      if (inv.status !== 'draft') {
        failed.push({ id, reason: `非草稿状态(${inv.status})` });
        continue;
      }
      await inv.update({ status: 'issued', issuedAt: new Date() });
      succeeded.push(id);
    } catch (e) {
      failed.push({ id, reason: e.message || '开票失败' });
    }
  }
  ok(
    res,
    { succeeded, failed, total: succeeded.length + failed.length },
    `批量开票完成：成功 ${succeeded.length} 张，失败 ${failed.length} 张`
  );
});

// N2 从费用勾选生成发票：POST /finance/invoices/from-fees { orderId, feeIds?, invoiceType, taxRate }
// 按币种分组生成多张发票（同币种一张）；开票明细行 items 记录；回写费用 invoiceNo（勾稽）
// feeIds 为空 = 该订单全部未开票费用
const createInvoiceFromFees = asyncHandler(async (req, res) => {
  const { orderId, feeIds = [], invoiceType = 'receivable', taxRate = 0 } = req.body || {};
  if (!orderId) return fail(res, '缺少订单号', 1, 400);
  await assertOrderEditable(orderId);
  const order = await scopedFindOne(req, Order, { id: orderId });
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);

  const whereFees = { orderId };
  if (Array.isArray(feeIds) && feeIds.length) whereFees.id = { [Op.in]: feeIds };
  const fees = await FinanceRecord.findAll({ where: whereFees });
  const wantDir = invoiceType === 'payable' ? 'payable' : 'receivable';
  const candidates = fees.filter(
    (f) => f.direction === wantDir && !f.invoiceNo && Number(f.amount) > 0
  );
  if (!candidates.length)
    return fail(
      res,
      `该订单没有未开票的${invoiceType === 'payable' ? '应付' : '应收'}费用`,
      1,
      400
    );

  // 按币种分组（同币种一张票）
  const byCurrency = {};
  for (const f of candidates) {
    const cur = f.currency || 'USD';
    (byCurrency[cur] = byCurrency[cur] || []).push(f);
  }
  const me = await User.findByPk(req.user.id);
  const created = [];
  const t = await sequelize.transaction();
  // 税率带出：显式传入 taxRate(>0) 视为全局覆盖；否则按「费用类别 + 国内外标志」逐行自动解析
  const applyTax = (f) =>
    Number(taxRate) > 0
      ? { rate: Number(taxRate), exempt: false }
      : resolveTaxRate(f.category, f.transportScope);
  try {
    for (const [currency, list] of Object.entries(byCurrency)) {
      const lines = list.map((f) => {
        const tx = applyTax(f);
        return {
          financeId: f.id,
          description: f.description,
          amount: Number(f.amount),
          currency: f.currency,
          category: f.category,
          transportScope: f.transportScope,
          sl: tx.rate,
          exempt: tx.exempt,
        };
      });
      const amt = Number(list.reduce((s, f) => s + Number(f.amount), 0).toFixed(2));
      const tax = Number(
        lines
          .reduce((s, l) => s + Number(((Number(l.amount) * Number(l.sl)) / 100).toFixed(2)), 0)
          .toFixed(2)
      );
      // 发票层税率：明细行税率一致时取该值，混合时置 0（税额以明细行逐行累加为准）
      const distinctRates = new Set(lines.map((l) => (l.exempt ? 0 : Number(l.sl))));
      const invTaxRate = distinctRates.size === 1 ? [...distinctRates][0] : 0;
      const invoiceNo = await issueInvoiceNo(invoiceType, me?.groupId, t);
      const inv = await Invoice.create(
        {
          invoiceNo,
          invoiceType,
          orderId,
          customerId: invoiceType === 'receivable' ? order.customerId : null,
          supplierId: null,
          amount: amt,
          currency,
          taxRate: invTaxRate,
          taxAmount: tax,
          totalAmount: Number((amt + tax).toFixed(2)),
          items: JSON.stringify(lines),
          status: 'draft',
          createdBy: req.user?.id,
          groupId: me?.groupId || null,
          ownerId: req.user.id,
        },
        { transaction: t }
      );
      for (const f of list) await f.update({ invoiceNo: inv.invoiceNo }, { transaction: t });
      created.push(inv);
    }
    await t.commit();
  } catch (e) {
    await t.rollback();
    throw e;
  }
  ok(
    res,
    { count: created.length, invoices: created.map((i) => i.toJSON()) },
    `已生成 ${created.length} 张发票`
  );
});

// 作废发票
const cancelInvoice = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertOrderEditable(inv.orderId);
  if (inv.status === 'paid') return fail(res, '已核销发票不可作废', 1, 400);
  await inv.update({ status: 'cancelled' });
  ok(res, inv, '已作废');
});

const digitalTaxPreview = asyncHandler(async (req, res) => {
  const { invoiceIds } = req.body || {};
  if (!Array.isArray(invoiceIds) || !invoiceIds.length) {
    return fail(res, '请选择至少一张发票', 1, 400);
  }

  const seller = await loadSellerInfo();
  const invoices = [];
  for (const id of invoiceIds) {
    const data = await loadInvoiceForDigitalTax(req, Number(id));
    if (data) invoices.push(data);
  }

  if (!invoices.length) return fail(res, '未找到有效的发票记录', 1, 404);
  ok(res, { seller, invoices });
});

const exportDigitalTax = asyncHandler(async (req, res) => {
  const { invoices: clientInvoices, options = {} } = req.body || {};
  if (!Array.isArray(clientInvoices) || !clientInvoices.length) {
    return fail(res, '请选择至少一张发票', 1, 400);
  }

  // 销方信息（服务端加载，不信任客户端传入）
  const seller = await loadSellerInfo();

  // 校验每张发票
  const allErrors = [];
  for (let i = 0; i < clientInvoices.length; i++) {
    const inv = clientInvoices[i];
    const errs = validateInvoice(inv);
    if (errs.length) allErrors.push(`发票 ${inv.invoiceNo || inv.id || i + 1}：${errs.join('；')}`);
  }
  if (allErrors.length) {
    return fail(res, `数据校验未通过：\n${allErrors.join('\n')}`, 1, 400);
  }

  // 生成 Excel
  const buf = await buildDigitalTaxExcel(clientInvoices, seller, options);
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const filename = encodeURIComponent(`数电票批量导入_${dateStr}.xlsx`);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${filename}`);
  res.send(Buffer.from(buf));
});

module.exports = {
  invoiceList,
  createInvoice,
  issueInvoice,
  batchIssueInvoice,
  createInvoiceFromFees,
  cancelInvoice,
  digitalTaxPreview,
  exportDigitalTax,
};
