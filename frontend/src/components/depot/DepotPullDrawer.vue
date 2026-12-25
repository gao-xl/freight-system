<template>
  <el-drawer
    :model-value="modelValue"
    title="从场站引入集装箱与动态"
    size="82%"
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div
      v-if="order"
      class="order-ctx"
    >
      当前订单：<b>{{ order.orderNo }}</b>
      <span v-if="order.mblNo"> ｜ MBL：{{ order.mblNo }}</span>
      <span v-if="order.bookingNo"> ｜ S/O：{{ order.bookingNo }}</span>
    </div>
    <DepotSyncPanel
      :order-id="order?.id || null"
      :default-bl-no="order?.mblNo || ''"
      :default-booking-no="order?.bookingNo || ''"
      :default-container-no="order?.containerNo || ''"
      @applied="onApplied"
    />
  </el-drawer>
</template>

<script setup>
import DepotSyncPanel from './DepotSyncPanel.vue';

defineProps({
  modelValue: { type: Boolean, default: false },
  order: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'applied']);

function onApplied(res) {
  emit('applied', res);
}
</script>

<style scoped>
.order-ctx {
  margin-bottom: 12px;
  padding: 8px 12px;
  border-radius: 6px;
  background: #f0fdfa;
  color: #134e4a;
  font-size: 13px;
}
</style>
