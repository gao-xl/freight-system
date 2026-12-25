'use strict';

// 权威税率计算服务（与 frontend/src/utils/taxRate.js 保持同步）
// 规则：国内交通运输 9%；国际代理运输免税；报关/装卸/港口码头/仓储等 6%。

const TRANSPORT_CATEGORIES = new Set(['ocean_freight', 'air_freight', 'transport_fee']);

function inferScope(category) {
  if (category === 'ocean_freight' || category === 'air_freight') return 'international';
  if (category === 'transport_fee') return 'domestic';
  return null;
}

function resolveTaxRate(category, transportScope) {
  const cat = category || 'other';
  if (TRANSPORT_CATEGORIES.has(cat)) {
    const scope = transportScope || inferScope(cat);
    if (scope === 'international') {
      return { rate: 0, exempt: true, scope: 'international', label: '免税' };
    }
    return { rate: 9, exempt: false, scope: 'domestic', label: '9%' };
  }
  return { rate: 6, exempt: false, scope: transportScope || null, label: '6%' };
}

module.exports = { inferScope, resolveTaxRate };
