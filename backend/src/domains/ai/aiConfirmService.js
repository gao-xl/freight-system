'use strict';

// AI 待确认草稿人工确认入库执行器：
// - 严守 v1.0 财务/锁费/账期/汇率红线
// - 确认入库时自动挂载原件到 Document 单证附件库
// - 沉淀人工勾选的客商/港口/费用别名字典
// - 记录 humanFinalOutput / modifiedFields 并通过 core/auditService 写审计

const path = require('path');
const {
  sequelize,
  AiTask,
  Order,
  Booking,
  OrderContainer,
  BillOfLading,
  CustomsDeclaration,
  Quotation,
  PaymentReceipt,
  FinanceRecord,
  Document,
  Customer,
} = require('../../services/dataAccess');
const auditService = require('../../core/auditService');
const { assertBodyEditable } = require('../../services/periodGuard');
const { assertCustomerNotBlacklisted } = require('../../services/currencyService');
const { assertOrderNotFrozen } = require('../order/orderIntegrity');
const { assertBookingAllowed } = require('../order/bookingGuard');
const { getPermissions } = require('../../services/permissionService');
const { computeModifiedFields } = require('./consensusComparator');
const { upsertAlias, matchFeeCategory } = require('./aiAliasService');

const CONFIRM_DOMAIN_PERMS = {
  order_booking_extract: ['order:create', 'order:update', 'booking:create', 'booking:update'],
  bl_customs_extract: ['document:create', 'document:update', 'order:update'],
  quotation_assist: ['quotation:create'],
  finance_receipt_extract: ['finance:create'],
  finance_ap_reconcile: ['finance:create'],
};

async function assertConfirmDomainPermission(user, effectiveModule) {
  const requiredAny = CONFIRM_DOMAIN_PERMS[effectiveModule];
  if (!requiredAny || !requiredAny.length) return;
  const perms = await getPermissions(user.id);
  if (perms.includes('*') || requiredAny.some((code) => perms.includes(code))) return;
  const err = new Error(`当前账号缺少写入权限（需要 ${requiredAny.join(' 或 ')}），禁止确认入库`);
  err.code = 'AI_CONFIRM_FORBIDDEN';
  err.status = 403;
  throw err;
}

async function assertOrderInScope(orderId, scopeWhere, transaction) {
  const ord = await Order.findOne({ where: { id: orderId, ...(scopeWhere || {}) }, transaction });
  if (!ord) {
    const err = new Error(`订单 ${orderId} 不存在或超出当前数据权限范围`);
    err.status = 403;
    throw err;
  }
  return ord;
}

function genNo(prefix) {
  const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}${d}${rand}`;
}

async function archiveOriginalFileToDocument(task, orderId, docType, userId, transaction) {
  if (!task.storedFilePath || !orderId) return null;
  const filename = path.basename(task.storedFilePath);
  const doc = await Document.create(
    {
      docNo: genNo('AIDOC'),
      orderId,
      docType: docType || 'other',
      title: task.originalFileName || `AI 归档原件 (${task.moduleCode})`,
      status: 'received',
      filePath: `/uploads/${filename}`,
      remark: `由 AI 任务 ${task.taskNo} 确认入库自动归档`,
      ownerId: userId || task.ownerId || null,
      groupId: task.groupId || null,
    },
    { transaction }
  );
  return doc;
}

async function persistAliases(aliasesToSave = [], userId) {
  const saved = [];
  if (!Array.isArray(aliasesToSave)) return saved;
  for (const item of aliasesToSave) {
    if (!item || !item.scope || !item.aliasRaw) continue;
    const rec = await upsertAlias({
      scope: item.scope,
      aliasRaw: item.aliasRaw,
      targetId: item.targetId || null,
      targetCode: item.targetCode || null,
      targetLabel: item.targetLabel || null,
      userId,
    });
    if (rec) saved.push(rec);
  }
  return saved;
}

async function applyOrderOrBooking({ draft, targetOrderId, scopeWhere, user, transaction }) {
  let orderId = targetOrderId || draft.orderId || null;
  let createdOrder = null;
  if (!orderId) {
    if (!draft.customerId) {
      const err = new Error('新建订单必须先关联系统客户（customerId）');
      err.status = 400;
      throw err;
    }
    // 与手动建单同源门禁：黑名单/已停用客户硬拦截（403，不可绕过）
    await assertCustomerNotBlacklisted(Number(draft.customerId));
    createdOrder = await Order.create(
      {
        orderNo: draft.orderNo || genNo('FCL'),
        customerId: Number(draft.customerId),
        type: draft.bizType === 'import' || draft.type === 'import' ? 'import' : 'export',
        mode: 'sea',
        serviceType: 'fcl',
        originPort: draft.pol || draft.originPort || '',
        destPort: draft.pod || draft.destPort || '',
        mblNo: draft.blNo || draft.mblNo || null,
        bookingNo: draft.bookingNo || null,
        vessel: draft.vessel || null,
        voyage: draft.voyage || null,
        siCutoff: draft.siCutoff || null,
        vgmCutoff: draft.vgmCutoff || null,
        customsCutoff: draft.customsCutoff || null,
        portCutoff: draft.portCutoff || null,
        freeTimeDays: draft.freeDays != null ? Number(draft.freeDays) || null : null,
        cargoDesc: draft.cargoDesc || '',
        packageCount: draft.packages != null ? Number(draft.packages) || 0 : null,
        cargoWeight: draft.grossWeight != null ? Number(draft.grossWeight) || 0 : null,
        cargoVolume: draft.volume != null ? Number(draft.volume) || 0 : null,
        etd: draft.etd || null,
        eta: draft.eta || null,
        status: 'draft',
        remark: draft.remark || '由 AI 托书识读创建',
        ownerId: user.id,
        groupId: user.groupId || null,
      },
      { transaction }
    );
    orderId = createdOrder.id;
  } else {
    const order = await assertOrderInScope(orderId, scopeWhere, transaction);
    // 终态冻结：已放单/已交付/已完结/已取消的订单禁止借 AI 补料改写订单要素
    assertOrderNotFrozen(order, '修改订单');
    const patch = {};
    if ((draft.pol || draft.originPort) && !order.originPort)
      patch.originPort = draft.pol || draft.originPort;
    if ((draft.pod || draft.destPort) && !order.destPort)
      patch.destPort = draft.pod || draft.destPort;
    if ((draft.blNo || draft.mblNo) && !order.mblNo) patch.mblNo = draft.blNo || draft.mblNo;
    if (draft.bookingNo) patch.bookingNo = draft.bookingNo;
    if (draft.vessel) patch.vessel = draft.vessel;
    if (draft.voyage) patch.voyage = draft.voyage;
    if (draft.siCutoff) patch.siCutoff = draft.siCutoff;
    if (draft.vgmCutoff) patch.vgmCutoff = draft.vgmCutoff;
    if (draft.customsCutoff) patch.customsCutoff = draft.customsCutoff;
    if (draft.portCutoff) patch.portCutoff = draft.portCutoff;
    if (draft.freeDays != null) patch.freeTimeDays = Number(draft.freeDays) || null;
    if (draft.etd) patch.etd = draft.etd;
    if (draft.eta) patch.eta = draft.eta;
    if (Object.keys(patch).length) await order.update(patch, { transaction });
  }

  let booking = null;
  if (draft.bookingNo || draft.vessel || draft.voyage) {
    booking = await Booking.findOne({ where: { orderId }, order: [['id', 'DESC']], transaction });
    if (!booking) {
      // 与手动订舱同源门禁：正式订舱前执行订单冻结 + 客户黑名单/信用额度/超期硬拦截（AI 确认不允许信用豁免）
      const ownerOrder = createdOrder || (await Order.findByPk(orderId, { transaction }));
      await assertBookingAllowed(ownerOrder);
    }
    const payload = {
      orderId,
      bookingNo: draft.bookingNo || (booking && booking.bookingNo) || genNo('SO'),
      vesselName: draft.vessel || draft.vesselName || (booking && booking.vesselName) || null,
      voyageNo: draft.voyage || draft.voyageNo || (booking && booking.voyageNo) || null,
      etd: draft.etd || (booking && booking.etd) || null,
      eta: draft.eta || (booking && booking.eta) || null,
      containerType: draft.containerType || (booking && booking.containerType) || null,
      containerQty:
        draft.containerQty != null
          ? Number(draft.containerQty) || 1
          : (booking && booking.containerQty) || 1,
      status: booking ? booking.status : 'confirmed',
      ownerId: user.id,
      groupId: user.groupId || null,
    };
    if (booking) {
      await booking.update(payload, { transaction });
    } else {
      booking = await Booking.create(payload, { transaction });
    }
  }

  return {
    orderId,
    createdOrderId: createdOrder?.id || null,
    bookingId: booking?.id || null,
    docType: 'other',
  };
}

async function applyBlAndCustoms({ draft, targetOrderId, scopeWhere, user, transaction }) {
  const orderId = targetOrderId || draft.orderId;
  if (!orderId) {
    const err = new Error('确认补料/提单/报关草稿时必须指定关联订单');
    err.status = 400;
    throw err;
  }
  const order = await assertOrderInScope(orderId, scopeWhere, transaction);
  // 终态冻结：已放单/已交付/已完结/已取消的订单禁止改写提单、箱信息与报关草稿
  assertOrderNotFrozen(order, '修改提单/报关信息');
  let bl = await BillOfLading.findOne({ where: { orderId }, order: [['id', 'DESC']], transaction });
  const blFields = {
    orderId,
    blNo: draft.blNo || (bl && bl.blNo) || genNo('MBL'),
    blType: (bl && bl.blType) || 'master',
    shipperName: draft.shipper ?? draft.shipperName ?? (bl && bl.shipperName) ?? null,
    consigneeName: draft.consignee ?? draft.consigneeName ?? (bl && bl.consigneeName) ?? null,
    notifyParty: draft.notifyParty ?? (bl && bl.notifyParty) ?? null,
    vessel: draft.vessel ?? (bl && bl.vessel) ?? null,
    voyage: draft.voyage ?? (bl && bl.voyage) ?? null,
    portOfLoading: draft.pol ?? draft.portOfLoading ?? (bl && bl.portOfLoading) ?? null,
    portOfDischarge: draft.pod ?? draft.portOfDischarge ?? (bl && bl.portOfDischarge) ?? null,
    marksNumbers: draft.marksNumbers ?? (bl && bl.marksNumbers) ?? null,
    cargoDesc: draft.cargoDesc ?? (bl && bl.cargoDesc) ?? null,
    packageCount: draft.packages != null ? Number(draft.packages) || 0 : (bl?.packageCount ?? null),
    grossWeight:
      draft.grossWeight != null ? Number(draft.grossWeight) || 0 : (bl?.grossWeight ?? null),
    volume: draft.volume != null ? Number(draft.volume) || 0 : (bl?.volume ?? null),
    ownerId: user.id,
    groupId: user.groupId || null,
  };
  if (bl) await bl.update(blFields, { transaction });
  else bl = await BillOfLading.create(blFields, { transaction });
  if (bl.blType === 'master' && bl.blNo && order.mblNo !== bl.blNo) {
    await order.update({ mblNo: bl.blNo }, { transaction });
  }

  const containersCreated = [];
  if (Array.isArray(draft.containers)) {
    for (const c of draft.containers) {
      if (!c || !c.containerNo) continue;
      for (const [val, label] of [
        [c.grossWeight, '毛重'],
        [c.weight, '重量'],
        [c.tareWeight, '皮重'],
        [c.volume, '体积'],
        [c.packages, '件数'],
      ]) {
        if (val !== undefined && val !== null && val !== '') {
          const n = Number(val);
          if (!Number.isFinite(n) || n < 0) {
            const err = new Error(
              `箱号 ${String(c.containerNo).trim().toUpperCase()} 的${label}不能为负数`
            );
            err.status = 400;
            throw err;
          }
        }
      }
      const cno = String(c.containerNo).trim().toUpperCase();
      const existing = await OrderContainer.findOne({
        where: { orderId, containerNo: cno },
        transaction,
      });
      const gw =
        c.grossWeight != null
          ? Number(c.grossWeight) || 0
          : c.weight != null
            ? Number(c.weight) || 0
            : null;
      const tare = c.tareWeight != null ? Number(c.tareWeight) || 0 : null;
      const payload = {
        orderId,
        containerNo: cno,
        sealNo: c.sealNo || existing?.sealNo || null,
        sizeType: c.containerType || c.sizeType || existing?.sizeType || '40HQ',
        packageCount:
          c.packages != null ? Number(c.packages) || 0 : (existing?.packageCount ?? null),
        weight: gw ?? existing?.weight ?? null,
        tareWeight: tare ?? existing?.tareWeight ?? null,
        vgmWeight:
          gw != null && tare != null
            ? Number((gw + tare).toFixed(2))
            : (existing?.vgmWeight ?? null),
        volume: c.volume != null ? Number(c.volume) || 0 : (existing?.volume ?? null),
      };
      if (existing) await existing.update(payload, { transaction });
      else containersCreated.push((await OrderContainer.create(payload, { transaction })).id);
    }
  }

  let customs = null;
  if (draft.customs && (draft.customs.customsNo || draft.hsCode || draft.customs.declaredValue)) {
    customs = await CustomsDeclaration.findOne({
      where: { orderId },
      order: [['id', 'DESC']],
      transaction,
    });
    const cPayload = {
      orderId,
      declNo: (customs && customs.declNo) || genNo('DECL'),
      customsNo: draft.customs.customsNo || (customs && customs.customsNo) || null,
      hsCode: draft.hsCode || (customs && customs.hsCode) || null,
      customsValue:
        draft.customs.declaredValue != null
          ? Number(draft.customs.declaredValue) || 0
          : (customs?.customsValue ?? 0),
      status: customs ? customs.status : 'prepared',
      ownerId: user.id,
      groupId: user.groupId || null,
    };
    if (customs) await customs.update(cPayload, { transaction });
    else customs = await CustomsDeclaration.create(cPayload, { transaction });
  }

  return {
    orderId,
    blId: bl.id,
    containersCreated,
    customsId: customs?.id || null,
    docType: draft.docSubType === 'packing_list' ? 'packing_list' : 'bl',
  };
}

async function applyQuotation({ draft, user, transaction }) {
  if (!draft.customerId) {
    const err = new Error('确认生成报价单前必须先关联系统客户（customerId）');
    err.status = 400;
    throw err;
  }
  // 与手动报价同源门禁：黑名单/已停用客户禁止生成报价单
  await assertCustomerNotBlacklisted(Number(draft.customerId));
  const quotation = await Quotation.create(
    {
      quoteNo: genNo('QT'),
      customerId: Number(draft.customerId),
      type: draft.bizType === 'import' || draft.type === 'import' ? 'import' : 'export',
      mode: 'sea',
      serviceType: 'fcl',
      originPort: draft.pol || draft.originPort || '',
      destPort: draft.pod || draft.destPort || '',
      currency: draft.currency || 'USD',
      status: 'draft',
      remark: draft.remark || '由 AI 询价解析自动生成',
      ownerId: user.id,
      groupId: user.groupId || null,
    },
    { transaction }
  );
  return { quotationId: quotation.id, orderId: null, docType: null };
}

async function applyReceipt({ draft, user, transaction }) {
  if (!draft.customerId) {
    const err = new Error('确认登记水单前必须关联系统客户');
    err.status = 400;
    throw err;
  }
  // 与财务手动登记水单同源校验：客户存在、金额为正、币种合法、到账日期必填且账期未锁帐
  const customer = await Customer.findByPk(Number(draft.customerId), { transaction });
  if (!customer) {
    const err = new Error('关联客户不存在');
    err.status = 404;
    throw err;
  }
  const totalAmount = Number(draft.totalAmount);
  if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
    const err = new Error('水单到账金额必须大于 0');
    err.status = 400;
    throw err;
  }
  const currency = String(draft.currency || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    const err = new Error('币种必须为 3 位大写代码');
    err.status = 400;
    throw err;
  }
  if (!draft.receivedDate) {
    const err = new Error('请填写水单到账日期');
    err.status = 400;
    throw err;
  }
  await assertBodyEditable({ settleMonth: draft.receivedDate }, { transaction });
  const receipt = await PaymentReceipt.create(
    {
      receiptNo: genNo('REC'),
      customerId: customer.id,
      companyAccountId: draft.companyAccountId ? Number(draft.companyAccountId) : null,
      currency,
      totalAmount: Number(totalAmount.toFixed(2)),
      allocatedAmount: 0,
      receivedDate: draft.receivedDate || new Date().toISOString().slice(0, 10),
      bankRef: draft.bankRef || null,
      remark: draft.remark || '由 AI 水单识别预填创建（待财务核销）',
      ownerId: user.id,
      groupId: user.groupId || null,
    },
    { transaction }
  );
  return { receiptId: receipt.id, orderId: null, docType: null };
}

async function applyApDraftBatch({ draft, scopeWhere, user, transaction }) {
  const rows = Array.isArray(draft.selectedItems) ? draft.selectedItems : [];
  if (!rows.length) {
    const err = new Error('请至少勾选一条需要补录的应付费用');
    err.status = 400;
    throw err;
  }
  const createdIds = [];
  for (const item of rows) {
    if (!item.orderId || item.protected) continue;
    const order = await assertOrderInScope(Number(item.orderId), scopeWhere, transaction);
    assertOrderNotFrozen(order, '补录应付费用');
    // 严格遵守账期锁帐守卫与汇率校验（缺汇率 FinanceRecord beforeCreate 会抛 400 阻断）
    await assertBodyEditable({ settleMonth: item.settleMonth || new Date() }, { transaction });
    const amount = Number(item.statementAmount ?? item.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      const err = new Error(`费用「${item.description || '未命名'}」应付金额必须大于 0`);
      err.status = 400;
      throw err;
    }
    const category = item.category || (await matchFeeCategory(item.description));
    const rec = await FinanceRecord.create(
      {
        orderId: Number(item.orderId),
        direction: 'payable',
        category,
        description: item.description || '供应商对账补录应付',
        amount: Number(amount.toFixed(2)),
        currency: String(item.currency || 'CNY').toUpperCase(),
        counterpartyId: draft.supplierId ? Number(draft.supplierId) : null,
        feeStatus: 'draft', // 严守红线：AI 补录一律为草稿态
        status: 'unpaid',
        remark: `由 AI 供应商对账批量补录`,
        ownerId: user.id,
        groupId: user.groupId || null,
      },
      { transaction }
    );
    createdIds.push(rec.id);
  }
  return { createdFinanceIds: createdIds, orderId: null, docType: null };
}

// 统一确认入口（含事务行锁防并发重复确认 + 目标业务域 RBAC 校验 + dataScope 订单归属校验 + 双模型分歧校验）
async function confirmAiTask({
  taskId,
  finalDraft,
  targetOrderId = null,
  aliasesToSave = [],
  scopeWhere = {},
  user,
  reqMeta = {},
}) {
  const result = await sequelize.transaction(async (transaction) => {
    const task = await AiTask.findByPk(taskId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!task) {
      const err = new Error('AI 任务不存在');
      err.status = 404;
      throw err;
    }
    if (task.status === 'confirmed') {
      const err = new Error('该 AI 草稿已确认入库，请勿重复提交');
      err.status = 409;
      throw err;
    }

    const effectiveModule =
      task.moduleCode === 'inbox_router' && finalDraft?.targetModule
        ? finalDraft.targetModule
        : task.moduleCode;

    // 审计加固：校验目标业务域写权限，杜绝低权角色借 ai:use 越权写财务/订单
    await assertConfirmDomainPermission(user, effectiveModule);

    // 审计加固：校验双模型分歧字段均已在 finalDraft 中明确给值
    const unresolved = (Array.isArray(task.conflicts) ? task.conflicts : []).filter(
      (c) => c && c.field && finalDraft?.[c.field] === undefined
    );
    if (unresolved.length) {
      const err = new Error(
        `仍有双模型分歧字段未裁决：${unresolved.map((u) => u.field).join(', ')}`
      );
      err.status = 400;
      throw err;
    }

    const modifiedFields = computeModifiedFields(task.mergedDraft || {}, finalDraft || {});

    let outcome = {};
    if (effectiveModule === 'order_booking_extract') {
      outcome = await applyOrderOrBooking({
        draft: finalDraft,
        targetOrderId,
        scopeWhere,
        user,
        transaction,
      });
    } else if (effectiveModule === 'bl_customs_extract') {
      outcome = await applyBlAndCustoms({
        draft: finalDraft,
        targetOrderId,
        scopeWhere,
        user,
        transaction,
      });
    } else if (effectiveModule === 'quotation_assist') {
      outcome = await applyQuotation({ draft: finalDraft, user, transaction });
    } else if (effectiveModule === 'finance_receipt_extract') {
      outcome = await applyReceipt({ draft: finalDraft, user, transaction });
    } else if (effectiveModule === 'finance_ap_reconcile') {
      outcome = await applyApDraftBatch({ draft: finalDraft, scopeWhere, user, transaction });
    } else {
      outcome = { orderId: targetOrderId || task.matchedOrderId || null, docType: 'other' };
    }

    const archivedDoc = outcome.orderId
      ? await archiveOriginalFileToDocument(
          task,
          outcome.orderId,
          outcome.docType,
          user.id,
          transaction
        )
      : null;

    await task.update(
      {
        status: 'confirmed',
        matchedOrderId: outcome.orderId || task.matchedOrderId,
        humanFinalOutput: finalDraft,
        modifiedFields,
        archivedDocumentId: archivedDoc ? archivedDoc.id : null,
        confirmedBy: user.id,
        confirmedAt: new Date(),
      },
      { transaction }
    );

    await auditService.record({
      userId: user.id,
      username: user.username,
      module: 'ai',
      action: 'confirm',
      method: 'POST',
      targetId: task.id,
      summary: `确认 AI 草稿 ${task.taskNo}（${effectiveModule}），人工修正 ${modifiedFields.length} 项`,
      path: reqMeta.path || `/api/ai/tasks/${task.id}/confirm`,
      ip: reqMeta.ip,
      userAgent: reqMeta.userAgent,
      transaction,
    });

    return {
      taskId: task.id,
      taskNo: task.taskNo,
      modifiedFieldsCount: modifiedFields.length,
      outcome,
      archivedDocumentId: archivedDoc ? archivedDoc.id : null,
    };
  });

  const savedAliases = await persistAliases(aliasesToSave, user.id);

  return {
    ...result,
    status: 'confirmed',
    savedAliasesCount: savedAliases.length,
  };
}

module.exports = { confirmAiTask, CONFIRM_DOMAIN_PERMS };
