'use strict';

// 税率规则服务（国内增值税）
//
// 依据：财税〔2016〕36号 等现行增值税政策，青岛地区由市南税务局牵头统一执行、逐步普及。
// 规则：
//   - 国内交通运输：9%
//   - 国际代理运输：免税（增值税免税，税率按 0% 计）
//   - 报关/装卸/港口码头/仓储（物流辅助服务）及其他现代/经纪代理服务：6%
//
// 依据 FinanceRecord.category + transportScope(国内外标志) 解析税率，作为发票生成与数电票
// 明细行「税率(sl)/免税类型(lslbs)」的唯一权威来源。税率可被人工在发票层覆盖。

const RATE = {
  DOMESTIC_TRANSPORT: 9,
  AUXILIARY: 6,
  EXEMPT: 0,
};

// 交通运输类：税率随 transportScope 变化
const TRANSPORT_CATEGORIES = ['ocean_freight', 'air_freight', 'transport_fee'];

// 物流辅助服务 / 现代服务 / 经纪代理：统一 6%
const AUXILIARY_CATEGORIES = [
  'local_charge', // 装卸搬运
  'customs_fee', // 报关代理
  'document_fee', // 单证/咨询
  'warehouse_fee', // 仓储
  'port_fee', // 港口码头
  'other',
];

// 未显式填写 transportScope 时，按类别推断默认国内外标志
function inferScope(category) {
  if (category === 'ocean_freight' || category === 'air_freight') return 'international';
  if (category === 'transport_fee') return 'domestic';
  return null;
}

/**
 * 解析税率
 * @param {string} category        费用类别
 * @param {string|null} transportScope 国内外标志（domestic/international）
 * @returns {{ rate:number, exempt:boolean, scope:string|null, label:string }}
 */
function resolveTaxRate(category, transportScope) {
  const cat = category || 'other';
  if (TRANSPORT_CATEGORIES.includes(cat)) {
    const scope = transportScope || inferScope(cat);
    if (scope === 'international') {
      return { rate: RATE.EXEMPT, exempt: true, scope: 'international', label: '免税' };
    }
    return { rate: RATE.DOMESTIC_TRANSPORT, exempt: false, scope: 'domestic', label: '9%' };
  }
  return { rate: RATE.AUXILIARY, exempt: false, scope: transportScope || null, label: '6%' };
}

// 供前端/展示使用的静态规则表（权威计算仍以 resolveTaxRate 为准）
function taxRateRules() {
  return {
    transportScopes: [
      { value: 'domestic', label: '国内' },
      { value: 'international', label: '国际' },
    ],
    rules: [
      {
        category: 'transport_fee',
        scope: 'domestic',
        rate: 9,
        exempt: false,
        label: '国内交通运输 9%',
      },
      {
        category: 'transport_fee',
        scope: 'international',
        rate: 0,
        exempt: true,
        label: '国际代理运输 免税',
      },
      {
        category: 'ocean_freight',
        scope: 'international',
        rate: 0,
        exempt: true,
        label: '国际海运 免税',
      },
      {
        category: 'air_freight',
        scope: 'international',
        rate: 0,
        exempt: true,
        label: '国际空运 免税',
      },
      { category: 'local_charge', scope: null, rate: 6, exempt: false, label: '装卸搬运 6%' },
      { category: 'customs_fee', scope: null, rate: 6, exempt: false, label: '报关代理 6%' },
      { category: 'port_fee', scope: null, rate: 6, exempt: false, label: '港口码头 6%' },
      { category: 'warehouse_fee', scope: null, rate: 6, exempt: false, label: '仓储服务 6%' },
      { category: 'document_fee', scope: null, rate: 6, exempt: false, label: '单证/咨询 6%' },
      { category: 'other', scope: null, rate: 6, exempt: false, label: '其他现代服务 6%' },
    ],
  };
}

module.exports = {
  RATE,
  TRANSPORT_CATEGORIES,
  AUXILIARY_CATEGORIES,
  inferScope,
  resolveTaxRate,
  taxRateRules,
};
