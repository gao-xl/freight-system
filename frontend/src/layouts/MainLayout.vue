<template>
  <div class="app-shell">
    <aside class="sidebar" :class="{ collapsed }">
      <div class="brand-bar" @click="router.push('/dashboard')">
        <div class="brand-mark">LX</div>
        <div v-if="!collapsed" class="brand-meta">
          <span class="brand-name">Logix Lite</span>
          <span class="brand-sub">海运整箱工作台 v1.0</span>
        </div>
      </div>

      <nav class="nav-scroll">
        <template v-for="group in visibleGroups" :key="group.label">
          <div class="nav-group">
            <div v-if="!collapsed" class="nav-group-label">{{ group.label }}</div>
            <el-tooltip
              v-for="item in group.items"
              :key="item.path"
              :content="item.title"
              placement="right"
              :disabled="!collapsed"
            >
              <button
                type="button"
                class="nav-item"
                :class="{ active: isActive(item.path) }"
                @click="router.push(item.path)"
              >
                <el-icon><component :is="item.icon" /></el-icon>
                <span v-if="!collapsed" class="nav-text">{{ item.title }}</span>
              </button>
            </el-tooltip>
          </div>
        </template>
      </nav>

      <div class="sidebar-footer">
        <button
          type="button"
          class="footer-btn"
          :title="collapsed ? '展开菜单' : '收起菜单'"
          @click="collapsed = !collapsed"
        >
          <el-icon><component :is="collapsed ? 'Expand' : 'Fold'" /></el-icon>
          <span v-if="!collapsed">收起侧栏</span>
        </button>
      </div>
    </aside>

    <div class="main-shell">
      <header class="topbar">
        <div class="topbar-left">
          <span class="crumb-root">{{ currentGroupLabel }}</span>
          <span class="crumb-sep">/</span>
          <span class="crumb-current">{{ route.meta?.title || '工作台' }}</span>
        </div>

        <div class="topbar-right">
          <button type="button" class="cmd-trigger" @click="openPalette">
            <el-icon><Search /></el-icon>
            <span>全局搜索订单 / 客户 / 菜单</span>
            <kbd class="kbd">⌘K</kbd>
          </button>

          <button
            type="button"
            class="icon-btn"
            :title="isDark ? '切换到浅色主题' : '切换到暗色主题'"
            @click="toggleTheme"
          >
            <el-icon><component :is="isDark ? 'Sunny' : 'Moon'" /></el-icon>
          </button>

          <el-dropdown trigger="click" @command="onUserCommand">
            <button type="button" class="user-pill">
              <span class="avatar">{{ userInitial }}</span>
              <span class="user-meta">
                <span class="user-name">{{ auth.user?.name || auth.user?.username || '用户' }}</span>
                <span class="user-role">{{ roleLabel }}</span>
              </span>
              <el-icon><ArrowDown /></el-icon>
            </button>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="security">账户与 2FA 安全</el-dropdown-item>
                <el-dropdown-item command="password">修改密码</el-dropdown-item>
                <el-dropdown-item divided command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <main class="content-area">
        <router-view />
      </main>
    </div>

    <el-dialog
      v-model="cmdVisible"
      :show-close="false"
      width="580px"
      class="cmd-dialog"
      @opened="focusCmdInput"
    >
      <div class="cmd-box">
        <div class="cmd-input-row">
          <el-icon><Search /></el-icon>
          <input
            ref="cmdInputRef"
            v-model="cmdQuery"
            type="text"
            class="cmd-input"
            placeholder="输入订单号、提单号、客户名称或页面关键词..."
            @input="onCmdInput"
            @keydown.down.prevent="moveCmd(1)"
            @keydown.up.prevent="moveCmd(-1)"
            @keydown.enter.prevent="execSelectedCmd"
          />
          <kbd class="kbd">ESC</kbd>
        </div>
        <div class="cmd-results">
          <div v-if="cmdLoading" class="cmd-hint">检索中...</div>
          <template v-else-if="cmdEntries.length">
            <button
              v-for="(entry, idx) in cmdEntries"
              :key="entry.key"
              type="button"
              class="cmd-row"
              :class="{ selected: idx === cmdIdx }"
              @mouseenter="cmdIdx = idx"
              @click="goCmd(entry)"
            >
              <span class="cmd-badge">{{ entry.tag }}</span>
              <span class="cmd-title">{{ entry.title }}</span>
              <span class="cmd-sub">{{ entry.sub }}</span>
            </button>
          </template>
          <div v-else class="cmd-hint">未找到匹配结果</div>
        </div>
      </div>
    </el-dialog>

    <el-dialog v-model="pwdVisible" title="修改密码" width="420px">
      <el-form label-width="90px">
        <el-form-item label="当前密码">
          <el-input v-model="pwdForm.oldPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="新密码">
          <el-input v-model="pwdForm.newPassword" type="password" show-password />
        </el-form-item>
        <el-form-item label="确认新密码">
          <el-input v-model="pwdForm.confirm" type="password" show-password />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="pwdVisible = false">取消</el-button>
        <el-button type="primary" :loading="pwdSaving" @click="submitPassword">保存</el-button>
      </template>
    </el-dialog>

    <AccountSecurityDialog ref="secRef" />
    <ReauthDialog />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { useAuthStore } from '@/stores/auth';
import { useTheme } from '@/composables/useTheme';
import { changePasswordAPI, globalSearchAPI } from '@/api';
import AccountSecurityDialog from '@/components/AccountSecurityDialog.vue';
import ReauthDialog from '@/components/ReauthDialog.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const { isDark, toggleTheme } = useTheme();

const collapsed = ref(false);
const secRef = ref(null);
const pwdVisible = ref(false);
const pwdSaving = ref(false);
const pwdForm = ref({ oldPassword: '', newPassword: '', confirm: '' });

const NAV_GROUPS = [
  {
    label: '工作台',
    items: [{ path: '/dashboard', title: '经营看板', icon: 'Odometer', permission: 'dashboard:read' }],
  },
  {
    label: '业务中心',
    items: [
      { path: '/quotations', title: '报价管理', icon: 'PriceTag', permission: 'quotation:read' },
      { path: '/orders', title: '海运订单', icon: 'Ship', permission: 'order:read' },
    ],
  },
  {
    label: '客户资源',
    items: [
      { path: '/customers', title: '客户管理', icon: 'User', permission: 'customer:read' },
      { path: '/suppliers', title: '供应商', icon: 'OfficeBuilding', permission: 'supplier:read' },
    ],
  },
  {
    label: '财务结算',
    items: [
      { path: '/finance', title: '财务总账', icon: 'Money', permission: 'finance:read' },
      { path: '/finance/statement', title: '对账单', icon: 'Tickets', permission: 'finance:read' },
      { path: '/finance/invoices', title: '发票管理', icon: 'Ticket', permission: 'finance:read' },
      { path: '/finance/profit-report', title: '毛利与账龄', icon: 'DataAnalysis', permission: 'finance:read' },
    ],
  },
  {
    label: '系统与工具',
    items: [
      { path: '/import', title: '数据导入', icon: 'Upload' },
      { path: '/system', title: '系统设置', icon: 'Setting', permission: 'system:user' },
    ],
  },
];

const visibleGroups = computed(() =>
  NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => !it.permission || auth.hasPermission(it.permission)),
  })).filter((g) => g.items.length > 0)
);

const currentGroupLabel = computed(() => {
  for (const g of visibleGroups.value) {
    if (g.items.some((it) => isActive(it.path))) return g.label;
  }
  return '工作台';
});

function isActive(path) {
  if (path === '/finance') return route.path === '/finance';
  return route.path === path || route.path.startsWith(`${path}/`);
}

const roleNames = {
  admin: '管理员',
  manager: '经理',
  operator: '操作员',
  finance: '财务',
  viewer: '只读',
};
const roleLabel = computed(() => roleNames[auth.role] || auth.role || '');
const userInitial = computed(() =>
  String(auth.user?.name || auth.user?.username || 'U').slice(0, 1).toUpperCase()
);

function onUserCommand(cmd) {
  if (cmd === 'security') secRef.value?.open?.();
  else if (cmd === 'password') {
    pwdForm.value = { oldPassword: '', newPassword: '', confirm: '' };
    pwdVisible.value = true;
  } else if (cmd === 'logout') {
    auth.logout();
    router.push('/login');
  }
}

async function submitPassword() {
  if (!pwdForm.value.oldPassword || !pwdForm.value.newPassword) {
    return ElMessage.warning('请填写完整密码');
  }
  if (pwdForm.value.newPassword !== pwdForm.value.confirm) {
    return ElMessage.warning('两次新密码输入不一致');
  }
  pwdSaving.value = true;
  try {
    await changePasswordAPI({
      oldPassword: pwdForm.value.oldPassword,
      newPassword: pwdForm.value.newPassword,
    });
    ElMessage.success('密码已修改，请重新登录');
    pwdVisible.value = false;
    auth.logout();
    router.push('/login');
  } finally {
    pwdSaving.value = false;
  }
}

// ⌘K 全局命令搜索
const cmdVisible = ref(false);
const cmdQuery = ref('');
const cmdLoading = ref(false);
const cmdRemote = ref([]);
const cmdIdx = ref(0);
const cmdInputRef = ref(null);
let cmdTimer = null;

function openPalette() {
  cmdQuery.value = '';
  cmdRemote.value = [];
  cmdIdx.value = 0;
  cmdVisible.value = true;
}

function focusCmdInput() {
  nextTick(() => cmdInputRef.value?.focus());
}

const navEntries = computed(() => {
  const kw = cmdQuery.value.trim().toLowerCase();
  return visibleGroups.value
    .flatMap((g) =>
      g.items.map((it) => ({
        key: `nav:${it.path}`,
        tag: '页面',
        title: it.title,
        sub: g.label,
        to: it.path,
      }))
    )
    .filter((e) => !kw || e.title.toLowerCase().includes(kw) || e.sub.toLowerCase().includes(kw));
});

const cmdEntries = computed(() => [...cmdRemote.value, ...navEntries.value]);

function onCmdInput() {
  cmdIdx.value = 0;
  clearTimeout(cmdTimer);
  const kw = cmdQuery.value.trim();
  if (!kw) {
    cmdRemote.value = [];
    return;
  }
  cmdTimer = setTimeout(async () => {
    cmdLoading.value = true;
    try {
      const res = await globalSearchAPI(kw);
      const list = [];
      for (const o of res?.orders || []) {
        list.push({
          key: `order:${o.id}`,
          tag: '订单',
          title: o.orderNo,
          sub: [o.originPort, o.destPort].filter(Boolean).join(' → ') || o.cargoDesc || '',
          to: `/orders/${o.id}`,
        });
      }
      for (const c of res?.customers || []) {
        list.push({
          key: `cust:${c.id}`,
          tag: '客户',
          title: c.name,
          sub: c.code || '',
          to: `/customers/${c.id}`,
        });
      }
      for (const q of res?.quotations || []) {
        list.push({
          key: `quot:${q.id}`,
          tag: '报价',
          title: q.quotationNo,
          sub: q.originPort && q.destPort ? `${q.originPort} → ${q.destPort}` : '',
          to: `/quotations/${q.id}`,
        });
      }
      cmdRemote.value = list;
    } catch {
      cmdRemote.value = [];
    } finally {
      cmdLoading.value = false;
    }
  }, 220);
}

function moveCmd(delta) {
  if (!cmdEntries.value.length) return;
  cmdIdx.value = (cmdIdx.value + delta + cmdEntries.value.length) % cmdEntries.value.length;
}

function goCmd(entry) {
  cmdVisible.value = false;
  router.push(entry.to);
}

function execSelectedCmd() {
  const target = cmdEntries.value[cmdIdx.value];
  if (target) goCmd(target);
}

function onKeydown(e) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (cmdVisible.value) cmdVisible.value = false;
    else openPalette();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<style scoped>
.app-shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
  background: var(--bg-canvas);
  color: var(--text-primary);
}
.sidebar {
  width: 236px;
  flex-shrink: 0;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  transition: width 0.2s cubic-bezier(0.2, 0, 0, 1);
  user-select: none;
}
.sidebar.collapsed {
  width: 64px;
}
.brand-bar {
  height: 52px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  gap: 10px;
  border-bottom: 1px solid var(--border-subtle);
  cursor: pointer;
}
.brand-mark {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--accent);
  color: #fff;
  display: grid;
  place-items: center;
  font-weight: 700;
  font-size: 13px;
  flex-shrink: 0;
}
.brand-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.brand-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.2;
}
.brand-sub {
  font-size: 11px;
  color: var(--text-muted);
}
.nav-scroll {
  flex: 1;
  overflow-y: auto;
  padding: 12px 8px;
}
.nav-group {
  margin-bottom: 12px;
}
.nav-group-label {
  padding: 0 10px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.04em;
}
.nav-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  margin-bottom: 2px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13.5px;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
  text-align: left;
}
.sidebar.collapsed .nav-item {
  justify-content: center;
  padding: 9px;
}
.nav-item:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.nav-item.active {
  background: var(--bg-active);
  color: var(--accent-text);
  font-weight: 600;
}
.sidebar-footer {
  padding: 10px 8px;
  border-top: 1px solid var(--border-subtle);
}
.footer-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}
.footer-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.main-shell {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.topbar {
  height: 52px;
  padding: 0 20px;
  border-bottom: 1px solid var(--border-subtle);
  background: var(--bg-canvas);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.crumb-root {
  color: var(--text-muted);
}
.crumb-sep {
  color: var(--text-muted);
}
.crumb-current {
  font-weight: 600;
  color: var(--text-primary);
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.cmd-trigger {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  background: var(--bg-subtle);
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
}
.cmd-trigger:hover {
  border-color: var(--border-strong);
  color: var(--text-primary);
}
.kbd {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
}
.icon-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.icon-btn:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.user-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 3px 8px 3px 4px;
  border-radius: 999px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  cursor: pointer;
}
.avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--accent-soft);
  color: var(--accent-text);
  font-weight: 600;
  font-size: 12px;
  display: grid;
  place-items: center;
}
.user-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  line-height: 1.15;
}
.user-name {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.user-role {
  font-size: 10.5px;
  color: var(--text-muted);
}
.content-area {
  flex: 1;
  overflow-y: auto;
  padding: 20px 24px;
  background: var(--bg-canvas);
}
.cmd-box {
  margin: -12px;
}
.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border-subtle);
}
.cmd-input {
  flex: 1;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 14px;
}
.cmd-results {
  max-height: 320px;
  overflow-y: auto;
  padding: 6px;
}
.cmd-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}
.cmd-row.selected {
  background: var(--bg-active);
}
.cmd-badge {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--accent-soft);
  color: var(--accent-text);
}
.cmd-title {
  font-weight: 600;
  color: var(--text-primary);
}
.cmd-sub {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-muted);
}
.cmd-hint {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}
</style>
