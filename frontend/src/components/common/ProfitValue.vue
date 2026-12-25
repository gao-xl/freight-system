<template>
  <span
    v-if="showMask"
    class="masked-chip"
    title="当前岗位已启用毛利与应收卖价脱敏"
  >
    <el-icon><Hide /></el-icon>
    <span>*** 岗位已脱敏</span>
  </span>
  <slot v-else>
    <span>{{ value }}</span>
  </slot>
</template>

<script setup>
import { computed } from 'vue';
import { Hide } from '@element-plus/icons-vue';
import { useUiConfigStore } from '@/stores/uiConfig';

const props = defineProps({
  value: { type: [String, Number], default: '' },
  masked: { type: Boolean, default: false },
});

const uiConfig = useUiConfigStore();
const showMask = computed(() => props.masked || uiConfig.isProfitMasked);
</script>

<style scoped>
.masked-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  border: 1px dashed var(--border-strong);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
}
</style>
