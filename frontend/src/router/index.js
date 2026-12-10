import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import { getOnboardingStatus } from '@/api/onboarding';

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/Login.vue'),
    meta: { public: true },
  },
  // Onboarding：初始化创建首账号（公开，未初始化时入口）/ 强制改密 / 快速开始向导
  {
    path: '/setup-admin',
    name: 'setupAdmin',
    component: () => import('@/views/onboarding/SetupAdmin.vue'),
    meta: { public: true, title: '初始化系统' },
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
    meta: { title: '快速开始' },
  },
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    // 按权限返回安全首页（避免落到无权限页触发 403 死循环）
    redirect: () => safeHome(useAuthStore()),
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('@/views/Dashboard.vue'),
        meta: { title: '经营看板', icon: 'Odometer', permission: 'dashboard:read' },
      },
      {
        path: 'quotations',
        name: 'quotations',
        component: () => import('@/views/quotations/QuotationList.vue'),
        meta: { title: '报价管理', icon: 'PriceTag', permission: 'quotation:read' },
      },
      {
        path: 'quotations/edit/:id?',
        name: 'quotationEdit',
        component: () => import('@/views/quotations/QuotationEdit.vue'),
        meta: { title: '编辑报价', hidden: true, permission: 'quotation:create' },
      },
      {
        path: 'quotations/:id',
        name: 'quotationDetail',
        component: () => import('@/views/quotations/QuotationDetail.vue'),
        meta: { title: '报价详情', hidden: true, permission: 'quotation:read' },
      },
      {
        path: 'quotation-templates',
        name: 'quotationTemplates',
        component: () => import('@/views/quotations/QuotationTemplateList.vue'),
        meta: { title: '报价模板', hidden: true, permission: 'quotation:read' },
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
        meta: { title: '订舱记录', hidden: true, permission: 'booking:read' },
      },
      {
        path: 'customs',
        name: 'customs',
        component: () => import('@/views/customs/CustomsList.vue'),
        meta: { title: '报关记录', hidden: true, permission: 'customs:read' },
      },
      {
        path: 'documents',
        name: 'documents',
        component: () => import('@/views/documents/DocumentList.vue'),
        meta: { title: '单证中心', hidden: true, permission: 'document:read' },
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
        path: 'finance/statement',
        name: 'statement',
        component: () => import('@/views/finance/StatementList.vue'),
        meta: { title: '对账单', icon: 'Tickets', permission: 'finance:read' },
      },
      {
        path: 'finance/invoices',
        name: 'invoices',
        component: () => import('@/views/finance/InvoiceList.vue'),
        meta: { title: '发票管理', icon: 'Ticket', permission: 'finance:read' },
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
        meta: { title: '借记通知单', hidden: true, permission: 'finance:read' },
      },
      {
        path: 'finance/bills-of-lading',
        name: 'billsOfLading',
        component: () => import('@/views/finance/BillOfLadingList.vue'),
        meta: { title: '提单台账', hidden: true, permission: 'order:read' },
      },
      {
        path: 'finance/reconciliation',
        name: 'reconciliation',
        component: () => import('@/views/finance/ReconciliationDashboard.vue'),
        meta: { title: '对账工作台', hidden: true, permission: 'finance:read' },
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
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/Forbidden.vue'),
    meta: { title: '无权限' },
  },
  { path: '/:pathMatch(.*)*', redirect: () => safeHome(useAuthStore()) },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

// 按权限返回可访问的默认首页（替代仅按角色，避免落到无权限页触发 403 死循环）
export function safeHome(auth) {
  if (auth.role === 'admin' && auth.hasPermission('dashboard:read')) return '/dashboard';
  if (auth.role === 'finance' && auth.hasPermission('finance:read')) return '/finance';
  if (auth.role === 'operator' && auth.hasPermission('order:read')) return '/orders';
  if (auth.role === 'sales' && auth.hasPermission('customer:read')) return '/customers';
  if (auth.hasPermission('dashboard:read')) return '/dashboard';
  if (auth.hasPermission('order:read')) return '/orders';
  if (auth.hasPermission('finance:read')) return '/finance';
  if (auth.hasPermission('customer:read')) return '/customers';
  if (auth.hasPermission('quotation:read')) return '/quotations';
  return '/import';
}

// AC-01：首次登录且系统未配置公司 → 重定向 /onboarding（可跳过；完成/跳过标记后不再出现）
// 判定依赖 GET /onboarding/status（权威源）；接口未就绪时 fail-open，不打扰存量用户
async function shouldRedirectOnboarding() {
  const onboarding = useOnboardingStore();
  if (onboarding.flags.wizardFinished) return false;
  try {
    const status = await getOnboardingStatus();
    if (!status) return false;
    const hasData =
      Number(status.customers || 0) > 0 ||
      Number(status.quotations || 0) > 0 ||
      Number(status.orders || 0) > 0;
    const configured = !!status.companyConfigured || hasData;
    if (configured) {
      // 自愈：存量系统已有数据 → 补写完成标记，避免反复拦截
      onboarding.setFlag('wizardFinished', true);
      return false;
    }
    return true;
  } catch {
    return false; // 后端未就绪/网络异常 → 不拦截
  }
}

function resolveSpecialRoleRedirect(to, auth) {
  if (auth.role === 'customer' && to.path !== '/portal' && to.path !== '/403') {
    return { path: '/portal' };
  }
  if (to.path === '/portal' && auth.role && auth.role !== 'customer') {
    return { path: safeHome(auth) };
  }
  return null;
}

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  const token = localStorage.getItem('token');
  if (!to.meta.public && !token) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  if (to.path === '/login' && token) {
    return { path: safeHome(auth) };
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
  const roleRedirect = resolveSpecialRoleRedirect(to, auth);
  if (roleRedirect) return roleRedirect;

  // AC-01：首次登录 → /onboarding（引导完成后不再出现；customer 门户不参与）
  if (
    token &&
    auth.role &&
    auth.role !== 'customer' &&
    !['/onboarding', '/setup-password', '/setup-admin', '/login', '/portal', '/403'].includes(
      to.path
    ) &&
    (await shouldRedirectOnboarding())
  ) {
    return { path: '/onboarding' };
  }
  // 权限校验
  if (to.meta.permission && token && !auth.hasPermission(to.meta.permission)) {
    return { path: '/403' };
  }
  document.title = (to.meta.title ? to.meta.title + ' - ' : '') + '货运代理管理系统';
  return true;
});

export default router;
