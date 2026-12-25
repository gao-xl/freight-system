<template>
  <div
    v-if="extraWidgets.length"
    class="extra-grid"
  >
    <div
      v-for="w in extraWidgets"
      :key="w.id"
      class="extra-card"
    >
      <div class="extra-head">
        <strong>{{ w.title }}</strong>
        <el-tag
          size="small"
          type="info"
          >管理员装配</el-tag
        >
      </div>
      <div class="extra-desc">{{ w.summary }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { useUiConfigStore } from '@/stores/uiConfig';

const props = defineProps({
  nativeIds: { type: Array, default: () => [] },
});

const uiConfig = useUiConfigStore();
const extraWidgets = computed(() => {
  const active = uiConfig.currentRoleConfig?.widgets || [];
  return active
    .filter((id) => !props.nativeIds.includes(id))
    .map((id) => uiConfig.widgetCatalog.find((w) => w.id === id))
    .filter((w) => w && uiConfig.isModuleEnabled(w.module));
});
</script>

<style scoped>
.extra-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 12px;
  margin-top: 14px;
}
.extra-card {
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--bg-surface);
  border: 1px dashed var(--border-strong);
}
.extra-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  margin-bottom: 4px;
}
.extra-desc {
  font-size: 12px;
  color: var(--text-muted);
}
</style>
