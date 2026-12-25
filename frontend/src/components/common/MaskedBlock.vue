<template>
  <div
    v-if="uiConfig.isProfitMasked"
    class="masked-block"
  >
    <div>
      <strong>{{ title }}</strong>
      <span class="desc">{{ description }}</span>
    </div>
    <el-button
      v-if="auth.hasPermission('system:*')"
      size="small"
      @click="router.push('/system/modules')"
    >
      管理员调整策略
    </el-button>
  </div>
  <slot v-else />
</template>

<script setup>
import { useRouter } from 'vue-router';
import { useUiConfigStore } from '@/stores/uiConfig';
import { useAuthStore } from '@/stores/auth';

defineProps({
  title: { type: String, default: '应收卖价与毛利已按当前岗位脱敏：' },
  description: {
    type: String,
    default: '当前岗位仅可查看与维护应付操作成本 (AP)，不可查看对客售价。',
  },
});

const router = useRouter();
const uiConfig = useUiConfigStore();
const auth = useAuthStore();
</script>

<style scoped>
.masked-block {
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px dashed var(--border-strong);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 12.5px;
  margin-bottom: 12px;
}
.desc {
  color: var(--text-sub);
  margin-left: 6px;
}
</style>
