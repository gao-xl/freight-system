<template>
  <div
    v-loading="loading"
    class="m-page"
  >
    <div class="m-title-row">
      <h3>经营快报</h3>
      <el-button
        size="small"
        @click="load"
        >刷新</el-button
      >
    </div>

    <div
      v-if="metrics"
      class="kpi-grid-m"
    >
      <div class="kpi-m">
        <span>应收总额</span>
        <b>{{ money(metrics.receivable) }}</b>
      </div>
      <div class="kpi-m">
        <span>应付总额</span>
        <b>{{ money(metrics.payable) }}</b>
      </div>
      <div class="kpi-m accent">
        <span>经营毛利</span>
        <b>{{ money(metrics.profit) }}</b>
        <small>毛利率 {{ metrics.marginRate }}%</small>
      </div>
      <div class="kpi-m warn">
        <span>未收余额</span>
        <b>{{ money(metrics.receivableBalance) }}</b>
        <small>回款率 {{ metrics.collectionRate }}%</small>
      </div>
    </div>

    <div
      v-if="aging"
      class="m-card"
    >
      <div class="m-card-title">应收账龄分布</div>
      <div class="aging-row">
        <span>未到期</span>
        <b>{{ money(aging.unbilled?.amount || 0) }}</b>
      </div>
      <div
        v-for="b in aging.bands || []"
        :key="b.key"
        class="aging-row"
      >
        <span>{{ b.label }}</span>
        <b>{{ money(b.amount) }} ({{ b.count }} 笔)</b>
      </div>
    </div>

    <div class="m-card">
      <div class="m-card-title">对账单快捷出口</div>
      <el-button
        type="primary"
        plain
        style="width: 100%"
        @click="$router.push('/finance/statement')"
      >
        打开 PDF 对账单导出页面
      </el-button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import request from '@/api/request';
import { money } from '@/utils/dicts';

const loading = ref(false);
const metrics = ref(null);
const aging = ref(null);

async function load() {
  loading.value = true;
  try {
    const [m, a] = await Promise.all([
      request.get('/dashboard/metrics'),
      request.get('/dashboard/aging'),
    ]);
    metrics.value = m;
    aging.value = a;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.m-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}
.m-title-row h3 {
  margin: 0;
  font-size: 16px;
}
.kpi-grid-m {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 12px;
}
.kpi-m {
  background: var(--bg-surface);
  border-radius: 10px;
  padding: 12px;
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.kpi-m span {
  font-size: 12px;
  color: var(--text-muted);
}
.kpi-m b {
  font-size: 18px;
  color: var(--text-primary);
}
.kpi-m small {
  font-size: 11px;
  color: var(--text-muted);
}
.kpi-m.accent b {
  color: var(--success);
}
.kpi-m.warn b {
  color: var(--danger);
}
.m-card {
  background: var(--bg-surface);
  border-radius: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
  margin-bottom: 12px;
}
.m-card-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 8px;
  color: var(--text-primary);
}
.aging-row {
  display: flex;
  justify-content: space-between;
  font-size: 13px;
  padding: 6px 0;
  border-bottom: 1px dashed var(--border-subtle);
}
.aging-row:last-child {
  border-bottom: none;
}
</style>
