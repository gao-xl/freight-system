'use strict';

// 场站动态直连引入与连接器配置控制器
// 架构铁律：只经 services/dataAccess 取模型，禁止直接 require('../models')。
const { DepotConnector, DepotSyncLog, Order } = require('../services/dataAccess');
const { ok, fail, getPagination, asyncHandler } = require('../utils/response');
const { encryptSecret } = require('../utils/crypto');
const { scopedWhere } = require('../middleware/dataScope');
const {
  PARSER_PRESETS,
  parseDepotText,
  parseDepotFileBuffer,
} = require('../integrations/qingdao/depotFieldParser');
const { maskConnector, executeConnectorPull } = require('../integrations/qingdao/depotConnectors');
const {
  matchAndPreviewRecords,
  applySyncItems,
  pullAndPreview,
  handleInboundWebhook,
  applyPendingLog,
} = require('../services/depotSyncService');

function applySecretFields(target, body) {
  if (body.apiKey !== undefined) {
    target.apiKeyEnc = body.apiKey ? encryptSecret(String(body.apiKey).trim()) : null;
  }
  if (body.cookie !== undefined) {
    target.cookieEnc = body.cookie ? encryptSecret(String(body.cookie).trim()) : null;
  }
  if (body.webhookSecret !== undefined) {
    target.webhookSecretEnc = body.webhookSecret
      ? encryptSecret(String(body.webhookSecret).trim())
      : null;
  }
}

function pickConnectorFields(body = {}) {
  const out = {};
  const allowed = [
    'code',
    'name',
    'providerType',
    'facilityCode',
    'baseUrl',
    'endpointTemplate',
    'httpMethod',
    'authType',
    'authHeaderName',
    'fieldMapping',
    'parserPreset',
    'allowPrivateNetwork',
    'autoApplyWebhook',
    'autoAdvanceNodes',
    'enabled',
    'remark',
  ];
  for (const k of allowed) {
    if (body[k] !== undefined) out[k] = body[k];
  }
  if (out.code !== undefined) out.code = String(out.code).trim();
  if (out.name !== undefined) out.name = String(out.name).trim();
  applySecretFields(out, body);
  return out;
}

// ===== 连接器配置 CRUD（system:company） =====
const listConnectors = asyncHandler(async (req, res) => {
  const where = {};
  if (req.query.enabled === 'true' || req.query.enabled === '1') where.enabled = true;
  if (req.query.enabled === 'false' || req.query.enabled === '0') where.enabled = false;
  const rows = await DepotConnector.findAll({ where, order: [['id', 'ASC']] });
  ok(res, {
    list: rows.map(maskConnector),
    presets: PARSER_PRESETS,
  });
});

const createConnector = asyncHandler(async (req, res) => {
  const data = pickConnectorFields(req.body);
  if (process.env.NODE_ENV === 'production' && data.providerType === 'mock') {
    return fail(
      res,
      '生产环境禁止创建仿真模拟场站连接器（mock），请配置真实 HTTP API / Webhook 或会话连接器',
      1,
      400
    );
  }
  const exists = await DepotConnector.findOne({ where: { code: data.code } });
  if (exists) return fail(res, `连接器编码已存在：${data.code}`, 1, 409);
  const created = await DepotConnector.create(data);
  ok(res, maskConnector(created), '连接器创建成功');
});

const updateConnector = asyncHandler(async (req, res) => {
  const item = await DepotConnector.findByPk(req.params.id);
  if (!item) return fail(res, '连接器不存在', 1, 404);
  const data = pickConnectorFields(req.body);
  const nextType = data.providerType !== undefined ? data.providerType : item.providerType;
  const nextEnabled = data.enabled !== undefined ? data.enabled : item.enabled;
  if (process.env.NODE_ENV === 'production' && nextType === 'mock' && nextEnabled) {
    return fail(
      res,
      '生产环境禁止启用仿真模拟场站连接器（mock），请配置真实 HTTP API / Webhook 或会话连接器',
      1,
      400
    );
  }
  if (data.code && data.code !== item.code) {
    const dup = await DepotConnector.findOne({ where: { code: data.code } });
    if (dup) return fail(res, `连接器编码已存在：${data.code}`, 1, 409);
  }
  await item.update(data);
  ok(res, maskConnector(item), '连接器已更新');
});

const removeConnector = asyncHandler(async (req, res) => {
  const item = await DepotConnector.findByPk(req.params.id);
  if (!item) return fail(res, '连接器不存在', 1, 404);
  await item.destroy();
  ok(res, null, '连接器已删除');
});

const testConnector = asyncHandler(async (req, res) => {
  const item = await DepotConnector.findByPk(req.params.id);
  if (!item) return fail(res, '连接器不存在', 1, 404);
  const query = {
    blNo: req.body?.blNo || 'COSU630001TEST',
    bookingNo: req.body?.bookingNo || '',
    containerNo: req.body?.containerNo || '',
  };
  let result;
  try {
    result = await executeConnectorPull(item, query, { allowDisabled: true });
  } catch (e) {
    result = { ok: false, code: 'ERROR', message: e.message, records: [] };
  }
  await item.update({
    lastTestAt: new Date(),
    lastTestStatus: result.ok ? 'ok' : result.code || 'failed',
    lastTestMessage: String(result.message || '').slice(0, 255),
  });
  ok(res, {
    ok: result.ok,
    code: result.code,
    message: result.message,
    sampleCount: (result.records || []).length,
    sample: (result.records || []).slice(0, 3),
    connector: maskConnector(item),
  });
});

// ===== 场站动态解析 / 拉取 / 回写 =====
const previewText = asyncHandler(async (req, res) => {
  const preset = req.body.parserPreset || 'auto';
  const records = parseDepotText(req.body.rawText, preset);
  if (!records.length) {
    return fail(res, '未从文本中识别出有效的箱号、提单号或场站字段，请检查表头或格式', 1, 400);
  }
  const scopeWhere = await scopedWhere(req, {}, Order);
  const preview = await matchAndPreviewRecords(records, {
    orderId: req.body.orderId,
    scopeWhere,
  });
  ok(res, { sourceType: 'paste', parserPreset: preset, ...preview });
});

const previewFile = asyncHandler(async (req, res) => {
  if (!req.file) return fail(res, '请上传 Excel (.xlsx) 或 CSV (.csv) 文件', 1, 400);
  const preset = req.body?.parserPreset || 'auto';
  let parsed;
  try {
    parsed = await parseDepotFileBuffer(req.file.buffer, req.file.originalname, preset);
  } catch (e) {
    return fail(res, `文件解析失败：${e.message}`, 1, 400);
  }
  if (!parsed.records.length) {
    return fail(res, '文件中未识别到有效的箱号、提单号或订舱号记录', 1, 400);
  }
  const scopeWhere = await scopedWhere(req, {}, Order);
  const preview = await matchAndPreviewRecords(parsed.records, {
    orderId: req.body?.orderId ? Number(req.body.orderId) : undefined,
    scopeWhere,
  });
  ok(res, { sourceType: parsed.sourceType, parserPreset: preset, ...preview });
});

const pullFromConnector = asyncHandler(async (req, res) => {
  const scopeWhere = await scopedWhere(req, {}, Order);
  const result = await pullAndPreview(
    req.body.connectorCode,
    {
      blNo: req.body.blNo,
      bookingNo: req.body.bookingNo,
      containerNo: req.body.containerNo,
      autoApply: !!req.body.autoApply,
      autoAdvanceNodes: req.body.autoAdvanceNodes,
    },
    {
      orderId: req.body.orderId,
      scopeWhere,
      operatorId: req.user.id,
      operatorName: req.user.name || req.user.username,
    }
  );
  if (!result.ok) {
    const httpStatus =
      result.code === 'NOT_FOUND' ? 404 : result.code === 'AUTH_OR_CAPTCHA_REQUIRED' ? 401 : 400;
    return res
      .status(httpStatus)
      .json({ code: result.code || 1, message: result.message, data: result });
  }
  ok(res, result, result.message);
});

const applyPreview = asyncHandler(async (req, res) => {
  const scopeWhere = await scopedWhere(req, {}, Order);
  const result = await applySyncItems(req.body.items, {
    sourceType: req.body.sourceType || 'paste',
    connectorCode: req.body.connectorCode || null,
    parserPreset: req.body.parserPreset || 'auto',
    queryRef: req.body.queryRef || null,
    autoAdvanceNodes: !!req.body.autoAdvanceNodes,
    allowNonStandardContainer: !!req.body.allowNonStandardContainer,
    operatorId: req.user.id,
    operatorName: req.user.name || req.user.username,
    scopeWhere,
  });
  ok(res, result, result.summary);
});

const applyPendingWebhookLog = asyncHandler(async (req, res) => {
  const scopeWhere = await scopedWhere(req, {}, Order);
  const result = await applyPendingLog(Number(req.params.id), {
    scopeWhere,
    autoAdvanceNodes: !!req.body?.autoAdvanceNodes,
    operatorId: req.user.id,
    operatorName: req.user.name || req.user.username,
  });
  if (!result.ok) return fail(res, result.message, 1, result.status || 400);
  ok(res, result, result.summary);
});

const listLogs = asyncHandler(async (req, res) => {
  const { page, pageSize, offset, limit } = getPagination(req.query);
  const where = {};
  if (req.query.status) where.status = req.query.status;
  if (req.query.sourceType) where.sourceType = req.query.sourceType;
  if (req.query.orderId) where.orderId = Number(req.query.orderId);
  const { rows, count } = await DepotSyncLog.findAndCountAll({
    where,
    order: [['id', 'DESC']],
    offset,
    limit,
  });
  ok(res, { list: rows, total: count, page, pageSize });
});

// 公开入站 Webhook（强 HMAC-SHA256 / Bearer 验签）
const inboundWebhook = asyncHandler(async (req, res) => {
  const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
  const result = await handleInboundWebhook(req.params.code, req.headers, rawBody, req.body);
  if (!result.ok) {
    return fail(res, result.message, 1, result.status || 400);
  }
  ok(res, result, result.summary);
});

module.exports = {
  listConnectors,
  createConnector,
  updateConnector,
  removeConnector,
  testConnector,
  previewText,
  previewFile,
  pullFromConnector,
  applyPreview,
  applyPendingWebhookLog,
  listLogs,
  inboundWebhook,
};
