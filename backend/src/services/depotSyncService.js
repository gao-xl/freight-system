'use strict';

// 青岛港场站动态匹配、预览、幂等回写与 Webhook 入站服务
// 支持 deps 依赖注入，便于离线单元测试（无需真实 PG 连接）。
const { Op } = require('sequelize');
const defaultModels = require('../models');
const defaultOrderService = require('./orderService');
const defaultEvents = require('./eventBus');
const { isOrderFrozen, assertOrderNotFrozen } = require('../domains/order/orderIntegrity');
const {
  executeConnectorPull,
  verifyWebhookAuth,
  maskConnector,
} = require('../integrations/qingdao/depotConnectors');
const { normalizeDepotRecord } = require('../integrations/qingdao/depotFieldParser');

const STATUS_RANK = { planned: 0, gate_in: 1, loaded: 2, arrived: 3, delivered: 4 };

function resolveDeps(deps = {}) {
  return {
    Order: deps.Order || defaultModels.Order,
    OrderContainer: deps.OrderContainer || defaultModels.OrderContainer,
    DepotConnector: deps.DepotConnector || defaultModels.DepotConnector,
    DepotSyncLog: deps.DepotSyncLog || defaultModels.DepotSyncLog,
    sequelize: deps.sequelize || defaultModels.sequelize,
    advanceOne: deps.advanceOne || defaultOrderService.advanceOne,
    events: deps.events || defaultEvents,
    executePull: deps.executePull || executeConnectorPull,
  };
}

function summarizeOrderContainers(rows = []) {
  const containerNo = rows
    .map((i) => String(i.containerNo || '').trim())
    .filter(Boolean)
    .join(',');
  let cargoWeight = 0;
  let cargoVolume = 0;
  let packageCount = 0;
  let hasWeight = false;
  let hasVolume = false;
  let hasPkg = false;
  for (const it of rows) {
    if (it.weight != null && it.weight !== '' && Number.isFinite(Number(it.weight))) {
      cargoWeight += Number(it.weight);
      hasWeight = true;
    }
    if (it.volume != null && it.volume !== '' && Number.isFinite(Number(it.volume))) {
      cargoVolume += Number(it.volume);
      hasVolume = true;
    }
    if (
      it.packageCount != null &&
      it.packageCount !== '' &&
      Number.isFinite(Number(it.packageCount))
    ) {
      packageCount += parseInt(it.packageCount, 10);
      hasPkg = true;
    }
  }
  return {
    containerNo: containerNo || null,
    cargoWeight: hasWeight ? Number(cargoWeight.toFixed(2)) : undefined,
    cargoVolume: hasVolume ? Number(cargoVolume.toFixed(2)) : undefined,
    packageCount: hasPkg ? packageCount : undefined,
  };
}

function deriveSuggestedNodes(rec) {
  const nodes = [];
  if (rec.gateInAt || ['gate_in', 'loaded', 'arrived', 'delivered'].includes(rec.status)) {
    nodes.push('gate_in');
  }
  if (rec.customsStatus === 'released') {
    nodes.push('customs');
  }
  if (rec.loadedAt || ['loaded', 'arrived', 'delivered'].includes(rec.status)) {
    nodes.push('loaded');
  }
  return [...new Set(nodes)];
}

function buildOrderPatch(order, rec) {
  const patch = {};
  const candidates = [
    ['depot', rec.depotName],
    ['terminal', rec.terminal],
    ['truckPlate', rec.truckPlate],
    ['vessel', rec.vessel],
    ['voyage', rec.voyage],
    ['customsDistrict', rec.customsDistrict],
  ];
  for (const [key, val] of candidates) {
    if (val && String(val).trim() && String(val).trim() !== String(order[key] || '').trim()) {
      patch[key] = String(val).trim();
    }
  }
  return patch;
}

async function resolveTargetOrder(rec, ctx, Order, OrderContainer) {
  const scopeWhere = ctx.scopeWhere || {};
  if (ctx.orderId) {
    return Order.findOne({ where: { ...scopeWhere, id: Number(ctx.orderId) } });
  }
  if (rec.orderNo) {
    const byNo = await Order.findOne({ where: { ...scopeWhere, orderNo: rec.orderNo } });
    if (byNo) return byNo;
  }
  if (rec.mblNo) {
    const byMbl = await Order.findOne({ where: { ...scopeWhere, mblNo: rec.mblNo } });
    if (byMbl) return byMbl;
  }
  if (rec.bookingNo) {
    const bySo = await Order.findOne({ where: { ...scopeWhere, bookingNo: rec.bookingNo } });
    if (bySo) return bySo;
  }
  if (rec.containerNo) {
    const hit = await OrderContainer.findOne({ where: { containerNo: rec.containerNo } });
    if (hit) {
      return Order.findOne({ where: { ...scopeWhere, id: hit.orderId } });
    }
  }
  return null;
}

function buildPreviewItem(rec, order, existingContainer) {
  const warnings = [...(rec.warnings || [])];
  if (rec.containerNo && rec.iso6346 && !rec.iso6346.valid) {
    warnings.push(`ISO 6346 校验未通过：${rec.iso6346.reason}`);
  }
  if (!order) {
    warnings.push('未匹配到系统内可见订单');
    return {
      ...rec,
      matchedOrder: null,
      containerAction: 'none',
      orderPatch: {},
      suggestedNodes: deriveSuggestedNodes(rec),
      warnings,
      canApply: false,
    };
  }
  const frozen = isOrderFrozen(order);
  if (frozen)
    warnings.push(`订单状态为「${order.status} / ${order.releaseStatus}」，终态已冻结禁止回写`);
  const containerAction = rec.containerNo ? (existingContainer ? 'update' : 'create') : 'none';
  return {
    ...rec,
    matchedOrder: {
      id: order.id,
      orderNo: order.orderNo,
      mblNo: order.mblNo || null,
      bookingNo: order.bookingNo || null,
      status: order.status,
      releaseStatus: order.releaseStatus,
      frozen,
    },
    containerAction,
    orderPatch: buildOrderPatch(order, rec),
    suggestedNodes: deriveSuggestedNodes(rec),
    warnings,
    canApply: !frozen && (!rec.containerNo || !rec.iso6346 || rec.iso6346.valid),
  };
}

async function matchAndPreviewRecords(records = [], ctx = {}, deps = {}) {
  const { Order, OrderContainer } = resolveDeps(deps);
  const items = [];
  for (const rec of records) {
    const order = await resolveTargetOrder(rec, ctx, Order, OrderContainer);
    let existingContainer = null;
    if (order && rec.containerNo) {
      existingContainer = await OrderContainer.findOne({
        where: { orderId: order.id, containerNo: rec.containerNo },
      });
    }
    items.push(buildPreviewItem(rec, order, existingContainer));
  }
  const summary = {
    total: items.length,
    matched: items.filter((i) => !!i.matchedOrder).length,
    applicable: items.filter((i) => i.canApply).length,
    invalidContainer: items.filter((i) => i.containerNo && i.iso6346 && !i.iso6346.valid).length,
  };
  return { items, summary };
}

function buildContainerPatch(existing, item, syncTime) {
  const incomingStatus = item.status || 'planned';
  const curRank = existing ? (STATUS_RANK[existing.status] ?? 0) : -1;
  const nextStatus =
    (STATUS_RANK[incomingStatus] ?? 0) >= curRank ? incomingStatus : existing.status;

  const patch = {
    status: nextStatus,
    lastDepotSyncAt: syncTime,
  };
  for (const field of [
    'sealNo',
    'sizeType',
    'weight',
    'tareWeight',
    'vgmWeight',
    'packageCount',
    'volume',
    'depotName',
    'gateInAt',
    'customsStatus',
    'remark',
  ]) {
    if (item[field] !== null && item[field] !== undefined && item[field] !== '') {
      patch[field] = item[field];
    }
  }
  return patch;
}

async function applyOrderGroup(orderId, groupItems, options, deps, syncTime) {
  const { Order, OrderContainer, sequelize } = deps;
  const scopeWhere = options.scopeWhere || {};
  const order = await Order.findOne({ where: { ...scopeWhere, id: orderId } });
  if (!order) {
    return { ok: false, error: `订单 ID=${orderId} 不存在或无权访问`, containers: 0, nodes: 0 };
  }
  assertOrderNotFrozen(order, '从场站引入动态');

  const runInTx = async (transaction) => {
    let appliedContainers = 0;
    const mergedPatch = {};

    for (const item of groupItems) {
      if (item.containerNo) {
        if (!options.allowNonStandardContainer && item.iso6346 && !item.iso6346.valid) {
          continue;
        }
        const existing = await OrderContainer.findOne({
          where: { orderId: order.id, containerNo: item.containerNo },
          transaction,
        });
        const cPatch = buildContainerPatch(existing, item, syncTime);
        if (existing) {
          await existing.update(cPatch, { transaction });
        } else {
          await OrderContainer.create(
            { ...cPatch, orderId: order.id, containerNo: item.containerNo },
            { transaction }
          );
        }
        appliedContainers += 1;
      }
      Object.assign(mergedPatch, buildOrderPatch(order, item));
    }

    const allContainers = await OrderContainer.findAll({
      where: { orderId: order.id },
      transaction,
    });
    const rollup = summarizeOrderContainers(allContainers);
    if (rollup.containerNo) mergedPatch.containerNo = rollup.containerNo;
    if (rollup.cargoWeight !== undefined) mergedPatch.cargoWeight = rollup.cargoWeight;
    if (rollup.cargoVolume !== undefined) mergedPatch.cargoVolume = rollup.cargoVolume;
    if (rollup.packageCount !== undefined) mergedPatch.packageCount = rollup.packageCount;
    if (Object.keys(mergedPatch).length) {
      await order.update(mergedPatch, { transaction });
    }
    return appliedContainers;
  };

  const appliedContainers =
    sequelize && typeof sequelize.transaction === 'function'
      ? await sequelize.transaction(runInTx)
      : await runInTx(undefined);

  let advancedNodes = 0;
  if (options.autoAdvanceNodes) {
    const wantedNodes = [...new Set(groupItems.flatMap((i) => deriveSuggestedNodes(i)))];
    for (const nodeCode of wantedNodes) {
      const res = await deps.advanceOne(order, nodeCode, options.operatorName || '场站同步', {
        strict: false,
      });
      if (res && res.ok) advancedNodes += 1;
    }
  }
  return { ok: true, containers: appliedContainers, nodes: advancedNodes };
}

function groupItemsByOrder(items) {
  const byOrder = new Map();
  const errors = [];
  for (const item of items) {
    const oid = Number(item?.matchedOrder?.id || item?.orderId);
    if (!oid) {
      errors.push(`箱号 ${item?.containerNo || '-'} 未匹配订单，已跳过`);
      continue;
    }
    if (!byOrder.has(oid)) byOrder.set(oid, []);
    byOrder.get(oid).push(item);
  }
  return { byOrder, errors };
}

function deriveApplyStatus(matchedOrders, errorCount) {
  if (matchedOrders === 0 && errorCount) return 'failed';
  return errorCount ? 'partial' : 'applied';
}

async function applySyncItems(items = [], options = {}, injectedDeps = {}) {
  const deps = resolveDeps(injectedDeps);
  const syncTime = new Date();
  const { byOrder, errors } = groupItemsByOrder(items);

  let matchedOrders = 0;
  let appliedContainers = 0;
  let advancedNodes = 0;
  for (const [orderId, groupItems] of byOrder.entries()) {
    try {
      const r = await applyOrderGroup(orderId, groupItems, options, deps, syncTime);
      if (r.ok) {
        matchedOrders += 1;
        appliedContainers += r.containers;
        advancedNodes += r.nodes;
      } else {
        errors.push(r.error);
      }
    } catch (e) {
      errors.push(`订单 ID=${orderId} 回写失败：${e.message}`);
    }
  }

  const status = deriveApplyStatus(matchedOrders, errors.length);
  const summary = `回写 ${matchedOrders} 票订单、${appliedContainers} 个集装箱，推进 ${advancedNodes} 个节点`;
  const log =
    !options.skipLogCreate && deps.DepotSyncLog
      ? await deps.DepotSyncLog.create({
          connectorCode: options.connectorCode || null,
          sourceType: options.sourceType || 'paste',
          parserPreset: options.parserPreset || 'auto',
          orderId: byOrder.size === 1 ? [...byOrder.keys()][0] : null,
          queryRef: options.queryRef || null,
          status,
          matchedOrders,
          appliedContainers,
          advancedNodes,
          summary,
          normalizedItems: items.slice(0, 100),
          errors,
          operatorId: options.operatorId || null,
          operatorName: options.operatorName || null,
        })
      : null;
  if (deps.events?.emit) {
    deps.events.emit('depot.synced', { matchedOrders, appliedContainers, advancedNodes, status });
  }
  return { status, matchedOrders, appliedContainers, advancedNodes, summary, errors, log };
}

async function pullAndPreview(connectorCode, query = {}, ctx = {}, injectedDeps = {}) {
  const deps = resolveDeps(injectedDeps);
  const connector = await deps.DepotConnector.findOne({ where: { code: connectorCode } });
  if (!connector) {
    return { ok: false, code: 'NOT_FOUND', message: `未找到场站连接器：${connectorCode}` };
  }
  const pulled = await deps.executePull(connector, query, { allowDisabled: !!ctx.allowDisabled });
  if (!pulled.ok) {
    return {
      ok: false,
      code: pulled.code,
      message: pulled.message,
      connector: maskConnector(connector),
    };
  }
  const preview = await matchAndPreviewRecords(pulled.records, ctx, deps);
  if (query.autoApply) {
    const applicable = preview.items.filter((i) => i.canApply);
    const applied = await applySyncItems(
      applicable,
      {
        sourceType: 'connector_pull',
        connectorCode: connector.code,
        parserPreset: connector.parserPreset,
        queryRef: query.blNo || query.bookingNo || query.containerNo || null,
        autoAdvanceNodes: query.autoAdvanceNodes ?? connector.autoAdvanceNodes,
        operatorId: ctx.operatorId,
        operatorName: ctx.operatorName,
        scopeWhere: ctx.scopeWhere,
      },
      deps
    );
    return {
      ok: true,
      code: 'OK',
      message: applied.summary,
      connector: maskConnector(connector),
      ...preview,
      applied,
    };
  }
  return {
    ok: true,
    code: 'OK',
    message: pulled.message,
    connector: maskConnector(connector),
    ...preview,
  };
}

function extractWebhookRows(body) {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== 'object') return [];
  for (const key of ['items', 'list', 'rows', 'containers', 'records', 'data']) {
    if (Array.isArray(body[key])) return body[key];
  }
  return [body];
}

async function handleInboundWebhook(
  connectorCode,
  headers,
  rawBody,
  parsedBody,
  injectedDeps = {}
) {
  const deps = resolveDeps(injectedDeps);
  const connector = await deps.DepotConnector.findOne({
    where: { code: connectorCode, providerType: 'webhook_push' },
  });
  if (!connector || !connector.enabled) {
    return { ok: false, status: 404, message: 'Webhook 连接器不存在或未启用' };
  }
  const auth = verifyWebhookAuth(connector, headers, rawBody);
  if (!auth.ok) {
    return { ok: false, status: 401, message: auth.message };
  }
  const rawRows = extractWebhookRows(parsedBody);
  const mapping =
    connector.fieldMapping && typeof connector.fieldMapping === 'object'
      ? connector.fieldMapping
      : null;
  const records = rawRows
    .map((r) => normalizeDepotRecord(r, connector.parserPreset || 'auto', mapping))
    .filter((r) => r.containerNo || r.mblNo || r.bookingNo);
  const preview = await matchAndPreviewRecords(records, {}, deps);

  if (connector.autoApplyWebhook) {
    const applicable = preview.items.filter((i) => i.canApply);
    const applied = await applySyncItems(
      applicable,
      {
        sourceType: 'webhook',
        connectorCode: connector.code,
        parserPreset: connector.parserPreset,
        autoAdvanceNodes: !!connector.autoAdvanceNodes,
        operatorName: `Webhook(${connector.code})`,
      },
      deps
    );
    return { ok: true, status: 200, mode: 'applied', summary: applied.summary, applied };
  }

  const pendingLog = await deps.DepotSyncLog.create({
    connectorCode: connector.code,
    sourceType: 'webhook',
    parserPreset: connector.parserPreset || 'auto',
    status: 'pending',
    matchedOrders: preview.summary.matched,
    appliedContainers: 0,
    advancedNodes: 0,
    summary: `收到 Webhook 推送 ${preview.items.length} 条（待审核确认，已匹配 ${preview.summary.matched} 条）`,
    normalizedItems: preview.items.slice(0, 100),
    errors: [],
    operatorName: `Webhook(${connector.code})`,
  });
  return {
    ok: true,
    status: 200,
    mode: 'pending',
    logId: pendingLog.id,
    summary: pendingLog.summary,
    ...preview,
  };
}

async function applyPendingLog(logId, options = {}, injectedDeps = {}) {
  const deps = resolveDeps(injectedDeps);
  const log = await deps.DepotSyncLog.findByPk(logId);
  if (!log) return { ok: false, status: 404, message: '同步记录不存在' };
  if (log.status !== 'pending') {
    return { ok: false, status: 400, message: '该记录不是待审核状态，无法重复应用' };
  }
  const preview = await matchAndPreviewRecords(
    Array.isArray(log.normalizedItems) ? log.normalizedItems : [],
    { scopeWhere: options.scopeWhere },
    deps
  );
  const applicable = preview.items.filter((i) => i.canApply);
  const result = await applySyncItems(
    applicable,
    {
      ...options,
      skipLogCreate: true,
      sourceType: log.sourceType,
      connectorCode: log.connectorCode,
      parserPreset: log.parserPreset,
    },
    deps
  );
  await log.update({
    status: result.status,
    matchedOrders: result.matchedOrders,
    appliedContainers: result.appliedContainers,
    advancedNodes: result.advancedNodes,
    summary: result.summary,
    errors: result.errors,
    operatorId: options.operatorId || null,
    operatorName: options.operatorName || null,
  });
  return { ok: true, status: 200, ...result, log };
}

module.exports = {
  matchAndPreviewRecords,
  applySyncItems,
  pullAndPreview,
  handleInboundWebhook,
  applyPendingLog,
  summarizeOrderContainers,
};
