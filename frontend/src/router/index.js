import { createRouter, createWebHistory, createMemoryHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import { useUiConfigStore } from '@/stores/uiConfig';

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/Login.vue'),
    meta: { public: true },
  },
  // Onboarding：统一开箱初始化向导（空库未登录时由 Step 1 起步，已登录管理员进入配置步骤）/ 强制改密
  {
    path: '/setup-admin',
    redirect: '/onboarding',
  },
  {
    path: '/setup-password',
    name: 'setupPassword',
    component: () => import('@/views/onboarding/SetupPassword.vue'),
    meta: { title: '设置新密码' },
  },
  {
    path: '/onboarding',
    name: 'onboarding',
    component: () => import('@/views/onboarding/OnboardingWizard.vue'),
    meta: { public: true, title: '系统初始化配置' },
  },
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    // 按权限返回安全首页（避免落到无权限页触发 403 死循环）
    redirect: () => safeHome(useAuthStore(), useUiConfigStore()),
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('@/views/Dashboard.vue'),
        meta: { title: '经营看板', icon: 'Odometer', permission: 'dashboard:read' },
      },
      {
        path: 'workbench/sales',
        name: 'salesWorkbench',
        component: () => import('@/views/workbench/SalesWorkbench.vue'),
        meta: { title: '业务销售工作台', icon: 'TrendCharts', permission: 'dashboard:read' },
      },
      {
        path: 'workbench/operator',
        name: 'operatorWorkbench',
        component: () => import('@/views/workbench/OperatorWorkbench.vue'),
        meta: { title: '海运操作单证台', icon: 'Ship', permission: 'order:read' },
      },
      {
        path: 'workbench/finance',
        name: 'financeWorkbench',
        component: () => import('@/views/workbench/FinanceWorkbench.vue'),
        meta: { title: '财务结算工作台', icon: 'Money', permission: 'finance:read' },
      },
      {
        path: 'workbench/manager',
        name: 'managerWorkbench',
        component: () => import('@/views/workbench/ManagerWorkbench.vue'),
        meta: { title: '经理经营特批台', icon: 'DataBoard', permission: 'dashboard:read' },
      },
      {
        path: 'quotations',
        name: 'quotations',
        component: () => import('@/views/quotations/QuotationList.vue'),
        meta: {
          title: '报价管理',
          icon: 'PriceTag',
          permission: 'quotation:read',
          module: 'quotations',
        },
      },
      {
        path: 'quotations/edit/:id?',
        name: 'quotationEdit',
        component: () => import('@/views/quotations/QuotationEdit.vue'),
        meta: {
          title: '编辑报价',
          hidden: true,
          permission: 'quotation:create',
          module: 'quotations',
        },
      },
      {
        path: 'quotations/:id',
        name: 'quotationDetail',
        component: () => import('@/views/quotations/QuotationDetail.vue'),
        meta: {
          title: '报价详情',
          hidden: true,
          permission: 'quotation:read',
          module: 'quotations',
        },
      },
      {
        path: 'quotation-templates',
        name: 'quotationTemplates',
        component: () => import('@/views/quotations/QuotationTemplateList.vue'),
        meta: {
          title: '报价模板',
          hidden: true,
          permission: 'quotation:read',
          module: 'quotations',
        },
      },
      {
        path: 'orders',
        name: 'orders',
        component: () => import('@/views/orders/OrderList.vue'),
        meta: { title: '海运订单', icon: 'Ship', permission: 'order:read' },
      },
      {
        path: 'orders/:id',
        name: 'orderDetail',
        component: () => import('@/views/orders/OrderWorkspace.vue'),
        meta: { title: '单票工作台', hidden: true, permission: 'order:read' },
      },
      {
        path: 'bookings',
        name: 'bookings',
        component: () => import('@/views/bookings/BookingList.vue'),
        meta: { title: '订舱记录', hidden: true, permission: 'booking:read', module: 'bl_customs' },
      },
      {
        path: 'customs',
        name: 'customs',
        component: () => import('@/views/customs/CustomsList.vue'),
        meta: { title: '报关记录', hidden: true, permission: 'customs:read', module: 'bl_customs' },
      },
      {
        path: 'documents',
        name: 'documents',
        component: () => import('@/views/documents/DocumentList.vue'),
        meta: {
          title: '单证中心',
          hidden: true,
          permission: 'document:read',
          module: 'bl_customs',
        },
      },
      {
        path: 'customers',
        name: 'customers',
        component: () => import('@/views/customers/CustomerList.vue'),
        meta: { title: '客户管理', icon: 'User', permission: 'customer:read' },
      },
      {
        path: 'customers/:id',
        name: 'customerDetail',
        component: () => import('@/views/customers/CustomerDetail.vue'),
        meta: { title: '客户详情', hidden: true, permission: 'customer:read' },
      },
      {
        path: 'suppliers',
        name: 'suppliers',
        component: () => import('@/views/suppliers/SupplierList.vue'),
        meta: { title: '供应商', icon: 'OfficeBuilding', permission: 'supplier:read' },
      },
      {
        path: 'finance',
        name: 'finance',
        component: () => import('@/views/finance/FinanceList.vue'),
        meta: { title: '财务总账', icon: 'Money', permission: 'finance:read' },
      },
      {
        path: 'finance/commissions',
        name: 'financeCommissions',
        component: () => import('@/views/commissions/CommissionList.vue'),
        meta: { title: '佣金返佣', icon: 'Coin', permission: 'commission:read' },
      },
      {
        path: 'finance/commission-rules',
        name: 'financeCommissionRules',
        component: () => import('@/views/commissions/CommissionRules.vue'),
        meta: { title: '佣金规则', hidden: true, permission: 'commission:read' },
      },
      {
        path: 'finance/statement',
        name: 'statement',
        component: () => import('@/views/finance/StatementList.vue'),
        meta: {
          title: '对账单',
          icon: 'Tickets',
          permission: 'finance:read',
          module: 'advanced_finance',
        },
      },
      {
        path: 'finance/invoices',
        name: 'invoices',
        component: () => import('@/views/finance/InvoiceList.vue'),
        meta: {
          title: '发票管理',
          icon: 'Ticket',
          permission: 'finance:read',
          module: 'advanced_finance',
        },
      },
      {
        path: 'finance/vat-settings',
        name: 'vatSettings',
        component: () => import('@/views/finance/VatSettings.vue'),
        meta: {
          title: '数电票设置',
          hidden: true,
          permission: 'finance:update',
          module: 'advanced_finance',
        },
      },
      {
        path: 'finance/profit-report',
        name: 'profitReport',
        component: () => import('@/views/finance/ProfitReport.vue'),
        meta: { title: '毛利与账龄', icon: 'DataAnalysis', permission: 'finance:read' },
      },
      {
        path: 'finance/aging',
        name: 'agingAnalysis',
        component: () => import('@/views/finance/AgingAnalysis.vue'),
        meta: { title: '应收账龄', hidden: true, permission: 'finance:read' },
      },
      {
        path: 'finance/debit-notes',
        name: 'debitNotes',
        component: () => import('@/views/finance/DebitNoteList.vue'),
        meta: {
          title: '借记通知单',
          hidden: true,
          permission: 'finance:read',
          module: 'advanced_finance',
        },
      },
      {
        path: 'finance/bills-of-lading',
        name: 'billsOfLading',
        component: () => import('@/views/finance/BillOfLadingList.vue'),
        meta: { title: '提单台账', hidden: true, permission: 'order:read', module: 'bl_customs' },
      },
      {
        path: 'finance/settlement-center',
        name: 'settlementCenter',
        component: () => import('@/views/finance/PayableAndVoucherCenter.vue'),
        meta: { title: '商业结算中心', icon: 'Wallet', permission: 'finance:read' },
      },
      {
        path: 'finance/reconciliation',
        name: 'reconciliation',
        component: () => import('@/views/finance/ReconciliationDashboard.vue'),
        meta: {
          title: '对账工作台',
          hidden: true,
          permission: 'finance:read',
          module: 'advanced_finance',
        },
      },
      {
        path: 'import',
        name: 'import',
        component: () => import('@/views/import/ImportCenter.vue'),
        meta: { title: '数据导入', icon: 'Upload', permission: undefined },
      },
      {
        path: 'system',
        name: 'system',
        component: () => import('@/views/system/SystemManage.vue'),
        meta: { title: '系统设置', icon: 'Setting', permission: 'system:user' },
      },
      {
        path: 'system/modules',
        name: 'moduleAssembly',
        component: () => import('@/views/system/ModuleAssemblyCenter.vue'),
        meta: { title: '模块与岗位装配', hidden: true, permission: 'system:*' },
      },
      {
        path: 'system/health',
        name: 'health',
        component: () => import('@/views/system/HealthCheck.vue'),
        meta: { title: '系统健康', hidden: true, permission: 'system:user' },
      },
      {
        path: 'system/security-check',
        name: 'securityCheck',
        component: () => import('@/views/system/SecurityCheck.vue'),
        meta: { title: '安全检测', hidden: true, permission: 'system:user' },
      },
      {
        path: 'system/groups',
        name: 'groups',
        component: () => import('@/views/system/GroupManage.vue'),
        meta: { title: '小组管理', hidden: true, permission: 'system:group' },
      },
      {
        path: 'system/company',
        name: 'company',
        component: () => import('@/views/system/CompanySetting.vue'),
        meta: { title: '公司设置', hidden: true, permission: 'system:company' },
      },
    ],
  },
  {
    path: '/m/oauth-callback',
    name: 'mobileOauthCallback',
    component: () => import('@/layouts/MobileLayout.vue'),
    meta: { public: true, title: '协同平台授权中' },
  },
  {
    path: '/m',
    component: () => import('@/layouts/MobileLayout.vue'),
    redirect: '/m/approvals',
    children: [
      {
        path: 'approvals',
        name: 'mobileApprovals',
        component: () => import('@/views/mobile/MobileApprovals.vue'),
        meta: { title: '移动审批' },
      },
      {
        path: 'reports',
        name: 'mobileReports',
        component: () => import('@/views/mobile/MobileReports.vue'),
        meta: { title: '经营快报' },
      },
      {
        path: 'alerts',
        name: 'mobileAlerts',
        component: () => import('@/views/mobile/MobileAlerts.vue'),
        meta: { title: '截关预警' },
      },
    ],
  },
  {
    path: '/share/:token',
    name: 'externalShare',
    component: () => import('@/views/public/ExternalShareView.vue'),
    meta: { public: true, title: '外部在线确认' },
  },
  {
    path: '/portal',
    name: 'customerPortal',
    component: () => import('@/views/portal/CustomerPortal.vue'),
    meta: { title: '客户自助门户' },
  },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/Forbidden.vue'),
    meta: { title: '无权限' },
  },
  { path: '/:pathMatch(.*)*', redirect: () => safeHome(useAuthStore(), useUiConfigStore()) },
];

const router = createRouter({
  history: typeof window === 'undefined' ? createMemoryHistory() : createWebHistory(),
  routes,
});

export { routes };

const ROLE_WORKBENCH_ROUTES = [
  ['admin', '/system/modules', ['system:*']],
  ['manager', '/workbench/manager', ['dashboard:read']],
  ['finance', '/workbench/finance', ['finance:read']],
  ['operator', '/workbench/operator', ['order:read']],
  ['sales', '/workbench/sales', ['dashboard:read', 'customer:read']],
];

// 按激活岗位与权限返回专属默认工作台首页（避免落到无权限页触发 403 死循环）
export function safeHome(auth, uiConfig) {
  if (auth.role === 'customer') return '/portal';
  const role = uiConfig?.activeRole || auth.role;
  const matched = ROLE_WORKBENCH_ROUTES.find(
    ([r, , perms]) => r === role && perms.some((p) => auth.hasPermission(p))
  );
  if (matched) return matched[1];
  if (auth.hasPermission('dashboard:read')) return '/dashboard';
  if (auth.hasPermission('order:read')) return '/orders';
  if (auth.hasPermission('finance:read')) return '/finance';
  if (auth.hasPermission('customer:read')) return '/customers';
  if (
    (!uiConfig || uiConfig.isModuleEnabled('quotations')) &&
    auth.hasPermission('quotation:read')
  ) {
    return '/quotations';
  }
  return '/import';
}

function isAdminAccount(auth) {
  return auth.role === 'admin' || auth.hasPermission('system:*');
}

// 仅管理员在服务端 onboardingStatus === 'pending' 时引导至 /onboarding；失败时 fail-open
async function shouldRedirectOnboarding(auth) {
  if (!isAdminAccount(auth)) return false;
  const onboarding = useOnboardingStore();
  const userId = auth.user?.id || null;
  if (!onboarding.statusLoaded || onboarding.loadedUserId !== userId) {
    await onboarding.fetchStatus(userId);
  }
  if (!onboarding.statusLoaded || !onboarding.status) return false;
  return onboarding.status.onboardingStatus === 'pending';
}

function resolveSpecialRoleRedirect(to, auth, uiConfig) {
  if (auth.role === 'customer' && to.path !== '/portal' && to.path !== '/403') {
    return { path: '/portal' };
  }
  if (to.path === '/portal' && auth.role && auth.role !== 'customer') {
    return { path: safeHome(auth, uiConfig) };
  }
  return null;
}

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  const uiConfig = useUiConfigStore();
  const token = localStorage.getItem('token');
  if (to.path === '/m/oauth-callback') {
    return true;
  }
  if (!to.meta.public && !token) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if (token && !to.meta.public && to.path !== '/setup-password') {
    await uiConfig.ensureLoaded();
  }
  if (to.path === '/login' && token) {
    return { path: safeHome(auth, uiConfig) };
  }
  // Onboarding：默认账号首登强制改密（customer 门户账号除外），改密前拦在系统外
  if (
    token &&
    auth.user?.mustChangePassword &&
    auth.role !== 'customer' &&
    to.path !== '/setup-password'
  ) {
    return { path: '/setup-password' };
  }
  const roleRedirect = resolveSpecialRoleRedirect(to, auth, uiConfig);
  if (roleRedirect) return roleRedirect;

  // 非管理员手动访问 /onboarding 时直接送回其默认工作台
  if (to.path === '/onboarding' && token && auth.role && !isAdminAccount(auth)) {
    return { path: safeHome(auth, uiConfig) };
  }

  // 仅管理员在服务端状态为 pending 时首次登录重定向到 /onboarding
  if (
    token &&
    auth.role &&
    auth.role !== 'customer' &&
    !['/onboarding', '/setup-password', '/setup-admin', '/login', '/portal', '/403'].includes(
      to.path
    ) &&
    (await shouldRedirectOnboarding(auth))
  ) {
    return { path: '/onboarding' };
  }
  // 全局模块停用守卫：直链访问已停用模块路由时重定向回安全首页
  if (to.meta.module && token && !uiConfig.isModuleEnabled(to.meta.module)) {
    const fallback = safeHome(auth, uiConfig);
    return { path: fallback === to.path ? '/orders' : fallback };
  }
  // 权限校验
  if (to.meta.permission && token && !auth.hasPermission(to.meta.permission)) {
    return { path: '/403' };
  }
  document.title = (to.meta.title ? to.meta.title + ' - ' : '') + '货运代理管理系统';
  return true;
});

export default router;
