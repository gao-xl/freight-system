const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const { localDayDiff } = require('../utils/dateUtils');
const {
  Customer,
  Order,
  FinanceRecord,
  CustomerFollow,
  User,
  Invoice,
  Quotation,
  Contact,
  CustomerBlParty,
  Supplier,
  PaymentReceipt,
  PaymentRecord,
  sequelize,
} = require('../services/dataAccess');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler, genCode } = require('../utils/response');
const { Op, fn, col, literal } = require('sequelize');
const { scopedWhere, scopedFindOne, attachOwnership } = require('../middleware/dataScope');
const { getCustomerCreditSummary, convertTo } = require('../services/currencyService');
const { parseExcel, buildTemplate, cleanStr } = require('../services/importService');
const { assertPartiesRemovable } = require('../domains/crm/partyGuard');

// 纯函数：客户活跃度分层
function classifyActivityStatus(lastOrderAt, now = new Date()) {
  if (!lastOrderAt) return 'new';
  const days = localDayDiff(lastOrderAt, now) || 0;
  if (days >= 60) return 'at_risk_60d';
  if (days >= 30) return 'dormant_30d';
  return 'active';
}

// 纯函数：客商互抵（应收 AR vs 关联供应商应付 AP）分币种汇总
function computeNettingByCurrency(arRows = [], apRows = []) {
  const map = new Map();
  const touch = (c) => {
    const key = String(c || 'CNY').toUpperCase();
    if (!map.has(key)) map.set(key, { currency: key, receivableOpen: 0, payableOpen: 0, net: 0 });
    return map.get(key);
  };
  for (const r of arRows) {
    if (r.status === 'paid' || r.status === 'waived') continue;
    const open = Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2));
    if (open <= 0) continue;
    const g = touch(r.currency);
    g.receivableOpen = Number((g.receivableOpen + open).toFixed(2));
  }
  for (const p of apRows) {
    if (p.status === 'paid' || p.status === 'waived') continue;
    const open = Number((Number(p.amount || 0) - Number(p.paidAmount || 0)).toFixed(2));
    if (open <= 0) continue;
    const g = touch(p.currency);
    g.payableOpen = Number((g.payableOpen + open).toFixed(2));
  }
  return [...map.values()].map((g) => ({
    ...g,
    net: Number((g.receivableOpen - g.payableOpen).toFixed(2)),
  }));
}

const base = crudController({
  name: 'customer',
  model: Customer,
  searchFields: ['code', 'name', 'shortName', 'contact', 'phone'],
  codePrefix: 'CUS',
  codeField: 'code',
  order: [['id', 'DESC']],
  scoped: true,
  beforeWrite: customerBeforeWrite,
});

// 客户删除守卫（供 base.remove / batchRemove 复用）：
// 名下仍有订单、未结清应收、收款水单、未作废发票或报价单的客户禁止删除，防止应收与授信占用失去归属主体
async function collectCustomerRefs(customerIds) {
  const ids = [...new Set((customerIds || []).map(Number).filter((n) => n > 0))];
  const result = {};
  if (!ids.length) return result;
  for (const id of ids) {
    result[id] = {
      orders: 0,
      openReceivables: 0,
      financeRecords: 0,
      receipts: 0,
      payments: 0,
      invoices: 0,
      quotations: 0,
    };
  }
  const bump = (row, key, id) => {
    const bucket = result[Number(id)];
    if (bucket) bucket[key] += 1;
  };
  const [orders, receivables, directReceivables, receipts, payments, invoices, quotations] =
    await Promise.all([
      Order.findAll({ where: { customerId: { [Op.in]: ids } }, attributes: ['customerId'] }),
      FinanceRecord.findAll({
        where: { ...CUSTOMER_RECEIVABLE, status: { [Op.notIn]: ['paid', 'waived'] } },
        include: [
          {
            model: Order,
            as: 'order',
            attributes: ['customerId'],
            where: { customerId: { [Op.in]: ids } },
          },
        ],
        attributes: ['amount', 'paidAmount'],
      }),
      FinanceRecord.findAll({
        where: { direction: 'receivable', counterpartyId: { [Op.in]: ids } },
        attributes: ['counterpartyId'],
      }),
      PaymentReceipt.findAll({
        where: { customerId: { [Op.in]: ids } },
        attributes: ['customerId'],
      }),
      PaymentRecord
        ? PaymentRecord.findAll({
            where: { customerId: { [Op.in]: ids } },
            attributes: ['customerId'],
          })
        : Promise.resolve([]),
      Invoice.findAll({
        where: { customerId: { [Op.in]: ids }, status: { [Op.ne]: 'cancelled' } },
        attributes: ['customerId'],
      }),
      Quotation.findAll({ where: { customerId: { [Op.in]: ids } }, attributes: ['customerId'] }),
    ]);
  for (const row of orders) bump(row, 'orders', row.customerId);
  for (const row of receivables) {
    if (Number(row.amount || 0) - Number(row.paidAmount || 0) > 0)
      bump(row, 'openReceivables', row.order?.customerId);
  }
  for (const row of directReceivables) bump(row, 'financeRecords', row.counterpartyId);
  for (const row of receipts) bump(row, 'receipts', row.customerId);
  for (const row of payments) bump(row, 'payments', row.customerId);
  for (const row of invoices) bump(row, 'invoices', row.customerId);
  for (const row of quotations) bump(row, 'quotations', row.customerId);
  return result;
}

// 信用管控字段：信用额度/额度币种/管控模式/账期/结算方式仅财务及以上角色可修改，
// 否则拥有客户编辑权限的销售/操作员可自行调高额度或关闭硬拦截，信用管控形同虚设
const CREDIT_FIELDS = [
  'creditLimit',
  'creditCurrency',
  'creditControlMode',
  'paymentTermDays',
  'paymentTerms',
  'settlementType',
];

async function assertCreditFieldsAllowed(req, item, body) {
  if (!body) return;
  let touched;
  if (!item) {
    // 新建：表单默认携带 creditLimit=0 等初始值，仅“直接授予正额度”视为触碰信用管控
    touched = Number(body.creditLimit) > 0 ? ['creditLimit'] : [];
  } else {
    const current = typeof item.get === 'function' ? item.get() : item || {};
    touched = CREDIT_FIELDS.filter((key) => {
      if (body[key] === undefined) return false;
      const before = current[key];
      const after = body[key];
      if (before == null && (after == null || after === '')) return false;
      return !(Number(before) === Number(after) || String(before) === String(after));
    });
  }
  if (!touched.length) return;
  if (req.user?.role === 'admin') return;
  const { hasPermission } = require('../services/permissionService');
  if (req.user?.id && (await hasPermission(req.user.id, 'finance', 'update'))) return;
  throw Object.assign(
    new Error('信用额度、信用管控模式与账期仅具备财务编辑权限的角色（经理/管理员）可修改'),
    {
      status: 403,
    }
  );
}

async function customerBeforeWrite(req, item, body) {
  if (body !== undefined) {
    // 新建 / 编辑 / 批量更新：信用管控字段限财务及以上角色
    const list = Array.isArray(item) ? item : item ? [item] : [null];
    for (const target of list) await assertCreditFieldsAllowed(req, target, body);
    return;
  }
  const list = (Array.isArray(item) ? item : item ? [item] : []).filter(Boolean);
  const refs = await collectCustomerRefs(list.map((c) => c.id));
  assertPartiesRemovable(
    'customer',
    list.map((c) => ({ id: c.id, name: c.name })),
    refs
  );
}

// 客户统计概览（2 条 SQL 聚合消除 N+1 + 最近出货时间 + 活跃度分层）
const stats = asyncHandler(async (req, res) => {
  const finalWhere = await scopedWhere(req, { status: 'active' });
  const customers = await Customer.findAll({
    where: finalWhere,
    attributes: ['id', 'code', 'name', 'level', 'settlementType', 'creditControlMode'],
  });
  if (!customers.length) return ok(res, []);
  const customerIds = customers.map((c) => c.id);

  // 聚合 1：每个客户的有效订单数 & 最近一票创建时间
  const orderAgg = await Order.findAll({
    where: { customerId: { [Op.in]: customerIds }, status: { [Op.ne]: 'cancelled' } },
    attributes: [
      'customerId',
      [fn('COUNT', col('id')), 'orderCount'],
      [fn('MAX', col('createdAt')), 'lastOrderAt'],
    ],
    group: ['customerId'],
    raw: true,
  });
  const orderMap = new Map(
    orderAgg.map((r) => [
      Number(r.customerId),
      { orderCount: Number(r.orderCount || 0), lastOrderAt: r.lastOrderAt || null },
    ])
  );

  // 聚合 2：每个客户的未收余额（按本位币折算 localAmount 优先，杜绝 USD+CNY 裸加）
  const finAgg = await FinanceRecord.findAll({
    where: { ...CUSTOMER_RECEIVABLE, status: { [Op.notIn]: ['paid', 'waived'] } },
    attributes: [
      [col('order.customerId'), 'customerId'],
      [
        fn(
          'COALESCE',
          literal(
            'SUM(CASE WHEN "FinanceRecord"."localAmount" IS NOT NULL AND "FinanceRecord"."amount" <> 0 THEN ("FinanceRecord"."amount" - "FinanceRecord"."paidAmount") * ABS("FinanceRecord"."localAmount" / "FinanceRecord"."amount") ELSE ("FinanceRecord"."amount" - "FinanceRecord"."paidAmount") END)'
          ),
          0
        ),
        'receivableLocal',
      ],
    ],
    include: [
      {
        model: Order,
        as: 'order',
        attributes: [],
        where: { customerId: { [Op.in]: customerIds } },
      },
    ],
    group: [col('order.customerId')],
    raw: true,
  });
  const finMap = new Map(
    finAgg.map((r) => [Number(r.customerId), Number(Number(r.receivableLocal || 0).toFixed(2))])
  );

  const now = new Date();
  const result = customers.map((c) => {
    const o = orderMap.get(c.id) || { orderCount: 0, lastOrderAt: null };
    return {
      id: c.id,
      code: c.code,
      name: c.name,
      level: c.level,
      settlementType: c.settlementType || 'monthly',
      creditControlMode: c.creditControlMode || 'warn',
      orderCount: o.orderCount,
      lastOrderAt: o.lastOrderAt,
      activityStatus: classifyActivityStatus(o.lastOrderAt, now),
      receivable: finMap.get(c.id) || 0,
    };
  });
  ok(res, result);
});

// N4 客户360°聚合：订单/多币种财务/发票/报价/多币种信用/跟进/互抵 一屏概览
const overview = asyncHandler(async (req, res) => {
  const cid = Number(req.params.id);
  const customer = await scopedFindOne(req, Customer, { id: cid });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const [orderStatusAgg, creditSummary, invoices, quotes, followCount, blPartyCount] =
    await Promise.all([
      Order.findAll({
        where: { customerId: cid },
        attributes: [
          'status',
          [fn('COUNT', col('id')), 'count'],
          [fn('MAX', col('createdAt')), 'lastOrderAt'],
        ],
        group: ['status'],
        raw: true,
      }),
      getCustomerCreditSummary(cid),
      Invoice.findAll({
        where: { customerId: cid },
        order: [['id', 'DESC']],
        limit: 5,
        attributes: [
          'id',
          'invoiceNo',
          'amount',
          'currency',
          'totalAmount',
          'status',
          'issuedAt',
          'createdAt',
        ],
      }),
      Quotation.findAll({
        where: { customerId: cid },
        order: [['id', 'DESC']],
        limit: 5,
        attributes: ['id', 'quoteNo', 'totalAmount', 'currency', 'status', 'createdAt'],
      }),
      CustomerFollow.count({ where: { customerId: cid } }),
      CustomerBlParty.count({ where: { customerId: cid } }),
    ]);

  let total = 0;
  let inProgress = 0;
  let completed = 0;
  let cancelled = 0;
  let lastOrderAt = null;
  for (const row of orderStatusAgg) {
    const cnt = Number(row.count || 0);
    total += cnt;
    if (['confirmed', 'in_progress'].includes(row.status)) inProgress += cnt;
    else if (row.status === 'completed') completed += cnt;
    else if (row.status === 'cancelled') cancelled += cnt;
    if (row.lastOrderAt && (!lastOrderAt || new Date(row.lastOrderAt) > new Date(lastOrderAt))) {
      lastOrderAt = row.lastOrderAt;
    }
  }
  const limit = Number(creditSummary?.creditLimit || customer.creditLimit || 0);
  const used = Number(creditSummary?.usedInCreditCurrency || 0);
  const credit = {
    limit,
    creditCurrency: creditSummary?.creditCurrency || customer.creditCurrency || 'CNY',
    used,
    remaining: Math.max(0, Number((limit - used).toFixed(2))),
    overLimit: !!creditSummary?.isOverCredit,
    usedByCurrency: creditSummary?.usedByCurrency || {},
    overdueCount: creditSummary?.overdueCount || 0,
    overdueByCurrency: creditSummary?.overdueByCurrency || {},
    warningMessage: creditSummary?.warningMessage || '',
  };
  ok(res, {
    customer,
    orderStats: { total, inProgress, completed, cancelled, lastOrderAt },
    activityStatus: classifyActivityStatus(lastOrderAt),
    finance: {
      receivable: used,
      receivableBalance: used,
      byCurrency: creditSummary?.usedByCurrency || {},
      creditCurrency: credit.creditCurrency,
    },
    credit,
    invoices,
    quotes,
    followCount,
    blPartyCount,
  });
});

// 查询客户跟进记录（含下次跟进、跟进人）
const listFollows = asyncHandler(async (req, res) => {
  const customerId = req.params.id;
  const customer = await scopedFindOne(req, Customer, { id: customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const rows = await CustomerFollow.findAll({
    where: { customerId },
    include: [{ model: User, as: 'operator', attributes: ['id', 'name', 'username'] }],
    order: [['createdAt', 'DESC']],
  });
  ok(res, rows);
});

// 新增跟进记录（同时更新客户 lastFollowAt/nextFollowAt）
const createFollow = asyncHandler(async (req, res) => {
  const customerId = req.params.id;
  const customer = await scopedFindOne(req, Customer, { id: customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const { type, content, nextFollowAt, status } = req.body;
  if (!content) return fail(res, '请填写跟进内容', 1, 400);
  const operatorId = req.user.id;
  const follow = await CustomerFollow.create({
    customerId,
    operatorId,
    type,
    content,
    nextFollowAt: nextFollowAt || null,
    status: status || 'done',
  });
  // 同步客户跟进时间
  const update = { lastFollowAt: new Date() };
  if (nextFollowAt) update.nextFollowAt = nextFollowAt;
  else if (status === 'done') update.nextFollowAt = null;
  await customer.update(update);
  ok(res, follow, '跟进已记录');
});

// 更新跟进记录
const updateFollow = asyncHandler(async (req, res) => {
  const follow = await CustomerFollow.findByPk(req.params.followId);
  if (!follow) return fail(res, '跟进记录不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: follow.customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const { type, content, nextFollowAt, status } = req.body;
  await follow.update({ type, content, nextFollowAt, status });
  // 同步客户下次跟进时间
  if (customer) {
    const update = {};
    if (nextFollowAt) update.nextFollowAt = nextFollowAt;
    else if (status === 'done') update.nextFollowAt = null;
    await customer.update(update);
  }
  ok(res, follow, '已更新');
});

// 删除跟进记录
const removeFollow = asyncHandler(async (req, res) => {
  const follow = await CustomerFollow.findByPk(req.params.followId);
  if (!follow) return fail(res, '跟进记录不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: follow.customerId });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  await follow.destroy();
  ok(res, null, '已删除');
});

// 待跟进客户（超期未跟进 / 到了下次跟进时间）
const pendingFollows = asyncHandler(async (req, res) => {
  const now = new Date();
  // B2 数据隔离：仅列出当前用户可见范围内的客户跟进（admin=all 不受限）
  const custWhere = await scopedWhere(req, {});
  const visible = await Customer.findAll({ where: custWhere, attributes: ['id'] });
  const customerIds = visible.map((c) => c.id);
  const rows = await CustomerFollow.findAll({
    where: {
      customerId: { [Op.in]: customerIds },
      nextFollowAt: { [Op.ne]: null, [Op.lte]: now },
    },
    include: [
      { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'level', 'contact'] },
      { model: User, as: 'operator', attributes: ['id', 'name', 'username'] },
    ],
    order: [['nextFollowAt', 'ASC']],
  });
  // 仅保留最近一条待跟进（同客户去重）
  const seen = new Set();
  const list = rows.filter((r) =>
    seen.has(r.customerId) ? false : (seen.add(r.customerId), true)
  );
  ok(res, list);
});

// Excel 批量导入客户：POST /customers/import（multipart，字段 file）
const CUSTOMER_HEADERS = [
  { key: 'name', header: '客户名称', required: true },
  { key: 'code', header: '客户编码（留空自动生成）', required: false },
  { key: 'shortName', header: '简称', required: false },
  { key: 'type', header: '类型(shipper/consignee/forwarder/other)', required: false },
  { key: 'level', header: '等级(A/B/C/D)', required: false },
  { key: 'contact', header: '联系人', required: false },
  { key: 'phone', header: '电话', required: false },
  { key: 'email', header: '邮箱', required: false },
  { key: 'address', header: '地址', required: false },
  { key: 'creditLimit', header: '信用额度', required: false },
  { key: 'businessScope', header: '业务范围', required: false },
  { key: 'taxNo', header: '税号', required: false },
  { key: 'remark', header: '备注', required: false },
];

const importExcel = asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, '请上传 Excel 文件', 1, 400);
  const rows = await parseExcel(req.file.buffer);
  if (!rows.length) return fail(res, '文件中没有数据', 1, 400);
  const created = [],
    errors = [];
  // 归属：导入的客户统一归属到当前用户默认组/本人
  const me = await User.findByPk(req.user.id);
  const defaultGroupId = me?.groupId || null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const name = cleanStr(r['客户名称']);
    if (!name) {
      errors.push(`第 ${i + 2} 行：缺少客户名称`);
      continue;
    }
    const type = cleanStr(r['类型(shipper/consignee/forwarder/other)']);
    const level = cleanStr(r['等级(A/B/C/D)']);
    try {
      const c = await Customer.create({
        name,
        code: cleanStr(r['客户编码（留空自动生成）']) || genCode('CUS'),
        shortName: cleanStr(r['简称']),
        type: ['shipper', 'consignee', 'forwarder', 'other'].includes(type) ? type : 'shipper',
        level: ['A', 'B', 'C', 'D'].includes(level) ? level : 'B',
        contact: cleanStr(r['联系人']),
        phone: cleanStr(r['电话']),
        email: cleanStr(r['邮箱']),
        address: cleanStr(r['地址']),
        creditLimit: Number(r['信用额度']) || 0,
        businessScope: cleanStr(r['业务范围']),
        taxNo: cleanStr(r['税号']),
        remark: cleanStr(r['备注']),
        status: 'active',
        groupId: defaultGroupId,
        ownerId: req.user.id,
      });
      created.push(c.id);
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

// 下载客户导入模板：GET /customers/import-template
const importTemplate = asyncHandler(async (req, res) => {
  const buf = await buildTemplate(CUSTOMER_HEADERS, '客户导入');
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', 'attachment; filename="customer-import-template.xlsx"');
  res.send(Buffer.from(buf));
});

// ===== P1 客户多联系人 =====

// 列出客户联系人 GET /customers/:id/contacts
const listContacts = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const rows = await Contact.findAll({
    where: { customerId: customer.id },
    order: [
      ['isPrimary', 'DESC'],
      ['id', 'ASC'],
    ],
  });
  ok(res, rows);
});

// 新增联系人 POST /customers/:id/contacts
const createContact = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const {
    name,
    position,
    department,
    phone,
    mobile,
    email,
    wechat,
    isPrimary,
    language,
    contactRoles,
    remark,
  } = req.body;
  if (!name) return fail(res, '请填写联系人姓名', 1, 400);
  const t = await sequelize.transaction();
  try {
    if (isPrimary) {
      // 同一客户仅允许一个主联系人，先取消现有主联系人
      await Contact.update(
        { isPrimary: false },
        { where: { customerId: customer.id, isPrimary: true }, transaction: t }
      );
    }
    const contact = await Contact.create(
      {
        customerId: customer.id,
        name,
        position,
        department,
        phone,
        mobile,
        email,
        wechat,
        isPrimary: !!isPrimary,
        language: language || 'cn',
        contactRoles: Array.isArray(contactRoles) ? contactRoles : null,
        remark,
        groupId: customer.groupId,
        ownerId: customer.ownerId,
      },
      { transaction: t }
    );
    await t.commit();
    ok(res, contact, '联系人已添加');
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 更新联系人 PUT /customers/contacts/:contactId
const updateContact = asyncHandler(async (req, res) => {
  const contact = await Contact.findByPk(req.params.contactId);
  if (!contact) return fail(res, '联系人不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: contact.customerId });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const {
    name,
    position,
    department,
    phone,
    mobile,
    email,
    wechat,
    isPrimary,
    language,
    contactRoles,
    remark,
  } = req.body;
  const t = await sequelize.transaction();
  try {
    if (isPrimary) {
      await Contact.update(
        { isPrimary: false },
        {
          where: { customerId: customer.id, isPrimary: true, id: { [Op.ne]: contact.id } },
          transaction: t,
        }
      );
    }
    await contact.update(
      {
        name,
        position,
        department,
        phone,
        mobile,
        email,
        wechat,
        isPrimary: !!isPrimary,
        language,
        ...(contactRoles !== undefined
          ? { contactRoles: Array.isArray(contactRoles) ? contactRoles : null }
          : {}),
        remark,
      },
      { transaction: t }
    );
    await t.commit();
    ok(res, contact, '联系人已更新');
  } catch (e) {
    await t.rollback();
    throw e;
  }
});

// 删除联系人 DELETE /customers/contacts/:contactId
const removeContact = asyncHandler(async (req, res) => {
  const contact = await Contact.findByPk(req.params.contactId);
  if (!contact) return fail(res, '联系人不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: contact.customerId });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  await contact.destroy();
  ok(res, null, '联系人已删除');
});

// 客户查重：GET /customers/check-duplicate?name=&taxNo=&phone=&excludeId=
const checkDuplicate = asyncHandler(async (req, res) => {
  const name = cleanStr(req.query.name);
  const taxNo = cleanStr(req.query.taxNo);
  const phone = cleanStr(req.query.phone);
  const excludeId = Number(req.query.excludeId) || 0;
  const orConds = [];
  if (name && name.length >= 2) orConds.push({ name: { [Op.iLike]: `%${name}%` } });
  if (taxNo && taxNo.length >= 4) orConds.push({ taxNo: { [Op.iLike]: taxNo } });
  if (phone && phone.length >= 5) orConds.push({ phone: { [Op.iLike]: `%${phone}%` } });
  if (!orConds.length) return ok(res, []);
  const where = { [Op.or]: orConds };
  if (excludeId) where.id = { [Op.ne]: excludeId };
  const matches = await Customer.findAll({
    where,
    attributes: ['id', 'code', 'name', 'taxNo', 'phone', 'ownerId', 'status'],
    limit: 10,
  });
  ok(res, matches);
});

// 沉睡客户列表：GET /customers/dormant?days=30
const dormantCustomers = asyncHandler(async (req, res) => {
  const days = Math.min(Math.max(Number(req.query.days) || 30, 7), 365);
  const finalWhere = await scopedWhere(req, { status: 'active' });
  const customers = await Customer.findAll({
    where: finalWhere,
    attributes: ['id', 'code', 'name', 'level', 'contact', 'phone', 'lastFollowAt'],
  });
  if (!customers.length) return ok(res, []);
  const ids = customers.map((c) => c.id);
  const orderAgg = await Order.findAll({
    where: { customerId: { [Op.in]: ids }, status: { [Op.ne]: 'cancelled' } },
    attributes: ['customerId', [fn('MAX', col('createdAt')), 'lastOrderAt']],
    group: ['customerId'],
    raw: true,
  });
  const lastMap = new Map(orderAgg.map((r) => [Number(r.customerId), r.lastOrderAt]));
  const cutoffMs = Date.now() - days * 24 * 3600 * 1000;
  const list = customers
    .map((c) => {
      const lastOrderAt = lastMap.get(c.id) || null;
      return {
        ...c.toJSON(),
        lastOrderAt,
        activityStatus: classifyActivityStatus(lastOrderAt),
      };
    })
    .filter((c) => !c.lastOrderAt || new Date(c.lastOrderAt).getTime() <= cutoffMs);
  ok(res, list);
});

// 提单常用收发通抬头（Shipper / Consignee / Notify Party）
const listBlParties = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const rows = await CustomerBlParty.findAll({
    where: { customerId: customer.id },
    order: [
      ['isDefault', 'DESC'],
      ['id', 'DESC'],
    ],
  });
  ok(res, rows);
});

const createBlParty = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const { label, companyNameEn, partyType = 'consignee', isDefault } = req.body || {};
  if (!label || !companyNameEn) return fail(res, '简称与英文抬头必填', 1, 400);
  if (isDefault) {
    await CustomerBlParty.update(
      { isDefault: false },
      { where: { customerId: customer.id, partyType, isDefault: true } }
    );
  }
  const row = await CustomerBlParty.create({
    ...req.body,
    customerId: customer.id,
    partyType,
    isDefault: !!isDefault,
    groupId: customer.groupId,
    ownerId: customer.ownerId,
  });
  ok(res, row, '提单抬头已新增');
});

const updateBlParty = asyncHandler(async (req, res) => {
  const row = await CustomerBlParty.findByPk(req.params.partyId);
  if (!row) return fail(res, '提单抬头不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: row.customerId });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const body = { ...(req.body || {}) };
  delete body.id;
  delete body.customerId;
  if (body.isDefault) {
    await CustomerBlParty.update(
      { isDefault: false },
      {
        where: {
          customerId: customer.id,
          partyType: body.partyType || row.partyType,
          id: { [Op.ne]: row.id },
        },
      }
    );
  }
  await row.update(body);
  ok(res, row, '提单抬头已更新');
});

const removeBlParty = asyncHandler(async (req, res) => {
  const row = await CustomerBlParty.findByPk(req.params.partyId);
  if (!row) return fail(res, '提单抬头不存在', 1, 404);
  const customer = await scopedFindOne(req, Customer, { id: row.customerId });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  await row.destroy();
  ok(res, null, '提单抬头已删除');
});

// 客商互抵（AR vs 关联供应商 AP）分币种对账
const netting = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const linkedSupplier = customer.linkedSupplierId
    ? await Supplier.findByPk(customer.linkedSupplierId, {
        attributes: ['id', 'code', 'name', 'category'],
      })
    : await Supplier.findOne({
        where: { linkedCustomerId: customer.id },
        attributes: ['id', 'code', 'name', 'category'],
      });

  const arRows = await FinanceRecord.findAll({
    where: { ...CUSTOMER_RECEIVABLE, status: { [Op.notIn]: ['paid', 'waived'] } },
    attributes: ['currency', 'amount', 'paidAmount', 'status'],
    include: [{ model: Order, as: 'order', attributes: [], where: { customerId: customer.id } }],
    raw: true,
  });
  const apRows = linkedSupplier
    ? await FinanceRecord.findAll({
        where: {
          direction: 'payable',
          supplierId: linkedSupplier.id,
          status: { [Op.notIn]: ['paid', 'waived'] },
        },
        attributes: ['currency', 'amount', 'paidAmount', 'status'],
        raw: true,
      })
    : [];

  const byCurrency = computeNettingByCurrency(arRows, apRows);
  const baseCurrency = String(customer.creditCurrency || 'CNY').toUpperCase();
  let netInBase = 0;
  for (const row of byCurrency) {
    const conv = await convertTo(row.net, row.currency, baseCurrency);
    if (conv != null) netInBase += conv;
  }
  ok(res, {
    customerId: customer.id,
    customerName: customer.name,
    linkedSupplier: linkedSupplier || null,
    baseCurrency,
    byCurrency,
    netInBase: Number(netInBase.toFixed(2)),
  });
});

// 客户信用与超期欠款汇总 GET /customers/:id/credit-summary
const creditSummary = asyncHandler(async (req, res) => {
  const customer = await scopedFindOne(req, Customer, { id: req.params.id });
  if (!customer) return fail(res, '客户不存在', 1, 404);
  const summary = await getCustomerCreditSummary(customer.id);
  ok(res, summary);
});

module.exports = {
  ...base,
  stats,
  overview, // N4 客户360°
  creditSummary,
  checkDuplicate,
  dormantCustomers,
  listBlParties,
  createBlParty,
  updateBlParty,
  removeBlParty,
  netting,
  listFollows,
  createFollow,
  updateFollow,
  removeFollow,
  pendingFollows,
  importExcel,
  importTemplate,
  listContacts,
  createContact,
  updateContact,
  removeContact,
  classifyActivityStatus,
  computeNettingByCurrency,
};
