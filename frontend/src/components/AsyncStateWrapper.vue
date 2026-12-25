<template>
  <div class="async-state-wrapper">
    <div
      v-if="loading"
      class="state-loading"
    >
      <el-skeleton
        :rows="skeletonRows"
        animated
      />
    </div>

    <div
      v-else-if="error"
      class="state-card state-error"
    >
      <el-icon class="state-icon danger"><WarningFilled /></el-icon>
      <div class="state-title">数据加载失败</div>
      <div class="state-desc">{{ errorText }}</div>
      <el-button
        type="primary"
        plain
        @click="$emit('retry')"
        >重新加载</el-button
      >
    </div>

    <div
      v-else-if="empty"
      class="state-card state-empty"
    >
      <el-icon class="state-icon muted"><FolderOpened /></el-icon>
      <div class="state-title">{{ emptyTitle }}</div>
      <div
        v-if="emptyDesc"
        class="state-desc"
      >
        {{ emptyDesc }}
      </div>
      <div
        v-if="$slots['empty-action']"
        class="state-actions"
      >
        <slot name="empty-action" />
      </div>
    </div>

    <slot v-else />
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { FolderOpened, WarningFilled } from '@element-plus/icons-vue';

const props = defineProps({
  loading: { type: Boolean, default: false },
  error: { type: [String, Object, Boolean], default: null },
  empty: { type: Boolean, default: false },
  emptyTitle: { type: String, default: '暂无数据' },
  emptyDesc: { type: String, default: '' },
  skeletonRows: { type: Number, default: 5 },
});

defineEmits(['retry']);

const errorText = computed(() => {
  if (!props.error) return '';
  if (typeof props.error === 'string') return props.error;
  return props.error?.message || '请求超时或服务暂不可用，请稍后重试';
});
</script>

<style scoped>
.async-state-wrapper {
  width: 100%;
}
.state-loading {
  padding: 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
}
.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 48px 24px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  gap: 8px;
}
.state-icon {
  font-size: 32px;
  margin-bottom: 4px;
}
.state-icon.danger {
  color: var(--danger);
}
.state-icon.muted {
  color: var(--text-muted);
}
.state-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}
.state-desc {
  font-size: 13px;
  color: var(--text-secondary);
  max-width: 420px;
  margin-bottom: 8px;
}
.state-actions {
  margin-top: 4px;
}
</style>
