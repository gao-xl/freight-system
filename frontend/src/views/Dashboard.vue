<template>
  <div class="dashboard-container">
    <!-- Onboarding 引导：Dashboard 引导 Checklist（仅未跑通核心链路时展示） -->
    <OnboardingChecklist v-if="auth.role !== 'customer'" />

    <!-- 页面标题与态势大盘状态栏 -->
    <div class="page-heading dashboard-header">
      <div class="heading-left">
        <div class="title">
          <span class="title-icon"
            ><el-icon><Odometer /></el-icon
          ></span>
          <span>数字化态势大盘</span>
        </div>
        <div class="subtitle-wrap">
          <span class="status-dot online pulse"></span>
          <span class="welcome">欢迎回来，{{ greeting() }}，{{ roleMeta.name }}</span>
          <span class="divider">/</span>
          <span class="sync-time">最后同步: {{ lastSyncTime }}</span>
        </div>
      </div>
      <div class="heading-right">
        <el-button
          size="small"
          class="refresh-btn"
          :loading="refreshing"
          @click="refreshAll"
        >
          <el-icon><Refresh /></el-icon>刷新态势
        </el-button>
        <el-button
          size="small"
          type="primary"
          plain
          @click="router.push('/tasks')"
        >
          <el-icon><Memo /></el-icon>待办中心
          <span
            v-if="todoTotal"
            class="todo-badge"
            >{{ todoTotal }}</span
          >
        </el-button>
      </div>
    </div>

    <!-- 角色工作台：按角色呈现高频入口与今日待办 -->
    <div
      class="role-workbench"
      :style="{ '--rb-accent': roleMeta.accent }"
    >
      <div class="rb-glow"></div>
      <div class="rb-head">
        <div class="rb-identity">
          <div class="rb-role-badge">
            <span class="rb-role">{{ roleMeta.name }}</span>
            <span class="rb-role-pill">ENTERPRISE</span>
          </div>
          <div class="rb-tagline">{{ roleMeta.tagline }}</div>
        </div>
        <div
          class="rb-todo"
          v-if="todoTotal"
        >
          <span class="rb-todo-label">今日待办态势</span>
          <el-tag
            size="small"
            effect="dark"
            type="danger"
            v-if="todoSummary.high"
            >{{ todoSummary.high }} 紧急</el-tag
          >
          <el-tag
            size="small"
            effect="plain"
            type="warning"
            v-if="todoSummary.medium"
            >{{ todoSummary.medium }} 中度</el-tag
          >
          <el-tag
            size="small"
            effect="plain"
            type="info"
            v-if="todoSummary.low"
            >{{ todoSummary.low }} 常规</el-tag
          >
          <span class="rb-todo-total">共 {{ todoTotal }} 项</span>
          <el-button
            size="small"
            type="primary"
            @click="router.push('/tasks')"
          >
            立即处理 <el-icon class="el-icon--right"><Right /></el-icon>
          </el-button>
        </div>
        <div
          class="rb-todo"
          v-else
        >
          <span class="status-pill status-pill-success">
            <span class="status-dot success"></span>
            当前待办已全部清空，系统处于就绪状态
          </span>
          <el-button
            size="small"
            plain
            @click="router.push('/tasks')"
            ><el-icon><Memo /></el-icon>待办历史</el-button
          >
        </div>
      </div>

      <div class="rb-actions-wrapper">
        <div class="rb-actions-title">高频业务指令</div>
        <div class="rb-actions">
          <button
            v-for="a in roleActions"
            :key="a.label"
            class="rb-action"
            @click="router.push(a.path)"
          >
            <div class="rb-action-top">
              <span class="rb-action-icon"><component :is="a.icon" /></span>
              <span class="rb-action-arrow"
                ><el-icon><Right /></el-icon
              ></span>
            </div>
            <span class="rb-action-label">{{ a.label }}</span>
            <span class="rb-action-desc">{{ a.desc }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- 统计指标卡片 (工业高密度微光卡) -->
    <div class="stat-grid">
      <div class="stat-card stat-card-brand">
        <div class="stat-inner">
          <div class="label-row">
            <span class="label">订单总运量</span>
            <span class="status-dot brand pulse"></span>
          </div>
          <div class="value tabular-nums">{{ stats.orderTotal ?? '-' }}</div>
          <div class="sub">
            <span
              >进行中 <b class="num">{{ stats.orderInProgress ?? 0 }}</b></span
            >
            <span class="sub-sep">·</span>
            <span
              >已完成 <b class="num">{{ stats.orderCompleted ?? 0 }}</b></span
            >
          </div>
        </div>
        <el-icon class="card-bg-icon"><Document /></el-icon>
      </div>

      <div
        class="stat-card stat-card-warning"
        style="--stat-accent: var(--warning)"
      >
        <div class="stat-inner">
          <div class="label-row">
            <span class="label">待处理订舱</span>
            <span class="status-dot warning"></span>
          </div>
          <div class="value tabular-nums">{{ stats.bookingWait ?? '-' }}</div>
          <div class="sub">新订舱推进 / 船司确认中</div>
        </div>
        <el-icon class="card-bg-icon"><Ship /></el-icon>
      </div>

      <div
        class="stat-card stat-card-danger"
        style="--stat-accent: var(--danger)"
      >
        <div class="stat-inner">
          <div class="label-row">
            <span class="label">待放行报关</span>
            <span class="status-dot danger pulse"></span>
          </div>
          <div class="value tabular-nums">{{ stats.customsPending ?? '-' }}</div>
          <div class="sub">申报审结中 / 查验放行</div>
        </div>
        <el-icon class="card-bg-icon"><Stamp /></el-icon>
      </div>

      <div
        class="stat-card stat-card-purple"
        style="--stat-accent: #7c3aed"
      >
        <div class="stat-inner">
          <div class="label-row">
            <span class="label">应收敞口余额</span>
            <span class="currency-tag">USD</span>
          </div>
          <div class="value tabular-nums">{{ money(stats.receivableBalance) }}</div>
          <div class="sub">应付余额 {{ money(stats.payableBalance) }}</div>
        </div>
        <el-icon class="card-bg-icon"><Money /></el-icon>
      </div>

      <div
        class="stat-card stat-card-emerald"
        style="--stat-accent: #059669"
      >
        <div class="stat-inner">
          <div class="label-row">
            <span class="label">活跃合作生态</span>
            <span class="badge-partner">POOL</span>
          </div>
          <div class="value tabular-nums">
            {{ stats.customerTotal ?? '-' }} <span class="val-sep">/</span>
            {{ stats.supplierTotal ?? '-' }}
          </div>
          <div class="sub">客户资源 / 运力供应商</div>
        </div>
        <el-icon class="card-bg-icon"><OfficeBuilding /></el-icon>
      </div>
    </div>

    <!-- 态势大盘图表与订单雷达网格 -->
    <div class="chart-grid">
      <!-- 订单状态分布 -->
      <div class="page-card chart-card">
        <div class="card-header-styled">
          <div class="card-title-wrap">
            <span class="indicator-bar brand"></span>
            <span class="card-title">订单全生命周期分布</span>
          </div>
          <span class="card-extra">实时配比</span>
        </div>
        <div
          ref="statusRef"
          class="chart"
        ></div>
      </div>

      <!-- 运输模式分布 -->
      <div class="page-card chart-card">
        <div class="card-header-styled">
          <div class="card-title-wrap">
            <span class="indicator-bar cyan"></span>
            <span class="card-title">多式联运模式矩阵</span>
          </div>
          <span class="card-extra">海/空/陆/铁</span>
        </div>
        <div
          ref="modeRef"
          class="chart"
        ></div>
      </div>

      <!-- 最近订单动态雷达 (高密度工业精密表格) -->
      <div class="page-card chart-card wide">
        <div class="card-header-styled">
          <div class="card-title-wrap">
            <span class="indicator-bar emerald"></span>
            <span class="card-title">全域订单实时态势动态</span>
          </div>
          <div class="card-actions-extra">
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/orders')"
            >
              查看全部订单 <el-icon><Right /></el-icon>
            </el-button>
          </div>
        </div>
        <el-table
          :data="recent"
          size="default"
          class="enterprise-radar-table"
          @row-click="goDetail"
          style="cursor: pointer"
        >
          <el-table-column
            prop="orderNo"
            label="订单编号"
            width="170"
          >
            <template #default="{ row }">
              <span class="code-chip">{{ row.orderNo }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="委托企业"
            min-width="160"
          >
            <template #default="{ row }">
              <span class="customer-cell">{{ row.customer?.name || '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            prop="cargoDesc"
            label="货物摘要"
            min-width="130"
            show-overflow-tooltip
          />
          <el-table-column
            label="航线路径"
            min-width="180"
          >
            <template #default="{ row }">
              <div class="route-pill">
                <span class="route-port origin">{{ row.originPort || '起运' }}</span>
                <span class="route-arrow">➔</span>
                <span class="route-port dest">{{ row.destPort || '目的' }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column
            label="流程态势"
            width="120"
          >
            <template #default="{ row }">
              <span :class="['status-pill', `status-pill-${statusType(row.status)}`]">
                <span
                  class="status-dot"
                  :class="statusType(row.status)"
                ></span>
                {{ statusText(row.status) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column
            label="申报金额"
            width="130"
            align="right"
          >
            <template #default="{ row }">
              <span class="amount-cell tabular-nums">$ {{ money(row.totalAmount) }}</span>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>

    <!-- 经营财务指标卡片 -->
    <div class="metric-grid">
      <div class="page-card metric-card metric-cyan">
        <div class="metric-header">
          <span class="card-title">应收回款率</span>
          <span class="metric-tag">RECOVERY</span>
        </div>
        <div class="metric-value tabular-nums">
          {{ metric.collectionRate ?? 0 }}<span class="unit">%</span>
        </div>
        <div class="sub-progress">
          <el-progress
            :percentage="Math.min(100, Math.max(0, Number(metric.collectionRate) || 0))"
            :stroke-width="6"
            :show-text="false"
            color="var(--brand)"
          />
        </div>
        <div class="sub">
          已收 {{ money(metric.received) }} / 应收 {{ money(metric.receivable) }}
        </div>
      </div>

      <div class="page-card metric-card metric-emerald">
        <div class="metric-header">
          <span class="card-title">业务毛利率</span>
          <span class="metric-tag">MARGIN</span>
        </div>
        <div class="metric-value tabular-nums text-emerald">
          {{ metric.marginRate ?? 0 }}<span class="unit">%</span>
        </div>
        <div class="sub-progress">
          <el-progress
            :percentage="Math.min(100, Math.max(0, Number(metric.marginRate) || 0))"
            :stroke-width="6"
            :show-text="false"
            color="#059669"
          />
        </div>
        <div class="sub">毛利总额 {{ money(metric.profit) }} USD</div>
      </div>

      <div class="page-card metric-card metric-purple">
        <div class="metric-header">
          <span class="card-title">未结应收敞口</span>
          <span class="metric-tag">AR EXP</span>
        </div>
        <div class="metric-value tabular-nums text-purple">
          {{ money(metric.receivableBalance) }}
        </div>
        <div class="sub">含账龄 {{ money(aging.totalUnpaid) }} 待收付</div>
      </div>

      <div class="page-card metric-card metric-rose">
        <div class="metric-header">
          <span class="card-title">应付账单敞口</span>
          <span class="metric-tag">AP EXP</span>
        </div>
        <div class="metric-value tabular-nums text-rose">{{ money(metric.payableBalance) }}</div>
        <div class="sub">应付 {{ money(metric.payable) }} / 已付 {{ money(metric.paid) }}</div>
      </div>
    </div>

    <!-- 财务账龄与销售业绩分析 -->
    <div class="chart-grid">
      <div class="page-card chart-card">
        <div class="card-header-styled">
          <div class="card-title-wrap">
            <span class="indicator-bar amber"></span>
            <span class="card-title">应收账龄分布梯度</span>
          </div>
          <span class="card-extra">单位: USD</span>
        </div>
        <div
          ref="agingRef"
          class="chart"
        ></div>
      </div>

      <div class="page-card chart-card">
        <div class="card-header-styled">
          <div class="card-title-wrap">
            <span class="indicator-bar purple"></span>
            <span class="card-title">业务员毛利贡献梯队</span>
          </div>
          <span class="card-extra">业绩排行</span>
        </div>
        <div
          ref="salesRef"
          class="chart"
        ></div>
      </div>
    </div>

    <!-- 团队工作量与成员负荷雷达 -->
    <div class="page-card team-card">
      <div class="card-header-styled">
        <div class="card-title-wrap">
          <span class="indicator-bar slate"></span>
          <span class="card-title">团队运营负载态势</span>
          <el-tag
            size="small"
            type="info"
            effect="plain"
            style="margin-left: 8px"
            >实时订单负载</el-tag
          >
        </div>
        <span
          class="card-extra"
          v-if="workload.totals"
        >
          在职成员: {{ workload.list?.length || 0 }} 人
        </span>
      </div>

      <el-table
        :data="workload.list"
        size="default"
        v-loading="workloadLoading"
        class="enterprise-radar-table"
      >
        <el-table-column
          prop="name"
          label="团队成员"
          min-width="140"
        >
          <template #default="{ row }">
            <div class="member-cell">
              <span
                class="status-dot"
                :class="row.status === 'active' ? 'online' : 'offline'"
              ></span>
              <span class="member-name">{{ row.name }}</span>
              <span
                :class="[
                  'status-pill',
                  row.status === 'active' ? 'status-pill-success' : 'status-pill-info',
                ]"
                style="font-size: 11px; padding: 1px 6px"
              >
                {{ row.status === 'active' ? '在岗' : '离线' }}
              </span>
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="职能角色"
          width="100"
        >
          <template #default="{ row }">
            <span class="role-tag">{{ roleText(row.role) }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="orderTotal"
          label="承接总数"
          width="100"
          align="right"
          sortable
        >
          <template #default="{ row }">
            <span class="tabular-nums font-semibold">{{ row.orderTotal }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="orderActive"
          label="进行中"
          width="100"
          align="right"
          sortable
        >
          <template #default="{ row }">
            <span :class="['tabular-nums', row.orderActive ? 'active-order-num' : '']">{{
              row.orderActive
            }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="orderNewThisMonth"
          label="本月新增"
          width="100"
          align="right"
          sortable
        >
          <template #default="{ row }">
            <span class="tabular-nums text-muted">{{ row.orderNewThisMonth }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="orderCompleted"
          label="已交付"
          width="100"
          align="right"
          sortable
        >
          <template #default="{ row }">
            <span class="tabular-nums text-success">{{ row.orderCompleted }}</span>
          </template>
        </el-table-column>
        <el-table-column
          label="工时负荷率"
          width="180"
          sortable
          :sort-by="(r) => r.loadRate"
        >
          <template #default="{ row }">
            <div class="load-progress-wrap">
              <el-progress
                :percentage="row.loadRate"
                :stroke-width="10"
                :color="loadColor(row.loadRate)"
                :format="() => `${row.loadRate}%`"
              />
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div
        class="workload-totals"
        v-if="workload.totals"
      >
        <span class="total-label">全队负荷统计：</span>
        <span
          >订单总量 <b class="num">{{ workload.totals.orderTotal }}</b></span
        >
        <span class="sep">/</span>
        <span
          >推进中 <b class="num text-warning">{{ workload.totals.orderActive }}</b></span
        >
        <span class="sep">/</span>
        <span
          >本月新增 <b class="num text-brand">{{ workload.totals.orderNewThisMonth }}</b></span
        >
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
echarts.use([BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

import { useRouter } from 'vue-router';
import {
  dashboardAPI,
  orderStatusDistAPI,
  modeDistAPI,
  recentOrdersAPI,
  dashboardMetricsAPI,
  dashboardAgingAPI,
  salesPerformanceAPI,
  teamWorkloadAPI,
  todoAPI,
} from '@/api';
import OnboardingChecklist from '@/components/OnboardingChecklist.vue';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import { money } from '@/utils/dicts';

const router = useRouter();
const auth = useAuthStore();
const onboarding = useOnboardingStore();

const stats = ref({});
const recent = ref([]);
const metric = ref({});
const aging = ref({ unbilled: {}, bands: [], settled: {} });
const sales = ref([]);
const workload = ref({ list: [], totals: null });
const workloadLoading = ref(false);
const refreshing = ref(false);
const todoTotal = ref(0);
const todoSummary = ref({});
const lastSyncTime = ref(new Date().toLocaleTimeString('zh-CN', { hour12: false }));

const statusRef = ref();
const modeRef = ref();
const agingRef = ref();
const salesRef = ref();
let statusChart, modeChart, agingChart, salesChart;

const ROLE_META = {
  admin: { name: '管理员', tagline: '系统指挥中枢 · 全量态势决策', accent: '#0f52ba' },
  manager: { name: '经理', tagline: '团队审批决策 · 经营节奏把控', accent: '#7c3aed' },
  operator: { name: '操作员', tagline: '单据执行流转 · 数字化跟单推进', accent: '#0284c7' },
  finance: { name: '财务', tagline: '资金流向监控 · 应收账期把控', accent: '#d97706' },
  viewer: { name: '只读', tagline: '数据洞察看板 · 只读态势视角', accent: '#475569' },
};

const ROLE_ACTIONS = {
  admin: [
    { label: '待办工作台', icon: 'Memo', perm: undefined, path: '/tasks', desc: '今日该做的单' },
    {
      label: '订单审批',
      icon: 'Document',
      perm: 'order:approve',
      path: '/orders',
      desc: '待审批订单',
    },
    {
      label: '报价审批',
      icon: 'PriceTag',
      perm: 'quotation:approve',
      path: '/quotations',
      desc: '待审批报价',
    },
    {
      label: '放单审批',
      icon: 'Select',
      perm: 'release:approve',
      path: '/orders',
      desc: '待审批放单',
    },
    {
      label: '财务扎帐',
      icon: 'Money',
      perm: 'finance:close',
      path: '/finance',
      desc: '结账与锁帐',
    },
    { label: '预警中心', icon: 'Bell', perm: 'alert:read', path: '/alerts', desc: '风险预警' },
    {
      label: '系统管理',
      icon: 'Setting',
      perm: 'system:user',
      path: '/system',
      desc: '用户与权限',
    },
    {
      label: '系统健康',
      icon: 'Monitor',
      perm: 'system:user',
      path: '/system/health',
      desc: '运行状态',
    },
  ],
  manager: [
    { label: '待办工作台', icon: 'Memo', perm: undefined, path: '/tasks', desc: '今日该做的单' },
    {
      label: '订单审批',
      icon: 'Document',
      perm: 'order:approve',
      path: '/orders',
      desc: '待审批订单',
    },
    {
      label: '报价审批',
      icon: 'PriceTag',
      perm: 'quotation:approve',
      path: '/quotations',
      desc: '待审批报价',
    },
    {
      label: '放单审批',
      icon: 'Select',
      perm: 'release:approve',
      path: '/orders',
      desc: '待审批放单',
    },
    {
      label: '财务扎帐',
      icon: 'Money',
      perm: 'finance:close',
      path: '/finance',
      desc: '结账与锁帐',
    },
    { label: '预警中心', icon: 'Bell', perm: 'alert:read', path: '/alerts', desc: '风险预警' },
    {
      label: '报表设计',
      icon: 'DataAnalysis',
      perm: 'dashboard:read',
      path: '/system/reports',
      desc: '经营分析',
    },
  ],
  operator: [
    { label: '待办工作台', icon: 'Memo', perm: undefined, path: '/tasks', desc: '今日该做的单' },
    {
      label: '新建订单',
      icon: 'DocumentAdd',
      perm: 'order:create',
      path: '/orders',
      desc: '录入新订单',
    },
    { label: '待订舱', icon: 'Ship', perm: 'booking:create', path: '/bookings', desc: '订舱操作' },
    { label: '待报关', icon: 'Stamp', perm: 'customs:create', path: '/customs', desc: '报关申报' },
    {
      label: '运输跟踪',
      icon: 'MapLocation',
      perm: 'track:read',
      path: '/tracking',
      desc: '节点更新',
    },
    {
      label: '放单申请',
      icon: 'Select',
      perm: 'release:create',
      path: '/orders',
      desc: '申请放单',
    },
    { label: '预警中心', icon: 'Bell', perm: 'alert:read', path: '/alerts', desc: '风险预警' },
  ],
  finance: [
    { label: '待办工作台', icon: 'Memo', perm: undefined, path: '/tasks', desc: '今日该做的单' },
    {
      label: '待开票',
      icon: 'Ticket',
      perm: 'finance:update',
      path: '/finance/invoices',
      desc: '开具发票',
    },
    {
      label: '应收核销',
      icon: 'Money',
      perm: 'finance:update',
      path: '/finance',
      desc: '收款核销',
    },
    {
      label: '对账单',
      icon: 'Tickets',
      perm: 'finance:read',
      path: '/finance/statement',
      desc: '客户对账',
    },
    {
      label: '账龄分析',
      icon: 'DataAnalysis',
      perm: 'finance:read',
      path: '/finance',
      desc: '应收账龄',
    },
    { label: '结账扎帐', icon: 'Lock', perm: 'finance:close', path: '/finance', desc: '月度扎帐' },
  ],
  viewer: [
    { label: '待办工作台', icon: 'Memo', perm: undefined, path: '/tasks', desc: '今日概览' },
    { label: '订单查询', icon: 'Document', perm: 'order:read', path: '/orders', desc: '订单浏览' },
    { label: '财务查询', icon: 'Money', perm: 'finance:read', path: '/finance', desc: '财务浏览' },
    { label: '预警中心', icon: 'Bell', perm: 'alert:read', path: '/alerts', desc: '风险预警' },
    {
      label: '报表设计',
      icon: 'DataAnalysis',
      perm: 'dashboard:read',
      path: '/system/reports',
      desc: '经营分析',
    },
  ],
};

const roleKey = computed(() => auth.role || 'viewer');
const roleMeta = computed(() => ROLE_META[roleKey.value] || ROLE_META.viewer);
const roleActions = computed(() =>
  (ROLE_ACTIONS[roleKey.value] || ROLE_ACTIONS.viewer).filter((a) => auth.hasPermission(a.perm))
);

const statusMap = {
  draft: ['草稿', 'info'],
  confirmed: ['已确认', 'primary'],
  in_progress: ['进行中', 'warning'],
  completed: ['已完成', 'success'],
  cancelled: ['已取消', 'danger'],
};
const modeMap = { sea: '海运', air: '空运', land: '陆运', rail: '铁路' };
const roleTextMap = {
  admin: '管理员',
  manager: '经理',
  operator: '操作员',
  finance: '财务',
  viewer: '只读',
  customer: '客户',
};
const roleText = (r) => roleTextMap[r] || r;
const loadColor = (p) => (p >= 75 ? '#ef4444' : p >= 45 ? '#f59e0b' : '#10b981');
const statusText = (s) => statusMap[s]?.[0] || s;
const statusType = (s) => statusMap[s]?.[1] || 'info';
const goDetail = (row) => router.push(`/orders/${row.id}`);

function greeting() {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

const PALETTE = [
  '#0f52ba',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#7c3aed',
  '#ef4444',
  '#06b6d4',
  '#64748b',
];

function renderCharts(statusData, modeData) {
  if (statusRef.value) {
    statusChart = echarts.init(statusRef.value);
    statusChart.setOption({
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f172a',
        borderColor: '#1e293b',
        borderWidth: 1,
        textStyle: { color: '#f8fafc', fontSize: 12 },
        boxShadow: '0 8px 24px rgba(15, 23, 42, 0.25)',
      },
      legend: {
        bottom: 4,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 12, color: '#64748b' },
      },
      color: PALETTE,
      series: [
        {
          type: 'pie',
          radius: ['45%', '70%'],
          center: ['50%', '45%'],
          itemStyle: { borderRadius: 6, borderColor: '#ffffff', borderWidth: 2 },
          label: { formatter: '{b}: {c}', color: '#64748b', fontSize: 12 },
          emphasis: { scaleSize: 6 },
          data: statusData.map((d) => ({ name: statusText(d.name) || d.name, value: d.value })),
        },
      ],
    });
  }

  if (modeRef.value) {
    modeChart = echarts.init(modeRef.value);
    modeChart.setOption({
      tooltip: {
        trigger: 'item',
        backgroundColor: '#0f172a',
        borderColor: '#1e293b',
        borderWidth: 1,
        textStyle: { color: '#f8fafc', fontSize: 12 },
      },
      legend: {
        bottom: 4,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 12, color: '#64748b' },
      },
      color: PALETTE,
      series: [
        {
          type: 'pie',
          roseType: 'radius',
          radius: ['26%', '68%'],
          center: ['50%', '45%'],
          itemStyle: { borderRadius: 6, borderColor: '#ffffff', borderWidth: 2 },
          label: { formatter: '{b}: {c}', color: '#64748b', fontSize: 12 },
          data: modeData.map((d) => ({ name: modeMap[d.name] || d.name, value: d.value })),
        },
      ],
    });
  }
}

function renderAging() {
  if (!agingRef.value) return;
  agingChart = echarts.init(agingRef.value);
  agingChart.setOption({
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: '#0f172a',
      borderColor: '#1e293b',
      textStyle: { color: '#f8fafc' },
    },
    grid: { left: 68, right: 24, top: 32, bottom: 28 },
    xAxis: {
      type: 'category',
      data: ['未到期', ...aging.value.bands.map((b) => b.label), '已结清'],
      axisLine: { lineStyle: { color: '#cbd5e1' } },
      axisLabel: { color: '#64748b', fontSize: 11 },
    },
    yAxis: {
      type: 'value',
      name: 'USD',
      nameTextStyle: { color: '#94a3b8' },
      axisLabel: { color: '#64748b' },
      splitLine: { lineStyle: { color: '#f1f5f9' } },
    },
    series: [
      {
        type: 'bar',
        barWidth: 32,
        itemStyle: { borderRadius: [4, 4, 0, 0] },
        data: [
          { value: aging.value.unbilled?.amount || 0, itemStyle: { color: '#0ea5e9' } },
          ...aging.value.bands.map((b) => ({
            value: b.amount,
            itemStyle: {
              color: b.key === 'd0_30' ? '#f59e0b' : b.key === 'd31_60' ? '#f97316' : '#ef4444',
            },
          })),
          { value: aging.value.settled?.amount || 0, itemStyle: { color: '#94a3b8' } },
        ],
        label: {
          show: true,
          position: 'top',
          formatter: (p) => money(p.value),
          color: '#64748b',
          fontSize: 10,
        },
      },
    ],
  });
}

function renderSales() {
  if (!salesRef.value) return;
  salesChart = echarts.init(salesRef.value);
  const names = sales.value.map((s) => s.name);
  const margins = sales.value.map((s) => s.margin);
  salesChart.setOption({
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      backgroundColor: '#0f172a',
      borderColor: '#1e293b',
      textStyle: { color: '#f8fafc' },
    },
    grid: { left: 88, right: 40, top: 20, bottom: 28 },
    xAxis: {
      type: 'value',
      name: '毛利(USD)',
      nameTextStyle: { color: '#94a3b8' },
      axisLabel: { color: '#64748b' },
      splitLine: { lineStyle: { color: '#f1f5f9' } },
    },
    yAxis: {
      type: 'category',
      data: names,
      axisLine: { lineStyle: { color: '#cbd5e1' } },
      axisLabel: { color: '#64748b' },
    },
    series: [
      {
        type: 'bar',
        barWidth: 16,
        data: margins,
        itemStyle: {
          borderRadius: [0, 4, 4, 0],
          color: new echarts.graphic.LinearGradient(0, 0, 1, 0, [
            { offset: 0, color: '#0f52ba' },
            { offset: 1, color: '#38bdf8' },
          ]),
        },
        label: {
          show: true,
          position: 'right',
          formatter: (p) => money(p.value),
          color: '#64748b',
          fontSize: 11,
        },
      },
    ],
  });
}

function resize() {
  [statusChart, modeChart, agingChart, salesChart].forEach((c) => c?.resize());
}

async function refreshAll() {
  refreshing.value = true;
  try {
    const [s, st, md, ro] = await Promise.all([
      dashboardAPI(),
      orderStatusDistAPI(),
      modeDistAPI(),
      recentOrdersAPI(8),
    ]);
    stats.value = s;
    recent.value = ro;
    renderCharts(st, md);
    lastSyncTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });

    try {
      const t = await todoAPI();
      todoTotal.value = t.total || 0;
      todoSummary.value = t.summary || {};
    } catch (e) {}

    try {
      const [m, ag, sp] = await Promise.all([
        dashboardMetricsAPI(),
        dashboardAgingAPI(),
        salesPerformanceAPI(),
      ]);
      metric.value = m;
      aging.value = ag;
      sales.value = sp.list || [];
      renderAging();
      renderSales();
    } catch (e) {}

    try {
      workloadLoading.value = true;
      const w = await teamWorkloadAPI();
      workload.value = w;
    } catch (e) {
    } finally {
      workloadLoading.value = false;
    }
  } finally {
    refreshing.value = false;
  }
}

onMounted(async () => {
  await refreshAll();
  onboarding.fetchStatus();
  window.addEventListener('resize', resize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', resize);
  [statusChart, modeChart, agingChart, salesChart].forEach((c) => c?.dispose());
});
</script>

<style scoped>
.dashboard-container {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* 页面顶栏态势大盘 */
.dashboard-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 2px;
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
.sync-time {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-sub);
}
.heading-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.todo-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: 6px;
  padding: 0 6px;
  height: 18px;
  border-radius: 999px;
  background: var(--danger);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  font-family: var(--font-mono);
}

/* 角色工作台 */
.role-workbench {
  background: linear-gradient(135deg, #ffffff 0%, #f8fafc 100%);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 22px 24px;
  position: relative;
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  animation: fadeUp 0.42s cubic-bezier(0.22, 0.61, 0.36, 1) both;
}
.role-workbench::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--rb-accent);
}
.rb-glow {
  position: absolute;
  right: -50px;
  top: -50px;
  width: 220px;
  height: 220px;
  background: radial-gradient(circle, rgba(15, 82, 186, 0.06) 0%, rgba(255, 255, 255, 0) 70%);
  pointer-events: none;
}
.rb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.rb-identity {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.rb-role-badge {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rb-role {
  font-size: 22px;
  font-weight: 700;
  color: var(--rb-accent);
  letter-spacing: -0.02em;
}
.rb-role-pill {
  font-size: 10px;
  font-weight: 700;
  font-family: var(--font-mono);
  background: var(--brand-subtle);
  color: var(--brand);
  padding: 1px 6px;
  border-radius: 4px;
  letter-spacing: 0.05em;
}
.rb-tagline {
  font-size: 13px;
  color: var(--text-sub);
}
.rb-todo {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.rb-todo-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-sub);
}
.rb-todo-total {
  font-size: 13px;
  color: var(--text-sub);
  margin: 0 4px;
}

.rb-actions-wrapper {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--border-light);
}
.rb-actions-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin-bottom: 10px;
}
.rb-actions {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 10px;
}
.rb-action {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  padding: 12px 14px;
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  cursor: pointer;
  text-align: left;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  position: relative;
}
.rb-action:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
  border-color: var(--rb-accent);
  background: var(--bg-hover);
}
.rb-action-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  margin-bottom: 6px;
}
.rb-action-icon {
  font-size: 18px;
  color: var(--rb-accent);
}
.rb-action-arrow {
  font-size: 12px;
  color: var(--text-muted);
  opacity: 0;
  transform: translateX(-4px);
  transition: all 0.16s;
}
.rb-action:hover .rb-action-arrow {
  opacity: 1;
  transform: translateX(0);
  color: var(--rb-accent);
}
.rb-action-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  line-height: 1.3;
}
.rb-action-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

/* 统计卡片网格 */
.stat-grid {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 14px;
}
.stat-card {
  background: #ffffff;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 18px 20px;
  position: relative;
  overflow: hidden;
  box-shadow: var(--shadow-sm);
  transition:
    transform 0.2s cubic-bezier(0.16, 1, 0.3, 1),
    box-shadow 0.2s,
    border-color 0.2s;
}
.stat-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}
.stat-card-brand:hover {
  border-color: var(--brand);
  box-shadow: var(--shadow-glow);
}
.stat-card-warning:hover {
  border-color: var(--warning);
}
.stat-card-danger:hover {
  border-color: var(--danger);
}
.stat-card-purple:hover {
  border-color: #7c3aed;
}
.stat-card-emerald:hover {
  border-color: #059669;
}

.stat-inner {
  position: relative;
  z-index: 1;
}
.label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.stat-card .label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-sub);
}
.stat-card .value {
  font-size: 28px;
  font-weight: 700;
  line-height: 1.2;
  margin: 8px 0 6px;
  color: var(--text-main);
  letter-spacing: -0.02em;
}
.stat-card-brand .value {
  color: var(--brand);
}
.stat-card-warning .value {
  color: var(--warning);
}
.stat-card-danger .value {
  color: var(--danger);
}
.stat-card-purple .value {
  color: #7c3aed;
}
.stat-card-emerald .value {
  color: #059669;
}

.stat-card .sub {
  font-size: 12px;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  gap: 4px;
}
.sub .num {
  font-family: var(--font-mono);
  color: var(--text-main);
  font-weight: 600;
}
.sub-sep {
  color: var(--border-strong);
}
.card-bg-icon {
  position: absolute;
  right: -10px;
  bottom: -10px;
  font-size: 72px;
  opacity: 0.04;
  pointer-events: none;
}
.val-sep {
  font-size: 18px;
  font-weight: 400;
  color: var(--text-muted);
  margin: 0 2px;
}
.currency-tag,
.badge-partner {
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  border: 1px solid var(--border);
}

/* 图表与雷达 */
.chart-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
}
.chart-card {
  padding: 18px 20px;
}
.chart-card.wide {
  grid-column: 1 / -1;
}
.card-header-styled {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}
.card-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
}
.indicator-bar {
  width: 3px;
  height: 14px;
  border-radius: 2px;
}
.indicator-bar.brand {
  background: var(--brand);
}
.indicator-bar.cyan {
  background: var(--color-cyan, #0ea5e9);
}
.indicator-bar.emerald {
  background: #10b981;
}
.indicator-bar.amber {
  background: #f59e0b;
}
.indicator-bar.purple {
  background: #7c3aed;
}
.indicator-bar.slate {
  background: #64748b;
}

.card-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-main);
  letter-spacing: -0.01em;
}
.card-extra {
  font-size: 12px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}
.chart {
  height: 290px;
}

/* 订单雷达表格微样式 */
.enterprise-radar-table {
  border-radius: var(--radius-md);
  overflow: hidden;
}
.customer-cell {
  font-weight: 500;
  color: var(--text-main);
}
.route-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-family: var(--font-mono);
  background: var(--bg-subtle);
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-light);
}
.route-arrow {
  color: var(--brand);
  font-size: 11px;
}
.amount-cell {
  font-weight: 600;
  color: var(--text-main);
}

/* 经营财务指标网格 */
.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
}
.metric-card {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}
.metric-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.metric-tag {
  font-size: 10px;
  font-weight: 700;
  font-family: var(--font-mono);
  color: var(--text-muted);
  background: var(--bg-subtle);
  padding: 2px 6px;
  border-radius: 4px;
}
.metric-value {
  font-size: 26px;
  font-weight: 700;
  margin: 10px 0 6px;
  color: var(--text-main);
  letter-spacing: -0.02em;
}
.metric-value .unit {
  font-size: 16px;
  font-weight: 500;
  margin-left: 2px;
}
.sub-progress {
  margin-bottom: 8px;
}
.text-emerald {
  color: #059669;
}
.text-purple {
  color: #7c3aed;
}
.text-rose {
  color: #e11d48;
}

/* 团队工作量卡片 */
.team-card {
  padding: 18px 20px;
}
.member-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}
.member-name {
  font-weight: 600;
  color: var(--text-main);
}
.role-tag {
  font-size: 12px;
  color: var(--text-sub);
}
.active-order-num {
  color: var(--warning);
  font-weight: 700;
}
.load-progress-wrap {
  padding-right: 12px;
}
.workload-totals {
  margin-top: 14px;
  font-size: 13px;
  color: var(--text-sub);
  background: var(--bg-subtle);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-md);
  padding: 10px 16px;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.total-label {
  font-weight: 600;
  color: var(--text-main);
}
.workload-totals .num {
  font-family: var(--font-mono);
}
.workload-totals .sep {
  color: var(--border-strong);
}

/* 响应式断点适配 */
@media (max-width: 1200px) {
  .stat-grid {
    grid-template-columns: repeat(3, 1fr);
  }
  .metric-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 768px) {
  .stat-grid {
    grid-template-columns: 1fr;
  }
  .chart-grid {
    grid-template-columns: 1fr;
  }
  .metric-grid {
    grid-template-columns: 1fr;
  }
  .dashboard-header {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .heading-right {
    width: 100%;
    justify-content: flex-start;
  }
}
</style>
