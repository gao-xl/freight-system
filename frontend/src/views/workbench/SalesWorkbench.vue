<template>
  <div class="wb-page">
    <div class="wb-head">
      <div>
        <h1 class="wb-title">业务销售工作台</h1>
        <p class="wb-sub">FCL 整箱报价试算、转化漏斗推进与重点客户授信水位</p>
      </div>
      <div class="wb-actions">
        <el-button @click="load">刷新</el-button>
        <el-button
          v-if="uiConfig.isModuleEnabled('quotations')"
          type="primary"
          @click="router.push('/quotations/edit')"
        >
          + 新建报价单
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
          <div class="k-l">有效报价单</div>
          <div class="k-v tabular-nums">{{ data.kpis?.activeQuotes ?? 0 }}</div>
          <div class="k-f">转化率 {{ data.kpis?.conversionRate ?? 0 }}%</div>
        </div>
        <div class="kpi-card">
          <div class="k-l">在途执行订单</div>
          <div class="k-v tabular-nums">{{ data.kpis?.inProgressOrders ?? 0 }}</div>
          <div class="k-f">
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/orders')"
              >查看订单 →</el-button
            >
          </div>
        </div>
        <div class="kpi-card">
          <div class="k-l">预估毛利汇总</div>
          <div class="k-v tabular-nums">
            <ProfitValue :value="fmtMoney(data.kpis?.estimatedProfit)" />
          </div>
          <div class="k-f">毛利率 <ProfitValue :value="`${data.kpis?.marginRate ?? 0}%`" /></div>
        </div>
        <div class="kpi-card">
          <div class="k-l">重点关注客户</div>
          <div class="k-v tabular-nums">{{ (data.creditWatch || []).length }}</div>
          <div class="k-f">活跃授信客户</div>
        </div>
      </div>

      <QuickQuoteCalculator
        v-if="uiConfig.isWidgetVisible('sales_quick_quote')"
        class="mb-4"
      />

      <div class="two-col">
        <div
          v-if="uiConfig.isWidgetVisible('sales_funnel')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">待跟进询价与报价转化漏斗</h3>
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/quotations')"
              >全部报价</el-button
            >
          </div>
          <el-table
            :data="data.quotes || []"
            size="small"
            stripe
          >
            <el-table-column
              prop="quoteNo"
              label="报价单号"
              width="145"
            />
            <el-table-column
              label="客户"
              min-width="140"
            >
              <template #default="{ row }">{{ row.customer?.name || '-' }}</template>
            </el-table-column>
            <el-table-column
              label="航线"
              width="150"
            >
              <template #default="{ row }"
                >{{ row.originPort || '-' }} → {{ row.destPort || '-' }}</template
              >
            </el-table-column>
            <el-table-column
              label="总价"
              width="120"
              align="right"
            >
              <template #default="{ row }">
                <ProfitValue
                  :value="
                    row.totalAmount != null ? `${row.currency || 'USD'} ${row.totalAmount}` : '-'
                  "
                />
              </template>
            </el-table-column>
            <el-table-column
              prop="status"
              label="状态"
              width="90"
            />
            <el-table-column
              label="操作"
              width="90"
              align="right"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="router.push(`/quotations/${row.id}`)"
                  >详情</el-button
                >
              </template>
            </el-table-column>
          </el-table>
        </div>

        <div
          v-if="uiConfig.isWidgetVisible('sales_credit_watch')"
          class="wb-card"
        >
          <div class="wb-card-head">
            <h3 class="wb-card-title">客户授信与账期</h3>
            <el-button
              link
              type="primary"
              size="small"
              @click="router.push('/customers')"
              >客户档案</el-button
            >
          </div>
          <el-table
            :data="data.creditWatch || []"
            size="small"
            stripe
          >
            <el-table-column
              prop="name"
              label="客户名称"
              min-width="140"
            />
            <el-table-column
              prop="paymentTerms"
              label="账期"
              width="95"
            />
            <el-table-column
              label="授信上限"
              width="120"
              align="right"
            >
              <template #default="{ row }">{{ fmtMoney(row.creditLimit) }}</template>
            </el-table-column>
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
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import ProfitValue from '@/components/common/ProfitValue.vue';
import QuickQuoteCalculator from '@/components/workbench/QuickQuoteCalculator.vue';
import DynamicExtraWidgets from '@/components/workbench/DynamicExtraWidgets.vue';

const NATIVE_IDS = ['sales_quick_quote', 'sales_funnel', 'sales_credit_watch', 'sales_route_rates'];
const router = useRouter();
const uiConfig = useUiConfigStore();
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
    data.value = (await workbenchAPI.get('sales')) || {};
  } catch (e) {
    error.value = e.message || '加载销售工作台失败';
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
</style>
