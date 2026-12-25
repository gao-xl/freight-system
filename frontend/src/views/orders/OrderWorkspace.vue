<template>
  <div class="workspace-page">
    <AsyncStateWrapper
      :loading="loading"
      :error="loadError"
      :empty="!loading && !loadError && !order"
      empty-title="未找到订单"
      @retry="loadWorkspace"
    >
      <template v-if="order">
        <OrderHeaderCard
          :order="order"
          :profit="profit"
          @refresh="loadWorkspace"
        />
        <OrderCommercialToolsBar
          :order="order"
          @refresh="loadWorkspace"
        />

        <div
          v-if="uiConfig.isModuleEnabled('ai_copilot') && hasAnyOrderAi"
          class="ai-action-strip"
        >
          <span class="ai-strip-label">AI 快捷替身：</span>
          <el-button
            v-if="aiStore.isEnabled('order_booking_extract')"
            size="small"
            plain
            type="primary"
            @click="openOrderAi('order_booking_extract', 'AI 识 S/O 回填订舱')"
          >
            识 S/O 回填订舱
          </el-button>
          <el-button
            v-if="aiStore.isEnabled('bl_customs_extract')"
            size="small"
            plain
            type="primary"
            @click="openOrderAi('bl_customs_extract', 'AI 识补料 / 箱单 / 报关')"
          >
            识 SI 补料/箱单
          </el-button>
          <el-button
            v-if="aiStore.isEnabled('doc_cross_check')"
            size="small"
            plain
            type="warning"
            @click="openOrderAi('doc_cross_check', 'AI 多单证交叉审单')"
          >
            AI 交叉审单防错
          </el-button>
        </div>

        <div class="tabs-surface">
          <el-tabs
            v-model="activeTab"
            @tab-change="onTabChange"
          >
            <el-tab-pane
              v-if="uiConfig.isOrderTabVisible('overview')"
              label="概览与节点"
              name="overview"
            >
              <OrderOverviewTab
                :order="order"
                :flow="flow"
                @refresh="loadWorkspace"
              />
            </el-tab-pane>
            <el-tab-pane
              v-if="uiConfig.isOrderTabVisible('booking')"
              label="订舱 / 配载 / 箱封号"
              name="booking"
            >
              <OrderBookingCargoTab
                :order="order"
                @refresh="loadWorkspace"
              />
            </el-tab-pane>
            <el-tab-pane
              v-if="uiConfig.isOrderTabVisible('bl')"
              label="提单 / 报关 / 单证"
              name="bl"
            >
              <OrderBlCustomsTab
                :order="order"
                @refresh="loadWorkspace"
              />
            </el-tab-pane>
            <el-tab-pane
              v-if="uiConfig.isOrderTabVisible('finance')"
              label="应收应付费用"
              name="finance"
            >
              <OrderFinanceTab
                :order="order"
                @refresh="loadWorkspace"
              />
            </el-tab-pane>
            <el-tab-pane
              v-if="uiConfig.isOrderTabVisible('release')"
              label="放单与交付"
              name="release"
            >
              <OrderReleaseTab
                :order="order"
                @refresh="loadWorkspace"
              />
            </el-tab-pane>
          </el-tabs>
        </div>
      </template>
    </AsyncStateWrapper>

    <AiExtractDrawer
      v-model="aiDrawerVisible"
      :module-code="aiDrawerModule"
      :title="aiDrawerTitle"
      :order-id="order?.id"
      @confirmed="loadWorkspace"
    />
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { orderAPI, orderFlowAPI, orderProfitAPI } from '@/api';
import { useAiConfigStore } from '@/stores/aiConfig';
import { useUiConfigStore } from '@/stores/uiConfig';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import AiExtractDrawer from '@/components/ai/AiExtractDrawer.vue';
import OrderHeaderCard from '@/components/orders/OrderHeaderCard.vue';
import OrderCommercialToolsBar from '@/components/orders/OrderCommercialToolsBar.vue';
import OrderOverviewTab from '@/components/orders/tabs/OrderOverviewTab.vue';
import OrderBookingCargoTab from '@/components/orders/tabs/OrderBookingCargoTab.vue';
import OrderBlCustomsTab from '@/components/orders/tabs/OrderBlCustomsTab.vue';
import OrderFinanceTab from '@/components/orders/tabs/OrderFinanceTab.vue';
import OrderReleaseTab from '@/components/orders/tabs/OrderReleaseTab.vue';

const VALID_TABS = new Set(['overview', 'booking', 'bl', 'finance', 'release']);

const route = useRoute();
const router = useRouter();
const aiStore = useAiConfigStore();
const uiConfig = useUiConfigStore();
const aiDrawerVisible = ref(false);
const aiDrawerModule = ref('order_booking_extract');
const aiDrawerTitle = ref('');
const hasAnyOrderAi = computed(
  () =>
    aiStore.isEnabled('order_booking_extract') ||
    aiStore.isEnabled('bl_customs_extract') ||
    aiStore.isEnabled('doc_cross_check')
);
function openOrderAi(code, title) {
  aiDrawerModule.value = code;
  aiDrawerTitle.value = title;
  aiDrawerVisible.value = true;
}

const loading = ref(true);
const loadError = ref('');
const order = ref(null);
const flow = ref(null);
const profit = ref(null);
const activeTab = ref(VALID_TABS.has(route.query.tab) ? route.query.tab : 'overview');

watch(
  () => uiConfig.currentRoleConfig?.orderTabs,
  () => {
    if (!uiConfig.isOrderTabVisible(activeTab.value)) {
      const first = ['overview', 'booking', 'bl', 'finance', 'release'].find((t) =>
        uiConfig.isOrderTabVisible(t)
      );
      if (first) activeTab.value = first;
    }
  }
);

function onTabChange(tab) {
  router.replace({ path: route.path, query: { ...route.query, tab } });
}

async function loadWorkspace() {
  const id = route.params.id;
  if (!id) return;
  loading.value = !order.value;
  loadError.value = '';
  try {
    const [o, f, p] = await Promise.all([
      orderAPI.get(id),
      orderFlowAPI(id).catch(() => null),
      orderProfitAPI(id).catch(() => null),
    ]);
    order.value = o;
    flow.value = f;
    profit.value = p;
  } catch (e) {
    loadError.value = e?.response?.data?.msg || e?.message || '加载订单工作台失败';
  } finally {
    loading.value = false;
  }
}

watch(
  () => route.params.id,
  () => {
    order.value = null;
    loadWorkspace();
  },
  { immediate: true }
);

watch(
  () => route.query.tab,
  (t) => {
    if (VALID_TABS.has(t)) activeTab.value = t;
  }
);
</script>

<style scoped>
.workspace-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tabs-surface {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 10px 18px 18px;
}
.tabs-surface :deep(.el-tabs__content) {
  padding-top: 8px;
}
</style>
