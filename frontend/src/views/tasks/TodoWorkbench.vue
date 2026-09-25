<template>
  <div class="todo-page">
    <!-- 页面标题与工作台态势 -->
    <div class="page-heading todo-header">
      <div class="heading-left">
        <div class="title">
          <span class="title-icon"
            ><el-icon><Memo /></el-icon
          ></span>
          <span>待办协同工作台</span>
        </div>
        <div class="subtitle-wrap">
          <span class="status-dot brand pulse"></span>
          <span class="today">{{ todayText }}</span>
          <span class="divider">/</span>
          <span class="role-desc"
            >当前工作身份: <b class="role-highlight">{{ roleText }}</b></span
          >
        </div>
      </div>
      <div class="heading-right">
        <el-button
          size="small"
          :loading="loading"
          @click="load"
          class="refresh-btn"
        >
          <el-icon><Refresh /></el-icon>同步待办
        </el-button>
      </div>
    </div>

    <!-- 工业级态势汇总卡片 -->
    <div class="summary-row">
      <div
        class="sum-card total"
        :class="{ active: filter === 'all' }"
        @click="setFilter('all')"
      >
        <div class="sum-card-inner">
          <div class="sum-top">
            <span class="sum-label">今日待办总数</span>
            <span class="status-dot brand"></span>
          </div>
          <div class="sum-num tabular-nums">{{ data.total || 0 }}</div>
          <div class="sum-foot">
            <span>待处理单据流</span>
            <el-icon class="sum-arrow"><Right /></el-icon>
          </div>
        </div>
      </div>

      <div
        class="sum-card high"
        :class="{ active: filter === 'high' }"
        @click="setFilter('high')"
      >
        <div class="sum-card-inner">
          <div class="sum-top">
            <span class="sum-label">紧急高优先级</span>
            <span class="status-dot danger pulse"></span>
          </div>
          <div class="sum-num tabular-nums text-danger">
            {{ (data.summary && data.summary.high) || 0 }}
          </div>
          <div class="sum-foot">
            <span>需优先处置</span>
            <el-icon class="sum-arrow"><Right /></el-icon>
          </div>
        </div>
      </div>

      <div
        class="sum-card medium"
        :class="{ active: filter === 'medium' }"
        @click="setFilter('medium')"
      >
        <div class="sum-card-inner">
          <div class="sum-top">
            <span class="sum-label">中度跟踪事项</span>
            <span class="status-dot warning"></span>
          </div>
          <div class="sum-num tabular-nums text-warning">
            {{ (data.summary && data.summary.medium) || 0 }}
          </div>
          <div class="sum-foot">
            <span>今日流程节点</span>
            <el-icon class="sum-arrow"><Right /></el-icon>
          </div>
        </div>
      </div>

      <div
        class="sum-card low"
        :class="{ active: filter === 'low' }"
        @click="setFilter('low')"
      >
        <div class="sum-card-inner">
          <div class="sum-top">
            <span class="sum-label">常规关注事项</span>
            <span
              class="status-dot"
              style="background: var(--slate-400)"
            ></span>
          </div>
          <div class="sum-num tabular-nums text-muted">
            {{ (data.summary && data.summary.low) || 0 }}
          </div>
          <div class="sum-foot">
            <span>跟进与归档</span>
            <el-icon class="sum-arrow"><Right /></el-icon>
          </div>
        </div>
      </div>

      <div class="sum-card role-card">
        <div class="sum-card-inner">
          <div class="sum-top">
            <span class="sum-label">协同职能</span>
            <span class="role-pill">ACTIVE</span>
          </div>
          <div class="sum-role">{{ roleText }}</div>
          <div class="sum-foot">
            <span>当前登录权限组</span>
          </div>
        </div>
      </div>
    </div>

    <!-- 筛选工具栏 -->
    <div class="toolbar-box">
      <div class="tb-left">
        <el-radio-group
          v-model="filter"
          @change="applyFilter"
          size="default"
          class="priority-segmented"
        >
          <el-radio-button value="all">全部待办 ({{ data.total || 0 }})</el-radio-button>
          <el-radio-button value="high"
            >紧急 ({{ (data.summary && data.summary.high) || 0 }})</el-radio-button
          >
          <el-radio-button value="medium"
            >中度 ({{ (data.summary && data.summary.medium) || 0 }})</el-radio-button
          >
          <el-radio-button value="low"
            >常规 ({{ (data.summary && data.summary.low) || 0 }})</el-radio-button
          >
        </el-radio-group>
      </div>
      <div class="tb-right">
        <span class="counter-text"
          >当前展示 <b>{{ filteredList.length }}</b> 项工单</span
        >
      </div>
    </div>

    <!-- 待办卡片列表 -->
    <div
      v-loading="loading"
      class="content"
    >
      <div
        v-if="!filteredList.length"
        class="empty-wrap"
      >
        <el-empty
          description="当前状态下暂无待办工单，系统运转平稳"
          :image-size="120"
        />
      </div>

      <div
        v-else
        class="card-grid"
      >
        <div
          v-for="(it, idx) in filteredList"
          :key="idx"
          class="todo-card"
          :class="'p-' + it.priority"
          @click="go(it)"
        >
          <div class="card-head">
            <div class="prio-wrap">
              <span
                class="prio-dot"
                :class="'dot-' + it.priority"
              ></span>
              <span :class="['status-pill', `status-pill-${prioTag(it.priority)}`]">
                {{ prioText(it.priority) }}
              </span>
            </div>
            <span class="type-chip">{{ typeText(it.type) }}</span>
          </div>

          <div class="card-title">{{ it.title }}</div>
          <div class="card-msg">{{ it.message }}</div>

          <div class="card-foot">
            <span
              v-if="it.dueAt"
              class="due-pill"
            >
              <el-icon class="due-icon"><Clock /></el-icon>
              <span class="due-time tabular-nums">{{ fmt(it.dueAt) }}</span>
            </span>
            <span
              v-else
              class="no-due"
              >实时推进</span
            >

            <span
              v-if="it.link"
              class="go-link"
            >
              立即处置 <el-icon class="go-arrow"><Right /></el-icon>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { todoAPI } from '@/api';

const router = useRouter();
const auth = useAuthStore();
const loading = ref(false);
const filter = ref('all');
const data = reactive({ role: '', total: 0, summary: {}, items: [] });

const roleText = computed(
  () =>
    ({
      admin: '系统管理员',
      manager: '业务经理',
      operator: '单证操作员',
      finance: '财务主管',
      viewer: '审计只读',
    })[data.role] ||
    data.role ||
    '业务人员'
);

const todayText = computed(() => {
  const d = new Date();
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · 星期${week}`;
});

const filteredList = computed(() => {
  if (filter.value === 'all') return data.items;
  return data.items.filter((it) => it.priority === filter.value);
});

function prioTag(p) {
  return { high: 'danger', medium: 'warning', low: 'info' }[p] || 'info';
}
function prioText(p) {
  return { high: '紧急优先', medium: '中度推进', low: '常规处置' }[p] || p;
}
function typeText(t) {
  return (
    {
      alert: '风控预警',
      booking: '待订舱',
      customs: '待报关',
      overdue_receivable: '超期应收',
      cutoff: '临期截港',
      customer_follow: '客户跟进',
      qingdao_blocked: '青岛港卡点',
    }[t] || t
  );
}
function fmt(v) {
  return v ? String(v).replace('T', ' ').slice(0, 16) : '-';
}

function setFilter(f) {
  filter.value = f;
}

async function load() {
  loading.value = true;
  try {
    const d = await todoAPI();
    data.role = d.role;
    data.total = d.total;
    data.summary = d.summary || {};
    data.items = d.items || [];
  } finally {
    loading.value = false;
  }
}

function go(it) {
  if (it.link) {
    const p = it.link.replace(/^#/, '');
    router.push(p);
  }
}

function applyFilter() {}

let pollTimer = null;
function startPolling() {
  stopPolling();
  pollTimer = setInterval(() => {
    if (!document.hidden) load();
  }, 60000);
}
function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

onMounted(() => {
  document.title = (auth.displayName || '') + ' 的待办 - 货运代理管理系统';
  load();
  startPolling();
});
onUnmounted(() => stopPolling());
</script>

<style scoped>
.todo-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 顶栏工作台态势 */
.todo-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.heading-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.heading-left .title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--text-main);
}
.title-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: var(--radius-md);
  background: var(--brand-subtle);
  color: var(--brand);
  font-size: 16px;
}
.subtitle-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-muted);
}
.divider {
  color: var(--border-strong);
}
.role-highlight {
  color: var(--brand);
}

/* 汇总卡片 */
.summary-row {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 14px;
  animation: fadeUp 0.3s ease both;
}
.sum-card {
  background: #ffffff;
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  cursor: pointer;
  border: 1px solid var(--border);
  position: relative;
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.sum-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}
.sum-card.active {
  border-color: var(--brand);
  box-shadow: var(--shadow-glow);
  background: var(--bg-card);
}
.sum-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  border-radius: 0 2px 2px 0;
}
.sum-card.total::before {
  background: var(--brand);
}
.sum-card.high::before {
  background: var(--danger);
}
.sum-card.medium::before {
  background: var(--warning);
}
.sum-card.low::before {
  background: var(--slate-400);
}
.sum-card.role-card::before {
  background: var(--color-cyan, #0ea5e9);
}

.sum-card-inner {
  display: flex;
  flex-direction: column;
}
.sum-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.sum-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-sub);
}
.sum-num {
  font-size: 30px;
  font-weight: 700;
  line-height: 1.15;
  margin: 8px 0 6px;
  color: var(--text-main);
  letter-spacing: -0.02em;
}
.sum-role {
  font-size: 20px;
  font-weight: 700;
  color: var(--brand);
  line-height: 1.15;
  margin: 12px 0 6px;
}
.role-pill {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--brand-subtle);
  color: var(--brand);
}

.sum-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--text-muted);
}
.sum-arrow {
  color: var(--border-strong);
  font-size: 14px;
  transition: transform 0.18s;
}
.sum-card:hover .sum-arrow {
  transform: translateX(3px);
  color: var(--brand);
}

/* 工具栏 */
.toolbar-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #ffffff;
  padding: 10px 16px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  box-shadow: var(--shadow-sm);
}
.counter-text {
  font-size: 13px;
  color: var(--text-sub);
}
.counter-text b {
  color: var(--brand);
  font-family: var(--font-mono);
}

/* 工单卡片网格 */
.content {
  min-height: 240px;
}
.empty-wrap {
  padding: 40px 0;
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 14px;
  animation: fadeUp 0.42s ease both;
}
.todo-card {
  background: #ffffff;
  border-radius: var(--radius-lg);
  padding: 16px 18px;
  border: 1px solid var(--border);
  border-left: 4px solid var(--border-strong);
  cursor: pointer;
  position: relative;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.todo-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}
.todo-card.p-high {
  border-left-color: var(--danger);
}
.todo-card.p-high:hover {
  border-color: rgba(239, 68, 68, 0.4);
  box-shadow: 0 4px 16px rgba(239, 68, 68, 0.12);
}
.todo-card.p-medium {
  border-left-color: var(--warning);
}
.todo-card.p-medium:hover {
  border-color: rgba(245, 158, 11, 0.4);
}
.todo-card.p-low {
  border-left-color: var(--slate-400);
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.prio-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}
.prio-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.dot-high {
  background: var(--danger);
  box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.18);
}
.dot-medium {
  background: var(--warning);
  box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.18);
}
.dot-low {
  background: var(--slate-400);
}
.type-chip {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  color: var(--text-sub);
  background: var(--bg-subtle);
  border: 1px solid var(--border-light);
  padding: 1px 6px;
  border-radius: 4px;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-main);
  line-height: 1.4;
}
.card-msg {
  margin-top: 6px;
  font-size: 13px;
  color: var(--text-sub);
  min-height: 38px;
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.card-foot {
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--border-lighter);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.due-pill {
  font-size: 12px;
  color: #b45309;
  background: #fef3c7;
  padding: 2px 8px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--font-mono);
}
.due-icon {
  font-size: 12px;
}
.no-due {
  font-size: 12px;
  color: var(--text-muted);
}
.go-link {
  font-size: 12px;
  font-weight: 600;
  color: var(--brand);
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: gap 0.16s;
}
.todo-card:hover .go-link {
  gap: 6px;
}

/* 窄屏响应式 */
@media (max-width: 1100px) {
  .summary-row {
    grid-template-columns: repeat(3, 1fr);
  }
}
@media (max-width: 768px) {
  .summary-row {
    grid-template-columns: repeat(2, 1fr);
  }
  .card-grid {
    grid-template-columns: 1fr;
  }
  .todo-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }
  .toolbar-box {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}
</style>
