<template>
  <div class="dashboard-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">{{ greeting() }}，{{ roleName }}</h1>
        <p class="page-sub">海运整箱核心运营态势 · 上次同步 {{ lastSyncTime }}</p>
      </div>
      <div class="head-actions">
        <el-button
          v-if="auth.hasPermission('system:*')"
          type="primary"
          plain
          @click="router.push('/system/modules')"
        >
          模块与岗位装配中心
        </el-button>
        <el-button
          :loading="refreshing"
          @click="refreshAll"
        >
          <el-icon><Refresh /></el-icon>刷新
        </el-button>
        <el-button
          v-if="auth.hasPermission('order:create')"
          type="primary"
          @click="router.push('/orders?new=1')"
        >
          <el-icon><Plus /></el-icon>新建订单
        </el-button>
      </div>
    </div>

    <AsyncStateWrapper
      :loading="initialLoading"
      :error="loadError"
      @retry="refreshAll"
    >
      <!-- 4 张核心 KPI 卡 -->
      <div class="kpi-grid">
        <div
          class="kpi-card clickable"
          @click="router.push('/orders')"
        >
          <div class="kpi-label">进行中订单 / 总订单</div>
          <div class="kpi-val tabular-nums">
            {{ stats.orderInProgress ?? 0 }}
            <span class="kpi-sub-val">/ {{ stats.orderTotal ?? 0 }}</span>
          </div>
          <div class="kpi-foot">
            已完成 {{ stats.orderCompleted ?? 0 }} 票 · 待订舱 {{ stats.bookingWait ?? 0 }}
          </div>
        </div>

        <div
          class="kpi-card clickable"
          @click="router.push('/finance/profit')"
        >
          <div class="kpi-label">累计毛利（本币折算）</div>
          <div class="kpi-val tabular-nums text-success">{{ money(metric.profit ?? 0) }}</div>
          <div class="kpi-foot">
            应收 {{ money(metric.receivable ?? 0) }} · 毛利率 {{ metric.marginRate ?? 0 }}%
          </div>
        </div>

        <div
          class="kpi-card clickable"
          @click="router.push('/finance')"
        >
          <div class="kpi-label">应收未收敞口</div>
          <div class="kpi-val tabular-nums text-brand">
            {{ money(metric.receivableBalance ?? stats.receivableBalance ?? 0) }}
          </div>
          <div class="kpi-foot">
            回款率 {{ metric.collectionRate ?? 0 }}% · 应付未付
            {{ money(metric.payableBalance ?? stats.payableBalance ?? 0) }}
          </div>
        </div>

        <div
          class="kpi-card clickable"
          @click="router.push('/orders?releaseStatus=pending')"
        >
          <div class="kpi-label">待审批放单 / 待报关</div>
          <div class="kpi-val tabular-nums text-warning">
            {{ pendingReleases.length }}
            <span class="kpi-sub-val">/ {{ stats.customsPending ?? 0 }}</span>
          </div>
          <div class="kpi-foot">活跃客户 {{ stats.customerTotal ?? 0 }} 家</div>
        </div>
      </div>

      <!-- 运营调度核心两栏：48h 截关/免箱预警 + 待放单队列 -->
      <div class="work-grid">
        <div class="panel-card">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">48h 截单/截港 & 免箱期预警</h2>
              <span class="panel-sub">按紧迫度排序（已过期及未来 48 小时内截止）</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px">
              <el-button
                v-if="aiStore.isEnabled('ops_alert_comm')"
                size="small"
                plain
                type="primary"
                @click="openOpsComm()"
              >
                双语催单助手
              </el-button>
              <el-tag
                size="small"
                :type="cutoffAlerts.length ? 'warning' : 'success'"
                effect="light"
              >
                {{ cutoffAlerts.length }} 项关注
              </el-tag>
            </div>
          </div>
          <div
            v-if="cutoffAlerts.length"
            class="alert-list"
          >
            <div
              v-for="item in cutoffAlerts"
              :key="item.key"
              class="alert-row"
              @click="openPreview(item.order)"
            >
              <div class="alert-left">
                <span class="mono link-no">{{ item.order.orderNo }}</span>
                <span class="alert-customer">{{ item.order.customer?.name || '-' }}</span>
                <span class="alert-route">
                  {{ item.order.originPort || '-' }} → {{ item.order.destPort || '-' }}
                </span>
              </div>
              <div class="alert-right">
                <el-tag
                  size="small"
                  :type="item.overdue ? 'danger' : 'warning'"
                >
                  {{ item.kind }} · {{ item.hint }}
                </el-tag>
                <span class="tabular-nums time-text">{{ item.timeText }}</span>
              </div>
            </div>
          </div>
          <div
            v-else
            class="empty-mini"
          >
            未来 48 小时内暂无临近四截或免箱到期订单
          </div>
        </div>

        <div class="panel-card">
          <div class="panel-head">
            <div>
              <h2 class="panel-title">待放单审批队列</h2>
              <span class="panel-sub">未核销完成订单需经理核验放单</span>
            </div>
            <el-button
              link
              type="primary"
              @click="router.push('/orders?releaseStatus=pending')"
            >
              全部
            </el-button>
          </div>
          <div
            v-if="pendingReleases.length"
            class="release-list"
          >
            <div
              v-for="r in pendingReleases"
              :key="r.id"
              class="release-row"
              @click="router.push(`/orders/${r.orderId}?tab=release`)"
            >
              <div>
                <div class="mono link-no">订单 #{{ r.orderId }}</div>
                <div class="release-meta">
                  {{ r.releaseType || '电放' }} · {{ r.operatorName || '操作员' }}
                </div>
              </div>
              <div class="release-right">
                <el-tag
                  size="small"
                  type="warning"
                >
                  待审批
                </el-tag>
                <span class="tabular-nums time-text">
                  应收未收 {{ money(r.receivableBalance || 0) }}
                </span>
              </div>
            </div>
          </div>
          <div
            v-else
            class="empty-mini"
          >
            当前暂无待审批的放单申请
          </div>
        </div>
      </div>

      <!-- 态势图表 + 最近订单 -->
      <div class="chart-grid">
        <div class="panel-card">
          <div class="panel-head">
            <h2 class="panel-title">订单状态分布</h2>
          </div>
          <div
            ref="statusChartRef"
            class="chart-box"
          />
        </div>
        <div class="panel-card">
          <div class="panel-head">
            <h2 class="panel-title">应收账龄分布</h2>
          </div>
          <div
            ref="agingChartRef"
            class="chart-box"
          />
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <h2 class="panel-title">最近订单（点击行预览或跳转工作台）</h2>
          <el-button
            link
            type="primary"
            @click="router.push('/orders')"
          >
            查看全部订单
          </el-button>
        </div>
        <el-table
          :data="recent"
          stripe
          @row-click="openPreview"
        >
          <el-table-column
            label="订单号"
            width="165"
          >
            <template #default="{ row }">
              <span class="mono link-no">{{ row.orderNo }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="客户"
            min-width="180"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ row.customer?.name || '-' }}</template>
          </el-table-column>
          <el-table-column
            label="航线"
            min-width="180"
          >
            <template #default="{ row }">
              {{ row.originPort || '-' }} → {{ row.destPort || '-' }}
            </template>
          </el-table-column>
          <el-table-column
            label="船期 ETD"
            width="120"
          >
            <template #default="{ row }">{{
              row.etd ? String(row.etd).slice(0, 10) : '-'
            }}</template>
          </el-table-column>
          <el-table-column
            label="状态"
            width="105"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="ORDER_STATUS[row.status]?.type || 'info'"
              >
                {{ ORDER_STATUS[row.status]?.text || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="110"
            align="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click.stop="router.push(`/orders/${row.id}`)"
              >
                工作台 ↗
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </AsyncStateWrapper>

    <OrderPreviewDrawer
      v-model="previewOpen"
      :order-id="previewOrderId"
      :initial-order="previewOrderObj"
    />

    <el-dialog
      v-model="opsCommVisible"
      title="双语催单通知（本地 0 Token 模板 / 按需 AI 润色）"
      width="600px"
    >
      <div style="display: flex; gap: 8px; margin-bottom: 12px">
        <el-select
          v-model="opsCommKind"
          style="width: 180px"
          @change="fetchOpsComm(false)"
        >
          <el-option
            label="截补料提醒 (SI)"
            value="si_cutoff"
          />
          <el-option
            label="截 VGM 提醒"
            value="vgm_cutoff"
          />
          <el-option
            label="目的港免箱期预警"
            value="free_time"
          />
          <el-option
            label="逾期应收催款"
            value="overdue_ar"
          />
        </el-select>
        <el-button @click="fetchOpsComm(false)">0 Token 本地模板</el-button>
        <el-button
          type="primary"
          :loading="opsCommLoading"
          @click="fetchOpsComm(true)"
          >AI 定制润色</el-button
        >
      </div>
      <el-input
        v-model="opsCommResult.subjectZh"
        placeholder="中文主题"
        style="margin-bottom: 6px"
      />
      <el-input
        v-model="opsCommResult.bodyZh"
        type="textarea"
        :rows="4"
        placeholder="中文正文"
        style="margin-bottom: 10px"
      />
      <el-input
        v-model="opsCommResult.subjectEn"
        placeholder="English Subject"
        style="margin-bottom: 6px"
      />
      <el-input
        v-model="opsCommResult.bodyEn"
        type="textarea"
        :rows="4"
        placeholder="English Body"
      />
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { useRouter } from 'vue-router';
import * as echarts from 'echarts/core';
import { BarChart, PieChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import {
  dashboardAPI,
  dashboardMetricsAPI,
  dashboardAgingAPI,
  orderStatusDistAPI,
  recentOrdersAPI,
  orderAPI,
  releaseAPI,
} from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useAiConfigStore } from '@/stores/aiConfig';
import { aiAPI } from '@/api/ai';
const aiStore = useAiConfigStore();
const opsCommVisible = ref(false);
const opsCommKind = ref('si_cutoff');
const opsCommLoading = ref(false);
const opsCommResult = ref({ subjectZh: '', bodyZh: '', subjectEn: '', bodyEn: '' });
async function openOpsComm() {
  opsCommVisible.value = true;
  await fetchOpsComm(false);
}
async function fetchOpsComm(polish) {
  opsCommLoading.value = true;
  try {
    const first = cutoffAlerts.value?.[0]?.order || {};
    const res = await aiAPI.opsComm({
      kind: opsCommKind.value,
      polish,
      ctx: {
        orderNo: first.orderNo,
        blNo: first.blNo,
        deadline: cutoffAlerts.value?.[0]?.deadline,
      },
    });
    opsCommResult.value = res || { subjectZh: '', bodyZh: '', subjectEn: '', bodyEn: '' };
  } finally {
    opsCommLoading.value = false;
  }
}
import { useTheme } from '@/composables/useTheme';
import { ORDER_STATUS, money } from '@/utils/dicts';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import OrderPreviewDrawer from '@/components/orders/OrderPreviewDrawer.vue';

echarts.use([BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const router = useRouter();
const auth = useAuthStore();
const { isDark } = useTheme();

const initialLoading = ref(true);
const refreshing = ref(false);
const loadError = ref('');
const lastSyncTime = ref(new Date().toLocaleTimeString('zh-CN', { hour12: false }));

const stats = ref({});
const metric = ref({});
const aging = ref({ unbilled: {}, bands: [], settled: {} });
const statusDist = ref([]);
const recent = ref([]);
const activeOrders = ref([]);
const pendingReleases = ref([]);

const previewOpen = ref(false);
const previewOrderId = ref(null);
const previewOrderObj = ref(null);

const statusChartRef = ref(null);
const agingChartRef = ref(null);
let statusChart = null;
let agingChart = null;

const ROLE_NAME = {
  admin: '管理员',
  manager: '经理',
  operator: '操作员',
  finance: '财务',
  viewer: '只读成员',
};
const roleName = computed(() => ROLE_NAME[auth.role] || '同事');

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

function openPreview(order) {
  if (!order?.id) return;
  previewOrderId.value = order.id;
  previewOrderObj.value = order;
  previewOpen.value = true;
}

const cutoffAlerts = computed(() => {
  const now = Date.now();
  const limitMs = 48 * 3600 * 1000;
  const oldestMs = -7 * 24 * 3600 * 1000;
  const rows = [];
  const fields = [
    ['siCutoff', 'SI 截单'],
    ['vgmCutoff', 'VGM'],
    ['customsCutoff', '截关'],
    ['portCutoff', '截港'],
    ['freeTimeExpireAt', '免箱到期'],
  ];
  for (const o of activeOrders.value) {
    if (o.status === 'completed' || o.status === 'cancelled') continue;
    for (const [k, kind] of fields) {
      if (!o[k]) continue;
      const raw = k === 'freeTimeExpireAt' ? `${String(o[k]).slice(0, 10)}T23:59:59` : o[k];
      const dt = new Date(raw);
      if (Number.isNaN(dt.getTime())) continue;
      const diff = dt.getTime() - now;
      if (diff >= oldestMs && diff <= limitMs) {
        const hrs = Math.round(diff / 3600000);
        rows.push({
          key: `${o.id}-${k}`,
          order: o,
          kind,
          overdue: diff < 0,
          diff,
          hint: diff < 0 ? `超时 ${Math.abs(hrs)}h` : `${Math.max(1, hrs)}h 内`,
          timeText: String(o[k]).replace('T', ' ').slice(0, 16),
        });
      }
    }
  }
  return rows.sort((a, b) => a.diff - b.diff).slice(0, 10);
});

function renderCharts() {
  const css = getComputedStyle(document.documentElement);
  const textSub = css.getPropertyValue('--text-secondary').trim() || '#64748b';
  const borderCol = css.getPropertyValue('--border').trim() || '#e5e7eb';
  const bgCard = css.getPropertyValue('--bg-elevated').trim() || '#ffffff';

  if (statusChartRef.value) {
    statusChart?.dispose();
    statusChart = echarts.init(statusChartRef.value);
    statusChart.setOption({
      tooltip: { trigger: 'item' },
      legend: { bottom: 0, textStyle: { color: textSub, fontSize: 12 } },
      color: ['#3370ff', '#10b981', '#f59e0b', '#6366f1', '#ef4444'],
      series: [
        {
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['50%', '43%'],
          itemStyle: { borderRadius: 5, borderColor: bgCard, borderWidth: 2 },
          label: { color: textSub, formatter: '{b}: {c}' },
          data: statusDist.value.map((d) => ({
            name: ORDER_STATUS[d.name]?.text || d.name,
            value: d.value,
          })),
        },
      ],
    });
  }

  if (agingChartRef.value) {
    agingChart?.dispose();
    agingChart = echarts.init(agingChartRef.value);
    const cats = ['未到期', ...(aging.value.bands || []).map((b) => b.label), '已结清'];
    const vals = [
      aging.value.unbilled?.amount || 0,
      ...(aging.value.bands || []).map((b) => b.amount || 0),
      aging.value.settled?.amount || 0,
    ];
    agingChart.setOption({
      tooltip: { trigger: 'axis' },
      grid: { left: 56, right: 20, top: 18, bottom: 28 },
      xAxis: {
        type: 'category',
        data: cats,
        axisLabel: { color: textSub },
        axisLine: { lineStyle: { color: borderCol } },
      },
      yAxis: {
        type: 'value',
        axisLabel: { color: textSub },
        splitLine: { lineStyle: { color: borderCol } },
      },
      series: [
        {
          type: 'bar',
          barWidth: 26,
          data: vals,
          itemStyle: { color: '#3370ff', borderRadius: [4, 4, 0, 0] },
        },
      ],
    });
  }
}

async function refreshAll() {
  refreshing.value = true;
  loadError.value = '';
  try {
    const [s, m, ag, st, ro, ol, rl] = await Promise.all([
      dashboardAPI(),
      dashboardMetricsAPI().catch(() => ({})),
      dashboardAgingAPI().catch(() => ({ unbilled: {}, bands: [], settled: {} })),
      orderStatusDistAPI().catch(() => []),
      recentOrdersAPI(8).catch(() => []),
      orderAPI.list({ page: 1, pageSize: 50 }).catch(() => ({ list: [] })),
      releaseAPI.list().catch(() => []),
    ]);
    stats.value = s || {};
    metric.value = m || {};
    aging.value = ag || { unbilled: {}, bands: [], settled: {} };
    statusDist.value = Array.isArray(st) ? st : [];
    recent.value = Array.isArray(ro) ? ro : [];
    activeOrders.value = ol?.list || [];
    pendingReleases.value = (Array.isArray(rl) ? rl : []).filter(
      (r) => r.approvalStatus === 'pending'
    );
    lastSyncTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    await nextTick();
    renderCharts();
  } catch (e) {
    loadError.value = e?.response?.data?.msg || e?.message || '工作台数据加载失败';
  } finally {
    initialLoading.value = false;
    refreshing.value = false;
  }
}

function handleResize() {
  statusChart?.resize();
  agingChart?.resize();
}

watch(isDark, () => {
  nextTick(renderCharts);
});

onMounted(() => {
  refreshAll();
  window.addEventListener('resize', handleResize);
});

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize);
  statusChart?.dispose();
  agingChart?.dispose();
});
</script>

<style scoped>
.dashboard-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
}
.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}
.head-actions {
  display: flex;
  gap: 8px;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.kpi-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 18px;
  transition:
    border-color 0.15s ease,
    transform 0.15s ease;
}
.kpi-card.clickable {
  cursor: pointer;
}
.kpi-card.clickable:hover {
  border-color: var(--brand-primary);
  transform: translateY(-1px);
}
.kpi-label {
  font-size: 12.5px;
  color: var(--text-secondary);
}
.kpi-val {
  margin-top: 8px;
  font-size: 24px;
  font-weight: 700;
  color: var(--text-primary);
}
.kpi-sub-val {
  font-size: 14px;
  font-weight: 500;
  color: var(--text-muted);
}
.kpi-foot {
  margin-top: 8px;
  font-size: 12px;
  color: var(--text-muted);
}
.work-grid {
  display: grid;
  grid-template-columns: 1.35fr 1fr;
  gap: 14px;
}
.chart-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.panel-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 18px;
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.panel-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.panel-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.alert-list,
.release-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.alert-row,
.release-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  cursor: pointer;
}
.alert-row:hover,
.release-row:hover {
  border-color: var(--brand-primary);
}
.alert-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.alert-customer {
  font-size: 13px;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.alert-route,
.release-meta {
  font-size: 12px;
  color: var(--text-muted);
}
.alert-right,
.release-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.time-text {
  font-size: 12px;
  color: var(--text-secondary);
}
.empty-mini {
  padding: 28px 12px;
  text-align: center;
  font-size: 13px;
  color: var(--text-muted);
}
.chart-box {
  height: 250px;
  width: 100%;
}
.link-no {
  color: var(--brand-primary);
  font-weight: 600;
  cursor: pointer;
}
.mono {
  font-family: var(--font-mono);
}
.text-brand {
  color: var(--brand-primary);
}
.text-success {
  color: var(--success);
}
.text-warning {
  color: var(--warning);
}
@media (max-width: 1100px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .work-grid,
  .chart-grid {
    grid-template-columns: 1fr;
  }
}
</style>
