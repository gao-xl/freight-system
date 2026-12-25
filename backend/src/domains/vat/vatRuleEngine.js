'use strict';

// 中国增值税（数电票）货代合规规则与合/拆票纯函数引擎（无数据库依赖）
const { round2 } = require('../../utils/money');

const DEFAULT_TAX_CODES = [
  {
    code: '3040407040000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*国际货物运输代理服务',
    feeCategory: 'ocean_freight',
    transportScope: 'international',
    defaultTaxRate: 0,
    isExempt: true,
    taxZeroFlag: '1',
    preferentialPolicy: '免税',
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '国际海运代理免税（仅可开具数电普票）',
  },
  {
    code: '3040407040000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*国际空运货物运输代理服务',
    feeCategory: 'air_freight',
    transportScope: 'international',
    defaultTaxRate: 0,
    isExempt: true,
    taxZeroFlag: '1',
    preferentialPolicy: '免税',
    unit: '票',
    isDefault: false,
    status: 'active',
    remark: '国际空运代理免税（仅可开具数电普票）',
  },
  {
    code: '3010101020200000000',
    shortName: '运输服务',
    itemName: '*运输服务*陆路货物运输服务',
    feeCategory: 'transport_fee',
    transportScope: 'domestic',
    defaultTaxRate: 9,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '国内公路/拖车运输服务 9%',
  },
  {
    code: '3040407020000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*代理报关服务',
    feeCategory: 'customs_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '报关代理服务 6%',
  },
  {
    code: '3040401000000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*港口码头服务',
    feeCategory: 'port_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '港杂/码头作业服务 6%',
  },
  {
    code: '3040404000000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*仓储服务',
    feeCategory: 'warehouse_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '仓储/堆存服务 6%',
  },
  {
    code: '3040407010000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*货物运输代理服务',
    feeCategory: 'local_charge',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '国内/本地杂费代理服务 6%',
  },
  {
    code: '3040407030000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*单证服务费',
    feeCategory: 'document_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '份',
    isDefault: true,
    status: 'active',
    remark: '单证/文件服务费 6%',
  },
  {
    code: '3040407990000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*其他货运代理服务',
    feeCategory: 'other',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '项',
    isDefault: true,
    status: 'active',
    remark: '其他现代服务/货运代理兜底编码 6%',
  },
];

const TAX_NO_REGEX = /^[0-9A-Z]{15}$|^[0-9A-Z]{18}$|^[0-9A-Z]{20}$/;
const TAX_CODE_REGEX = /^\d{19}$/;

function reject(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function isExemptLine(line) {
  return Boolean(
    line &&
      (line.isExempt ||
        line.exempt ||
        String(line.taxZeroFlag || '') === '1' ||
        String(line.taxZeroFlag || '') === '2')
  );
}

// 校验纳税人识别号 / 统一社会信用代码
function validateTaxNo(taxNo, vatInvoiceType = 'vat_special') {
  const clean = String(taxNo || '')
    .trim()
    .toUpperCase();
  if (!clean) {
    if (vatInvoiceType === 'vat_special') {
      return { valid: false, message: '数电专票必须填写购买方纳税人识别号（统一社会信用代码）' };
    }
    return { valid: true, value: '' };
  }
  if (!TAX_NO_REGEX.test(clean)) {
    return { valid: false, message: `税号格式无效（${clean}），须为 15/18/20 位字母或数字` };
  }
  return { valid: true, value: clean };
}

// 价税分离/正算，精确到分
function calcLineAmounts({ amount, taxRate = 0, priceIncludesTax = false, isExempt = false }) {
  const raw = Number(amount);
  if (!Number.isFinite(raw) || raw < 0) {
    throw reject('明细金额必须为非负数字', 400);
  }
  const rate = isExempt ? 0 : Math.max(0, Number(taxRate) || 0);
  if (rate > 100) throw reject('税率必须在 0-100 之间', 400);

  if (rate === 0) {
    const val = round2(raw);
    return { netAmount: val, taxAmount: 0, totalAmount: val, taxRate: 0 };
  }

  if (priceIncludesTax) {
    const total = round2(raw);
    const net = round2(total / (1 + rate / 100));
    const tax = round2(total - net);
    return { netAmount: net, taxAmount: tax, totalAmount: total, taxRate: rate };
  }

  const net = round2(raw);
  const tax = round2((net * rate) / 100);
  const total = round2(net + tax);
  return { netAmount: net, taxAmount: tax, totalAmount: total, taxRate: rate };
}

// 单张发票增值税合规校验
function validateVatCompliance({
  vatInvoiceType = 'vat_special',
  lines = [],
  buyerName,
  buyerTaxNo,
}) {
  const errors = [];
  if (!['vat_special', 'vat_normal'].includes(vatInvoiceType)) {
    errors.push(`不支持的数电票种：${vatInvoiceType}`);
  }
  if (!String(buyerName || '').trim()) {
    errors.push('购买方名称不能为空');
  }
  const taxCheck = validateTaxNo(buyerTaxNo, vatInvoiceType);
  if (!taxCheck.valid) errors.push(taxCheck.message);

  if (!Array.isArray(lines) || !lines.length) {
    errors.push('至少需要一条开票明细行');
  } else {
    lines.forEach((line, idx) => {
      const rowLabel = `第 ${idx + 1} 行`;
      const tc = String(line.taxCode || '').trim();
      if (!TAX_CODE_REGEX.test(tc)) {
        errors.push(`${rowLabel}税收分类编码无效（${tc || '空'}），须为 19 位数字`);
      }
      const amt = Number(line.totalAmount ?? line.amount ?? 0);
      if (!Number.isFinite(amt) || amt <= 0) {
        errors.push(`${rowLabel}开票金额必须大于 0`);
      }
      if (vatInvoiceType === 'vat_special' && isExemptLine(line)) {
        errors.push(
          `${rowLabel}「${line.description || line.itemName || '明细'}」属于免税/不征税项目，严禁开具数电专票`
        );
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

// 按单张含税总额上限将明细行拆分（单行超限也按比例拆分）
function splitLineIfExceedsLimit(line, limit) {
  const total = round2(line.totalAmount);
  if (total <= limit) return [line];

  const chunks = [];
  let remainingTotal = total;
  let remainingNet = round2(line.netAmount ?? line.amount);
  let remainingTax = round2(line.taxAmount ?? total - remainingNet);
  const origQty = Number(line.quantity) > 0 ? Number(line.quantity) : 1;
  let partIdx = 1;

  while (remainingTotal > 0.001) {
    const isLast = remainingTotal <= limit + 0.001;
    const partTotal = isLast ? round2(remainingTotal) : round2(limit);
    const ratio = isLast ? 1 : partTotal / remainingTotal;
    const partNet = isLast ? round2(remainingNet) : round2(remainingNet * ratio);
    const partTax = isLast ? round2(remainingTax) : round2(partTotal - partNet);
    const partQty = Number((origQty * (partTotal / total)).toFixed(4));

    chunks.push({
      ...line,
      description: `${line.description || line.itemName || '费用'} (拆${partIdx})`,
      quantity: partQty > 0 ? partQty : 1,
      unitPrice: partQty > 0 ? Number((partNet / partQty).toFixed(4)) : partNet,
      amount: partNet,
      netAmount: partNet,
      taxAmount: partTax,
      totalAmount: partTotal,
      splitPart: partIdx,
    });

    remainingTotal = round2(remainingTotal - partTotal);
    remainingNet = round2(remainingNet - partNet);
    remainingTax = round2(remainingTax - partTax);
    partIdx += 1;
    if (partIdx > 500) throw reject('拆票数量超过 500 张安全上限，请调高单张限额', 400);
  }
  return chunks;
}

function bucketLinesByLimit(lines, limit, vatInvoiceType, splitReason) {
  const maxLimit = Number(limit) > 0 ? Number(limit) : 99999.99;
  const expanded = [];
  for (const line of lines) {
    const parts = splitLineIfExceedsLimit(line, maxLimit);
    expanded.push(...parts);
  }

  const buckets = [];
  let current = [];
  let currentTotal = 0;

  for (const line of expanded) {
    const lt = round2(line.totalAmount);
    if (current.length > 0 && round2(currentTotal + lt) > maxLimit) {
      buckets.push(current);
      current = [line];
      currentTotal = lt;
    } else {
      current.push(line);
      currentTotal = round2(currentTotal + lt);
    }
  }
  if (current.length) buckets.push(current);

  return buckets.map((bucketLines) => {
    const amount = round2(bucketLines.reduce((s, l) => s + round2(l.netAmount ?? l.amount), 0));
    const taxAmount = round2(bucketLines.reduce((s, l) => s + round2(l.taxAmount), 0));
    const totalAmount = round2(amount + taxAmount);
    const distinctRates = new Set(
      bucketLines.map((l) => (isExemptLine(l) ? 0 : Number(l.taxRate || 0)))
    );
    const taxRate = distinctRates.size === 1 ? [...distinctRates][0] : 0;
    return {
      vatInvoiceType,
      splitReason: buckets.length > 1 ? `${splitReason || '常规'}/限额拆分` : splitReason || null,
      amount,
      taxAmount,
      totalAmount,
      taxRate,
      hasExempt: bucketLines.some(isExemptLine),
      lines: bucketLines,
    };
  });
}

// 合票/拆票核心计划器（纯函数）
function splitInvoicePlan({
  lines = [],
  desiredVatType = 'vat_special',
  singleInvoiceLimit = 99999.99,
  allowAutoSplit = true,
}) {
  if (!Array.isArray(lines) || !lines.length) {
    throw reject('没有可开票的明细行', 400);
  }
  const exemptLines = lines.filter(isExemptLine);
  const taxableLines = lines.filter((l) => !isExemptLine(l));

  if (desiredVatType === 'vat_special' && exemptLines.length > 0) {
    if (!allowAutoSplit) {
      throw reject(
        '所选明细包含国际免税/不征税项目，不可开具数电专票；请改为数电普票或开启自动拆票',
        400
      );
    }
    const plans = [];
    if (taxableLines.length > 0) {
      plans.push(
        ...bucketLinesByLimit(taxableLines, singleInvoiceLimit, 'vat_special', '应税项-数电专票')
      );
    }
    plans.push(
      ...bucketLinesByLimit(exemptLines, singleInvoiceLimit, 'vat_normal', '免税项自动拆普票')
    );
    return plans;
  }

  return bucketLinesByLimit(lines, singleInvoiceLimit, desiredVatType, null);
}

// 匹配最佳税收分类编码（DB 记录优先，其次内置 DEFAULT_TAX_CODES）
function matchTaxClassification({ category, transportScope, taxCodes = [] }) {
  const pool = [...taxCodes.filter((c) => c && c.status !== 'disabled'), ...DEFAULT_TAX_CODES];
  const cat = String(category || 'other').trim();
  const scope = transportScope || null;

  // 1. 精确匹配 feeCategory + transportScope
  if (scope) {
    const exact = pool.find((c) => c.feeCategory === cat && c.transportScope === scope);
    if (exact) return exact;
  }
  // 2. 匹配 feeCategory
  const byCat =
    pool.find((c) => c.feeCategory === cat && (c.isDefault || !c.transportScope)) ||
    pool.find((c) => c.feeCategory === cat);
  if (byCat) return byCat;

  // 3. 兜底 other
  return (
    pool.find((c) => c.feeCategory === 'other' && c.isDefault) ||
    DEFAULT_TAX_CODES[DEFAULT_TAX_CODES.length - 1]
  );
}

// 货代规范票面备注栏拼装（控制 200 字符内）
function buildFreightInvoiceRemark({
  orderNos = [],
  blNos = [],
  vesselVoyages = [],
  originalCurrency,
  originalAmount,
  exchangeRate,
  customRemark,
} = {}) {
  const parts = [];
  const uniqOrders = [...new Set(orderNos.filter(Boolean).map((s) => String(s).trim()))];
  const uniqBls = [...new Set(blNos.filter(Boolean).map((s) => String(s).trim()))];
  const uniqVessels = [...new Set(vesselVoyages.filter(Boolean).map((s) => String(s).trim()))];

  if (uniqOrders.length)
    parts.push(`订单:${uniqOrders.slice(0, 5).join(',')}${uniqOrders.length > 5 ? '等' : ''}`);
  if (uniqBls.length)
    parts.push(`提单:${uniqBls.slice(0, 5).join(',')}${uniqBls.length > 5 ? '等' : ''}`);
  if (uniqVessels.length) parts.push(`船名航次:${uniqVessels.slice(0, 3).join(',')}`);
  if (
    originalCurrency &&
    String(originalCurrency).toUpperCase() !== 'CNY' &&
    Number(exchangeRate) > 0
  ) {
    const amtTxt = originalAmount != null ? ` ${round2(originalAmount).toFixed(2)}` : '';
    parts.push(
      `原币:${String(originalCurrency).toUpperCase()}${amtTxt} 汇率:${Number(exchangeRate).toFixed(4)}`
    );
  }
  if (customRemark && String(customRemark).trim()) parts.push(String(customRemark).trim());

  const full = parts.join('；');
  return full.length > 200 ? `${full.slice(0, 197)}...` : full;
}

// 人民币大写金额转换
function amountToChineseUpper(num) {
  const val = Number(num) || 0;
  const negative = val < 0;
  const abs = Math.abs(val);
  const fraction = ['角', '分'];
  const digit = ['零', '壹', '贰', '叁', '肆', '伍', '陆', '柒', '捌', '玖'];
  const unit = [
    ['元', '万', '亿'],
    ['', '拾', '佰', '仟'],
  ];
  let s = '';
  for (let i = 0; i < fraction.length; i += 1) {
    s += (digit[Math.floor(abs * 10 * Math.pow(10, i)) % 10] + fraction[i]).replace(/零./, '');
  }
  s = s || '整';
  let n = Math.floor(abs);
  for (let i = 0; i < unit[0].length && n > 0; i += 1) {
    let p = '';
    for (let j = 0; j < unit[1].length && n > 0; j += 1) {
      p = digit[n % 10] + unit[1][j] + p;
      n = Math.floor(n / 10);
    }
    s = p.replace(/(零.)*零$/, '').replace(/^$/, '零') + unit[0][i] + s;
  }
  const res = s
    .replace(/(零.)*零元/, '元')
    .replace(/(零.)+/g, '零')
    .replace(/^整$/, '零元整');
  return negative ? `（负数）${res}` : res;
}

// 生成 20 位全电发票号码（沙箱用）
function generateMockTaxInvoiceNo(date = new Date()) {
  const yy = String(date.getFullYear()).slice(-2);
  const region = '37'; // 青岛/山东示例地区码
  const kind = '2000';
  const rand = String(Math.floor(Math.random() * 1e12)).padStart(12, '0');
  return `${yy}${region}${kind}${rand}`.slice(0, 20);
}

module.exports = {
  DEFAULT_TAX_CODES,
  TAX_NO_REGEX,
  TAX_CODE_REGEX,
  round2,
  reject,
  isExemptLine,
  validateTaxNo,
  calcLineAmounts,
  validateVatCompliance,
  splitInvoicePlan,
  matchTaxClassification,
  buildFreightInvoiceRemark,
  amountToChineseUpper,
  generateMockTaxInvoiceNo,
};
