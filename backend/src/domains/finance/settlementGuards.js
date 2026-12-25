'use strict';

// 收付款核销与手工开票的入参守卫（纯函数，无数据库依赖）

const { round2, isValidAmount } = require('../../utils/money');

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function normalizeCurrency(value) {
  return String(value == null ? '' : value)
    .trim()
    .toUpperCase();
}

/**
 * 解析本次核销的币种，杜绝跨币种 1:1 错核：
 *  - 显式传入到账币种：必须与每一笔目标费用同币种
 *  - 未传入：要求目标费用同币种并沿用之；多币种混合则拒绝
 */
function resolveSettlementCurrency({ currency, fees }) {
  const list = Array.isArray(fees) ? fees : [];
  const feeCurrencies = [...new Set(list.map((f) => normalizeCurrency(f.currency)))];
  if (!feeCurrencies.length) throw reject('未找到可核销的费用记录', 400);
  const explicit = normalizeCurrency(currency);
  const settlement = explicit || (feeCurrencies.length === 1 ? feeCurrencies[0] : '');
  if (!settlement) {
    throw reject(
      `所选费用包含多种币种（${feeCurrencies.join('、')}），请指定到账币种并按币种分批核销`,
      400
    );
  }
  if (!/^[A-Z]{3}$/.test(settlement)) throw reject('币种必须为 3 位字母代码', 400);
  for (const fee of list) {
    const feeCurrency = normalizeCurrency(fee.currency);
    if (feeCurrency !== settlement) {
      throw reject(
        `币种不一致：到账金额为 ${settlement}，费用 #${fee.id} 为 ${feeCurrency || '未设置'}，禁止跨币种 1:1 核销`,
        400
      );
    }
  }
  return settlement;
}

// 收款只能核销该客户名下订单的应收（按订单客户判定）；付款只能核销该供应商的应付（按费用 counterpartyId 判定）
function assertFeesBelongToParty({ direction, customerId, supplierId, fees, orders }) {
  const orderMap = new Map((orders || []).filter(Boolean).map((o) => [Number(o.id), o]));
  const isReceived = direction === 'received';
  const partyId = Number(isReceived ? customerId : supplierId);
  for (const fee of fees || []) {
    let order = null;
    let ownerMismatch = false;
    if (isReceived) {
      // 供应商返佣（category=commission）的对方不是客户，不能用客户到账核销，须在佣金模块登记到账
      if (fee.category === 'commission') {
        throw reject(
          `费用 #${fee.id} 为供应商返佣，不能使用客户收款核销，请在佣金模块登记返佣到账`,
          400
        );
      }
      if (!fee.orderId) continue;
      order = orderMap.get(Number(fee.orderId));
      if (!order) continue;
      ownerMismatch = order.customerId != null && Number(order.customerId) !== partyId;
    } else {
      ownerMismatch = fee.counterpartyId != null && Number(fee.counterpartyId) !== partyId;
    }
    if (ownerMismatch) {
      const target = order ? `订单（${order.orderNo || '#' + order.id}）` : `费用 #${fee.id}`;
      throw reject(
        `费用 #${fee.id} 所属${target}不属于当前${isReceived ? '客户' : '供应商'}，禁止错核`,
        400
      );
    }
  }
  return true;
}

// 手工开票入参：类型、金额、税率、币种必须合法
function validateManualInvoiceInput({ invoiceType, amount, taxRate, currency }) {
  if (!['receivable', 'payable'].includes(invoiceType)) throw reject('开票类型无效', 400);
  const amt = Number(amount);
  if (!isValidAmount(amt) || amt <= 0) throw reject('开票金额必须大于 0 且不超过可处理上限', 400);
  const rawRate = taxRate === undefined || taxRate === null || taxRate === '' ? 0 : Number(taxRate);
  if (!Number.isFinite(rawRate) || rawRate < 0 || rawRate > 100) {
    throw reject('税率必须在 0–100 之间', 400);
  }
  const cur = normalizeCurrency(currency || 'USD');
  if (!/^[A-Z]{3}$/.test(cur)) throw reject('币种必须为 3 位字母代码', 400);
  return {
    amount: round2(amt),
    taxRate: rawRate,
    currency: cur,
    taxAmount: round2((amt * rawRate) / 100),
    totalAmount: round2(amt + (amt * rawRate) / 100),
  };
}

function assertInvoiceCounterparty({ invoiceType, customerId, supplierId }) {
  if (invoiceType === 'receivable' && !customerId) throw reject('应收发票必须指定客户', 400);
  if (invoiceType === 'payable' && !supplierId) throw reject('应付发票必须指定供应商', 400);
  return true;
}

// ── 费用记录通用编辑守卫 ──
// 实收/实付、核销状态、发票号、冲销标记、锁费人、归属只能经各自的专用操作变更，
// 禁止经 PUT /finance/:id 与批量更新直接写入（否则可绕过收付款流水、发票勾稽与数据隔离）。
const FINANCE_SYSTEM_FIELDS = {
  reverseRef: '冲销标记',
  reverseType: '冲销标记',
  reversedAt: '冲销标记',
  reversedBy: '冲销标记',
  reversedReason: '冲销标记',
  confirmedBy: '锁费人',
  confirmedAt: '锁费时间',
  isDemo: '演示数据标记',
};

function isEmptyValue(value) {
  return value === null || value === undefined || value === '';
}

// rec 为空表示新建；有 rec 时仅拦截“相对当前记录发生变化”的字段，原值回传放行
// opts.createOwnerId：新建时的合法归属人（登录用户本人，由 attachOwnership 注入）。
//   传入则新建记录的 ownerId 必须等于它；未传入则新建时不校验归属人（供内部调用复用）。
function assertFinanceRecordPatchAllowed(rec, body, opts = {}) {
  if (!body || typeof body !== 'object') return true;
  const current = rec && typeof rec.get === 'function' ? rec.get() : rec || {};
  const unchanged = (key) => {
    if (body[key] === undefined) return true;
    if (!rec) return false;
    const before = current[key];
    const after = body[key];
    if (isEmptyValue(before) && isEmptyValue(after)) return true;
    if (before instanceof Date) {
      const time = new Date(after).getTime();
      return time === before.getTime();
    }
    return Number(before) === Number(after) || String(before) === String(after);
  };

  if (body.ownerId !== undefined) {
    const createOwnerId = opts.createOwnerId;
    const illegalOnCreate =
      !rec &&
      createOwnerId !== undefined &&
      createOwnerId !== null &&
      String(body.ownerId) !== String(createOwnerId);
    if (illegalOnCreate || (rec && !unchanged('ownerId'))) {
      throw reject('费用归属人不允许直接修改', 400);
    }
  }
  if (rec && body.groupId !== undefined && !unchanged('groupId')) {
    throw reject('费用归属小组不允许直接修改', 400);
  }
  for (const key of Object.keys(FINANCE_SYSTEM_FIELDS)) {
    if (body[key] === undefined) continue;
    if (rec ? !unchanged(key) : !isEmptyValue(body[key])) {
      throw reject(`${FINANCE_SYSTEM_FIELDS[key]}不允许直接修改，请使用对应的专用操作`, 400);
    }
  }
  if (
    body.paidAmount !== undefined &&
    (rec ? !unchanged('paidAmount') : Number(body.paidAmount) > 0)
  ) {
    throw reject('实收/实付金额不允许直接修改，请使用核销或反核销操作', 400);
  }
  if (rec && body.paidAt !== undefined && !unchanged('paidAt')) {
    throw reject('收付款日期不允许直接修改，请使用核销或反核销操作', 400);
  }
  if (body.status !== undefined) {
    if (!rec) {
      if (body.status === 'paid' || body.status === 'partial') {
        throw reject('新建费用不允许直接设为已结清或部分核销，请通过核销操作完成', 400);
      }
    } else if (body.status !== current.status) {
      const waiverToggle =
        ['unpaid', 'waived'].includes(current.status) && ['unpaid', 'waived'].includes(body.status);
      if (!waiverToggle) {
        throw reject('费用核销状态不允许直接修改，请使用核销、反核销或红字冲销操作', 400);
      }
    }
  }
  if (
    body.invoiceNo !== undefined &&
    (rec ? !unchanged('invoiceNo') : !isEmptyValue(body.invoiceNo))
  ) {
    throw reject('发票号不允许直接修改，请使用开票或发票作废操作', 400);
  }
  return true;
}

// 已核销 / 已开票 / 已结清的费用记录严禁直接修改核心金额与归属字段或物理删除
const IMMUTABLE_SETTLED_FIELDS = [
  { key: 'amount', label: '金额' },
  { key: 'unitPrice', label: '单价' },
  { key: 'quantity', label: '数量' },
  { key: 'currency', label: '币种' },
  { key: 'direction', label: '收付方向' },
  { key: 'counterpartyId', label: '往来单位' },
  { key: 'orderId', label: '关联订单' },
];

function assertFinanceMutable(rec, action, body = null, { hasActiveAllocations = false } = {}) {
  if (!rec) return true;
  const paidAmt = Number(rec.paidAmount || 0);
  const hasPaid = Math.abs(paidAmt) > 0.001 || rec.status === 'paid' || rec.status === 'partial';
  const hasInvoice = !isEmptyValue(rec.invoiceNo);
  const isSpecial =
    rec.recordType === 'adjustment' || rec.recordType === 'reversal' || rec.reverseRef != null;

  if (action === 'delete') {
    if (hasPaid || hasActiveAllocations) {
      throw reject(`费用 #${rec.id} 已有收付款核销记录，禁止删除；请先反核销或提交费用更改单`, 409);
    }
    if (hasInvoice) {
      throw reject(`费用 #${rec.id} 已关联发票 ${rec.invoiceNo}，禁止删除；请先作废发票`, 409);
    }
    if (isSpecial) {
      throw reject(`费用 #${rec.id} 为更改单/冲销调整记录，禁止删除`, 409);
    }
    return true;
  }

  if (action === 'update' && body && typeof body === 'object') {
    const current = typeof rec.get === 'function' ? rec.get() : rec;
    const changed = IMMUTABLE_SETTLED_FIELDS.filter(({ key }) => {
      if (body[key] === undefined) return false;
      const before = current[key];
      const after = body[key];
      if (isEmptyValue(before) && isEmptyValue(after)) return false;
      if (key === 'currency') return normalizeCurrency(before) !== normalizeCurrency(after);
      const nb = Number(before);
      const na = Number(after);
      if (Number.isFinite(nb) && Number.isFinite(na)) return Math.abs(nb - na) > 1e-6;
      return String(before) !== String(after);
    });
    if (changed.length) {
      const labels = changed.map((c) => c.label).join('、');
      if (hasPaid || hasActiveAllocations) {
        throw reject(
          `费用 #${rec.id} 已有收付款核销记录，禁止直接修改${labels}；请先反核销或提交费用更改单`,
          409
        );
      }
      if (hasInvoice) {
        throw reject(
          `费用 #${rec.id} 已关联发票 ${rec.invoiceNo}，禁止直接修改${labels}；请先作废发票或提交费用更改单`,
          409
        );
      }
      if (isSpecial) {
        throw reject(`费用 #${rec.id} 为更改单/冲销调整记录，禁止直接修改${labels}`, 409);
      }
    }
  }
  return true;
}

module.exports = {
  normalizeCurrency,
  resolveSettlementCurrency,
  assertFeesBelongToParty,
  validateManualInvoiceInput,
  assertInvoiceCounterparty,
  assertFinanceRecordPatchAllowed,
  assertFinanceMutable,
};
