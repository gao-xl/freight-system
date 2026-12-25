'use strict';

// AI 业务端控制器：运行时开关查询、就地提取、全局投递箱、待确认队列、交叉审单、财务对账、双语催单、Webhook
const crypto = require('crypto');
const { Op } = require('sequelize');
const { AiModuleConfig, AiTask, Order, Customer } = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { scopedWhere } = require('../../middleware/dataScope');
const { decryptSecret } = require('../../utils/crypto');
const { AI_MODULES } = require('./aiConstants');
const {
  runExtractionPipeline,
  runCrossCheck,
  runApReconcile,
  generateOpsComm,
} = require('./aiOrchestrator');
const { confirmAiTask } = require('./aiConfirmService');
const { isModuleEnabled } = require('../../services/uiConfigService');
const { shouldMaskProfit } = require('../../services/profitMaskService');

const PROFIT_SENSITIVE_AI_MODULES = new Set(['finance_receipt_extract', 'finance_ap_reconcile']);

function isSensitiveAiTask(task) {
  if (!task) return false;
  if (PROFIT_SENSITIVE_AI_MODULES.has(task.moduleCode)) return true;
  if (task.moduleCode === 'inbox_router') {
    const draft = task.mergedDraft || task.primaryOutput || {};
    const target = draft.targetModule || draft.routedModule || draft.moduleCode || '';
    if (PROFIT_SENSITIVE_AI_MODULES.has(target)) return true;
  }
  return false;
}

// 所有登录用户可读：返回各模块是否开启（供前端按开关动态显隐按钮）
const runtimeConfig = asyncHandler(async (req, res) => {
  const masked = await shouldMaskProfit(req);
  const rows = await AiModuleConfig.findAll({
    attributes: ['moduleCode', 'enabled', 'dualVerifyEnabled'],
    raw: true,
  });
  const map = {};
  for (const m of AI_MODULES) {
    map[m.code] = { enabled: false, dualVerifyEnabled: false };
  }
  for (const r of rows) {
    if (map[r.moduleCode]) {
      map[r.moduleCode] = {
        enabled:
          masked && PROFIT_SENSITIVE_AI_MODULES.has(r.moduleCode) ? false : Boolean(r.enabled),
        dualVerifyEnabled: Boolean(r.dualVerifyEnabled),
      };
    }
  }
  const scopeWhere = await buildTaskScopeWhere(req);
  const countWhere = { ...scopeWhere, status: 'awaiting_confirm' };
  if (masked) {
    countWhere.moduleCode = { [Op.notIn]: [...PROFIT_SENSITIVE_AI_MODULES] };
  }
  const pendingCount = await AiTask.count({ where: countWhere }).catch(() => 0);

  ok(res, { modules: map, pendingCount });
});

async function buildTaskScopeWhere(req) {
  const base = await scopedWhere(req);
  const masked = await shouldMaskProfit(req);
  const maskCond = masked ? { moduleCode: { [Op.notIn]: [...PROFIT_SENSITIVE_AI_MODULES] } } : null;
  if (!base || !Object.keys(base).length) {
    return maskCond || {};
  }
  // 允许看到本人/本组任务 + 未认领的公共 Webhook 任务（ownerId=null & groupId=null）
  const orClause = { [Op.or]: [base, { ownerId: null, groupId: null }] };
  return maskCond ? { [Op.and]: [orClause, maskCond] } : orClause;
}

// POST /api/ai/extract  单页就地识别提取
const extract = asyncHandler(async (req, res) => {
  const moduleCode = String(req.body?.moduleCode || '').trim();
  const text = String(req.body?.text || '').trim();
  const orderId = req.body?.orderId ? Number(req.body.orderId) : null;
  const forceRefresh = req.body?.forceRefresh === 'true' || req.body?.forceRefresh === true;
  if (!moduleCode) return fail(res, '缺少 moduleCode 参数', 1, 400);
  if (PROFIT_SENSITIVE_AI_MODULES.has(moduleCode) && (await shouldMaskProfit(req))) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止执行财务水单/对账 AI 任务', 1, 403);
  }
  if (!req.file && !text) return fail(res, '请上传单据文件或粘贴文本内容', 1, 400);

  const scopeWhere = await scopedWhere(req);
  if (orderId) {
    const visibleOrder = await Order.findOne({
      where: { id: orderId, ...scopeWhere },
      attributes: ['id'],
    });
    if (!visibleOrder) return fail(res, '指定订单不存在或无权访问', 1, 403);
  }
  const data = await runExtractionPipeline({
    moduleCode,
    file: req.file || null,
    text,
    orderId,
    source: 'web_inline',
    forceRefresh,
    user: req.user,
    scopeWhere,
  });
  ok(res, data);
});

// POST /api/ai/inbox/upload  顶栏全局智能投递箱（支持批量混投）
const inboxUpload = asyncHandler(async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : req.file ? [req.file] : [];
  const text = String(req.body?.text || '').trim();
  if (!files.length && !text) return fail(res, '请拖入至少一个文件或粘贴业务文本', 1, 400);

  const scopeWhere = await scopedWhere(req);
  const results = [];
  if (files.length) {
    for (const file of files) {
      const r = await runExtractionPipeline({
        moduleCode: 'inbox_router',
        file,
        text: files.length === 1 ? text : '',
        source: 'web_inbox',
        user: req.user,
        scopeWhere,
      });
      results.push(r);
    }
  } else {
    const r = await runExtractionPipeline({
      moduleCode: 'inbox_router',
      text,
      source: 'web_inbox',
      user: req.user,
      scopeWhere,
    });
    results.push(r);
  }
  ok(res, { count: results.length, items: results });
});

// GET /api/ai/tasks  待确认草稿队列列表
const listTasks = asyncHandler(async (req, res) => {
  const masked = await shouldMaskProfit(req);
  if (
    masked &&
    req.query.moduleCode &&
    PROFIT_SENSITIVE_AI_MODULES.has(String(req.query.moduleCode))
  ) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止访问财务水单/对账 AI 任务', 1, 403);
  }
  const scope = await buildTaskScopeWhere(req);
  const where = { ...scope };
  if (req.query.status) where.status = req.query.status;
  if (req.query.moduleCode) where.moduleCode = req.query.moduleCode;
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));

  const { rows, count } = await AiTask.findAndCountAll({
    where,
    include: [
      { model: Order, as: 'matchedOrder', attributes: ['id', 'orderNo', 'mblNo'], required: false },
      { model: Customer, as: 'matchedCustomer', attributes: ['id', 'name'], required: false },
    ],
    order: [['createdAt', 'DESC']],
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const list = masked
    ? rows.map((r) => {
        if (!isSensitiveAiTask(r)) return r;
        const j = typeof r.toJSON === 'function' ? r.toJSON() : { ...r };
        j.primaryOutput = null;
        j.secondaryOutput = null;
        j.mergedDraft = null;
        j.humanFinalOutput = null;
        j.inputTextPreview = null;
        j.redacted = true;
        return j;
      })
    : rows;
  ok(res, { list, total: count, page, pageSize });
});

const getTask = asyncHandler(async (req, res) => {
  const scope = await buildTaskScopeWhere(req);
  const task = await AiTask.findOne({
    where: { id: req.params.id, ...scope },
    include: [
      { model: Order, as: 'matchedOrder', attributes: ['id', 'orderNo', 'mblNo'], required: false },
      { model: Customer, as: 'matchedCustomer', attributes: ['id', 'name'], required: false },
    ],
  });
  if (!task) return fail(res, 'AI 任务不存在或无权限访问', 1, 404);
  if ((await shouldMaskProfit(req)) && isSensitiveAiTask(task)) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止访问财务水单/对账 AI 任务', 1, 403);
  }
  ok(res, task);
});

// POST /api/ai/tasks/:id/confirm  人工确认入库 + 原件归档 + 沉淀别名
const confirmTask = asyncHandler(async (req, res) => {
  const scope = await buildTaskScopeWhere(req);
  const orderScope = await scopedWhere(req);
  const visible = await AiTask.findOne({
    where: { id: req.params.id, ...scope },
    attributes: ['id', 'moduleCode', 'mergedDraft', 'primaryOutput'],
  });
  if (!visible) return fail(res, 'AI 任务不存在或无权限操作', 1, 404);
  if ((await shouldMaskProfit(req)) && isSensitiveAiTask(visible)) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止确认财务水单/对账 AI 任务', 1, 403);
  }

  const b = req.body || {};
  const result = await confirmAiTask({
    taskId: Number(req.params.id),
    finalDraft: b.finalDraft || {},
    targetOrderId: b.targetOrderId ? Number(b.targetOrderId) : null,
    aliasesToSave: Array.isArray(b.aliasesToSave) ? b.aliasesToSave : [],
    scopeWhere: orderScope,
    user: req.user,
    reqMeta: { path: req.originalUrl, ip: req.ip, userAgent: req.headers['user-agent'] },
  });
  ok(res, result);
});

const rejectTask = asyncHandler(async (req, res) => {
  const scope = await buildTaskScopeWhere(req);
  const task = await AiTask.findOne({ where: { id: req.params.id, ...scope } });
  if (!task) return fail(res, 'AI 任务不存在或无权限操作', 1, 404);
  if ((await shouldMaskProfit(req)) && isSensitiveAiTask(task)) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止驳回财务水单/对账 AI 任务', 1, 403);
  }
  if (task.status === 'confirmed') return fail(res, '已确认入库的任务不可驳回', 1, 409);
  await task.update({
    status: 'rejected',
    errorMsg: String(req.body?.reason || '人工驳回').slice(0, 255),
  });
  ok(res, { id: task.id, status: 'rejected' });
});

// POST /api/ai/cross-check  多单证交叉审单
const crossCheck = asyncHandler(async (req, res) => {
  const orderId = Number(req.body?.orderId);
  const text = String(req.body?.text || '').trim();
  if (!orderId) return fail(res, '缺少 orderId', 1, 400);
  if (!req.file && !text) return fail(res, '请上传待审单证或粘贴文本', 1, 400);
  const scopeWhere = await scopedWhere(req);
  const data = await runCrossCheck({
    orderId,
    file: req.file || null,
    text,
    user: req.user,
    scopeWhere,
  });
  ok(res, data);
});

// POST /api/ai/finance/reconcile-ap  供应商跨单月结对账
const reconcileAp = asyncHandler(async (req, res) => {
  if (await shouldMaskProfit(req)) {
    return fail(res, '当前岗位已启用毛利与应收脱敏，禁止执行财务对账 AI 任务', 1, 403);
  }
  const text = String(req.body?.text || '').trim();
  const supplierId = req.body?.supplierId ? Number(req.body.supplierId) : null;
  if (!req.file && !text) return fail(res, '请上传供应商账单（Excel/PDF/截图）或粘贴文本', 1, 400);
  const scopeWhere = await scopedWhere(req);
  const data = await runApReconcile({
    file: req.file || null,
    text,
    supplierId,
    user: req.user,
    scopeWhere,
  });
  ok(res, data);
});

// POST /api/ai/ops-comm  工作台预警双语催单通知（0 Token 本地模板 + 可选 AI 润色）
const opsComm = asyncHandler(async (req, res) => {
  const { kind = 'si_cutoff', ctx = {}, polish = false } = req.body || {};
  const data = await generateOpsComm({ kind, ctx, polish: Boolean(polish), user: req.user });
  ok(res, data);
});

// POST /api/ai/webhooks/inbound  外部无人值守收单 Webhook（独立开关 + 独立密钥防时序对比）
const inboundWebhook = asyncHandler(async (req, res) => {
  if (!(await isModuleEnabled('ai_copilot'))) {
    return res.status(202).json({ code: 0, data: { accepted: false, skipped: 'module_disabled' } });
  }
  const cfg = await AiModuleConfig.findOne({ where: { moduleCode: 'inbound_webhook' }, raw: true });
  if (!cfg || !cfg.enabled) {
    return fail(res, '外部收单 Webhook 未启用', 1, 403);
  }
  const storedSecret = decryptSecret(cfg.configJson?.webhookSecret) || '';
  if (!storedSecret) {
    return fail(res, 'Webhook 尚未生成密钥', 1, 403);
  }
  const provided =
    String(req.headers['x-ai-webhook-secret'] || '').trim() ||
    String(req.headers.authorization || '')
      .replace(/^Bearer\s+/i, '')
      .trim();

  const a = Buffer.from(provided);
  const b = Buffer.from(storedSecret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return fail(res, 'Webhook 鉴权密钥无效', 1, 401);
  }

  const text = String(req.body?.text || req.body?.content || '').trim();
  if (!req.file && !text) return fail(res, 'Webhook 推送内容为空', 1, 400);

  const data = await runExtractionPipeline({
    moduleCode: 'inbox_router',
    file: req.file || null,
    text,
    source: 'webhook',
    user: null,
    scopeWhere: {},
  });
  ok(res, {
    accepted: true,
    taskId: data.task.id,
    taskNo: data.task.taskNo,
    matchedOrderId: data.task.matchedOrderId,
  });
});

module.exports = {
  runtimeConfig,
  extract,
  inboxUpload,
  listTasks,
  getTask,
  confirmTask,
  rejectTask,
  crossCheck,
  reconcileAp,
  opsComm,
  inboundWebhook,
};
