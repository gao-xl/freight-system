<template>
  <div
    v-loading="loading"
    class="m-page"
  >
    <div class="m-title-row">
      <h3>48h 截关与免箱期预警</h3>
      <el-button
        size="small"
        @click="load"
        >刷新</el-button
      >
    </div>

    <div class="m-list">
      <div
        v-for="a in alerts"
        :key="a.key"
        class="m-card"
      >
        <div class="m-card-head">
          <span class="font-mono">{{ a.orderNo }}</span>
          <el-tag
            size="small"
            :type="a.hoursLeft <= 0 ? 'danger' : a.hoursLeft <= 12 ? 'warning' : 'info'"
          >
            {{ a.hoursLeft <= 0 ? `已逾期 ${Math.abs(a.hoursLeft)}h` : `剩 ${a.hoursLeft}h` }}
          </el-tag>
        </div>
        <div class="m-card-info">
          <div>
            节点：<b>{{ a.label }}</b>
          </div>
          <div>截止时间：{{ a.dueAt }}</div>
          <div v-if="a.mblNo">主单号：{{ a.mblNo }}</div>
        </div>
      </div>
      <el-empty
        v-if="!loading && !alerts.length"
        description="未来 48 小时内无临近截关/免箱期节点"
        :image-size="64"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import request from '@/api/request';

const loading = ref(false);
const alerts = ref([]);

const FIELDS = [
  ['siCutoff', '截单(SI)'],
  ['vgmCutoff', '截VGM'],
  ['customsCutoff', '截报关'],
  ['portCutoff', '截港(CY)'],
  ['cutoffTime', '截关时间'],
  ['freeTimeExpireAt', '免箱期到期'],
];

async function load() {
  loading.value = true;
  try {
    const data = await request.get('/orders', { params: { page: 1, pageSize: 100 } });
    const orders = data?.list || (Array.isArray(data) ? data : []);
    const now = Date.now();
    const out = [];
    for (const o of orders) {
      if (['completed', 'cancelled'].includes(o.status)) continue;
      for (const [k, label] of FIELDS) {
        if (!o[k]) continue;
        const ms = new Date(o[k]).getTime();
        const hoursLeft = Number(((ms - now) / (3600 * 1000)).toFixed(1));
        if (hoursLeft <= 48 && hoursLeft >= -72) {
          out.push({
            key: `${o.id}-${k}`,
            orderNo: o.orderNo || `#${o.id}`,
            mblNo: o.mblNo || '',
            label,
            dueAt: String(o[k]).replace('T', ' ').slice(0, 16),
            hoursLeft,
          });
        }
      }
    }
    alerts.value = out.sort((a, b) => a.hoursLeft - b.hoursLeft);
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
.m-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.m-card {
  background: var(--bg-surface);
  border-radius: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
}
.m-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
  font-weight: 600;
  color: var(--text-primary);
}
.m-card-info {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.6;
}
</style>
