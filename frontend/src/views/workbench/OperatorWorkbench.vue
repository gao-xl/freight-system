<template>
  <div class="wb-page">
    <div class="wb-head">
      <div>
        <h1 class="wb-title">海运操作单证工作台</h1>
        <p class="wb-sub">
          专注配舱 S/O、48h 四截预警、ISO6346 箱封号与单证交付（默认启用毛利与应收卖价脱敏）
        </p>
      </div>
      <div class="wb-actions">
        <el-button @click="load">刷新</el-button>
        <el-button
          type="primary"
          @click="router.push('/orders')"
          >进入订单总表</el-button
        >
      </div>
    </div>

    <AsyncStateWrapper
      :loading="loading"
      :error="error"
      @retry="load"
    >
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="k-l">待配舱 / 待放 S/O</div>
          <div class="k-v tabular-nums">{{ data.kpis?.bookingWait ?? 0 }}</div>
          <div class="k-f">当前待确认订舱</div>
        </div>
        <div
          v-if="uiConfig.isModuleEnabled('alerts_webhook')"
          class="kpi-card"
        >
          <div class="k-l">48h 临近四截预警</div>
          <div class="k-v tabular-nums text-danger">{{ data.kpis?.cutoffAlertCount ?? 0 }}</div>
          <div class="k-f">已超期 {{ data.kpis?.overdueAlertCount ?? 0 }} 项</div>
        </div>
        <div
          v-if="uiConfig.isModuleEnabled('bl_customs')"
          class="kpi-card"
        >
          <div class="k-l">待申报/查验报关</div>
          <div class="k-v tabular-nums">{{ data.kpis?.customsPending ?? 0 }}</div>
          <div class="k-f">需核对 SI / 放行单</div>
        </div>
        <div class="kpi-card">
          <div class="k-l">毛利字段保护</div>
          <div class="k-v"><ProfitValue value="可见" /></div>
          <div class="k-f">在手活跃订单 {{ data.kpis?.activeOrders ?? 0 }} 票</div>
        </div>
      </div>

      <CutoffAlertRadar
        v-if="uiConfig.isWidgetVisible('ops_cutoff_radar')"
        :alerts="data.cutoffAlerts || []"
        class="mb-4"
      />

      <div class="two-col">
        <div
          v-if="uiConfig.isWidgetVisible('ops_stage_pipeline')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">整箱单票分步执行队列</h3>
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/orders')"
              >全部订单</el-button
            >
          </div>
          <el-table
            :data="data.pipeline || []"
            size="small"
            stripe
            @row-click="goOrder"
          >
            <el-table-column
              prop="orderNo"
              label="订单号"
              width="150"
            />
            <el-table-column
              label="航线"
              min-width="140"
            >
              <template #default="{ row }"
                >{{ row.originPort || '-' }} → {{ row.destPort || '-' }}</template
              >
            </el-table-column>
            <el-table-column
              prop="bookingNo"
              label="S/O 号"
              width="130"
            />
            <el-table-column
              prop="status"
              label="状态"
              width="95"
            />
            <el-table-column
              label="工作台"
              width="80"
              align="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click.stop="goOrder(row)"
                  >进入</el-button
                >
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div
          v-if="uiConfig.isWidgetVisible('ops_ai_inbox')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">AI 投递箱待认领任务</h3>
            <el-tag
              size="small"
              type="info"
              >{{ (data.aiInbox || []).length }} 份待复核</el-tag
            >
          </div>
          <el-table
            v-if="(data.aiInbox || []).length"
            :data="data.aiInbox"
            size="small"
            stripe
          >
            <el-table-column
              prop="moduleCode"
              label="识别类型"
              min-width="140"
            />
            <el-table-column
              prop="source"
              label="来源"
              width="90"
            />
            <el-table-column
              label="置信度"
              width="85"
              align="right"
            >
              <template #default="{ row }">{{
                row.confidence != null ? `${Math.round(row.confidence * 100)}%` : '-'
              }}</template>
            </el-table-column>
          </el-table>
          <div
            v-else
            class="empty-tip"
          >
            暂无待认领 AI 识单任务
          </div>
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
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import ProfitValue from '@/components/common/ProfitValue.vue';
import CutoffAlertRadar from '@/components/workbench/CutoffAlertRadar.vue';
import DynamicExtraWidgets from '@/components/workbench/DynamicExtraWidgets.vue';

const NATIVE_IDS = [
  'ops_cutoff_radar',
  'ops_stage_pipeline',
  'ops_ai_inbox',
  'ops_container_watch',
];
const router = useRouter();
const uiConfig = useUiConfigStore();
const loading = ref(false);
const error = ref('');
const data = ref({});

function goOrder(row) {
  if (row?.id) router.push(`/orders/${row.id}`);
}

async function load() {
  loading.value = true;
  error.value = '';
  try {
    await uiConfig.ensureLoaded();
    data.value = (await workbenchAPI.get('operator')) || {};
  } catch (e) {
    error.value = e.message || '加载操作工作台失败';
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
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 14px;
}
.kpi-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 14px 16px;
}
.k-l {
  font-size: 12px;
  color: var(--text-muted);
}
.k-v {
  font-size: 22px;
  font-weight: 700;
  font-family: var(--font-mono);
  margin: 4px 0;
}
.k-f {
  font-size: 11.5px;
  color: var(--text-secondary);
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
