'use strict';

const { CUSTOMER_RECEIVABLE } = require('../../domains/finance/receivableScope'); // 客户口径应收：排除供应商返佣

// 第 4 层本地确定性引擎（100% 本地 Node.js / SQL 执行，0 Token 且零算术幻觉）：
// 1. 多单证交叉审单比对引擎 (crossCheckOrderDocuments)
// 2. 银行水单未结清应收凑单推荐引擎 (recommendReceiptAllocations)
// 3. 供应商月结应付跨单批量对账引擎 (reconcileApStatement)
// 4. 常规四截/免箱期/逾期应收中英双语模板引擎 (renderLocalCommTemplate)

const { Op } = require('sequelize');
const {
  Order,
  Booking,
  BillOfLading,
  OrderContainer,
  FinanceRecord,
  AccountingPeriod,
} = require('../../services/dataAccess');
const { validateISO6346 } = require('../../utils/containerValidator');
const { normalizeValueForCompare } = require('./consensusComparator');
const { matchOrderByRefs, matchFeeCategory } = require('./aiAliasService');

// 简易归一化编辑距离相似度（0~1）
function textSimilarity(a, b) {
  const s1 = normalizeValueForCompare('text', a);
  const s2 = normalizeValueForCompare('text', b);
  if (!s1 && !s2) return 1;
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const m = s1.length;
  const n = s2.length;
  if (Math.abs(m - n) > Math.max(m, n) * 0.6) return 0;
  const dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const tmp = dp[j];
      dp[j] = s1[i - 1] === s2[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return Number((1 - dp[n] / Math.max(m, n)).toFixed(3));
}

// 1) 多单证交叉审单（系统 Order/Booking/BL/Container vs 待审单证提取 JSON）
async function crossCheckOrderDocuments({ orderId, extractedDoc = {}, scopeWhere = {} }) {
  const order = await Order.findOne({ where: { id: orderId, ...scopeWhere }, raw: true });
  if (!order) {
    const err = new Error('未找到订单或无权限访问');
    err.status = 404;
    throw err;
  }
  const [booking, bl, containers] = await Promise.all([
    Booking.findOne({ where: { orderId }, order: [['id', 'DESC']], raw: true }),
    BillOfLading.findOne({ where: { orderId }, order: [['id', 'DESC']], raw: true }),
    OrderContainer.findAll({ where: { orderId }, order: [['id', 'ASC']], raw: true }),
  ]);

  const sysGrossWeight = containers.length
    ? containers.reduce((s, c) => s + (Number(c.weight) || 0), 0)
    : Number(bl?.grossWeight || order.cargoWeight || 0);
  const sysVolume = containers.length
    ? containers.reduce((s, c) => s + (Number(c.volume) || 0), 0)
    : Number(bl?.volume || order.cargoVolume || 0);
  const sysPackages = containers.length
    ? containers.reduce((s, c) => s + (Number(c.packageCount) || 0), 0)
    : Number(bl?.packageCount || order.packageCount || 0);

  const systemSnapshot = {
    blNo: bl?.blNo || order.mblNo || '',
    bookingNo: booking?.bookingNo || order.bookingNo || '',
    vessel: bl?.vessel || booking?.vesselName || order.vessel || '',
    voyage: bl?.voyage || booking?.voyageNo || order.voyage || '',
    pol: bl?.portOfLoading || order.originPort || '',
    pod: bl?.portOfDischarge || order.destPort || '',
    shipper: bl?.shipperName || '',
    consignee: bl?.consigneeName || '',
    notifyParty: bl?.notifyParty || '',
    marksNumbers: bl?.marksNumbers || '',
    cargoDesc: bl?.cargoDesc || order.cargoDesc || '',
    packages: sysPackages || null,
    grossWeight: sysGrossWeight ? Number(sysGrossWeight.toFixed(2)) : null,
    volume: sysVolume ? Number(sysVolume.toFixed(3)) : null,
  };

  const fieldDefs = [
    { key: 'blNo', label: '提单号', severity: 'high' },
    { key: 'bookingNo', label: '订舱号', severity: 'medium' },
    { key: 'vessel', label: '船名', severity: 'high' },
    { key: 'voyage', label: '航次', severity: 'high' },
    { key: 'pol', label: '起运港', severity: 'high' },
    { key: 'pod', label: '目的港', severity: 'high' },
    { key: 'shipper', label: '发货人 (Shipper)', severity: 'high', textMode: true },
    { key: 'consignee', label: '收货人 (Consignee)', severity: 'high', textMode: true },
    { key: 'notifyParty', label: '通知人 (Notify)', severity: 'medium', textMode: true },
    { key: 'marksNumbers', label: '唛头', severity: 'medium', textMode: true },
    { key: 'cargoDesc', label: '货描/品名', severity: 'medium', textMode: true },
    { key: 'packages', label: '件数', severity: 'high' },
    { key: 'grossWeight', label: '毛重 (KG)', severity: 'high' },
    { key: 'volume', label: '体积 (CBM)', severity: 'medium' },
  ];

  const items = [];
  for (const def of fieldDefs) {
    const sysVal = systemSnapshot[def.key];
    const docVal = extractedDoc[def.key];
    const normSys = normalizeValueForCompare(def.key, sysVal);
    const normDoc = normalizeValueForCompare(def.key, docVal);
    if (!normSys && !normDoc) continue;
    let status = 'match';
    let note = '一致';
    if (!normSys && normDoc) {
      status = 'missing_in_system';
      note = '系统未填，待审单据有值';
    } else if (normSys && !normDoc) {
      status = 'missing_in_doc';
      note = '待审单据未体现';
    } else if (normSys !== normDoc) {
      const sim = def.textMode ? textSimilarity(sysVal, docVal) : 0;
      status = sim >= 0.92 ? 'minor_diff' : 'mismatch';
      note =
        sim >= 0.92
          ? `存在轻微拼写/格式差异（相似度 ${Math.round(sim * 100)}%）`
          : '核心值不一致，请核实防改单费';
    }
    items.push({
      field: def.key,
      label: def.label,
      severity: def.severity,
      systemValue: sysVal ?? null,
      docValue: docVal ?? null,
      status,
      note,
    });
  }

  // 箱封号逐箱核对 + ISO 6346 校验位检测
  const containerIssues = [];
  const docContainers = Array.isArray(extractedDoc.containers) ? extractedDoc.containers : [];
  const sysMap = new Map(
    containers.map((c) => [
      String(c.containerNo || '')
        .trim()
        .toUpperCase(),
      c,
    ])
  );
  const seenDocCntrs = new Set();

  for (const dc of docContainers) {
    const cno = String(dc.containerNo || '')
      .trim()
      .toUpperCase();
    if (!cno) continue;
    seenDocCntrs.add(cno);
    const check = validateISO6346(cno);
    if (!check.valid) {
      containerIssues.push({
        containerNo: cno,
        severity: 'high',
        type: 'invalid_iso6346',
        message: `箱号 ${cno} 未通过 ISO 6346 校验位验证（${check.reason || '疑似录错'}）`,
      });
    }
    const sc = sysMap.get(cno);
    if (!sc) {
      containerIssues.push({
        containerNo: cno,
        severity: 'high',
        type: 'missing_in_system',
        message: `待审单据包含箱号 ${cno}，但系统箱单中不存在`,
      });
      continue;
    }
    const docSeal = normalizeValueForCompare('sealNo', dc.sealNo);
    const sysSeal = normalizeValueForCompare('sealNo', sc.sealNo);
    if (docSeal && sysSeal && docSeal !== sysSeal) {
      containerIssues.push({
        containerNo: cno,
        severity: 'high',
        type: 'seal_mismatch',
        message: `箱号 ${cno} 封号不一致：系统 ${sc.sealNo} vs 单据 ${dc.sealNo}`,
      });
    }
  }
  for (const sc of containers) {
    const cno = String(sc.containerNo || '')
      .trim()
      .toUpperCase();
    if (cno && docContainers.length > 0 && !seenDocCntrs.has(cno)) {
      containerIssues.push({
        containerNo: cno,
        severity: 'medium',
        type: 'missing_in_doc',
        message: `系统箱号 ${cno} 未出现在待审单据中`,
      });
    }
  }

  const mismatchCount =
    items.filter((i) => i.status === 'mismatch').length +
    containerIssues.filter((c) => c.severity === 'high').length;

  return {
    orderId: order.id,
    orderNo: order.orderNo,
    docLabel: extractedDoc.docLabel || '待审单证',
    summary: {
      totalChecked: items.length,
      mismatchCount,
      passed: mismatchCount === 0,
    },
    items,
    containerIssues,
  };
}

// 2) 银行水单待核销应收本地凑单推荐（精确单号 → 精确单笔金额 → 精确子集和 → FIFO 账龄）
async function recommendReceiptAllocations({
  customerId,
  currency,
  totalAmount,
  matchedRefNos = [],
  scopeWhere = {},
}) {
  const target = Number(totalAmount) || 0;
  if (!customerId || !currency || target <= 0) {
    return { strategy: 'none', recommendedTotal: 0, residual: target, items: [] };
  }
  const curr = String(currency).toUpperCase();
  const orders = await Order.findAll({
    where: { ...scopeWhere, customerId },
    attributes: ['id', 'orderNo', 'mblNo'],
    raw: true,
  });
  if (!orders.length) return { strategy: 'none', recommendedTotal: 0, residual: target, items: [] };

  const orderMap = new Map(orders.map((o) => [o.id, o]));
  const openRecords = await FinanceRecord.findAll({
    where: {
      orderId: { [Op.in]: orders.map((o) => o.id) },
      ...CUSTOMER_RECEIVABLE,
      currency: curr,
      status: { [Op.in]: ['unpaid', 'partial'] },
      reverseRef: null,
    },
    order: [
      ['dueDate', 'ASC'],
      ['createdAt', 'ASC'],
    ],
    raw: true,
  });

  const candidates = openRecords
    .map((r) => {
      const openAmt = Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2));
      const ord = orderMap.get(r.orderId) || {};
      return {
        financeRecordId: r.id,
        orderId: r.orderId,
        orderNo: ord.orderNo || '',
        blNo: ord.mblNo || '',
        description: r.description || r.category,
        currency: r.currency,
        amount: Number(r.amount || 0),
        openAmount: openAmt,
        dueDate: r.dueDate || null,
      };
    })
    .filter((c) => c.openAmount > 0.009);

  if (!candidates.length) {
    return { strategy: 'none', recommendedTotal: 0, residual: target, items: [] };
  }

  const targetCents = Math.round(target * 100);

  // 策略 A：备注单号直接命中
  const refSet = new Set(
    (matchedRefNos || [])
      .map((x) =>
        String(x || '')
          .trim()
          .toUpperCase()
      )
      .filter(Boolean)
  );
  if (refSet.size) {
    const refHits = candidates.filter(
      (c) => refSet.has(c.orderNo.toUpperCase()) || (c.blNo && refSet.has(c.blNo.toUpperCase()))
    );
    if (refHits.length) {
      let rem = targetCents;
      const picked = [];
      for (const item of refHits) {
        if (rem <= 0) break;
        const take = Math.min(rem, Math.round(item.openAmount * 100));
        picked.push({
          ...item,
          allocateAmount: Number((take / 100).toFixed(2)),
          reason: '水单备注单号直命中',
        });
        rem -= take;
      }
      return {
        strategy: 'ref_match',
        recommendedTotal: Number(((targetCents - rem) / 100).toFixed(2)),
        residual: Number((rem / 100).toFixed(2)),
        items: picked,
      };
    }
  }

  // 策略 B：单笔金额精确相等
  const exactSingle = candidates.find((c) => Math.round(c.openAmount * 100) === targetCents);
  if (exactSingle) {
    return {
      strategy: 'exact_single',
      recommendedTotal: exactSingle.openAmount,
      residual: 0,
      items: [
        { ...exactSingle, allocateAmount: exactSingle.openAmount, reason: '单笔应收金额完全吻合' },
      ],
    };
  }

  // 策略 C：前 15 笔未结清应收精确子集和凑单
  const top = candidates.slice(0, 15);
  const subset = findExactSubset(top, targetCents);
  if (subset) {
    return {
      strategy: 'exact_subset',
      recommendedTotal: target,
      residual: 0,
      items: subset.map((item) => ({
        ...item,
        allocateAmount: item.openAmount,
        reason: '多笔应收组合金额精准凑齐',
      })),
    };
  }

  // 策略 D：按到期日/账龄 FIFO 顺序拆分推荐
  let rem = targetCents;
  const fifo = [];
  for (const item of candidates) {
    if (rem <= 0) break;
    const take = Math.min(rem, Math.round(item.openAmount * 100));
    fifo.push({
      ...item,
      allocateAmount: Number((take / 100).toFixed(2)),
      reason: '按到期日先进先出（FIFO）推荐',
    });
    rem -= take;
  }
  return {
    strategy: 'fifo_aging',
    recommendedTotal: Number(((targetCents - rem) / 100).toFixed(2)),
    residual: Number((rem / 100).toFixed(2)),
    items: fifo,
  };
}

function findExactSubset(items, targetCents) {
  let found = null;
  function dfs(idx, sum, path) {
    if (found) return;
    if (sum === targetCents) {
      found = [...path];
      return;
    }
    if (idx >= items.length || sum > targetCents || path.length >= 6) return;
    const cents = Math.round(items[idx].openAmount * 100);
    if (sum + cents <= targetCents) {
      path.push(items[idx]);
      dfs(idx + 1, sum + cents, path);
      path.pop();
    }
    dfs(idx + 1, sum, path);
  }
  dfs(0, 0, []);
  return found;
}

// 3) 供应商月结应付跨单批量对账引擎（0 Token 本地 SQL 核对 + 锁费/锁账期红线保护）
async function reconcileApStatement({ items = [], supplierId = null, scopeWhere = {} }) {
  const closedPeriods = await AccountingPeriod.findAll({
    where: { status: { [Op.in]: ['closed', 'locked'] } },
    attributes: ['periodCode'],
    raw: true,
  });
  const closedSet = new Set(closedPeriods.map((p) => String(p.periodCode || '').slice(0, 7)));

  const results = [];
  const summary = {
    total: 0,
    matched: 0,
    missingInSystem: 0,
    amountDiff: 0,
    unmatchedOrder: 0,
    protectedCount: 0,
  };

  for (let i = 0; i < items.length; i += 1) {
    const row = items[i] || {};
    const amount = Number(row.amount);
    if (!Number.isFinite(amount) || amount === 0) continue;
    summary.total += 1;

    const currency = String(row.currency || 'CNY')
      .toUpperCase()
      .replace('RMB', 'CNY');
    const category = row.category || (await matchFeeCategory(row.description));
    const orderHit = await matchOrderByRefs(
      {
        orderNo: row.orderNo,
        blNo: row.blNo,
        bookingNo: row.bookingNo,
        containerNos: row.containerNo ? [row.containerNo] : [],
      },
      scopeWhere
    );

    if (!orderHit) {
      summary.unmatchedOrder += 1;
      results.push({
        rowIndex: row._rowIndex || i + 1,
        status: 'unmatched_order',
        canAutoCreateDraft: false,
        protected: false,
        orderId: null,
        orderNo: row.orderNo || null,
        blNo: row.blNo || null,
        containerNo: row.containerNo || null,
        description: row.description || '应付费用',
        category,
        currency,
        statementAmount: amount,
        systemAmount: null,
        diffAmount: amount,
        reason: '未在权限范围内匹配到对应订单',
      });
      continue;
    }

    const order = orderHit.order;
    const payables = await FinanceRecord.findAll({
      where: {
        orderId: order.id,
        direction: 'payable',
        currency,
        reverseRef: null,
        status: { [Op.ne]: 'waived' },
      },
      raw: true,
    });

    const matchFee =
      payables.find(
        (p) =>
          (supplierId && p.counterpartyId === supplierId && p.category === category) ||
          (p.category === category && Math.abs(Number(p.amount) - amount) < 0.01)
      ) || payables.find((p) => p.category === category);

    if (!matchFee) {
      summary.missingInSystem += 1;
      results.push({
        rowIndex: row._rowIndex || i + 1,
        status: 'missing_in_system',
        canAutoCreateDraft: true,
        protected: false,
        orderId: order.id,
        orderNo: order.orderNo,
        matchedBy: orderHit.matchedBy,
        description: row.description || category,
        category,
        currency,
        statementAmount: amount,
        systemAmount: 0,
        diffAmount: amount,
        reason: '系统该票订单尚未录入该应付费用，可勾选一键补录为草稿',
      });
      continue;
    }

    const sysAmt = Number(matchFee.amount || 0);
    const diff = Number((amount - sysAmt).toFixed(2));
    const settleMonth = String(matchFee.settleMonth || matchFee.createdAt || '').slice(0, 7);
    const isProtected = matchFee.feeStatus === 'locked' || closedSet.has(settleMonth);

    if (Math.abs(diff) < 0.01) {
      summary.matched += 1;
      results.push({
        rowIndex: row._rowIndex || i + 1,
        status: 'matched',
        canAutoCreateDraft: false,
        protected: isProtected,
        orderId: order.id,
        orderNo: order.orderNo,
        financeRecordId: matchFee.id,
        description: row.description || matchFee.description,
        category,
        currency,
        statementAmount: amount,
        systemAmount: sysAmt,
        diffAmount: 0,
        reason: '金额核对完全一致',
      });
    } else {
      summary.amountDiff += 1;
      if (isProtected) summary.protectedCount += 1;
      results.push({
        rowIndex: row._rowIndex || i + 1,
        status: 'amount_diff',
        canAutoCreateDraft: false,
        protected: isProtected,
        orderId: order.id,
        orderNo: order.orderNo,
        financeRecordId: matchFee.id,
        feeStatus: matchFee.feeStatus,
        description: row.description || matchFee.description,
        category,
        currency,
        statementAmount: amount,
        systemAmount: sysAmt,
        diffAmount: diff,
        reason: isProtected
          ? `金额差额 ${diff} ${currency}（该费用已锁费或账期已结账，仅预警绝不自动改动）`
          : `金额差额 ${diff} ${currency}，请人工核实后调整`,
      });
    }
  }

  return { summary, items: results };
}

// 4) 常规四截/免箱期/到港/逾期催款 0 Token 中英双语模板引擎
function renderLocalCommTemplate({ kind = 'si_cutoff', ctx = {} }) {
  const orderNo = ctx.orderNo || '（待补充单号）';
  const blNo = ctx.blNo || ctx.bookingNo || orderNo;
  const vessel = [ctx.vessel, ctx.voyage].filter(Boolean).join(' / ') || 'TBD';
  const deadline = ctx.deadline || ctx.cutoffTime || '近期截止时间';
  const amount = ctx.amount ? `${ctx.currency || 'USD'} ${ctx.amount}` : '未结清账单';

  const templates = {
    si_cutoff: {
      subjectZh: `【截补料提醒】提单/订舱号 ${blNo}（订单 ${orderNo}）请尽快提供 SI 补料`,
      bodyZh: `您好，\n\n贵司委托的订单 ${orderNo}（提单/订舱号：${blNo}，船名航次：${vessel}）将于 ${deadline} 截补料（SI Cutoff）。为避免产生改单费或延误装船，请尽快回复最终提单补料及箱封件毛体数据。\n\n感谢配合！`,
      subjectEn: `[SI Cutoff Reminder] Ref ${blNo} (Order ${orderNo}) - Shipping Instruction Required`,
      bodyEn: `Dear Partner,\n\nPlease be reminded that the SI cutoff for Order ${orderNo} (B/L or Booking: ${blNo}, Vessel/Voyage: ${vessel}) is ${deadline}. Kindly send us the final Shipping Instructions and container details at your earliest convenience to avoid amendment fees or rollover.\n\nBest regards,`,
    },
    vgm_cutoff: {
      subjectZh: `【截 VGM 提醒】提单/订舱号 ${blNo} 请确认集装箱称重数据`,
      bodyZh: `您好，\n\n订单 ${orderNo}（${blNo}，${vessel}）将于 ${deadline} 截 VGM。请尽快确认货重与箱皮重信息，以便我司按时提交船司，避免甩柜风险。\n\n谢谢！`,
      subjectEn: `[VGM Cutoff Reminder] Ref ${blNo} - Verified Gross Mass Required`,
      bodyEn: `Dear Partner,\n\nThe VGM cutoff for Order ${orderNo} (Ref: ${blNo}, Vessel/Voyage: ${vessel}) is ${deadline}. Please confirm the verified container gross weights promptly to ensure smooth loading.\n\nBest regards,`,
    },
    free_time: {
      subjectZh: `【目的港免箱期预警】提单号 ${blNo} 免箱期即将到期`,
      bodyZh: `您好，\n\n进口/目的港提单 ${blNo}（订单 ${orderNo}）的免用箱期（Free Time）将于 ${deadline} 到期。请提醒收货人尽快安排清关提柜还空箱，以免产生高额滞箱费（Detention/Demurrage）。\n\n祝商祺！`,
      subjectEn: `[Free Time Expiry Alert] B/L ${blNo} - Avoid Demurrage/Detention`,
      bodyEn: `Dear Partner,\n\nPlease note that the container free time for B/L ${blNo} (Order ${orderNo}) will expire on ${deadline}. Kindly arrange customs clearance and empty container return in time to avoid demurrage/detention charges.\n\nBest regards,`,
    },
    overdue_ar: {
      subjectZh: `【账单对账与付款提醒】订单 ${orderNo} 尚有未结清费用 ${amount}`,
      bodyZh: `您好，\n\n截至目前，贵司订单 ${orderNo}（提单号：${blNo}）尚有应付账款 ${amount} 已近/已过账期（到期日：${deadline}）。请核对账单并安排汇款，付款后烦请回传水单以便我司及时核销并安排后续放单。\n\n感谢支持！`,
      subjectEn: `[Payment Reminder] Order ${orderNo} - Outstanding Balance ${amount}`,
      bodyEn: `Dear Partner,\n\nThis is a friendly reminder that an outstanding balance of ${amount} for Order ${orderNo} (B/L: ${blNo}, Due Date: ${deadline}) remains unsettled. Kindly arrange payment and share the bank slip so we can allocate and proceed with B/L release smoothly.\n\nBest regards,`,
    },
  };

  return {
    mode: 'local_template',
    ...(templates[kind] || templates.si_cutoff),
  };
}

module.exports = {
  textSimilarity,
  crossCheckOrderDocuments,
  recommendReceiptAllocations,
  reconcileApStatement,
  renderLocalCommTemplate,
};
