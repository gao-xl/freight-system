<template>
  <div class="wb-page">
    <div class="wb-head">
      <div>
        <h1 class="wb-title">财务结算工作台</h1>
        <p class="wb-sub">统一处理多币种应收账龄、银行水单核销、放单财务锁核验与会计期锁账</p>
      </div>
      <div class="wb-actions">
        <el-button @click="load">刷新</el-button>
        <el-button
          type="primary"
          @click="router.push('/finance')"
          >进入财务总账</el-button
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
          <div class="k-l">应收未收敞口</div>
          <div class="k-v tabular-nums">
            <ProfitValue :value="fmtMoney(data.kpis?.receivableBalance)" />
          </div>
          <div class="k-f">
            回款率 <ProfitValue :value="`${data.kpis?.collectionRate ?? 0}%`" />
          </div>
        </div>
        <div class="kpi-card">
          <div class="k-l">应付未付余额</div>
          <div class="k-v tabular-nums">{{ fmtMoney(data.kpis?.payableBalance) }}</div>
          <div class="k-f">应付总额 {{ fmtMoney(data.kpis?.payable) }}</div>
        </div>
        <div class="kpi-card">
          <div class="k-l">账面净毛利</div>
          <div class="k-v tabular-nums text-success">
            <ProfitValue :value="fmtMoney(data.kpis?.profit)" />
          </div>
          <div class="k-f">毛利率 <ProfitValue :value="`${data.kpis?.marginRate ?? 0}%`" /></div>
        </div>
        <div class="kpi-card">
          <div class="k-l">待认领 AI 水单</div>
          <div class="k-v tabular-nums">{{ data.pendingReceipts ?? 0 }}</div>
          <div class="k-f">核销自动联动放单锁</div>
        </div>
        <div
          v-if="uiConfig.isModuleEnabled('advanced_finance')"
          class="kpi-card"
        >
          <div class="k-l">最近会计期</div>
          <div class="k-v tabular-nums">{{ latestPeriod?.periodCode || '-' }}</div>
          <div class="k-f">
            {{ latestPeriod?.status === 'locked' ? '已关账锁定' : '开放记账中' }}
          </div>
        </div>
      </div>

      <AgingBucketPanel
        v-if="uiConfig.isWidgetVisible('fin_aging_buckets')"
        :aging="data.aging || {}"
        class="mb-4"
      />

      <div class="two-col">
        <div
          v-if="uiConfig.isWidgetVisible('fin_release_audit')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">放单财务锁核验队列</h3>
            <el-tag
              size="small"
              type="warning"
              >{{ (data.pendingReleases || []).length }} 票待审</el-tag
            >
          </div>
          <el-table
            v-if="(data.pendingReleases || []).length"
            :data="data.pendingReleases"
            size="small"
            stripe
          >
            <el-table-column
              label="订单号"
              width="145"
            >
              <template #default="{ row }">{{ row.order?.orderNo || `#${row.orderId}` }}</template>
            </el-table-column>
            <el-table-column
              prop="releaseType"
              label="方式"
              width="90"
            />
            <el-table-column
              label="未收敞口"
              width="120"
              align="right"
            >
              <template #default="{ row }">
                <ProfitValue :value="row.receivableBalance != null ? row.receivableBalance : '-'" />
              </template>
            </el-table-column>
            <el-table-column
              label="处理"
              width="90"
              align="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="router.push(`/orders/${row.orderId}`)"
                  >核验</el-button
                >
              </template>
            </el-table-column>
          </el-table>
          <div
            v-else
            class="empty-tip"
          >
            当前无待核验的放单财务锁
          </div>
        </div>

        <div
          v-if="uiConfig.isWidgetVisible('fin_period_lock')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">会计期锁账与对账状态</h3>
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/finance/statement')"
              >对账单 →</el-button
            >
          </div>
          <el-table
            v-if="(data.periods || []).length"
            :data="data.periods"
            size="small"
            stripe
          >
            <el-table-column
              prop="periodCode"
              label="账期"
              width="120"
            />
            <el-table-column
              label="状态"
              width="110"
            >
              <template #default="{ row }">
                <el-tag
                  size="small"
                  :type="
                    row.status === 'locked'
                      ? 'danger'
                      : row.status === 'closed'
                        ? 'warning'
                        : 'success'
                  "
                >
                  {{
                    row.status === 'locked'
                      ? '已锁账'
                      : row.status === 'closed'
                        ? '已结账'
                        : '开放中'
                  }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column
              prop="endDate"
              label="截止日"
            />
          </el-table>
          <div
            v-else
            class="empty-tip"
          >
            暂无会计期记录
          </div>
        </div>
      </div>

      <DynamicExtraWidgets :native-ids="NATIVE_IDS" />
    </AsyncStateWrapper>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { workbenchAPI } from '@/api/uiConfig';
import { useUiConfigStore } from '@/stores/uiConfig';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import ProfitValue from '@/components/common/ProfitValue.vue';
import AgingBucketPanel from '@/components/workbench/AgingBucketPanel.vue';
import DynamicExtraWidgets from '@/components/workbench/DynamicExtraWidgets.vue';

const NATIVE_IDS = [
  'fin_aging_buckets',
  'fin_ai_bank_slips',
  'fin_release_audit',
  'fin_period_lock',
];
const router = useRouter();
const uiConfig = useUiConfigStore();
const loading = ref(false);
const error = ref('');
const data = ref({});

const latestPeriod = computed(() => (data.value?.periods || [])[0] || null);
const fmtMoney = (v) =>
  v == null
    ? '-'
    : `¥${Number(v).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function load() {
  loading.value = true;
  error.value = '';
  try {
    await uiConfig.ensureLoaded();
    data.value = (await workbenchAPI.get('finance')) || {};
  } catch (e) {
    error.value = e.message || '加载财务工作台失败';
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
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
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
  font-size: 19px;
  font-weight: 700;
  font-family: var(--font-mono);
  margin: 4px 0;
}
.k-f {
  font-size: 11.5px;
  color: var(--text-secondary);
}
.text-success {
  color: var(--success);
}
.mb-4 {
  margin-bottom: 14px;
}
.two-col {
  display: grid;
  grid-template-columns: 1fr 1fr;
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
