const { Op } = require('sequelize');
const { CUSTOMER_RECEIVABLE } = require('../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣
const { shouldMaskProfit } = require('../services/profitMaskService');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const {
  Document,
  Order,
  Customer,
  Booking,
  BillOfLading,
  OrderContainer,
  FinanceRecord,
  InvoiceTitle,
  CompanyAccount,
} = require('../services/dataAccess');
const {
  putObject,
  resolveSafeLocalPath,
  DEFAULT_UPLOAD_ROOT,
} = require('../services/storageDriver');
const {
  renderBookingPdf,
  renderBlConfirmPdf,
  renderDebitNotePdf,
  renderStatementPdf,
} = require('../domains/document/pdfTemplates');
const { crudController } = require('./baseController');
const { ok, fail, asyncHandler } = require('../utils/response');
const { scopedWhere, scopedFindOne } = require('../middleware/dataScope');

// 单证状态机：定义允许流转路径
const DOC_FLOW = {
  draft: ['issued', 'archived'],
  issued: ['sent', 'archived'],
  sent: ['received', 'archived'],
  received: ['archived'],
  archived: [],
};

// 单证类型 → 默认标题/编号前缀
const DOC_META = {
  bl: { title: '海运提单', prefix: 'BL' },
  packing_list: { title: '装箱单', prefix: 'PL' },
  invoice: { title: '商业发票', prefix: 'IV' },
  certificate_of_origin: { title: '原产地证', prefix: 'CO' },
  insurance: { title: '保险单', prefix: 'IN' },
  other: { title: '其他单证', prefix: 'DOC' },
};

// 上传根目录（与 storageDriver 保持一致，兼容历史扁平文件与 YYYY/MM 分片文件）
const UPLOAD_DIR = DEFAULT_UPLOAD_ROOT;
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// 允许上传的扩展名白名单（防上传可执行文件/任意类型）
const ALLOWED_EXT = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.txt',
  '.csv',
]);
function fileFilter(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ALLOWED_EXT.has(ext)) return cb(null, true);
  cb(new Error('不支持的文件类型，仅允许 ' + [...ALLOWED_EXT].join(', ')));
}

// multer 内存接收：先经 enforceUploadedFileMagic 魔数校验，再统一交由 storageDriver 落盘或上传 S3/OSS
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB
  fileFilter,
});

const base = crudController({
  name: 'document',
  model: Document,
  searchFields: ['docNo', 'title'],
  includes: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  order: [['id', 'DESC']],
  // 系统托管字段：禁止用户通过 create/update/batch-update 篡改存储路径/原文件名/类型/提取状态
  protectedFields: ['filePath', 'originalName', 'mimeType', 'extractionStatus'],
  scoped: true,
});

// 解析并校验上传文件路径（兼容历史扁平与 YYYY/MM 分片路径，防 ../ 路径穿越）
function resolveUploadPath(doc) {
  if (!doc || !doc.filePath) return null;
  return resolveSafeLocalPath(doc.filePath, UPLOAD_DIR);
}

// 上传附件：POST /documents/:id/upload
const uploadFile = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  if (!req.file) return fail(res, '未接收到文件', 1000, 400);

  const originalName = req.file.originalname;
  const ext = path.extname(originalName || '').toLowerCase();
  const mimeMap = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  const contentType = mimeMap[ext] || req.file.mimetype;
  const saved = req.file.buffer
    ? await putObject(req.file.buffer, { ext: ext || '.bin', contentType, uploadRoot: UPLOAD_DIR })
    : { key: req.file.filename };
  // 记录原文件名用于下载，实际落库为 storageDriver 返回的相对分片键（或对象存储 Key）
  await doc.update({
    filePath: saved.key,
    originalName,
    mimeType: contentType,
    extractionStatus: 'pending',
  });
  ok(
    res,
    {
      id: doc.id,
      filePath: doc.filePath,
      originalName,
      mimeType: doc.mimeType,
      extractionStatus: doc.extractionStatus,
    },
    '上传成功'
  );
});

// 下载：GET /documents/:id/download（attachment）
const download = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  const filePath = resolveUploadPath(doc);
  if (!filePath || !fs.existsSync(filePath)) return fail(res, '文件不存在', 1, 404);
  const fileName = doc.originalName || `document-${doc.id}`;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`
  );
  res.download(filePath, fileName);
});

// 编号生成：前缀 + 日期 + 序号
async function genDocNo(prefix, docType) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const count = await Document.count({ where: { docType } });
  return `${prefix}${date}${String(count + 1).padStart(3, '0')}`;
}

// A5 一键生成：GET /documents/generate?orderId=&docType=
// 按订单自动生成单证草稿，并套用默认打印模板（返回 HTML 供套打）
const generate = asyncHandler(async (req, res) => {
  const { orderId, docType = 'bl' } = req.query;
  if (!orderId) return fail(res, '缺少 orderId', 1001, 400);
  const validTypes = Object.keys(DOC_META);
  if (!validTypes.includes(docType)) return fail(res, `不支持的 docType：${docType}`, 1002, 400);

  const { buildOrderScopeWhere } = require('../middleware/dataScope');
  const orderWhere = await buildOrderScopeWhere(req, { id: Number(orderId) });
  const order = await Order.findOne({
    where: orderWhere,
    include: [{ model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] }],
  });
  if (!order) return fail(res, '订单不存在', 1, 404);

  const meta = DOC_META[docType];
  const docNo = await genDocNo(meta.prefix, docType);

  // 生成草稿单证
  const doc = await Document.create({
    docType,
    docNo,
    orderId: order.id,
    title: `${meta.title} - ${order.orderNo}`,
    status: 'draft',
    issuedBy: order.customer?.name || '',
    issueDate: new Date().toISOString().slice(0, 10),
    remark: `由订单 ${order.orderNo} 自动生成`,
    groupId: order.groupId || null,
    ownerId: order.ownerId || req.user.id,
  });

  const full = await Document.findByPk(doc.id, {
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  });
  ok(res, { document: full }, '单证生成成功');
});

// A5 状态流转：POST /documents/:id/status { to }
const changeStatus = asyncHandler(async (req, res) => {
  const { to } = req.body;
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  const allowed = DOC_FLOW[doc.status] || [];
  if (!to) return fail(res, '缺少目标状态 to', 1001, 400);
  if (!allowed.includes(to))
    return fail(res, `不允许从「${doc.status}」流转到「${to}」`, 1003, 400);
  await doc.update({ status: to });
  const full = await Document.findByPk(doc.id, {
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  });
  ok(res, full, '状态已更新');
});

const SAFE_INLINE_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif']);

// 预览（inline）：GET /documents/:id/file
const preview = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  const filePath = resolveUploadPath(doc);
  if (!filePath || !fs.existsSync(filePath)) return fail(res, '文件不存在', 1, 404);
  const mime = String(doc.mimeType || 'application/octet-stream')
    .toLowerCase()
    .split(';')[0]
    .trim();
  const disposition = SAFE_INLINE_MIMES.has(mime) ? 'inline' : 'attachment';
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', mime || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${encodeURIComponent(doc.originalName || 'preview')}"`
  );
  fs.createReadStream(filePath).pipe(res);
});

// 固定业务 PDF 模板输出（订舱确认书 / 提单确认件 / 账单 / 客户对账单）
function sendPdfBuffer(res, filename, buf) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
  res.send(buf);
}

// 解析指定或默认的我方结算抬头与绑定银行账户（支持 SWIFT 离岸账户渲染到商务 PDF）
async function resolveTitleAndAccounts(titleId) {
  try {
    let ourTitle = null;
    if (titleId && Number(titleId)) {
      ourTitle = await InvoiceTitle.findByPk(Number(titleId), { raw: true });
    }
    if (!ourTitle) {
      ourTitle =
        (await InvoiceTitle.findOne({ where: { isDefault: true, status: 'active' }, raw: true })) ||
        (await InvoiceTitle.findOne({
          where: { status: 'active' },
          order: [['id', 'ASC']],
          raw: true,
        }));
    }
    let bankAccounts = [];
    if (ourTitle?.id) {
      bankAccounts = await CompanyAccount.findAll({
        where: {
          titleId: ourTitle.id,
          status: 'active',
          accountType: { [Op.in]: ['receive', 'both'] },
        },
        order: [
          ['isDefault', 'DESC'],
          ['id', 'ASC'],
        ],
        raw: true,
      });
    }
    if (!bankAccounts.length) {
      bankAccounts = await CompanyAccount.findAll({
        where: { status: 'active', accountType: { [Op.in]: ['receive', 'both'] } },
        order: [
          ['isDefault', 'DESC'],
          ['id', 'ASC'],
        ],
        limit: 2,
        raw: true,
      });
    }
    return { ourTitle, bankAccounts };
  } catch {
    return { ourTitle: null, bankAccounts: [] };
  }
}

const pdfBooking = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId }, [
    { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'address'] },
  ]);
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const [containers, { ourTitle, bankAccounts }] = await Promise.all([
    OrderContainer.findAll({ where: { orderId: order.id }, order: [['id', 'ASC']] }),
    resolveTitleAndAccounts(req.query.titleId),
  ]);
  const buf = await renderBookingPdf({
    order,
    customer: order.customer || {},
    containers,
    ourTitle,
    bankAccounts,
  });
  sendPdfBuffer(res, `booking_${order.orderNo || order.id}.pdf`, buf);
});

const pdfBlConfirm = asyncHandler(async (req, res) => {
  const order = await scopedFindOne(req, Order, { id: req.params.orderId }, [
    { model: Customer, as: 'customer', attributes: ['id', 'code', 'name', 'address'] },
  ]);
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const [bl, containers, { ourTitle }] = await Promise.all([
    BillOfLading.findOne({
      where: { orderId: order.id },
      order: [
        ['blType', 'ASC'],
        ['id', 'DESC'],
      ],
    }),
    OrderContainer.findAll({ where: { orderId: order.id }, order: [['id', 'ASC']] }),
    resolveTitleAndAccounts(req.query.titleId),
  ]);
  const buf = await renderBlConfirmPdf({
    order,
    customer: order.customer || {},
    bl: bl || {},
    containers,
    ourTitle,
  });
  sendPdfBuffer(res, `bl_${order.orderNo || order.id}.pdf`, buf);
});

const pdfDebitNote = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return fail(res, '当前岗位已启用应收脱敏，禁止导出客户应收账单 PDF', 1, 403);
  }
  const order = await scopedFindOne(req, Order, { id: req.params.orderId }, [
    { model: Customer, as: 'customer', attributes: ['id', 'code', 'name'] },
  ]);
  if (!order) return fail(res, '订单不存在或无权访问', 1, 404);
  const [items, { ourTitle, bankAccounts }] = await Promise.all([
    FinanceRecord.findAll({
      where: {
        orderId: order.id,
        ...CUSTOMER_RECEIVABLE,
        status: { [Op.ne]: 'waived' },
        reverseRef: null,
        reversedAt: null,
      },
      order: [['id', 'ASC']],
    }),
    resolveTitleAndAccounts(req.query.titleId),
  ]);
  const totalsByCurrency = {};
  for (const r of items) {
    const cur = String(r.currency || 'USD').toUpperCase();
    if (!totalsByCurrency[cur]) totalsByCurrency[cur] = { total: 0, paid: 0, balance: 0 };
    const amt = Number(r.amount || 0);
    const paid = Number(r.paidAmount || 0);
    totalsByCurrency[cur].total += amt;
    totalsByCurrency[cur].paid += paid;
    totalsByCurrency[cur].balance += Math.max(0, amt - paid);
  }
  const buf = await renderDebitNotePdf({
    order,
    customer: order.customer || {},
    items,
    totalsByCurrency,
    ourTitle,
    bankAccounts,
  });
  sendPdfBuffer(res, `debit_note_${order.orderNo || order.id}.pdf`, buf);
});

const pdfStatement = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return fail(res, '当前岗位已启用应收脱敏，禁止导出客户对账单 PDF', 1, 403);
  }
  const { customerId, month, titleId } = req.query;
  if (!customerId) return fail(res, '请指定 customerId', 1, 400);
  const customer = await scopedFindOne(req, Customer, { id: customerId });
  if (!customer) return fail(res, '客户不存在或无权访问', 1, 404);
  const finWhere = await scopedWhere(req, {
    ...CUSTOMER_RECEIVABLE,
    status: { [Op.ne]: 'waived' },
    reverseRef: null,
    reversedAt: null,
    ...(month ? { settleMonth: String(month) } : {}),
  });
  const [items, { ourTitle, bankAccounts }] = await Promise.all([
    FinanceRecord.findAll({
      where: finWhere,
      include: [
        {
          model: Order,
          as: 'order',
          attributes: ['id', 'orderNo', 'customerId', 'status'],
          where: { customerId: customer.id, status: { [Op.ne]: 'cancelled' } },
        },
      ],
      order: [['id', 'ASC']],
    }),
    resolveTitleAndAccounts(titleId),
  ]);
  const totalsByCurrency = {};
  for (const r of items) {
    const cur = String(r.currency || 'USD').toUpperCase();
    if (!totalsByCurrency[cur]) totalsByCurrency[cur] = { total: 0, paid: 0, balance: 0 };
    const amt = Number(r.amount || 0);
    const paid = Number(r.paidAmount || 0);
    totalsByCurrency[cur].total += amt;
    totalsByCurrency[cur].paid += paid;
    totalsByCurrency[cur].balance += Math.max(0, amt - paid);
  }
  const buf = await renderStatementPdf({
    customer,
    month: month || '',
    items,
    totalsByCurrency,
    ourTitle,
    bankAccounts,
  });
  sendPdfBuffer(res, `statement_${customer.code || customer.id}_${month || 'all'}.pdf`, buf);
});

module.exports = {
  ...base,
  upload,
  uploadFile,
  download,
  preview,
  generate,
  changeStatus,
  pdfBooking,
  pdfBlConfirm,
  pdfDebitNote,
  pdfStatement,
  DOC_FLOW,
};
