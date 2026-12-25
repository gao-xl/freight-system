<template>
  <div class="wb-card">
    <div class="wb-card-head">
      <div>
        <h3 class="wb-card-title">应收账龄 5 桶态势（本币折算）</h3>
        <span class="wb-card-sub">按到期日自动分桶 · 逾期 &gt;60 天触发放单风控预警</span>
      </div>
      <el-button
        size="small"
        link
        type="primary"
        @click="router.push('/finance/aging')"
      >
        完整账龄 →
      </el-button>
    </div>
    <div class="bucket-grid">
      <div
        v-for="b in bucketCards"
        :key="b.key"
        class="bucket-cell"
        :class="b.cls"
      >
        <span class="b-label">{{ b.label }}</span>
        <span class="b-val tabular-nums">
          <ProfitValue :value="fmtMoney(b.val)" />
        </span>
      </div>
    </div>
    <el-table
      v-if="overdueCustomers.length"
      :data="overdueCustomers"
      size="small"
      stripe
    >
      <el-table-column
        prop="name"
        label="超期客户"
        min-width="180"
      />
      <el-table-column
        prop="paymentTerms"
        label="账期"
        width="100"
      />
      <el-table-column
        label="逾期金额"
        width="140"
        align="right"
      >
        <template #default="{ row }">
          <ProfitValue :value="fmtMoney(row.overdueAmount)" />
        </template>
      </el-table-column>
      <el-table-column
        label="最长逾期"
        width="100"
        align="center"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="row.maxDays > 60 ? 'danger' : 'warning'"
            >{{ row.maxDays }} 天</el-tag
          >
        </template>
      </el-table-column>
    </el-table>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import ProfitValue from '@/components/common/ProfitValue.vue';

const props = defineProps({
  aging: { type: Object, default: () => ({ buckets: {}, overdueCustomers: [] }) },
});

const router = useRouter();
const bucketCards = computed(() => {
  const b = props.aging?.buckets || {};
  return [
    { key: 'current', label: '未到期', val: b.current ?? 0, cls: 'ok' },
    { key: 'd1_30', label: '逾期 1-30天', val: b.d1_30 ?? 0, cls: 'info' },
    { key: 'd31_60', label: '逾期 31-60天', val: b.d31_60 ?? 0, cls: 'warn' },
    { key: 'd61_90', label: '逾期 61-90天', val: b.d61_90 ?? 0, cls: 'err' },
    { key: 'd90p', label: '逾期 90天+', val: b.d90p ?? 0, cls: 'err' },
  ];
});
const overdueCustomers = computed(() => props.aging?.overdueCustomers || []);
const fmtMoney = (v) =>
  `¥${Number(v || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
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
.bucket-grid {
  padding: 12px 16px;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.bucket-cell {
  padding: 9px 11px;
  border-radius: 7px;
  border: 1px solid var(--border-subtle);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bucket-cell.ok {
  background: var(--success-soft);
}
.bucket-cell.info {
  background: var(--accent-soft);
}
.bucket-cell.warn {
  background: var(--warning-soft);
}
.bucket-cell.err {
  background: var(--danger-soft);
}
.b-label {
  font-size: 11px;
  color: var(--text-secondary);
}
.b-val {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
}
</style>
