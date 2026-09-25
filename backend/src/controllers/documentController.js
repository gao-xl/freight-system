const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const pdf = require('pdf-parse');
const aiService = require('../services/aiService');
const { Document, Order, Customer, Booking, BillOfLading } = require('../services/dataAccess');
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

// 上传根目录
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');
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

// multer 存储：按 uuid 命名，保留扩展名
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
    cb(null, `${uuidv4()}${ext}`);
  },
});
const upload = multer({
  storage,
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

// 解析并校验上传文件路径，防止路径穿越（../ 越出 UPLOAD_DIR）
function resolveUploadPath(doc) {
  if (!doc.filePath) return null;
  const resolved = path.resolve(UPLOAD_DIR, doc.filePath);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) return null;
  return resolved;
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
  // 记录原文件名用于下载，实际落库为存储文件名
  await doc.update({
    filePath: req.file.filename,
    originalName,
    mimeType: mimeMap[ext] || req.file.mimetype,
    extractionStatus: 'pending',
  });
  // 异步提取文本（不阻塞上传响应）
  require('../services/fileExtractService')
    .extractAndSave(doc)
    .catch(() => {});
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
  const name = encodeURIComponent(doc.originalName || `document-${doc.id}`);
  res.download(filePath, doc.originalName || `document-${doc.id}`);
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

  // 套打预览：复用打印模板引擎（若存在默认模板则渲染 HTML）
  let printHtml = null;
  try {
    const printService = require('../services/printService');
    const { PrintTemplate } = require('../services/dataAccess');
    const tpl = await PrintTemplate.findOne({ where: { docType, isDefault: true } });
    if (tpl) {
      const bizData = await printService.loadBizData(docType, order.id);
      const content = typeof tpl.content === 'string' ? JSON.parse(tpl.content) : tpl.content;
      const blocks = printService.resolveFields(content.blocks || [], bizData);
      printHtml = printService.renderHTML(tpl, blocks, tpl.header, tpl.footer);
    }
  } catch (e) {
    /* 打印失败不阻断生成 */
  }

  const full = await Document.findByPk(doc.id, {
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
  });
  ok(res, { document: full, printHtml }, '单证生成成功');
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

// B5 全文搜索：GET /documents/search?q=  在单证内容（提取文本）中检索
const searchContent = asyncHandler(async (req, res) => {
  const { q } = req.query;
  if (!q || !q.trim()) return fail(res, '缺少搜索关键字 q', 1001, 400);
  const kw = q.trim();
  const { Op } = require('sequelize');
  const baseWhere = {
    [Op.or]: [
      { extractedText: { [Op.like]: `%${kw}%` } },
      { docNo: { [Op.like]: `%${kw}%` } },
      { title: { [Op.like]: `%${kw}%` } },
    ],
  };
  const finalWhere = await scopedWhere(req, baseWhere);
  const rows = await Document.findAll({
    where: finalWhere,
    attributes: [
      'id',
      'docType',
      'docNo',
      'title',
      'orderId',
      'status',
      'originalName',
      'extractionStatus',
    ],
    include: [{ model: Order, as: 'order', attributes: ['id', 'orderNo'] }],
    order: [['id', 'DESC']],
    limit: 50,
  });
  ok(res, { keyword: kw, total: rows.length, list: rows });
});

// 预览（inline）：GET /documents/:id/file
const preview = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  const filePath = resolveUploadPath(doc);
  if (!filePath || !fs.existsSync(filePath)) return fail(res, '文件不存在', 1, 404);
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    'inline; filename="' + encodeURIComponent(doc.originalName || 'preview') + '"'
  );
  fs.createReadStream(filePath).pipe(res);
});

// ── F7 OCR 单据识别 ──

// 手动（重新）识别：POST /documents/:id/recognize
// 重跑 提取/OCR + AI 抽取管线，异步执行，立即返回
const recognize = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  if (!doc.filePath) return fail(res, '该单证未上传文件，无法识别', 1000, 400);
  const filePath = resolveUploadPath(doc);
  if (!filePath || !fs.existsSync(filePath)) return fail(res, '单证文件不存在', 1, 404);
  require('../services/fileExtractService')
    .extractAndSave(doc)
    .catch(() => {});
  ok(res, { id: doc.id, aiStatus: 'pending' }, '识别已开始，请稍后刷新查看结果');
});

// AI 字段 → 订单字段映射白名单（键为 aiService.extract 的 fields 键，值为 Order 列）
const AI_FIELD_MAP = {
  pol: 'originPort',
  pod: 'destPort',
  shipper: 'shipperName',
  consignee: 'consigneeName',
  notifyParty: 'notifyParty',
  cargoDesc: 'cargoDesc',
  grossWeight: 'cargoWeight',
  volume: 'cargoVolume',
  packageCount: 'packageCount',
  containerNo: 'containerNo',
  remark: 'remark',
};
// 数值列解析失败跳过，不写脏数据
const NUMERIC_COLS = new Set(['cargoWeight', 'cargoVolume', 'packageCount']);
function sanitizeOrderValue(col, raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const str = String(raw).trim();
  if (NUMERIC_COLS.has(col)) {
    const n = Number(str.replace(/[^\d.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return str;
}

// 应用识别结果到订单：POST /documents/:id/apply { fields, orderId? }
// fields 为操作员修正后的键值子集（仅白名单键生效）；orderId 缺省用单证关联订单
const applyAiFields = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  if (doc.aiStatus !== 'done') return fail(res, '该单证暂无已完成的识别结果，请先识别', 1003, 400);
  const { fields = {}, orderId } = req.body || {};

  const targetOrderId = orderId || doc.orderId;
  if (!targetOrderId) return fail(res, '单证未关联订单且未指定 orderId，无法应用', 1001, 400);

  const { buildOrderScopeWhere } = require('../middleware/dataScope');
  const orderWhere = await buildOrderScopeWhere(req, { id: Number(targetOrderId) });
  const order = await Order.findOne({ where: orderWhere });
  if (!order) return fail(res, '订单不存在或无权限', 1, 404);

  // 白名单过滤 + 数值清洗，仅写有值字段
  const orderUpdate = {};
  const appliedKeys = [];
  for (const [aiKey, col] of Object.entries(AI_FIELD_MAP)) {
    if (!(aiKey in fields)) continue;
    const v = sanitizeOrderValue(col, fields[aiKey]);
    if (v === null) continue;
    orderUpdate[col] = v;
    appliedKeys.push(aiKey);
  }
  const docUpdate = {};
  const docNo = sanitizeOrderValue('docNo', fields.billOfLadingNo || fields.invoiceNo);
  if (docNo && !doc.docNo) docUpdate.docNo = docNo; // 不覆盖人工已录的单证编号

  const t = await Document.sequelize.transaction();
  try {
    await order.update(orderUpdate, { transaction: t });
    await doc.update({ ...docUpdate, aiAppliedAt: new Date() }, { transaction: t });
    await t.commit();
  } catch (e) {
    await t.rollback();
    return fail(res, `应用失败：${e.message}`, 1, 500);
  }
  require('../services/eventBus').emit('document.ai_applied', {
    documentId: doc.id,
    orderId: order.id,
    orderNo: order.orderNo,
    appliedKeys,
  });
  ok(
    res,
    {
      orderId: order.id,
      orderNo: order.orderNo,
      appliedKeys,
      appliedFields: Object.keys(orderUpdate).length,
    },
    '已应用到订单'
  );
});

const aiCrossCheck = asyncHandler(async (req, res) => {
  const { docIds } = req.body;
  if (!docIds || !Array.isArray(docIds) || docIds.length < 2)
    return fail(res, '请至少选择 2 份单据进行稽核');

  const where = await scopedWhere(req, { id: docIds });
  const docs = await Document.findAll({ where });
  if (docs.length !== docIds.length) return fail(res, '部分单据不存在或无权限访问');

  const docsContent = [];
  for (const doc of docs) {
    const filePath = resolveUploadPath(doc);
    if (!filePath || !fs.existsSync(filePath)) continue;

    try {
      let content = '';
      if (doc.mimeType === 'application/pdf' || filePath.endsWith('.pdf')) {
        const dataBuffer = fs.readFileSync(filePath);
        const pdfData = await pdf(dataBuffer);
        content = pdfData.text || '';
      } else if (
        filePath.endsWith('.txt') ||
        filePath.endsWith('.csv') ||
        (doc.mimeType && doc.mimeType.startsWith('text/'))
      ) {
        content = fs.readFileSync(filePath, 'utf8');
      } else if (doc.aiResult) {
        try {
          const parsed = JSON.parse(doc.aiResult);
          content = JSON.stringify(parsed.fields || parsed);
        } catch {
          content = String(doc.aiResult);
        }
      } else {
        continue;
      }
      if (content && content.trim()) {
        docsContent.push({
          title: doc.title || doc.originalName,
          content: content.substring(0, 10000),
        });
      }
    } catch (e) {
      console.error('Error reading doc', e);
    }
  }

  if (docsContent.length < 2)
    return fail(res, '无法提取足够的单据文本内容进行稽核，仅支持 PDF 或纯文本');

  const report = await aiService.crossCheckDocuments(docsContent);
  ok(res, report, '稽核完成');
});

// Track 1：AI 自动生成单证字段（辅助型：AI 出字段，前端预览，人工确认后落单/套打）
// POST /documents/:id/ai-generate
// 依据单证类型 + 关联订单数据 + 客户补料(SI) 合成提单/装箱单/发票等关键字段，不落库、不写订单。
const aiGenerate = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);

  const order = await Order.findByPk(doc.orderId);
  if (!order) return fail(res, '关联订单不存在', 1, 404);

  const siText = order.siData || '';
  try {
    const result = await aiService.generateDocument({
      docType: doc.docType,
      order: order.toJSON(),
      siText,
    });
    ok(
      res,
      { fields: result.fields, confidence: result.confidence, missingFields: result.missingFields },
      'AI 生成单证字段成功'
    );
  } catch (e) {
    const isConfig = e && (e.code === 'AI_NOT_ENABLED' || e.code === 'AI_NOT_CONFIGURED');
    return fail(res, e && e.message ? e.message : 'AI 单证字段生成失败', 1, isConfig ? 400 : 500);
  }
});

// ── Track 1：AI 字段落单 + 套打（一键落单/套打）──
// POST /documents/:id/ai-apply { fields, templateId?, blType?, orderId? }
// 落单：bl → BillOfLading（幂等：按 orderId+blType 命中则更新，否则新建）；其它类型 → 写回订单（白名单）。
// 套打：渲染 HTML 一并返回，前端可再用 bizId + docType 走 GET /print/:docType/:bizId 下载 PDF。
const AI_BL_FIELD_MAP = {
  shipper: 'shipperName',
  consignee: 'consigneeName',
  notifyParty: 'notifyParty',
  vessel: 'vessel',
  voyage: 'voyage',
  containerNo: 'containerNo',
  packageCount: 'packageCount',
  grossWeight: 'grossWeight',
  volume: 'volume',
  placeOfReceipt: 'placeOfReceipt',
  pol: 'portOfLoading',
  pod: 'portOfDischarge',
  placeOfDelivery: 'placeOfDelivery',
  freightCharges: 'freightClause',
  originalBLCount: 'originalCount',
};
const BL_NUMERIC_COLS = new Set(['packageCount', 'grossWeight', 'volume', 'originalCount']);
// 无独立列的补充字段，并入提单备注
const BL_EXTRA_NOTES = {
  marksNumbers: '唛头',
  cargoDesc: '品名',
  sealNo: '封号',
  netWeight: '净重',
  packageUnit: '包装单位',
};

function cleanValue(raw, numeric) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (str === '') return null;
  if (numeric) {
    const n = Number(str.replace(/[^\d.\-]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  return str;
}

async function genBlNo() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const seq = (await BillOfLading.count()) + 1;
  return `HBL${date}${String(seq).padStart(4, '0')}`;
}

const aiApply = asyncHandler(async (req, res) => {
  const doc = await scopedFindOne(req, Document, { id: req.params.id });
  if (!doc) return fail(res, '单证不存在', 1, 404);
  if (!doc.orderId) return fail(res, '单证未关联订单，无法落单', 1001, 400);
  const { fields = {}, templateId, blType: reqBlType, orderId: reqOrderId } = req.body || {};

  const { buildOrderScopeWhere } = require('../middleware/dataScope');
  const targetOrderId = Number(reqOrderId || doc.orderId);
  const orderWhere = await buildOrderScopeWhere(req, { id: targetOrderId });
  const order = await Order.findOne({ where: orderWhere });
  if (!order) return fail(res, '关联订单不存在或无权限', 1, 404);

  let bizId = null;
  let printDocType = doc.docType;
  let appliedMode = 'updated';
  let appliedKeys = [];

  if (doc.docType === 'bl') {
    const blUpdate = {};
    for (const [aiKey, col] of Object.entries(AI_BL_FIELD_MAP)) {
      if (!(aiKey in fields)) continue;
      const v = cleanValue(fields[aiKey], BL_NUMERIC_COLS.has(col));
      if (v === null) continue;
      blUpdate[col] = v;
      appliedKeys.push(aiKey);
    }
    const notes = Object.entries(BL_EXTRA_NOTES)
      .filter(([k]) => cleanValue(fields[k], false))
      .map(([k, label]) => `${label}: ${cleanValue(fields[k], false)}`);
    if (notes.length) blUpdate.remark = notes.join('；');

    const blNoInput = cleanValue(fields.billOfLadingNo || fields.blNo, false);
    if (Object.keys(blUpdate).length === 0 && !blNoInput)
      return fail(res, '未提供可落单的字段，请先 AI 生成并确认字段', 1002, 400);

    const blType = ['master', 'house'].includes(reqBlType) ? reqBlType : 'house';
    let bl = await BillOfLading.findOne({ where: { orderId: order.id, blType } });
    let blNo = blNoInput;
    if (bl && !blNo) blNo = bl.blNo;
    if (!blNo) blNo = doc.docNo || (await genBlNo());

    if (bl) {
      await bl.update({ ...blUpdate, blNo });
      appliedMode = 'updated';
    } else {
      bl = await BillOfLading.create({
        blNo,
        blType,
        orderId: order.id,
        groupId: order.groupId || null,
        ownerId: order.ownerId || req.user.id,
        ...blUpdate,
      });
      appliedMode = 'created';
    }
    bizId = bl.id;
    printDocType = 'bl';
  } else {
    const orderUpdate = {};
    for (const [aiKey, col] of Object.entries(AI_FIELD_MAP)) {
      if (!(aiKey in fields)) continue;
      const v = sanitizeOrderValue(col, fields[aiKey]);
      if (v === null) continue;
      orderUpdate[col] = v;
      appliedKeys.push(aiKey);
    }
    if (Object.keys(orderUpdate).length === 0)
      return fail(res, '未提供可写回订单的字段，请先 AI 生成并确认字段', 1002, 400);
    await order.update(orderUpdate);
    bizId = order.id;
  }

  // 回填单证编号（不覆盖人工已录）
  const docNo = cleanValue(fields.billOfLadingNo || fields.blNo || fields.invoiceNo, false);
  const docUpdate = {};
  if (docNo && !doc.docNo) docUpdate.docNo = docNo;
  if (appliedKeys.length) docUpdate.aiAppliedAt = new Date();
  if (Object.keys(docUpdate).length) await doc.update(docUpdate);

  // 套打渲染（失败不阻断落单）
  let printHtml = null;
  try {
    const printService = require('../services/printService');
    const rendered = await printService.render(templateId || null, printDocType, bizId, {}, req);
    printHtml = rendered.html;
  } catch (e) {
    /* 打印渲染失败不阻断落单 */
  }

  require('../services/eventBus').emit('document.ai_applied', {
    documentId: doc.id,
    orderId: order.id,
    orderNo: order.orderNo,
    docType: doc.docType,
    appliedMode,
    appliedKeys,
  });

  ok(
    res,
    {
      docType: doc.docType,
      printDocType,
      bizId,
      blId: doc.docType === 'bl' ? bizId : null,
      orderId: order.id,
      appliedMode,
      appliedKeys,
      printHtml,
    },
    '落单成功'
  );
});

module.exports = {
  ...base,
  upload,
  uploadFile,
  download,
  preview,
  generate,
  changeStatus,
  DOC_FLOW,
  searchContent,
  aiCrossCheck,
  recognize,
  applyAiFields,
  aiGenerate,
  aiApply,
};
