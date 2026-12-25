<template>
  <div class="wb-page">
    <div class="wb-head">
      <div>
        <h1 class="wb-title">经理经营与特批工作台</h1>
        <p class="wb-sub">统筹全司 FCL 箱量、航线毛利率、团队工作负载与高风险特批决策</p>
      </div>
      <div class="wb-actions">
        <el-button @click="load">刷新</el-button>
        <el-button
          v-if="auth.hasPermission('system:*')"
          @click="router.push('/system/modules')"
        >
          模块装配中心
        </el-button>
      </div>
    </div>

    <AsyncStateWrapper
      :loading="loading"
      :error="error"
      @retry="load"
    >
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="k-l">进行中 / 总票数</div>
          <div class="k-v tabular-nums">
            {{ data.kpis?.orderInProgress ?? 0 }} / {{ data.kpis?.orderTotal ?? 0 }}
          </div>
          <div class="k-f">全司整箱业务规模</div>
        </div>
        <div class="kpi-card">
          <div class="k-l">累计折算毛利</div>
          <div class="k-v tabular-nums text-success">
            <ProfitValue :value="fmtMoney(data.kpis?.profit)" />
          </div>
          <div class="k-f">毛利率 <ProfitValue :value="`${data.kpis?.marginRate ?? 0}%`" /></div>
        </div>
        <div class="kpi-card">
          <div class="k-l">应收回款率</div>
          <div class="k-v tabular-nums">
            <ProfitValue :value="`${data.kpis?.collectionRate ?? 0}%`" />
          </div>
          <div class="k-f">
            未收敞口 <ProfitValue :value="fmtMoney(data.kpis?.receivableBalance)" />
          </div>
        </div>
        <div class="kpi-card">
          <div class="k-l">待经理特批</div>
          <div class="k-v tabular-nums text-danger">{{ data.kpis?.pendingApprovalCount ?? 0 }}</div>
          <div class="k-f">含电放审批待办</div>
        </div>
      </div>

      <div
        v-if="uiConfig.isWidgetVisible('mgr_special_approvals')"
        class="wb-card mb-4"
      >
        <div class="wb-card-head">
          <h3 class="wb-card-title">经理特批决策工作台</h3>
          <el-tag
            size="small"
            :type="(data.pendingReleases || []).length ? 'danger' : 'success'"
          >
            {{ (data.pendingReleases || []).length }} 项待批
          </el-tag>
        </div>
        <el-table
          v-if="(data.pendingReleases || []).length"
          :data="data.pendingReleases"
          size="small"
          stripe
        >
          <el-table-column
            prop="orderNo"
            label="订单号"
            width="150"
          />
          <el-table-column
            prop="releaseType"
            label="放单方式"
            width="100"
          />
          <el-table-column
            prop="operatorName"
            label="申请人"
            width="100"
          />
          <el-table-column
            label="未收敞口"
            width="130"
            align="right"
          >
            <template #default="{ row }"
              ><ProfitValue :value="row.receivableBalance ?? '-'"
            /></template>
          </el-table-column>
          <el-table-column
            prop="applyRemark"
            label="申请说明"
            min-width="180"
          />
          <el-table-column
            label="操作"
            width="100"
            align="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                size="small"
                @click="router.push(`/orders/${row.orderId}`)"
                >前往审批</el-button
              >
            </template>
          </el-table-column>
        </el-table>
        <div
          v-else
          class="empty-tip"
        >
          当前无待经理特批的放单或异常申请
        </div>
      </div>

      <div class="two-col">
        <div
          v-if="uiConfig.isWidgetVisible('mgr_route_profit')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">主力航线票数与毛利贡献</h3>
          </div>
          <el-table
            :data="data.routeProfits || []"
            size="small"
            stripe
          >
            <el-table-column
              prop="route"
              label="航线"
              min-width="160"
            />
            <el-table-column
              prop="orderCount"
              label="票数"
              width="80"
              align="right"
            />
            <el-table-column
              label="毛利"
              width="130"
              align="right"
            >
              <template #default="{ row }"><ProfitValue :value="fmtMoney(row.profit)" /></template>
            </el-table-column>
            <el-table-column
              label="毛利率"
              width="100"
              align="right"
            >
              <template #default="{ row }"
                ><ProfitValue :value="row.marginRate != null ? `${row.marginRate}%` : '-'"
              /></template>
            </el-table-column>
          </el-table>
        </div>

        <div
          v-if="uiConfig.isWidgetVisible('mgr_team_workload')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">团队工作负载</h3>
          </div>
          <el-table
            :data="data.teamWorkload || []"
            size="small"
            stripe
          >
            <el-table-column
              prop="name"
              label="成员"
              min-width="120"
            />
            <el-table-column
              prop="role"
              label="岗位"
              width="100"
            />
            <el-table-column
              prop="activeOrders"
              label="在手票数"
              width="100"
              align="right"
            />
          </el-table>
        </div>
      </div>

      <DynamicExtraWidgets :native-ids="NATIVE_IDS" />
    </AsyncStateWrapper>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { workbenchAPI } from '@/api/uiConfig';
import { useUiConfigStore } from '@/stores/uiConfig';
import { useAuthStore } from '@/stores/auth';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import ProfitValue from '@/components/common/ProfitValue.vue';
import DynamicExtraWidgets from '@/components/workbench/DynamicExtraWidgets.vue';

const NATIVE_IDS = [
  'mgr_special_approvals',
  'mgr_route_profit',
  'mgr_team_workload',
  'mgr_risk_radar',
];
const router = useRouter();
const uiConfig = useUiConfigStore();
const auth = useAuthStore();
const loading = ref(false);
const error = ref('');
const data = ref({});

const fmtMoney = (v) =>
  v == null
    ? '-'
    : `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function load() {
  loading.value = true;
  error.value = '';
  try {
    await uiConfig.ensureLoaded();
    data.value = (await workbenchAPI.get('manager')) || {};
  } catch (e) {
    error.value = e.message || '加载经理工作台失败';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.wb-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.wb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.wb-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.wb-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-muted);
}
.wb-actions {
  display: flex;
  gap: 8px;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 12px;
  margin-bottom: 14px;
}
.kpi-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 14px 16px;
  min-width: 0;
}
.k-l {
  font-size: 12px;
  color: var(--text-muted);
}
.k-v {
  font-size: clamp(17px, 1.8vw, 22px);
  font-weight: 700;
  font-family: var(--font-mono);
  margin: 4px 0;
  overflow-wrap: anywhere;
}
.k-f {
  font-size: 11.5px;
  color: var(--text-secondary);
}
.text-success {
  color: var(--success);
}
.text-danger {
  color: var(--danger);
}
.mb-4 {
  margin-bottom: 14px;
}
.two-col {
  display: grid;
  grid-template-columns: 7fr 5fr;
  gap: 14px;
}
@media (max-width: 1100px) {
  .two-col {
    grid-template-columns: 1fr;
  }
}
.wb-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  overflow: hidden;
}
.wb-card-head {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.wb-card-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}
.empty-tip {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12.5px;
}
</style>
