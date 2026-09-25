<template>
  <el-container class="layout">
    <!-- ============ 侧边栏（工业精密冷钛深海蓝风） ============ -->
    <aside
      class="sidebar"
      :class="{ collapsed }"
    >
      <div
        class="logo"
        @click="$router.push('/tasks')"
      >
        <div class="logo-box">
          <img
            src="/icons/icon-192.svg"
            class="logo-icon"
            alt="货代管理"
          />
          <span class="logo-glow"></span>
        </div>
        <div
          v-show="!collapsed"
          class="logo-text-wrap"
        >
          <span class="logo-text">LOGIX PRO</span>
          <span class="logo-sub">数字货代系统</span>
        </div>
      </div>

      <nav
        class="menu-scroll"
        aria-label="主导航"
      >
        <div
          v-for="group in menuGroupsFiltered"
          :key="group.label"
          class="menu-group"
        >
          <div
            v-show="!collapsed"
            class="group-label"
          >
            {{ group.label }}
          </div>
          <template
            v-for="item in group.items"
            :key="item.path"
          >
            <el-tooltip
              v-if="collapsed"
              :content="item.title"
              placement="right"
              :show-after="300"
            >
              <div
                class="menu-item"
                :class="{ active: activeMenu === item.path }"
                @click="router.push(item.path)"
              >
                <el-icon class="mi-icon"><component :is="item.icon" /></el-icon>
              </div>
            </el-tooltip>
            <div
              v-else
              class="menu-item"
              :class="{ active: activeMenu === item.path }"
              @click="router.push(item.path)"
            >
              <el-icon class="mi-icon"><component :is="item.icon" /></el-icon>
              <span class="mi-title">{{ item.title }}</span>
              <span
                v-if="activeMenu === item.path"
                class="active-indicator"
              ></span>
            </div>
          </template>
        </div>
      </nav>

      <div
        class="sidebar-foot"
        v-show="!collapsed"
      >
        <div class="foot-line"></div>
        <div class="foot-meta">
          <div class="system-status-indicator">
            <span
              class="status-dot pulse"
              :class="sseConnected ? 'green' : 'gray'"
            ></span>
            <span class="status-txt">{{ sseConnected ? '系统专线就绪' : '离线同步中' }}</span>
          </div>
          <div class="foot-version">v2.0 Enterprise</div>
        </div>
      </div>
    </aside>

    <!-- ============ 主区域 ============ -->
    <el-container class="main">
      <!-- 顶栏 -->
      <header class="topbar">
        <div class="left">
          <button
            class="collapse-btn"
            :aria-label="collapsed ? '展开侧边栏' : '收起侧边栏'"
            @click="collapsed = !collapsed"
          >
            <el-icon><Expand v-if="collapsed" /><Fold v-else /></el-icon>
          </button>

          <div class="breadcrumb-trail">
            <span class="bc-root">航运工作台</span>
            <el-icon class="bc-sep"><ArrowRight /></el-icon>
            <span class="bc-current">{{ currentTitle }}</span>
          </div>
        </div>

        <div class="center-search">
          <!-- Command Palette 唤起按钮 -->
          <div
            class="cmd-trigger"
            @click="openCommandPalette"
          >
            <el-icon class="search-icon"><Search /></el-icon>
            <span class="search-placeholder">快速检索订单、箱号、提单或按快捷键…</span>
            <span class="cmd-badge">⌘ K</span>
          </div>
        </div>

        <div class="right">
          <!-- 实时链路状态 -->
          <div
            class="realtime-badge"
            :title="sseConnected ? '实时推送通信已连接' : '正在建立实时链路'"
          >
            <span
              class="status-dot pulse"
              :class="sseConnected ? 'green' : 'amber'"
            ></span>
            <span class="realtime-txt">{{ sseConnected ? '实时同步' : '连接中' }}</span>
          </div>

          <el-tooltip
            content="消息中心"
            placement="bottom"
          >
            <el-badge
              v-if="auth.isLoggedIn"
              :value="msgCount"
              :max="99"
              :hidden="!msgCount"
              type="danger"
              class="alert-badge"
            >
              <div
                class="icon-btn"
                aria-label="消息中心"
                @click="router.push('/messages')"
              >
                <el-icon><Message /></el-icon>
              </div>
            </el-badge>
          </el-tooltip>

          <el-tooltip
            content="预警中心"
            placement="bottom"
          >
            <el-badge
              v-if="auth.hasPermission('alert:read')"
              :value="alertCount"
              :max="99"
              :hidden="!alertCount"
              class="alert-badge"
            >
              <div
                class="icon-btn"
                aria-label="预警中心"
                @click="router.push('/alerts')"
              >
                <el-icon><Bell /></el-icon>
              </div>
            </el-badge>
          </el-tooltip>

          <el-dropdown @command="handleCommand">
            <button
              class="user-chip"
              aria-label="用户菜单"
            >
              <el-avatar
                :size="30"
                class="avatar"
                >{{ auth.displayName ? auth.displayName.slice(0, 1) : 'U' }}</el-avatar
              >
              <div
                class="user-meta"
                v-show="!collapsed"
              >
                <span class="uname">{{ auth.displayName || '用户' }}</span>
                <span
                  v-if="auth.role"
                  class="role-pill"
                  >{{ roleMap[auth.role] || auth.role }}</span
                >
              </div>
              <el-icon class="caret"><ArrowDown /></el-icon>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="password"
                  ><el-icon><Key /></el-icon>修改密码</el-dropdown-item
                >
                <el-dropdown-item command="security"
                  ><el-icon><Lock /></el-icon>账户安全</el-dropdown-item
                >
                <el-dropdown-item
                  command="logout"
                  divided
                  ><el-icon><SwitchButton /></el-icon>退出登录</el-dropdown-item
                >
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <!-- 多页签工作栏 (Enterprise Multi-Tab Bar) -->
      <nav
        class="tab-bar"
        aria-label="工作页签"
      >
        <div class="tab-scroll-wrap">
          <div
            v-for="t in tabsStore.tabs"
            :key="t.path"
            class="tab-item"
            :class="{ active: tabsStore.activeTab === t.path }"
            @click="switchTab(t.path)"
          >
            <span
              class="tab-dot"
              v-if="tabsStore.activeTab === t.path"
            ></span>
            <span class="tab-title">{{ t.title }}</span>
            <el-icon
              v-if="t.closable !== false"
              class="tab-close"
              @click.stop="tabsStore.removeTab(t.path, router)"
            >
              <Close />
            </el-icon>
          </div>
        </div>

        <div class="tab-actions">
          <el-dropdown
            @command="handleTabAction"
            trigger="click"
          >
            <button
              class="tab-action-btn"
              aria-label="页签操作"
            >
              <el-icon><Grid /></el-icon>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="close-others">关闭其他页签</el-dropdown-item>
                <el-dropdown-item command="close-all">关闭所有页签</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </nav>

      <!-- 主内容区 -->
      <main class="content">
        <router-view v-slot="{ Component }">
          <transition
            name="page"
            mode="out-in"
          >
            <component
              :is="Component"
              class="router-enter-active"
            />
          </transition>
        </router-view>
      </main>
    </el-container>
  </el-container>

  <!-- Command Palette 快捷命令中心 -->
  <el-dialog
    v-model="cmdPaletteVisible"
    :show-close="false"
    width="640px"
    class="cmd-palette-dialog"
    destroy-on-close
    append-to-body
  >
    <div class="cmd-palette">
      <div class="cmd-input-wrap">
        <el-icon class="cmd-search-icon"><Search /></el-icon>
        <input
          ref="cmdInputRef"
          v-model="cmdQuery"
          class="cmd-input"
          placeholder="输入功能名称、订单号、箱号、提单号…"
          @input="handleCmdInput"
          @keydown.down.prevent="navigateCmd(1)"
          @keydown.up.prevent="navigateCmd(-1)"
          @keydown.enter.prevent="selectActiveCmd"
        />
        <span
          class="cmd-esc-tag"
          @click="cmdPaletteVisible = false"
          >ESC</span
        >
      </div>

      <div class="cmd-list-wrap">
        <div
          v-if="cmdLoading"
          class="cmd-loading"
        >
          <el-icon class="is-loading"><Refresh /></el-icon>
          <span>正在检索企业数据…</span>
        </div>
        <div
          v-else-if="cmdResults.length === 0"
          class="cmd-empty"
        >
          <span>未找到相关功能或数据</span>
        </div>
        <div
          v-else
          class="cmd-results"
        >
          <div
            v-for="(item, idx) in cmdResults"
            :key="item.path + item.title"
            class="cmd-item"
            :class="{ active: cmdSelectedIndex === idx }"
            @mouseenter="cmdSelectedIndex = idx"
            @click="executeCmd(item)"
          >
            <div class="cmd-item-icon">
              <el-icon><component :is="item.icon || 'Document'" /></el-icon>
            </div>
            <div class="cmd-item-info">
              <span class="cmd-item-title">{{ item.title }}</span>
              <span class="cmd-item-group">{{ item.group }}</span>
            </div>
            <el-icon class="cmd-item-arrow"><Right /></el-icon>
          </div>
        </div>
      </div>

      <div class="cmd-footer">
        <div class="cmd-shortcuts">
          <span class="cmd-key">↑↓</span> 导航 <span class="cmd-key">↵</span> 确认
          <span class="cmd-key">ESC</span> 退出
        </div>
        <div class="cmd-system-meta">Logix Pro Command Center</div>
      </div>
    </div>
  </el-dialog>

  <!-- 修改密码弹窗 -->
  <el-dialog
    v-model="pwdVisible"
    title="修改密码"
    width="420px"
    align-center
  >
    <el-form
      :model="pwdForm"
      label-width="90px"
    >
      <el-form-item label="原密码">
        <el-input
          v-model="pwdForm.oldPassword"
          type="password"
          show-password
        />
      </el-form-item>
      <el-form-item label="新密码">
        <el-input
          v-model="pwdForm.newPassword"
          type="password"
          show-password
        />
      </el-form-item>
      <el-form-item label="确认密码">
        <el-input
          v-model="pwdForm.confirm"
          type="password"
          show-password
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="pwdVisible = false">取消</el-button>
      <el-button
        type="primary"
        @click="submitPwd"
        >确认修改</el-button
      >
    </template>
  </el-dialog>

  <!-- 帮助中心 -->
  <HelpCenterDrawer />
  <!-- S4 账户安全与敏感操作复核弹窗 -->
  <AccountSecurityDialog ref="actionSecRef" />
  <ReauthDialog />
</template>

<script setup>
import { computed, ref, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElNotification } from 'element-plus';
import { useAuthStore } from '@/stores/auth';
import { useTabsStore } from '@/stores/tabs';
import { changePasswordAPI, alertAPI, messageAPI, globalSearchAPI } from '@/api';
import { createSSE } from '@/utils/sse';
import HelpCenterDrawer from '@/components/HelpCenterDrawer.vue';
import AccountSecurityDialog from '@/components/AccountSecurityDialog.vue';
import ReauthDialog from '@/components/ReauthDialog.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const tabsStore = useTabsStore();

const collapsed = ref(false);
const pwdVisible = ref(false);
const pwdForm = ref({ oldPassword: '', newPassword: '', confirm: '' });
const actionSecRef = ref(null);
const alertCount = ref(0);
const msgCount = ref(0);
const sseConnected = ref(true);

// F6 订阅偏好缓存
const prefEnabled = ref({ alert: true, order: true, finance: true, approval: true, system: true });
const EVENT_CATEGORY = {
  'alert.created': 'alert',
  'alert.resolved': 'alert',
  'order.transitioned': 'order',
  'finance.billed': 'finance',
};
let alertTimer = null;
let sseStop = null;

// Command Palette 状态
const cmdPaletteVisible = ref(false);
const cmdQuery = ref('');
const cmdResults = ref([]);
const cmdLoading = ref(false);
const cmdSelectedIndex = ref(0);
const cmdInputRef = ref(null);
let cmdTimer = null;

const roleMap = {
  admin: '系统管理员',
  manager: '运营经理',
  operator: '操作员',
  finance: '财务总监',
  viewer: '只读观察员',
};

/* ============ 信息架构：按业务域逻辑分组 ============ */
const menuGroups = [
  {
    label: '工作台',
    items: [
      { path: '/tasks', title: '待办工作台', icon: 'Memo', permission: undefined },
      { path: '/dashboard', title: '经营看板', icon: 'Odometer', permission: 'dashboard:read' },
      { path: '/messages', title: '消息中心', icon: 'Message', permission: undefined },
    ],
  },
  {
    label: '业务管理',
    items: [
      { path: '/orders', title: '订单管理', icon: 'Tickets', permission: 'order:read' },
      {
        path: '/orders?type=export',
        title: '出口操作',
        icon: 'Promotion',
        permission: 'order:read',
      },
      {
        path: '/orders?type=import',
        title: '进口操作',
        icon: 'Download',
        permission: 'order:read',
      },
      { path: '/bookings', title: '订舱管理', icon: 'Ship', permission: 'booking:read' },
      { path: '/customs', title: '报关管理', icon: 'Stamp', permission: 'customs:read' },
      { path: '/documents', title: '单证管理', icon: 'Files', permission: 'document:read' },
      { path: '/tracking', title: '运输跟踪', icon: 'MapLocation', permission: 'track:read' },
    ],
  },
  {
    label: '客户资源',
    items: [
      { path: '/customers', title: '客户管理', icon: 'User', permission: 'customer:read' },
      { path: '/suppliers', title: '供应商', icon: 'OfficeBuilding', permission: 'supplier:read' },
      { path: '/quotations', title: '报价询价', icon: 'PriceTag', permission: 'quotation:read' },
    ],
  },
  {
    label: '财务资金',
    items: [
      { path: '/finance', title: '财务管理', icon: 'Money', permission: 'finance:read' },
      { path: '/finance/invoices', title: '发票管理', icon: 'Ticket', permission: 'finance:read' },
      { path: '/finance/statement', title: '对账单', icon: 'Tickets', permission: 'finance:read' },
      {
        path: '/finance/profit-report',
        title: '利润报表',
        icon: 'DataAnalysis',
        permission: 'finance:read',
      },
      { path: '/finance/budget', title: '预算管理', icon: 'PieChart', permission: 'budget:read' },
      { path: '/import', title: '数据导入', icon: 'Upload', permission: undefined },
    ],
  },
  {
    label: '数据与智能',
    items: [
      { path: '/ai', title: 'AI 助手', icon: 'MagicStick', permission: 'ai:use' },
      { path: '/qingdao', title: '青岛港看板', icon: 'Ship', permission: 'qingdao:read' },
      { path: '/yards', title: '场站查询', icon: 'Van', permission: 'yard:read' },
      { path: '/external', title: '外部数据', icon: 'DataAnalysis', permission: 'track:read' },
      {
        path: '/integrations',
        title: '外部对接',
        icon: 'Connection',
        permission: 'integration:read',
      },
      { path: '/alerts', title: '预警中心', icon: 'Bell', permission: 'alert:read' },
    ],
  },
  {
    label: '配置与系统',
    items: [
      { path: '/print-templates', title: '单证模板', icon: 'Printer', permission: 'print:read' },
      {
        path: '/system/business-rules',
        title: '业务规则',
        icon: 'SetUp',
        permission: 'alert:read',
      },
      { path: '/system/workflow', title: '流程配置', icon: 'Share', permission: 'alert:read' },
      {
        path: '/system/reports',
        title: '报表设计',
        icon: 'DataAnalysis',
        permission: 'dashboard:read',
      },
      { path: '/system', title: '系统管理', icon: 'Setting', permission: 'system:user' },
      {
        path: '/system/company',
        title: '公司设置',
        icon: 'OfficeBuilding',
        permission: 'system:company',
      },
      {
        path: '/system/notification-settings',
        title: '通知配置',
        icon: 'Bell',
        permission: 'integration:update',
      },
      { path: '/system/health', title: '系统健康', icon: 'Monitor', permission: 'system:user' },
      {
        path: '/system/security-check',
        title: '安全检测',
        icon: 'Lock',
        permission: 'system:user',
      },
      { path: '/guide', title: '使用教程', icon: 'QuestionFilled' },
      { path: '/docs', title: '开发文档', icon: 'Reading', permission: 'system:docs' },
    ],
  },
];

const DEV_ROLES = ['admin', 'manager'];
const menuGroupsFiltered = computed(() =>
  menuGroups
    .map((g) => ({
      ...g,
      items: g.items.filter((m) => {
        if (m.path === '/docs' && !DEV_ROLES.includes(auth.role)) return false;
        return auth.hasPermission(m.permission);
      }),
    }))
    .filter((g) => g.items.length)
);

const allFlat = computed(() => menuGroups.flatMap((g) => g.items));

const activeMenu = computed(() => {
  if (route.path.startsWith('/orders/')) return '/orders';
  if (route.path === '/orders' && route.query.type === 'export') return '/orders?type=export';
  if (route.path === '/orders' && route.query.type === 'import') return '/orders?type=import';
  if (route.path.startsWith('/quotations')) return '/quotations';
  if (route.path.startsWith('/finance'))
    return ['/finance/statement', '/finance/profit-report'].includes(route.path)
      ? route.path
      : '/finance';
  if (route.path.startsWith('/system')) return route.path;
  if (route.path === '/print-templates') return '/print-templates';
  return route.path;
});

const currentTitle = computed(() => {
  const hit = allFlat.value.find((m) => m.path === activeMenu.value);
  return hit?.title || route.meta.title || '工作台';
});

const groupOf = (path) => {
  const g = menuGroups.filter((grp) => grp.items.some((m) => m.path === path));
  return g[0]?.label || '';
};

// 监听路由变化，自动加入页签
watch(
  () => route.fullPath,
  () => {
    tabsStore.addTab(route);
  },
  { immediate: true }
);

function switchTab(path) {
  tabsStore.activeTab = path;
  router.push(path);
}

function handleTabAction(command) {
  if (command === 'close-others') {
    tabsStore.closeOthers(tabsStore.activeTab, router);
  } else if (command === 'close-all') {
    tabsStore.closeAll(router);
  }
}

/* ============ Command Palette 全局命令中心 ============ */
function openCommandPalette() {
  cmdPaletteVisible.value = true;
  cmdQuery.value = '';
  cmdSelectedIndex.value = 0;
  searchCmd('');
  nextTick(() => {
    cmdInputRef.value?.focus();
  });
}

function menuHits(q) {
  if (!q) return allFlat.value.slice(0, 8);
  return allFlat.value.filter((m) => m.title.includes(q)).slice(0, 8);
}

function searchCmd(q) {
  clearTimeout(cmdTimer);
  cmdTimer = setTimeout(async () => {
    if (!q) {
      cmdResults.value = menuHits('').map((m) => ({
        kind: 'menu',
        path: m.path,
        title: m.title,
        icon: m.icon,
        group: groupOf(m.path),
      }));
      return;
    }
    cmdLoading.value = true;
    try {
      const [menu, biz] = await Promise.all([
        Promise.resolve(menuHits(q)),
        globalSearchAPI({ keyword: q, limit: 6 }).catch(() => ({})),
      ]);
      const items = menu.map((m) => ({
        kind: 'menu',
        path: m.path,
        title: m.title,
        icon: m.icon,
        group: groupOf(m.path),
      }));
      const pushBiz = (list, fn) => (list || []).forEach((r) => items.push(fn(r)));
      pushBiz(biz?.customers, (r) => ({
        kind: 'customer',
        path: `/customers/${r.id}`,
        title: r.name,
        icon: 'User',
        group: '客户',
      }));
      pushBiz(biz?.suppliers, (r) => ({
        kind: 'supplier',
        path: `/suppliers/${r.id}`,
        title: r.name,
        icon: 'OfficeBuilding',
        group: '供应商',
      }));
      pushBiz(biz?.orders, (r) => ({
        kind: 'order',
        path: `/orders/${r.id}`,
        title: `${r.orderNo} · ${r.cargoDesc || '订单'}`,
        icon: 'Document',
        group: '订单',
      }));
      pushBiz(biz?.quotations, (r) => ({
        kind: 'quotation',
        path: `/quotations/${r.id}`,
        title: `${r.quoteNo} · ${r.cargoDesc || '报价'}`,
        icon: 'PriceTag',
        group: '报价',
      }));
      cmdResults.value = items.slice(0, 20);
    } catch {
      cmdResults.value = menuHits(q).map((m) => ({
        kind: 'menu',
        path: m.path,
        title: m.title,
        icon: m.icon,
        group: groupOf(m.path),
      }));
    } finally {
      cmdLoading.value = false;
      cmdSelectedIndex.value = 0;
    }
  }, 180);
}

function handleCmdInput() {
  searchCmd(cmdQuery.value.trim());
}

function navigateCmd(direction) {
  if (!cmdResults.value.length) return;
  cmdSelectedIndex.value =
    (cmdSelectedIndex.value + direction + cmdResults.value.length) % cmdResults.value.length;
}

function selectActiveCmd() {
  const item = cmdResults.value[cmdSelectedIndex.value];
  if (item) executeCmd(item);
}

function executeCmd(item) {
  if (item && item.path) {
    router.push(item.path);
    cmdPaletteVisible.value = false;
  }
}

// 监听键盘 Cmd+K / Ctrl+K
function handleGlobalKeydown(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openCommandPalette();
  }
}

/* ============ 修改密码 ============ */
function handleCommand(cmd) {
  if (cmd === 'logout') {
    auth.logout();
    router.push('/login');
    ElMessage.success('已退出登录');
  } else if (cmd === 'password') {
    pwdForm.value = { oldPassword: '', newPassword: '', confirm: '' };
    pwdVisible.value = true;
  } else if (cmd === 'security') {
    actionSecRef.value?.open();
  }
}

async function submitPwd() {
  if (!pwdForm.value.oldPassword || !pwdForm.value.newPassword)
    return ElMessage.warning('请填写完整');
  if (pwdForm.value.newPassword.length < 6) return ElMessage.warning('新密码至少 6 位');
  if (pwdForm.value.newPassword !== pwdForm.value.confirm)
    return ElMessage.warning('两次密码不一致');
  await changePasswordAPI({
    oldPassword: pwdForm.value.oldPassword,
    newPassword: pwdForm.value.newPassword,
  });
  ElMessage.success('密码修改成功');
  pwdVisible.value = false;
}

/* ============ 响应式 ============ */
function applyResponsive() {
  if (window.innerWidth < 768) collapsed.value = true;
}

async function loadAlertCount() {
  if (!auth.hasPermission('alert:read')) return;
  try {
    const data = await alertAPI.list({ status: 'active', page: 1, pageSize: 1 });
    alertCount.value = data.total || 0;
  } catch {
    /* 忽略 */
  }
}

async function loadMsgUnread() {
  if (!auth.isLoggedIn) return;
  try {
    msgCount.value = (await messageAPI.unreadCount()).count || 0;
  } catch {
    /* 忽略 */
  }
}

function startRealtime() {
  sseStop = createSSE({
    url: '/api/events/stream',
    onEvent(data) {
      sseConnected.value = true;
      if (!data || data.type !== 'event') return;
      loadMsgUnread();
      if (data.event === 'alert.created') loadAlertCount();
      const ev = data.event || '';
      const cat = EVENT_CATEGORY[ev];
      if (
        cat &&
        prefEnabled.value[cat] !== false &&
        (ev === 'alert.created' ||
          ev === 'alert.resolved' ||
          ev === 'order.transitioned' ||
          ev === 'finance.billed')
      ) {
        ElNotification({
          title:
            {
              'alert.created': '新预警',
              'alert.resolved': '预警解除',
              'order.transitioned': '订单动态',
              'finance.billed': '财务动态',
            }[ev] || '实时提醒',
          message: data.payload?.title || ev,
          type: ev === 'alert.created' ? 'warning' : 'info',
          duration: 4000,
        });
      }
    },
  });
}

async function loadMsgPrefs() {
  if (!auth.isLoggedIn) return;
  try {
    const { prefs } = await messageAPI.getPrefs();
    prefEnabled.value = {
      alert: true,
      order: true,
      finance: true,
      approval: true,
      system: true,
      ...prefs,
    };
  } catch {
    /* 默认全开 */
  }
}

onMounted(() => {
  applyResponsive();
  window.addEventListener('resize', applyResponsive);
  window.addEventListener('keydown', handleGlobalKeydown);
  auth.loadCapabilities();
  loadAlertCount();
  loadMsgUnread();
  loadMsgPrefs();
  startRealtime();
  alertTimer = setInterval(() => {
    loadAlertCount();
    loadMsgUnread();
  }, 60000);
});

onUnmounted(() => {
  window.removeEventListener('resize', applyResponsive);
  window.removeEventListener('keydown', handleGlobalKeydown);
  clearInterval(alertTimer);
  if (sseStop) sseStop();
});
</script>

<style scoped>
.layout {
  height: 100vh;
}

/* ============ 侧边栏（精工冷钛深海蓝） ============ */
.sidebar {
  width: 236px;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--sidebar-border);
  transition: width 0.24s cubic-bezier(0.16, 1, 0.3, 1);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  box-shadow: 1px 0 3px rgba(15, 23, 42, 0.02);
}
.sidebar.collapsed {
  width: 68px;
}

.logo {
  height: var(--header-h);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 18px;
  cursor: pointer;
  white-space: nowrap;
  border-bottom: 1px solid var(--sidebar-border);
  background: #ffffff;
}
.sidebar.collapsed .logo {
  padding: 0;
  justify-content: center;
}

.logo-box {
  position: relative;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: linear-gradient(135deg, #0f52ba 0%, #0a3c8a 100%);
  box-shadow: 0 2px 6px rgba(15, 82, 186, 0.25);
  flex-shrink: 0;
}
.logo-icon {
  width: 20px;
  height: 20px;
  display: block;
  filter: brightness(0) invert(1);
}
.logo-glow {
  position: absolute;
  inset: -2px;
  border-radius: 10px;
  background: radial-gradient(circle, rgba(14, 165, 233, 0.35) 0%, transparent 70%);
  pointer-events: none;
}

.logo-text-wrap {
  display: flex;
  flex-direction: column;
}
.logo-text {
  font-family: var(--font-num);
  font-size: 15px;
  font-weight: 800;
  letter-spacing: 0.8px;
  color: var(--text-main);
  line-height: 1.15;
}
.logo-sub {
  font-size: 10.5px;
  color: var(--text-muted);
  letter-spacing: 0.2px;
}

.menu-scroll {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px 0 20px;
}
.menu-scroll::-webkit-scrollbar {
  width: 4px;
}
.menu-scroll::-webkit-scrollbar-thumb {
  background: rgba(15, 23, 42, 0.08);
  border-radius: 4px;
}

.menu-group {
  margin-bottom: 6px;
}
.group-label {
  padding: 12px 20px 6px;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.8px;
  color: var(--text-muted);
  white-space: nowrap;
  text-transform: uppercase;
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 38px;
  margin: 2px 10px;
  padding: 0 12px;
  border-radius: var(--radius);
  color: var(--sidebar-text);
  cursor: pointer;
  white-space: nowrap;
  position: relative;
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.menu-item:hover {
  background: var(--sidebar-bg-hover);
  color: var(--sidebar-active);
}
.menu-item.active {
  background: var(--sidebar-active-bg);
  color: var(--sidebar-text-active);
  font-weight: 600;
}
.active-indicator {
  position: absolute;
  right: 10px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--brand);
}
.sidebar.collapsed .menu-item {
  justify-content: center;
  padding: 0;
  margin: 2px 10px;
}
.mi-icon {
  font-size: 17px;
  flex-shrink: 0;
}
.mi-title {
  font-size: 13.5px;
}

.sidebar-foot {
  padding: 12px 18px;
  background: #ffffff;
}
.foot-line {
  height: 1px;
  background: var(--sidebar-border);
  margin-bottom: 10px;
}
.foot-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.system-status-indicator {
  display: flex;
  align-items: center;
  gap: 6px;
}
.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
}
.status-dot.green {
  background: var(--success);
}
.status-dot.amber {
  background: var(--warning);
}
.status-dot.gray {
  background: var(--text-muted);
}
.status-txt {
  font-size: 11px;
  color: var(--text-sub);
}
.foot-version {
  font-size: 10.5px;
  font-family: var(--font-num);
  color: var(--text-muted);
}

/* ============ 主区域 ============ */
.main {
  min-width: 0;
  flex-direction: column;
}

.topbar {
  height: var(--header-h);
  background: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 20px;
  gap: 16px;
  z-index: 10;
}
.topbar .left {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}
.collapse-btn {
  font-size: 18px;
  cursor: pointer;
  color: var(--text-sub);
  background: none;
  border: 1px solid var(--border);
  padding: 6px;
  border-radius: var(--radius);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 0.15s ease;
}
.collapse-btn:hover {
  background: var(--brand-light);
  color: var(--brand);
  border-color: rgba(15, 82, 186, 0.2);
}

.breadcrumb-trail {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13.5px;
}
.bc-root {
  color: var(--text-muted);
  font-weight: 400;
}
.bc-sep {
  font-size: 11px;
  color: var(--text-muted);
}
.bc-current {
  color: var(--text-main);
  font-weight: 600;
}

/* 顶栏中心：Command Palette 呼出器 */
.center-search {
  flex: 1;
  max-width: 440px;
}
.cmd-trigger {
  display: flex;
  align-items: center;
  gap: 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 6px 12px;
  cursor: pointer;
  transition: all 0.2s ease;
}
.cmd-trigger:hover {
  background: #ffffff;
  border-color: var(--brand);
  box-shadow: 0 0 0 3px rgba(15, 82, 186, 0.08);
}
.search-icon {
  color: var(--text-muted);
  font-size: 15px;
}
.search-placeholder {
  font-size: 13px;
  color: var(--text-muted);
  flex: 1;
}
.cmd-badge {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 2px 6px;
  border-radius: var(--radius-xs);
  background: #ffffff;
  border: 1px solid var(--border-strong);
  color: var(--text-sub);
  box-shadow: var(--shadow-xs);
}

.right {
  display: flex;
  align-items: center;
  gap: 14px;
}
.realtime-badge {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 9999px;
  font-size: 12px;
}
.realtime-txt {
  color: var(--text-sub);
  font-weight: 500;
  font-size: 11.5px;
}

.alert-badge {
  display: flex;
  align-items: center;
}
.icon-btn {
  width: 34px;
  height: 34px;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-sub);
  cursor: pointer;
  background: #ffffff;
  transition: all 0.15s ease;
}
.icon-btn:hover {
  background: var(--brand-light);
  color: var(--brand);
  border-color: rgba(15, 82, 186, 0.2);
}
.icon-btn .el-icon {
  font-size: 17px;
}

.user-chip {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  outline: none;
  border: 1px solid var(--border);
  background: #ffffff;
  padding: 4px 10px 4px 5px;
  border-radius: 9999px;
  transition: all 0.15s ease;
}
.user-chip:hover {
  border-color: var(--brand);
  box-shadow: 0 1px 4px rgba(15, 82, 186, 0.12);
}
.avatar {
  background: linear-gradient(135deg, var(--brand) 0%, #1a62d6 100%);
  color: #fff;
  font-weight: 600;
}
.user-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}
.uname {
  font-size: 13.5px;
  color: var(--text-main);
  font-weight: 600;
}
.role-pill {
  font-size: 11px;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--brand-light);
  color: var(--brand);
  font-weight: 600;
}
.caret {
  font-size: 11px;
  color: var(--text-muted);
}

/* ============ 多页签栏 (Enterprise Multi-Tab Bar) ============ */
.tab-bar {
  height: var(--tab-bar-h);
  background: #ffffff;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  padding: 0 16px;
  justify-content: space-between;
  overflow: hidden;
}
.tab-scroll-wrap {
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  flex: 1;
  padding: 3px 0;
}
.tab-scroll-wrap::-webkit-scrollbar {
  display: none;
}

.tab-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid transparent;
  color: var(--text-sub);
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  transition: all 0.16s ease;
}
.tab-item:hover {
  background: #f1f5f9;
  color: var(--text-main);
}
.tab-item.active {
  background: var(--brand-light);
  color: var(--brand);
  border-color: rgba(15, 82, 186, 0.25);
  font-weight: 600;
}
.tab-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--brand);
}
.tab-close {
  font-size: 12px;
  border-radius: 50%;
  padding: 2px;
  transition: background 0.15s;
}
.tab-close:hover {
  background: rgba(15, 82, 186, 0.15);
}

.tab-actions {
  margin-left: 8px;
}
.tab-action-btn {
  border: none;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 4px;
  border-radius: var(--radius-xs);
  display: flex;
  align-items: center;
  justify-content: center;
}
.tab-action-btn:hover {
  background: var(--bg-subtle);
  color: var(--text-main);
}

/* 主内容区 */
.content {
  flex: 1;
  min-height: 0;
  padding: 18px 20px;
  overflow: auto;
  background: var(--bg-page);
  display: flex;
  flex-direction: column;
}
.content > * {
  flex: 1;
  min-height: 0;
}

/* 页面过渡 */
.page-enter-active,
.page-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}
.page-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.page-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

/* ============ Command Palette 弹窗样式 ============ */
:deep(.cmd-palette-dialog) {
  border-radius: var(--radius-xl) !important;
  overflow: hidden;
  padding: 0 !important;
  box-shadow: 0 20px 48px rgba(15, 23, 42, 0.2) !important;
}
:deep(.cmd-palette-dialog .el-dialog__header) {
  display: none;
}
:deep(.cmd-palette-dialog .el-dialog__body) {
  padding: 0 !important;
}

.cmd-palette {
  background: #ffffff;
  display: flex;
  flex-direction: column;
}
.cmd-input-wrap {
  display: flex;
  align-items: center;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
  gap: 12px;
}
.cmd-search-icon {
  font-size: 20px;
  color: var(--brand);
}
.cmd-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 16px;
  color: var(--text-main);
  background: transparent;
}
.cmd-input::placeholder {
  color: var(--text-muted);
}
.cmd-esc-tag {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 2px 6px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
  color: var(--text-muted);
  cursor: pointer;
}

.cmd-list-wrap {
  max-height: 360px;
  overflow-y: auto;
  padding: 10px 12px;
}
.cmd-results {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.cmd-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--radius);
  cursor: pointer;
  transition: background 0.12s ease;
}
.cmd-item:hover,
.cmd-item.active {
  background: var(--brand-light);
}
.cmd-item-icon {
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: #ffffff;
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--brand);
  font-size: 16px;
}
.cmd-item.active .cmd-item-icon {
  background: var(--brand);
  color: #ffffff;
  border-color: var(--brand);
}
.cmd-item-info {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.cmd-item-title {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-main);
}
.cmd-item-group {
  font-size: 12px;
  color: var(--text-muted);
}
.cmd-item-arrow {
  font-size: 14px;
  color: var(--text-muted);
  opacity: 0;
  transition: opacity 0.15s;
}
.cmd-item.active .cmd-item-arrow {
  opacity: 1;
  color: var(--brand);
}

.cmd-loading,
.cmd-empty {
  padding: 36px 0;
  text-align: center;
  color: var(--text-muted);
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.cmd-footer {
  padding: 10px 20px;
  background: var(--bg-subtle);
  border-top: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}
.cmd-shortcuts {
  display: flex;
  align-items: center;
  gap: 8px;
}
.cmd-key {
  font-family: var(--font-mono);
  background: #ffffff;
  border: 1px solid var(--border);
  padding: 1px 5px;
  border-radius: var(--radius-xs);
  color: var(--text-sub);
}
.cmd-system-meta {
  font-family: var(--font-num);
  font-size: 11px;
}

/* ============ 窄屏 ============ */
@media (max-width: 768px) {
  .sidebar {
    width: 68px !important;
  }
  .sidebar .group-label,
  .sidebar .mi-title,
  .sidebar .foot-meta,
  .sidebar .logo-text-wrap {
    display: none;
  }
  .sidebar .menu-item {
    justify-content: center;
    padding: 0;
  }
  .topbar {
    padding: 0 12px;
  }
  .center-search {
    display: none;
  }
  .right {
    gap: 8px;
  }
  .uname,
  .role-pill,
  .realtime-txt {
    display: none;
  }
  .content {
    padding: 12px;
  }
}
</style>
