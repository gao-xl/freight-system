const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const { localDayDiff } = require('../utils/dateUtils');
const {
  Supplier,
  User,
  FinanceRecord,
  FeeTemplate,
  Customer,
  Order,
  Booking,
  CustomsDeclaration,
  CommissionRecord,
  PaymentRecord,
  BillOfLading,
  Invoice,
} = require('../services/dataAccess');
const { Op } = require('sequelize');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler, genCode } = require('../utils/response');
const { scopedFindOne } = require('../middleware/dataScope');
const { parseExcel, buildTemplate, cleanStr } = require('../services/importService');
const auditService = require('../core/auditService');
const { assertPartiesRemovable } = require('../domains/crm/partyGuard');

const SUPPLIER_CATEGORIES = [
  'carrier',
  'airline',
  'customs_broker',
  'truck',
  'warehouse',
  'co_loader',
  'overseas_agent',
  'other',
];

const base = crudController({
  name: 'supplier',
  model: Supplier,
  searchFields: ['code', 'name', 'contact', 'phone', 'category'],
  codePrefix: 'SUP',
  codeField: 'code',
  order: [['id', 'DESC']],
  scoped: true,
  beforeWrite: supplierBeforeWrite,
});

// 供应商删除守卫（供 base.remove / batchRemove 复用）：
// 名下仍有订舱、报关单、未结清应付或未作废发票的供应商禁止删除，防止应付与付款流水失去归属主体
async function collectSupplierRefs(supplierIds) {
  const ids = [...new Set((supplierIds || []).map(Number).filter((n) => n > 0))];
  const result = {};
  if (!ids.length) return result;
  for (const id of ids) {
    result[id] = {
      bookings: 0,
      customs: 0,
      openPayables: 0,
      financeRecords: 0,
      payments: 0,
      invoices: 0,
      commissions: 0,
      billsOfLading: 0,
      feeTemplates: 0,
    };
  }
  const bump = (row, key, id) => {
    const bucket = result[Number(id)];
    if (bucket) bucket[key] += 1;
  };
  const [
    bookings,
    customs,
    allPayables,
    payments,
    invoices,
    commissions,
    billsOfLading,
    feeTemplates,
  ] = await Promise.all([
    Booking.findAll({ where: { supplierId: { [Op.in]: ids } }, attributes: ['supplierId'] }),
    CustomsDeclaration.findAll({
      where: { supplierId: { [Op.in]: ids } },
      attributes: ['supplierId'],
    }),
    FinanceRecord.findAll({
      where: {
        direction: 'payable',
        counterpartyId: { [Op.in]: ids },
      },
      attributes: ['counterpartyId', 'amount', 'paidAmount', 'status'],
    }),
    PaymentRecord
      ? PaymentRecord.findAll({
          where: { supplierId: { [Op.in]: ids } },
          attributes: ['supplierId'],
        })
      : Promise.resolve([]),
    Invoice.findAll({
      where: { supplierId: { [Op.in]: ids }, status: { [Op.ne]: 'cancelled' } },
      attributes: ['supplierId'],
    }),
    CommissionRecord.findAll({
      where: {
        counterpartyId: { [Op.in]: ids },
        direction: { [Op.in]: ['rebate', 'payable'] },
        status: { [Op.ne]: 'cancelled' },
      },
      attributes: ['counterpartyId'],
    }),
    BillOfLading
      ? BillOfLading.findAll({ where: { carrierId: { [Op.in]: ids } }, attributes: ['carrierId'] })
      : Promise.resolve([]),
    FeeTemplate
      ? FeeTemplate.findAll({ where: { supplierId: { [Op.in]: ids } }, attributes: ['supplierId'] })
      : Promise.resolve([]),
  ]);
  for (const row of bookings) bump(row, 'bookings', row.supplierId);
  for (const row of customs) bump(row, 'customs', row.supplierId);
  for (const row of allPayables) {
    bump(row, 'financeRecords', row.counterpartyId);
    if (
      !['paid', 'waived'].includes(row.status) &&
      Number(row.amount || 0) - Number(row.paidAmount || 0) > 0
    ) {
      bump(row, 'openPayables', row.counterpartyId);
    }
  }
  for (const row of payments) bump(row, 'payments', row.supplierId);
  for (const row of invoices) bump(row, 'invoices', row.supplierId);
  for (const row of commissions) bump(row, 'commissions', row.counterpartyId);
  for (const row of billsOfLading) bump(row, 'billsOfLading', row.carrierId);
  for (const row of feeTemplates) bump(row, 'feeTemplates', row.supplierId);
  return result;
}

async function supplierBeforeWrite(req, item, body) {
  if (body !== undefined) return;
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const refs = await collectSupplierRefs(list.map((s) => s.id));
  assertPartiesRemovable(
    'supplier',
    list.map((s) => ({ id: s.id, name: s.name })),
    refs
  );
}

// 覆写 update：当 bankAccounts 变更时记录敏感审计日志
const update = asyncHandler(async (req, res) => {
  const supplier = await scopedFindOne(req, Supplier, { id: req.params.id });
  if (!supplier) return fail(res, '供应商不存在或无权访问', 1, 404);
  const beforeBanks = supplier.bankAccounts ? JSON.stringify(supplier.bankAccounts) : '';
  const body = { ...(req.body || {}) };
  delete body.id;
  await supplier.update(body);
  if (body.bankAccounts !== undefined) {
    const afterBanks = supplier.bankAccounts ? JSON.stringify(supplier.bankAccounts) : '';
    if (beforeBanks !== afterBanks) {
      await auditService.record({
        userId: req.user?.id,
        username: req.user?.username,
        module: 'supplier',
        action: 'supplier_bank_update',
        targetId: supplier.id,
        summary: `变更供应商「${supplier.name}」银行收款账户（防钓鱼审计）`,
        before: { bankAccounts: supplier.previous('bankAccounts') || beforeBanks },
        after: { bankAccounts: supplier.bankAccounts },
      });
    }
  }
  ok(res, supplier, '更新成功');
});

// 供应商 360° 概览：未付账龄、合同到期提醒、常用银行账户、关联报价模板、客商互抵
const overview = asyncHandler(async (req, res) => {
  const sid = Number(req.params.id);
  const supplier = await scopedFindOne(req, Supplier, { id: sid });
  if (!supplier) return fail(res, '供应商不存在或无权访问', 1, 404);

  const [apRows, feeTemplates, linkedCustomer] = await Promise.all([
    // 费用表以 counterpartyId 记录应付的供应商，没有 supplierId 列
    FinanceRecord.findAll({
      where: { direction: 'payable', counterpartyId: sid },
      attributes: ['id', 'currency', 'amount', 'paidAmount', 'status', 'dueDate'],
      raw: true,
    }),
    FeeTemplate.findAll({
      where: { supplierId: sid },
      order: [['id', 'DESC']],
      limit: 20,
    }),
    supplier.linkedCustomerId
      ? Customer.findByPk(supplier.linkedCustomerId, { attributes: ['id', 'code', 'name'] })
      : Customer.findOne({
          where: { linkedSupplierId: sid },
          attributes: ['id', 'code', 'name'],
        }),
  ]);

  const nowMs = Date.now();
  const payableByCurrency = {};
  const aging = { current: 0, d1_30: 0, d31_60: 0, d61Plus: 0 };
  for (const r of apRows) {
    if (r.status === 'paid' || r.status === 'waived') continue;
    const open = Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2));
    if (open <= 0) continue;
    const cur = String(r.currency || 'CNY').toUpperCase();
    payableByCurrency[cur] = Number(((payableByCurrency[cur] || 0) + open).toFixed(2));
    if (!r.dueDate) {
      aging.current = Number((aging.current + open).toFixed(2));
    } else {
      const days = localDayDiff(r.dueDate, new Date()) || 0;
      if (days <= 0) aging.current = Number((aging.current + open).toFixed(2));
      else if (days <= 30) aging.d1_30 = Number((aging.d1_30 + open).toFixed(2));
      else if (days <= 60) aging.d31_60 = Number((aging.d31_60 + open).toFixed(2));
      else aging.d61Plus = Number((aging.d61Plus + open).toFixed(2));
    }
  }

  let linkedReceivableByCurrency = {};
  if (linkedCustomer) {
    const arRows = await FinanceRecord.findAll({
      where: { ...CUSTOMER_RECEIVABLE, status: { [Op.notIn]: ['paid', 'waived'] } },
      attributes: ['currency', 'amount', 'paidAmount', 'status'],
      include: [
        { model: Order, as: 'order', attributes: [], where: { customerId: linkedCustomer.id } },
      ],
      raw: true,
    });
    for (const r of arRows) {
      const open = Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2));
      if (open <= 0) continue;
      const cur = String(r.currency || 'CNY').toUpperCase();
      linkedReceivableByCurrency[cur] = Number(
        ((linkedReceivableByCurrency[cur] || 0) + open).toFixed(2)
      );
    }
  }

  let contractStatus = 'none';
  if (supplier.contractExpireAt) {
    const diffDays = Math.ceil(
      (new Date(supplier.contractExpireAt).getTime() - nowMs) / (24 * 3600 * 1000)
    );
    if (diffDays < 0) contractStatus = 'expired';
    else if (diffDays <= 30) contractStatus = 'expiring_soon';
    else contractStatus = 'valid';
  }

  ok(res, {
    supplier,
    contractStatus,
    payableByCurrency,
    aging,
    bankAccounts: Array.isArray(supplier.bankAccounts) ? supplier.bankAccounts : [],
    feeTemplates,
    linkedCustomer: linkedCustomer || null,
    linkedReceivableByCurrency,
  });
});

// Excel 批量导入供应商：POST /suppliers/import（multipart，字段 file）
const SUPPLIER_HEADERS = [
  { key: 'name', header: '供应商名称', required: true },
  { key: 'code', header: '编码（留空自动生成）', required: false },
  {
    key: 'category',
    header: '类别(carrier/airline/customs_broker/truck/warehouse/co_loader/overseas_agent/other)',
    required: false,
  },
  { key: 'contact', header: '联系人', required: false },
  { key: 'phone', header: '电话', required: false },
  { key: 'email', header: '邮箱', required: false },
  { key: 'address', header: '地址', required: false },
  { key: 'ports', header: '主营航线/港口', required: false },
  { key: 'contractNo', header: '合同号', required: false },
  { key: 'contractExpireAt', header: '合同到期日(YYYY-MM-DD)', required: false },
  { key: 'rating', header: '评分(1-5)', required: false },
  { key: 'paymentTerms', header: '付款条件', required: false },
  { key: 'remark', header: '备注', required: false },
];

const importExcel = asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, '请上传 Excel 文件', 1, 400);
  const rows = await parseExcel(req.file.buffer);
  if (!rows.length) return fail(res, '文件中没有数据', 1, 400);
  const created = [],
    errors = [];
  // 归属：导入的供应商统一归属到当前用户默认组/本人
  const me = await User.findByPk(req.user.id);
  const defaultGroupId = me?.groupId || null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const name = cleanStr(r['供应商名称']);
    if (!name) {
      errors.push(`第 ${i + 2} 行：缺少供应商名称`);
      continue;
    }
    const category = cleanStr(
      r['类别(carrier/airline/customs_broker/truck/warehouse/co_loader/overseas_agent/other)'] ||
        r['类别(carrier/airline/customs_broker/truck/warehouse/other)']
    );
    const rawRating = Number(r['评分(1-5)']);
    const rating =
      Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5 ? rawRating : null;
    const rawExpire = cleanStr(r['合同到期日(YYYY-MM-DD)']);
    try {
      const s = await Supplier.create({
        name,
        code: cleanStr(r['编码（留空自动生成）']) || genCode('SUP'),
        category: SUPPLIER_CATEGORIES.includes(category) ? category : 'carrier',
        contact: cleanStr(r['联系人']),
        phone: cleanStr(r['电话']),
        email: cleanStr(r['邮箱']),
        address: cleanStr(r['地址']),
        ports: cleanStr(r['主营航线/港口']),
        contractNo: cleanStr(r['合同号']),
        contractExpireAt: rawExpire || null,
        rating,
        paymentTerms: cleanStr(r['付款条件']),
        remark: cleanStr(r['备注']),
        status: 'active',
        groupId: defaultGroupId,
        ownerId: req.user.id,
      });
      created.push(s.id);
    } catch (e) {
      errors.push(`第 ${i + 2} 行：${e.message}`);
    }
  }
  ok(
    res,
    { created: created.length, failed: errors.length, errors },
    `成功导入 ${created.length} 条，失败 ${errors.length} 条`
  );
});

// 下载供应商导入模板：GET /suppliers/import-template
const importTemplate = asyncHandler(async (req, res) => {
  const buf = await buildTemplate(SUPPLIER_HEADERS, '供应商导入');
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="supplier-import-template.xlsx"');
  res.send(Buffer.from(buf));
});

module.exports = { ...base, update, overview, importExcel, importTemplate };
