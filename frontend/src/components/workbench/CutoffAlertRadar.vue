<template>
  <div class="wb-card">
    <div class="wb-card-head">
      <div>
        <h3 class="wb-card-title">48h 四截 &amp; 免箱期红黄灯舱单</h3>
        <span class="wb-card-sub">截 SI / VGM / 报关 / 截港与免箱期自动扫描</span>
      </div>
      <el-tag
        size="small"
        :type="alerts.length ? 'danger' : 'success'"
      >
        {{ alerts.length }} 项关注
      </el-tag>
    </div>
    <el-table
      v-if="alerts.length"
      :data="alerts"
      size="small"
      stripe
      @row-click="goOrder"
    >
      <el-table-column
        prop="orderNo"
        label="订单号"
        width="155"
      />
      <el-table-column
        prop="customerName"
        label="客户"
        min-width="140"
      />
      <el-table-column
        prop="label"
        label="卡点类型"
        width="110"
      />
      <el-table-column
        label="倒计时"
        width="130"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="
              row.severity === 'overdue' ? 'danger' : row.severity === 'urgent' ? 'warning' : 'info'
            "
          >
            {{ row.hoursLeft <= 0 ? `逾期 ${Math.abs(row.hoursLeft)}h` : `剩 ${row.hoursLeft}h` }}
          </el-tag>
        </template>
      </el-table-column>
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
            @click.stop="goOrder(row)"
            >工作台</el-button
          >
        </template>
      </el-table-column>
    </el-table>
    <div
      v-else
      class="empty-tip"
    >
      未来 48 小时内暂无临近四截或免箱到期预警
    </div>
  </div>
</template>

<script setup>
import { useRouter } from 'vue-router';

defineProps({
  alerts: { type: Array, default: () => [] },
});

const router = useRouter();
function goOrder(row) {
  if (row?.orderId) router.push(`/orders/${row.orderId}`);
}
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
.empty-tip {
  padding: 24px;
  text-align: center;
  color: var(--text-muted);
  font-size: 12.5px;
}
</style>
