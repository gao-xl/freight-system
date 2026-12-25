import { describe, it, expect, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import router, { safeHome } from '@/router';
import { useUiConfigStore } from '@/stores/uiConfig';

function mockAuth(role, perms) {
  return {
    role,
    hasPermission: (need) => perms.includes('*') || perms.includes(need),
  };
}

describe('v1.2 多岗位工作台路由与模块化装配 Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('路由表已注册 5 大岗位专属工作台、装配中心与客户门户 /portal', () => {
    const allPaths = router.getRoutes().map((r) => r.path);
    expect(allPaths).toContain('/workbench/sales');
    expect(allPaths).toContain('/workbench/operator');
    expect(allPaths).toContain('/workbench/finance');
    expect(allPaths).toContain('/workbench/manager');
    expect(allPaths).toContain('/system/modules');
    expect(allPaths).toContain('/portal');
  });

  it('safeHome 按岗位精准分流至对应工作台首页（含 customer 门户）', () => {
    expect(safeHome(mockAuth('admin', ['*']))).toBe('/system/modules');
    expect(safeHome(mockAuth('manager', ['dashboard:read']))).toBe('/workbench/manager');
    expect(safeHome(mockAuth('finance', ['finance:read']))).toBe('/workbench/finance');
    expect(safeHome(mockAuth('operator', ['order:read']))).toBe('/workbench/operator');
    expect(safeHome(mockAuth('sales', ['dashboard:read', 'customer:read']))).toBe(
      '/workbench/sales'
    );
    expect(safeHome(mockAuth('customer', []))).toBe('/portal');
  });

  it('uiConfig store 模块停用与操作岗默认脱敏状态联动正确', () => {
    const store = useUiConfigStore();
    store.applyPayload({
      version: '100',
      activeRole: 'operator',
      modules: { bl_customs: false, release_lock: false, quotations: false },
      roles: {
        operator: {
          homeRoute: '/workbench/operator',
          hideProfit: true,
          menus: ['role_home', 'orders'],
          widgets: ['ops_cutoff_radar'],
          orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
        },
      },
    });
    expect(store.isProfitMasked).toBe(true);
    expect(store.isOrderTabVisible('bl')).toBe(false);
    expect(store.isOrderTabVisible('release')).toBe(false);
    expect(store.isOrderTabVisible('booking')).toBe(true);
    expect(store.isModuleEnabled('quotations')).toBe(false);
  });

  it('safeHome 支持管理员切换 activeRole 视角并在 quotations 停用时跳过该回退', () => {
    const store = useUiConfigStore();
    store.applyPayload({
      version: '101',
      activeRole: 'operator',
      modules: { quotations: false },
    });
    expect(safeHome(mockAuth('admin', ['*']), store)).toBe('/workbench/operator');
    expect(safeHome(mockAuth('viewer', ['quotation:read']), store)).toBe('/import');
  });

  it('可插拔模块子路由均已声明 meta.module 以便路由守卫拦截直链访问', () => {
    const byPath = Object.fromEntries(router.getRoutes().map((r) => [r.path, r]));
    expect(byPath['/quotations'].meta.module).toBe('quotations');
    expect(byPath['/quotations/edit/:id?'].meta.module).toBe('quotations');
    expect(byPath['/quotations/:id'].meta.module).toBe('quotations');
    expect(byPath['/quotation-templates'].meta.module).toBe('quotations');
    expect(byPath['/bookings'].meta.module).toBe('bl_customs');
    expect(byPath['/customs'].meta.module).toBe('bl_customs');
    expect(byPath['/documents'].meta.module).toBe('bl_customs');
    expect(byPath['/finance/bills-of-lading'].meta.module).toBe('bl_customs');
    expect(byPath['/finance/statement'].meta.module).toBe('advanced_finance');
    expect(byPath['/finance/invoices'].meta.module).toBe('advanced_finance');
    expect(byPath['/finance/debit-notes'].meta.module).toBe('advanced_finance');
    expect(byPath['/finance/reconciliation'].meta.module).toBe('advanced_finance');
  });
});
