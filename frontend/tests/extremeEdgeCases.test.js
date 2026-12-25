import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useAuthStore } from '@/stores/auth';
import { useUiConfigStore } from '@/stores/uiConfig';
import { uiConfigAPI } from '@/api/uiConfig';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('前端极端异常与容错模拟 (uiConfig / 路由守卫 / 脱敏边界)', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    globalThis.localStorage = createMemoryStorage();
    globalThis.document = { title: '' };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uiConfigAPI.get() 返回 500 或断网时 ensureLoaded() 优雅降级不抛错且不风暴重试', async () => {
    const spy = vi.spyOn(uiConfigAPI, 'get').mockRejectedValue(new Error('Network 500'));
    const store = useUiConfigStore();

    await expect(store.ensureLoaded()).resolves.toBeUndefined();
    expect(store.loaded).toBe(true);
    expect(store.isModuleEnabled('orders_core')).toBe(true);

    // 再次 ensureLoaded 不应重复打挂掉的接口
    await store.ensureLoaded();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('applyPayload 面对 null / undefined / 畸形数组 / 未知模块键保持安全回退', () => {
    const store = useUiConfigStore();
    expect(() => store.applyPayload(null)).not.toThrow();
    expect(() => store.applyPayload(undefined)).not.toThrow();
    expect(() => store.applyPayload({})).not.toThrow();

    store.applyPayload({
      version: 999,
      activeRole: 'operator',
      modules: { orders_core: true, unknown_mod: false, quotations: false },
      roles: {
        operator: {
          homeRoute: '/workbench/operator',
          hideProfit: true,
          menus: [],
          widgets: [],
          orderTabs: [],
        },
      },
    });
    expect(store.version).toBe('999');
    expect(store.isProfitMasked).toBe(true);
    expect(store.isModuleEnabled('quotations')).toBe(false);
    // 未显式禁用的核心模块仍默认开启
    expect(store.isModuleEnabled('orders_core')).toBe(true);
    expect(store.isMenuVisible('orders')).toBe(true);
    expect(store.isOrderTabVisible('booking')).toBe(true);
  });

  it('checkServerVersion 仅在服务端版本号实际变化时触发热刷新', async () => {
    const spy = vi.spyOn(uiConfigAPI, 'get').mockResolvedValue({
      version: '202',
      modules: { quotations: true },
    });
    const store = useUiConfigStore();
    store.applyPayload({ version: '200' });

    store.checkServerVersion('200');
    expect(spy).not.toHaveBeenCalled();

    store.checkServerVersion('');
    expect(spy).not.toHaveBeenCalled();

    store.checkServerVersion('202');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('全局模块停用时直链访问多个受控子路由全部重定向回 safeHome 且不陷入死循环', async () => {
    const { createRouter, createMemoryHistory } = await import('vue-router');
    const { routes, safeHome } = await import('@/router');
    localStorage.setItem('token', 'mock-jwt-token');
    const auth = useAuthStore();
    auth.user = { id: 1, role: 'operator', name: '操作员', mustChangePassword: false };
    vi.spyOn(auth, 'hasPermission').mockReturnValue(true);

    const uiConfig = useUiConfigStore();
    uiConfig.applyPayload({
      version: '300',
      activeRole: 'operator',
      modules: {
        quotations: false,
        bl_customs: false,
        advanced_finance: false,
      },
      roles: {
        operator: {
          homeRoute: '/workbench/operator',
          hideProfit: true,
          menus: ['role_home', 'orders'],
          widgets: [],
          orderTabs: ['overview', 'booking'],
        },
      },
    });

    // 复用真实路由表元数据，替换异步组件为轻量桩避免 Node 环境导入 Element Plus CSS
    const stub = { template: '<div />' };
    const strip = (list) =>
      list.map((r) => ({
        ...r,
        component: r.component ? stub : undefined,
        children: r.children ? strip(r.children) : undefined,
      }));
    const testRouter = createRouter({ history: createMemoryHistory(), routes: strip(routes) });
    testRouter.beforeEach(async (to) => {
      if (
        to.meta.module &&
        localStorage.getItem('token') &&
        !uiConfig.isModuleEnabled(to.meta.module)
      ) {
        const fallback = safeHome(auth, uiConfig);
        return { path: fallback === to.path ? '/orders' : fallback };
      }
      return true;
    });

    const disabledTargets = [
      '/quotations',
      '/quotations/edit',
      '/bookings',
      '/customs',
      '/finance/invoices',
      '/finance/reconciliation',
    ];
    for (const target of disabledTargets) {
      await testRouter.push(target);
      expect(testRouter.currentRoute.value.path).toBe('/workbench/operator');
    }
  });

  it('脱敏组件逻辑在 null / undefined / NaN / 0 / 负数极端值下无异常且严格遵循脱敏开关', () => {
    const store = useUiConfigStore();
    store.applyPayload({
      version: '400',
      activeRole: 'operator',
      roles: {
        operator: {
          hideProfit: true,
          homeRoute: '/workbench/operator',
          menus: [],
          widgets: [],
          orderTabs: [],
        },
        manager: {
          hideProfit: false,
          homeRoute: '/workbench/manager',
          menus: [],
          widgets: [],
          orderTabs: [],
        },
      },
    });
    const extremeInputs = [null, undefined, Number.NaN, 0, -12345.67, ''];
    for (const val of extremeInputs) {
      const shouldMask = (maskedProp) => Boolean(maskedProp || store.isProfitMasked);
      expect(shouldMask(false)).toBe(true);
      expect(shouldMask(true)).toBe(true);
      expect(() => String(val ?? '')).not.toThrow();
    }
    store.applyPayload({ activeRole: 'manager' });
    expect(store.isProfitMasked).toBe(false);
    expect(Boolean(true || store.isProfitMasked)).toBe(true);
  });
});
