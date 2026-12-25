import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { uiConfigAPI } from '@/api/uiConfig';

const ACTIVE_ROLE_KEY = 'activeRole';

const FALLBACK_MODULES = {
  orders_core: true,
  crm_suppliers: true,
  quotations: true,
  bl_customs: true,
  release_lock: true,
  advanced_finance: true,
  ai_copilot: true,
  alerts_webhook: true,
};

const FALLBACK_ROLES = {
  sales: {
    homeRoute: '/workbench/sales',
    hideProfit: false,
    menus: ['role_home', 'quotations', 'orders', 'customers'],
    widgets: ['sales_quick_quote', 'sales_funnel', 'sales_credit_watch', 'sales_route_rates'],
    orderTabs: ['overview', 'booking', 'finance', 'release'],
  },
  operator: {
    homeRoute: '/workbench/operator',
    hideProfit: true,
    menus: ['role_home', 'orders', 'customers', 'suppliers', 'import'],
    widgets: ['ops_cutoff_radar', 'ops_stage_pipeline', 'ops_ai_inbox', 'ops_container_watch'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
  finance: {
    homeRoute: '/workbench/finance',
    hideProfit: false,
    menus: [
      'role_home',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'orders',
      'customers',
      'suppliers',
    ],
    widgets: ['fin_aging_buckets', 'fin_ai_bank_slips', 'fin_release_audit', 'fin_period_lock'],
    orderTabs: ['overview', 'finance', 'release', 'bl'],
  },
  manager: {
    homeRoute: '/workbench/manager',
    hideProfit: false,
    menus: [
      'role_home',
      'quotations',
      'orders',
      'customers',
      'suppliers',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'import',
    ],
    widgets: ['mgr_special_approvals', 'mgr_route_profit', 'mgr_team_workload', 'mgr_risk_radar'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
  admin: {
    homeRoute: '/system/modules',
    hideProfit: false,
    menus: [
      'admin_modules',
      'role_home',
      'quotations',
      'orders',
      'customers',
      'suppliers',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'import',
      'system',
    ],
    widgets: ['mgr_special_approvals', 'ops_cutoff_radar', 'fin_aging_buckets'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
};

export const useUiConfigStore = defineStore('uiConfig', () => {
  const loaded = ref(false);
  const version = ref('');
  const modules = ref({ ...FALLBACK_MODULES });
  const moduleCatalog = ref([]);
  const widgetCatalog = ref([]);
  const roles = ref({ ...FALLBACK_ROLES });
  const availableRoles = ref([]);
  const activeRole = ref(
    typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_ROLE_KEY) || '' : ''
  );

  const currentRoleConfig = computed(() => {
    const r = activeRole.value || 'manager';
    return roles.value[r] || FALLBACK_ROLES[r] || FALLBACK_ROLES.operator;
  });

  const isProfitMasked = computed(() => Boolean(currentRoleConfig.value?.hideProfit));
  const homeRoute = computed(() => currentRoleConfig.value?.homeRoute || '/dashboard');

  function isModuleEnabled(key) {
    if (!key) return true;
    return modules.value[key] !== false;
  }

  function isMenuVisible(menuKey) {
    const menus = currentRoleConfig.value?.menus;
    if (!Array.isArray(menus) || !menus.length) return true;
    return menus.includes(menuKey);
  }

  function isWidgetVisible(widgetId) {
    const list = currentRoleConfig.value?.widgets;
    if (!Array.isArray(list)) return true;
    if (!list.includes(widgetId)) return false;
    const meta = widgetCatalog.value.find((w) => w.id === widgetId);
    return !meta || isModuleEnabled(meta.module);
  }

  function isOrderTabVisible(tabKey) {
    if (tabKey === 'bl' && !isModuleEnabled('bl_customs')) return false;
    if (tabKey === 'release' && !isModuleEnabled('release_lock')) return false;
    const tabs = currentRoleConfig.value?.orderTabs;
    if (!Array.isArray(tabs) || !tabs.length) return true;
    return tabs.includes(tabKey);
  }

  function applyPayload(data) {
    if (!data) return;
    if (data.version != null) version.value = String(data.version);
    if (data.modules) modules.value = { ...FALLBACK_MODULES, ...data.modules };
    if (Array.isArray(data.moduleCatalog)) moduleCatalog.value = data.moduleCatalog;
    if (Array.isArray(data.widgetCatalog)) widgetCatalog.value = data.widgetCatalog;
    if (data.roles) roles.value = { ...roles.value, ...data.roles };
    if (Array.isArray(data.availableRoles)) availableRoles.value = data.availableRoles;
    if (data.activeRole) {
      activeRole.value = data.activeRole;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ACTIVE_ROLE_KEY, data.activeRole);
      }
    }
    loaded.value = true;
  }

  async function refresh() {
    try {
      const data = await uiConfigAPI.get();
      applyPayload(data);
      return data;
    } catch {
      loaded.value = true;
      return null;
    }
  }

  async function ensureLoaded() {
    if (!loaded.value) await refresh();
  }

  async function setActiveRole(roleCode) {
    if (!roleCode) return;
    activeRole.value = roleCode;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACTIVE_ROLE_KEY, roleCode);
    }
    await refresh();
  }

  function checkServerVersion(serverVersion) {
    if (!serverVersion) return;
    const next = String(serverVersion);
    if (loaded.value && version.value && version.value !== next) {
      refresh();
    }
  }

  function reset() {
    loaded.value = false;
    version.value = '';
    modules.value = { ...FALLBACK_MODULES };
    roles.value = { ...FALLBACK_ROLES };
    availableRoles.value = [];
    activeRole.value = '';
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(ACTIVE_ROLE_KEY);
    }
  }

  return {
    loaded,
    version,
    modules,
    moduleCatalog,
    widgetCatalog,
    roles,
    availableRoles,
    activeRole,
    currentRoleConfig,
    isProfitMasked,
    homeRoute,
    isModuleEnabled,
    isMenuVisible,
    isWidgetVisible,
    isOrderTabVisible,
    applyPayload,
    refresh,
    ensureLoaded,
    setActiveRole,
    checkServerVersion,
    reset,
  };
});
