'use strict';

// AI 4 层漏斗总编排器（连接缓存/本地引擎/多端点网关/双模型并行盲审/业务匹配/待确认队列）
const fs = require('fs');
const path = require('path');
const { AiModuleConfig, AiTask } = require('../../services/dataAccess');
const { AI_MODULE_MAP } = require('./aiConstants');
const {
  getGlobalPolicy,
  assertWithinBudget,
  resolveEndpoint,
  invokeOpenAiChat,
  parseJsonResponse,
} = require('./aiGateway');
const {
  computeSha256,
  buildCacheKey,
  getCachedResult,
  saveCachedResult,
  extractPdfTextLightweight,
  extractLocalAnchors,
  tryLocalRuleExtraction,
  parseExcelWithAliasHeaders,
  encodeImageDataUrl,
} = require('./aiPreprocessor');
const { compareDualOutputs } = require('./consensusComparator');
const {
  loadHeaderAliasesMap,
  matchCustomer,
  matchSupplier,
  matchPort,
  matchOrderByRefs,
} = require('./aiAliasService');
const {
  crossCheckOrderDocuments,
  recommendReceiptAllocations,
  reconcileApStatement,
  renderLocalCommTemplate,
} = require('./localEngines');
const { buildModuleSystemPrompt, buildExcelHeaderMappingPrompt } = require('./aiSchemas');

function genTaskNo() {
  const ts = new Date()
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(0, 14);
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `AIT${ts}${rand}`;
}

async function assertModuleEnabled(moduleCode) {
  if (!AI_MODULE_MAP[moduleCode]) {
    const err = new Error(`未知 AI 模块：${moduleCode}`);
    err.status = 400;
    throw err;
  }
  const cfg = await AiModuleConfig.findOne({ where: { moduleCode }, raw: true });
  if (!cfg || !cfg.enabled) {
    const err = new Error(
      `AI 模块「${AI_MODULE_MAP[moduleCode].name}」当前未开启，请联系管理员在系统设置中启用`
    );
    err.code = 'AI_MODULE_DISABLED';
    err.status = 403;
    throw err;
  }
  return cfg;
}

// 构建送往标准 OpenAI /v1/chat/completions 的图文双轨 userContent
async function prepareModelInput({ file, text, policy }) {
  let combinedText = String(text || '').trim();
  const images = [];
  let meta = { inputKind: 'text', strippedBoilerplatePages: 0, excelParsed: null };

  if (file && file.path && fs.existsSync(file.path)) {
    const ext = path.extname(file.originalname || file.path).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
      images.push(encodeImageDataUrl(file.path, file.mimetype));
      meta.inputKind = 'image';
    } else if (ext === '.pdf') {
      const buf = fs.readFileSync(file.path);
      const pdfInfo = extractPdfTextLightweight(buf, policy.maxPdfPages || 10);
      meta = { ...meta, inputKind: 'pdf', ...pdfInfo };
      combinedText = [combinedText, pdfInfo.text].filter(Boolean).join('\n\n');
    } else if (['.xlsx', '.xls', '.csv'].includes(ext)) {
      const headerAliases = await loadHeaderAliasesMap();
      const excelInfo = await parseExcelWithAliasHeaders(file.path, headerAliases);
      meta = { ...meta, inputKind: 'excel', excelParsed: excelInfo };
      combinedText = [combinedText, JSON.stringify(excelInfo.rows.slice(0, 80))]
        .filter(Boolean)
        .join('\n');
    } else {
      const rawTxt = fs.readFileSync(file.path, 'utf8').slice(0, 30000);
      combinedText = [combinedText, rawTxt].filter(Boolean).join('\n\n');
    }
  }

  const needsVision = images.length > 0;
  let userContent;
  if (needsVision) {
    userContent = [
      { type: 'text', text: combinedText || '请识别图像中的单据全部关键字段并输出严格 JSON。' },
      ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
    ];
  } else {
    userContent = combinedText.slice(0, 24000);
  }
  return { userContent, combinedText, needsVision, meta };
}

// 调单模型或双模型并行盲审
async function executeModelOrDual({
  moduleCode,
  moduleCfg,
  system,
  userContent,
  needsVision,
  taskId,
  userId,
}) {
  await assertWithinBudget(moduleCode, moduleCfg);
  const primaryEp = await resolveEndpoint({ moduleCfg, role: 'primary', needsVision });

  if (!moduleCfg.dualVerifyEnabled) {
    const res = await invokeOpenAiChat({
      provider: primaryEp.provider,
      model: primaryEp.model,
      system,
      userContent,
      moduleCode,
      role: 'primary',
      taskId,
      userId,
    });
    const parsed = parseJsonResponse(res.content);
    return {
      resolutionMode: 'single_ai',
      primaryOutput: parsed,
      secondaryOutput: null,
      mergedDraft: parsed,
      conflicts: [],
      modelsUsed: [res.model],
      usage: res.usage,
    };
  }

  const secondaryEp = await resolveEndpoint({ moduleCfg, role: 'secondary', needsVision });
  const [resA, resB] = await Promise.allSettled([
    invokeOpenAiChat({
      provider: primaryEp.provider,
      model: primaryEp.model,
      system,
      userContent,
      moduleCode,
      role: 'primary',
      taskId,
      userId,
    }),
    invokeOpenAiChat({
      provider: secondaryEp.provider,
      model: secondaryEp.model,
      system,
      userContent,
      moduleCode,
      role: 'secondary',
      taskId,
      userId,
    }),
  ]);

  if (resA.status === 'rejected' && resB.status === 'rejected') {
    throw resA.reason || resB.reason;
  }
  if (resA.status === 'fulfilled' && resB.status === 'rejected') {
    const parsedA = parseJsonResponse(resA.value.content);
    return {
      resolutionMode: 'dual_degraded',
      primaryOutput: parsedA,
      secondaryOutput: null,
      mergedDraft: parsedA,
      conflicts: [],
      degradedReason: resB.reason?.message || '复核模型超时降级',
      modelsUsed: [resA.value.model],
      usage: resA.value.usage,
    };
  }
  if (resA.status === 'rejected' && resB.status === 'fulfilled') {
    const parsedB = parseJsonResponse(resB.value.content);
    return {
      resolutionMode: 'dual_degraded',
      primaryOutput: parsedB,
      secondaryOutput: null,
      mergedDraft: parsedB,
      conflicts: [],
      degradedReason: resA.reason?.message || '主模型超时降级为复核模型',
      modelsUsed: [resB.value.model],
      usage: resB.value.usage,
    };
  }

  const parsedA = parseJsonResponse(resA.value.content);
  const parsedB = parseJsonResponse(resB.value.content);
  const diff = compareDualOutputs(parsedA, parsedB);
  return {
    resolutionMode: 'dual_ai',
    primaryOutput: parsedA,
    secondaryOutput: parsedB,
    mergedDraft: diff.mergedDraft,
    conflicts: diff.conflicts,
    consensusFields: diff.consensusFields,
    modelsUsed: [resA.value.model, resB.value.model],
    usage: {
      promptTokens: (resA.value.usage?.promptTokens || 0) + (resB.value.usage?.promptTokens || 0),
      completionTokens:
        (resA.value.usage?.completionTokens || 0) + (resB.value.usage?.completionTokens || 0),
      totalTokens: (resA.value.usage?.totalTokens || 0) + (resB.value.usage?.totalTokens || 0),
    },
  };
}

// 为草稿补充本地数据库关联（客户/供应商/港口/订单/水单推荐核销）
async function enrichDraftWithBusinessContext({ moduleCode, draft, orderId, scopeWhere }) {
  const enriched = { ...(draft || {}) };
  let matchedOrderId = orderId ? Number(orderId) : null;
  let matchedCustomerId = null;

  const custName = enriched.customerName || enriched.payerName;
  if (custName) {
    const cHit = await matchCustomer(custName, scopeWhere);
    if (cHit) {
      enriched.customerId = cHit.customer.id;
      enriched._matchedCustomerName = cHit.customer.name;
      enriched._customerMatchSource = cHit.matchSource;
      matchedCustomerId = cHit.customer.id;
    }
  }
  if (enriched.supplierName) {
    const sHit = await matchSupplier(enriched.supplierName, scopeWhere);
    if (sHit) {
      enriched.supplierId = sHit.supplier.id;
      enriched._matchedSupplierName = sHit.supplier.name;
    }
  }
  if (enriched.pol) {
    const p = await matchPort(enriched.pol);
    if (p) enriched._matchedPolCode = p.code;
  }
  if (enriched.pod) {
    const p = await matchPort(enriched.pod);
    if (p) enriched._matchedPodCode = p.code;
  }
  if (!matchedOrderId) {
    const oHit = await matchOrderByRefs(
      {
        orderNo: enriched.orderNo,
        blNo: enriched.blNo,
        bookingNo: enriched.bookingNo,
        containerNos:
          enriched.containerNos || (enriched.containers || []).map((c) => c.containerNo),
      },
      scopeWhere
    );
    if (oHit) {
      matchedOrderId = oHit.order.id;
      enriched.orderId = oHit.order.id;
      enriched._matchedOrderNo = oHit.order.orderNo;
      enriched._orderMatchedBy = oHit.matchedBy;
    }
  }
  if (moduleCode === 'finance_receipt_extract' && matchedCustomerId && enriched.totalAmount > 0) {
    enriched._recommendedAllocations = await recommendReceiptAllocations({
      customerId: matchedCustomerId,
      currency: enriched.currency || 'USD',
      totalAmount: enriched.totalAmount,
      matchedRefNos: enriched.matchedRefNos || [],
      scopeWhere,
    });
  }
  return { enriched, matchedOrderId, matchedCustomerId };
}

// 统一 4 层漏斗单据提取入口（支持就地内嵌、顶栏投递箱、Webhook）
async function runExtractionPipeline({
  moduleCode,
  file = null,
  text = '',
  orderId = null,
  source = 'web_inline',
  forceRefresh = false,
  user = null,
  scopeWhere = {},
}) {
  const moduleCfg = await assertModuleEnabled(moduleCode);
  const policy = await getGlobalPolicy();
  const rawBuffer =
    file && file.path && fs.existsSync(file.path)
      ? fs.readFileSync(file.path)
      : Buffer.from(String(text || ''), 'utf8');
  const fileSha256 = computeSha256(rawBuffer);
  const cacheKey = buildCacheKey({
    sha256: fileSha256,
    moduleCode,
    dualVerifyEnabled: Boolean(moduleCfg.dualVerifyEnabled),
  });

  const task = await AiTask.create({
    taskNo: genTaskNo(),
    moduleCode,
    source,
    status: 'processing',
    originalFileName: file?.originalname || null,
    storedFilePath: file?.path || null,
    fileSha256,
    mimeType: file?.mimetype || (text ? 'text/plain' : null),
    inputTextPreview: String(text || '').slice(0, 600) || null,
    matchedOrderId: orderId ? Number(orderId) : null,
    ownerId: user?.id || null,
    groupId: user?.groupId || null,
  });

  try {
    // 第 1 层：SHA-256 缓存命中（0 Token）
    if (!forceRefresh) {
      const cached = await getCachedResult(cacheKey);
      if (cached) {
        const { enriched, matchedOrderId, matchedCustomerId } =
          await enrichDraftWithBusinessContext({
            moduleCode,
            draft: cached.mergedDraft,
            orderId,
            scopeWhere,
          });
        await task.update({
          status: 'awaiting_confirm',
          resolutionMode: 'cache_hit',
          primaryOutput: cached.primaryOutput || cached.mergedDraft,
          secondaryOutput: cached.secondaryOutput || null,
          mergedDraft: enriched,
          conflicts: cached.conflicts || [],
          matchedOrderId,
          matchedCustomerId,
        });
        return { task: task.toJSON(), savedTokens: true, layer: 'L1_cache' };
      }
    }

    const { userContent, combinedText, needsVision, meta } = await prepareModelInput({
      file,
      text,
      policy,
    });

    // 第 2 层：本地 0 Token 规则 / Excel 字典直解（未开启强制双模型复核时直接命中）
    if (!moduleCfg.dualVerifyEnabled && !needsVision) {
      if (
        meta.excelParsed &&
        meta.excelParsed.fullyMappedLocally &&
        moduleCode === 'finance_ap_reconcile'
      ) {
        const draft = { supplierName: null, items: meta.excelParsed.rows };
        const { enriched, matchedOrderId, matchedCustomerId } =
          await enrichDraftWithBusinessContext({
            moduleCode,
            draft,
            orderId,
            scopeWhere,
          });
        await saveCachedResult(
          cacheKey,
          moduleCode,
          { mergedDraft: draft, conflicts: [] },
          policy.cacheTtlDays
        );
        await task.update({
          status: 'awaiting_confirm',
          resolutionMode: 'local_rule',
          primaryOutput: draft,
          mergedDraft: enriched,
          conflicts: [],
          matchedOrderId,
          matchedCustomerId,
        });
        return { task: task.toJSON(), savedTokens: true, layer: 'L2_excel_local' };
      }

      const localHit = tryLocalRuleExtraction(moduleCode, combinedText);
      if (localHit.matched) {
        const { enriched, matchedOrderId, matchedCustomerId } =
          await enrichDraftWithBusinessContext({
            moduleCode,
            draft: localHit.draft,
            orderId,
            scopeWhere,
          });
        await saveCachedResult(
          cacheKey,
          moduleCode,
          { mergedDraft: localHit.draft, conflicts: [] },
          policy.cacheTtlDays
        );
        await task.update({
          status: 'awaiting_confirm',
          resolutionMode: 'local_rule',
          primaryOutput: localHit.draft,
          mergedDraft: enriched,
          conflicts: [],
          matchedOrderId,
          matchedCustomerId,
        });
        return { task: task.toJSON(), savedTokens: true, layer: 'L2_regex_local' };
      }
    }

    // 第 2.5 层：Excel 含未知表头时，仅发前 3 行样本问便宜文本模型拿列映射，再本地跑完几百行
    if (
      meta.excelParsed &&
      !meta.excelParsed.fullyMappedLocally &&
      meta.excelParsed.headers.length > 0 &&
      moduleCode === 'finance_ap_reconcile'
    ) {
      const prompt = buildExcelHeaderMappingPrompt(
        meta.excelParsed.headers,
        meta.excelParsed.sampleRows
      );
      const ep = await resolveEndpoint({ moduleCfg, role: 'primary', needsVision: false });
      const sampleRes = await invokeOpenAiChat({
        provider: ep.provider,
        model: ep.model,
        system: prompt.system,
        userContent: prompt.user,
        moduleCode,
        role: 'header_sample',
        taskId: task.id,
        userId: user?.id || null,
      });
      const parsedMap = parseJsonResponse(sampleRes.content);
      const aiMapping = parsedMap.mapping || {};
      const finalColMap = { ...meta.excelParsed.mappedColumns, ...aiMapping };
      const items = meta.excelParsed.rawDataRows.map((cells, idx) => {
        const obj = { _rowIndex: idx + 2 };
        for (const [colIdx, field] of Object.entries(finalColMap)) {
          obj[field] = cells[Number(colIdx)] ?? '';
        }
        if (obj.amount !== undefined && obj.amount !== '') {
          const n = Number(String(obj.amount).replace(/[,￥$¥\s]/g, ''));
          if (Number.isFinite(n)) obj.amount = n;
        }
        return obj;
      });
      const draft = { supplierName: null, items, _suggestedHeaderMapping: aiMapping };
      await task.update({
        status: 'awaiting_confirm',
        resolutionMode: 'single_ai',
        primaryOutput: draft,
        mergedDraft: draft,
        conflicts: [],
      });
      return {
        task: task.toJSON(),
        savedTokens: true,
        layer: 'L2_excel_sample_ai',
        usage: sampleRes.usage,
      };
    }

    // 第 3 层：标准 OpenAI 单模型或双模型并行盲审
    const system = buildModuleSystemPrompt(moduleCode, moduleCfg.customPrompt);
    const aiRes = await executeModelOrDual({
      moduleCode,
      moduleCfg,
      system,
      userContent,
      needsVision,
      taskId: task.id,
      userId: user?.id || null,
    });

    await saveCachedResult(
      cacheKey,
      moduleCode,
      {
        primaryOutput: aiRes.primaryOutput,
        secondaryOutput: aiRes.secondaryOutput,
        mergedDraft: aiRes.mergedDraft,
        conflicts: aiRes.conflicts,
      },
      policy.cacheTtlDays
    );

    const { enriched, matchedOrderId, matchedCustomerId } = await enrichDraftWithBusinessContext({
      moduleCode,
      draft: aiRes.mergedDraft,
      orderId,
      scopeWhere,
    });

    // 若来源为 Webhook 且匹配到订单，自动按订单归属负责人/小组
    const ownershipPatch = {};
    if (source === 'webhook' && matchedOrderId) {
      const { Order } = require('../../services/dataAccess');
      const ord = await Order.findByPk(matchedOrderId, {
        attributes: ['ownerId', 'groupId'],
        raw: true,
      });
      if (ord) {
        ownershipPatch.ownerId = ord.ownerId;
        ownershipPatch.groupId = ord.groupId;
      }
    }

    await task.update({
      status: 'awaiting_confirm',
      resolutionMode: aiRes.resolutionMode,
      primaryOutput: aiRes.primaryOutput,
      secondaryOutput: aiRes.secondaryOutput,
      mergedDraft: enriched,
      conflicts: aiRes.conflicts,
      matchedOrderId,
      matchedCustomerId,
      ...ownershipPatch,
    });

    return {
      task: task.toJSON(),
      layer: 'L3_ai',
      modelsUsed: aiRes.modelsUsed,
      usage: aiRes.usage,
      degradedReason: aiRes.degradedReason || null,
      strippedBoilerplatePages: meta.strippedBoilerplatePages || 0,
      anchors: extractLocalAnchors(combinedText),
    };
  } catch (err) {
    await task.update({ status: 'failed', errorMsg: err.message }).catch(() => {});
    throw err;
  }
}

// 多单证交叉审单入口
async function runCrossCheck({ orderId, file, text, user, scopeWhere }) {
  const res = await runExtractionPipeline({
    moduleCode: 'doc_cross_check',
    file,
    text,
    orderId,
    source: 'web_inline',
    user,
    scopeWhere,
  });
  const report = await crossCheckOrderDocuments({
    orderId: Number(orderId),
    extractedDoc: res.task.mergedDraft || {},
    scopeWhere,
  });
  return { ...res, report };
}

// 供应商跨单应付对账入口
async function runApReconcile({ file, text, supplierId, user, scopeWhere }) {
  const res = await runExtractionPipeline({
    moduleCode: 'finance_ap_reconcile',
    file,
    text,
    source: 'web_inline',
    user,
    scopeWhere,
  });
  const draft = res.task.mergedDraft || {};
  const reconcile = await reconcileApStatement({
    items: Array.isArray(draft.items) ? draft.items : [],
    supplierId: supplierId ? Number(supplierId) : draft.supplierId || null,
    scopeWhere,
  });
  return { ...res, reconcile };
}

// 工作台预警双语催单通知（默认 0 Token 本地模板，polish=true 时调 AI 润色）
async function generateOpsComm({ kind, ctx = {}, polish = false, user }) {
  const local = renderLocalCommTemplate({ kind, ctx });
  if (!polish) return local;
  const moduleCfg = await assertModuleEnabled('ops_alert_comm');
  await assertWithinBudget('ops_alert_comm', moduleCfg);
  const ep = await resolveEndpoint({ moduleCfg, role: 'primary', needsVision: false });
  const system = buildModuleSystemPrompt('ops_alert_comm', moduleCfg.customPrompt);
  const res = await invokeOpenAiChat({
    provider: ep.provider,
    model: ep.model,
    system,
    userContent: JSON.stringify({ kind, context: ctx, draftTemplate: local }),
    temperature: 0.4,
    moduleCode: 'ops_alert_comm',
    role: 'primary',
    userId: user?.id || null,
  });
  const parsed = parseJsonResponse(res.content);
  return { mode: 'ai_polished', model: res.model, usage: res.usage, ...parsed };
}

module.exports = {
  assertModuleEnabled,
  runExtractionPipeline,
  runCrossCheck,
  runApReconcile,
  generateOpsComm,
};
