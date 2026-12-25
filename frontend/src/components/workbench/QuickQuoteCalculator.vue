<template>
  <div class="wb-card">
    <div class="wb-card-head">
      <div>
        <h3 class="wb-card-title">FCL 快捷查价与报价试算器</h3>
        <span class="wb-card-sub">实时测算整箱底价与对客报价毛利</span>
      </div>
      <el-button
        size="small"
        type="primary"
        @click="router.push('/quotations/edit')"
      >
        转正式报价单
      </el-button>
    </div>
    <div class="calc-grid">
      <el-input
        v-model="form.pol"
        placeholder="起运港 POL（如 CNSHA）"
        size="small"
      />
      <el-input
        v-model="form.pod"
        placeholder="目的港 POD（如 USLAX）"
        size="small"
      />
      <el-input-number
        v-model="form.costUsd"
        :min="0"
        :step="50"
        size="small"
        controls-position="right"
      >
        <template #prefix>底价$</template>
      </el-input-number>
      <el-input-number
        v-model="form.sellUsd"
        :min="0"
        :step="50"
        size="small"
        controls-position="right"
      >
        <template #prefix>卖价$</template>
      </el-input-number>
      <el-input-number
        v-model="form.qty"
        :min="1"
        :max="50"
        size="small"
        controls-position="right"
      />
      <div
        class="profit-box"
        :class="{ 'is-loss': estimatedProfit < 0 }"
      >
        <div class="p-label">预估毛利 (USD)</div>
        <div class="p-val tabular-nums">
          <ProfitValue :value="`${estimatedProfit >= 0 ? '+' : ''}${estimatedProfit.toFixed(2)}`" />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive, computed } from 'vue';
import { useRouter } from 'vue-router';
import ProfitValue from '@/components/common/ProfitValue.vue';

const router = useRouter();
const form = reactive({
  pol: 'CNSHA',
  pod: 'USLAX',
  costUsd: 3280,
  sellUsd: 3680,
  qty: 2,
});

const estimatedProfit = computed(
  () => (Number(form.sellUsd || 0) - Number(form.costUsd || 0)) * Number(form.qty || 1)
);
</script>

<style scoped>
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
  gap: 10px;
}
.wb-card-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.wb-card-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.calc-grid {
  padding: 14px 16px;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;
  align-items: center;
}
.profit-box {
  padding: 5px 10px;
  border-radius: 6px;
  background: var(--success-soft);
  border: 1px solid var(--success);
}
.profit-box.is-loss {
  background: var(--danger-soft, rgba(239, 68, 68, 0.1));
  border-color: var(--danger, #ef4444);
}
.profit-box.is-loss .p-label,
.profit-box.is-loss .p-val {
  color: var(--danger, #ef4444);
}
.p-label {
  font-size: 10.5px;
  color: var(--success);
}
.p-val {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  color: var(--success);
}
@media (max-width: 1100px) {
  .calc-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
