'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildRoles, buildPermissions, buildRolePermissionMap } = require('../src/seedData/rbac');
const { getActiveOrderNodes, ORDER_NODES } = require('../src/domains/order/orderDomain');
const {
  GLOBAL_MODULES,
  DEFAULT_ROLE_WORKBENCH_CONFIGS,
  normalizeModuleConfig,
  normalizeRoleWorkbenchConfig,
} = require('../src/services/uiConfigService');
const {
  maskOrderRow,
  maskFinanceRecords,
  maskFinancialSummary,
  maskTimelineNodes,
  filterOrderExportColumns,
} = require('../src/services/profitMaskService');

test('RBAC: 内置角色包含 sales（业务销售岗）且权限最小化正确', () => {
  const roles = buildRoles();
  const sales = roles.find((r) => r.code === 'sales');
  assert.ok(sales, '应包含 sales 内置角色');
  assert.equal(sales.isSystem, true);
  assert.equal(sales.dataScope, 'self');

  const permMap = buildRolePermissionMap(buildPermissions());
  assert.ok(permMap.sales.includes('quotation:convert'));
  assert.ok(permMap.sales.includes('customer:read'));
  assert.ok(permMap.sales.includes('order:create'));
  assert.equal(permMap.sales.includes('release:approve'), false);
  assert.equal(permMap.sales.includes('system:*'), false);
});

test('模块配置: 核心底座模块强制锁定开启，扩展模块可安全启停', () => {
  assert.equal(GLOBAL_MODULES.length, 8);
  const normalized = normalizeModuleConfig({
    orders_core: false,
    crm_suppliers: false,
    quotations: false,
    ai_copilot: false,
  });
  assert.equal(normalized.orders_core, true);
  assert.equal(normalized.crm_suppliers, true);
  assert.equal(normalized.quotations, false);
  assert.equal(normalized.ai_copilot, false);
  assert.equal(normalized.release_lock, true);
});

test('岗位预设: operator 默认开启 hideProfit=true，白名单过滤非法菜单与组件', () => {
  assert.equal(DEFAULT_ROLE_WORKBENCH_CONFIGS.operator.hideProfit, true);
  assert.equal(DEFAULT_ROLE_WORKBENCH_CONFIGS.sales.hideProfit, false);
  assert.equal(DEFAULT_ROLE_WORKBENCH_CONFIGS.finance.hideProfit, false);
  assert.equal(DEFAULT_ROLE_WORKBENCH_CONFIGS.manager.hideProfit, false);

  const sanitized = normalizeRoleWorkbenchConfig('operator', {
    hideProfit: true,
    menus: ['role_home', 'hacked_menu'],
    widgets: ['ops_cutoff_radar', 'unknown_widget'],
    orderTabs: ['overview', 'booking', 'evil_tab'],
    homeRoute: '/evil-route',
  });
  assert.deepEqual(sanitized.menus, ['role_home']);
  assert.deepEqual(sanitized.widgets, ['ops_cutoff_radar']);
  assert.deepEqual(sanitized.orderTabs, ['overview', 'booking']);
  assert.equal(sanitized.homeRoute, '/workbench/operator');
});

test('模块解耦: 停用 bl_customs 时订单节点动态跳过 customs/cleared 防止卡死完结', () => {
  const fullExport = getActiveOrderNodes('export', { blCustomsEnabled: true });
  assert.equal(fullExport.length, ORDER_NODES.export.length);

  const lightExport = getActiveOrderNodes('export', { blCustomsEnabled: false });
  assert.equal(
    lightExport.some((n) => n.key === 'customs' || n.key === 'cleared'),
    false
  );
  assert.ok(lightExport.some((n) => n.key === 'booked'));
  assert.ok(lightExport.some((n) => n.key === 'delivered'));
});

test('双端脱敏: profitMaskService 正确置空 AR/毛利/导出列/时间线，但保留 AP 应付成本', () => {
  const maskedOrder = maskOrderRow({
    orderNo: 'SO-1',
    totalAmount: 8450,
    profit: 1200,
    marginRate: 18,
  });
  assert.equal(maskedOrder.totalAmount, null);
  assert.equal(maskedOrder.profit, null);
  assert.equal(maskedOrder._profitMasked, true);

  const maskedFees = maskFinanceRecords([
    { id: 1, direction: 'receivable', amount: 1000, unitPrice: 500, paidAmount: 200 },
    { id: 2, direction: 'payable', amount: 700, unitPrice: 350, paidAmount: 0 },
  ]);
  assert.equal(maskedFees[0].amount, null);
  assert.equal(maskedFees[0].unitPrice, null);
  assert.equal(maskedFees[0]._profitMasked, true);
  assert.equal(maskedFees[1].amount, 700);
  assert.equal(maskedFees[1].unitPrice, 350);

  const maskedSummary = maskFinancialSummary({
    receivable: 5000,
    payable: 3000,
    profit: 2000,
    marginRate: 40,
  });
  assert.equal(maskedSummary.receivable, null);
  assert.equal(maskedSummary.profit, null);
  assert.equal(maskedSummary.payable, 3000);
  assert.equal(maskedSummary._profitMasked, true);

  const tl = maskTimelineNodes([
    { type: 'finance', title: '费用 应收 8450.00', description: '海运费 8450.00' },
    { type: 'finance', title: '费用 应付 6300.00', description: '合约海运费 6300.00' },
  ]);
  assert.equal(tl[0].title, '费用 应收 [金额已脱敏]');
  assert.equal(tl[0]._profitMasked, true);
  assert.equal(tl[1].title, '费用 应付 6300.00');

  const exp = filterOrderExportColumns(
    [{ orderNo: 'SO-1', 金额: 8450 }],
    [
      { key: 'orderNo', header: '订单号' },
      { key: '金额', header: '金额' },
    ]
  );
  assert.equal(
    exp.columns.some((c) => c.key === '金额'),
    false
  );
  assert.equal('金额' in exp.rows[0], false);
});
