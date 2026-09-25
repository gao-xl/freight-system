<template>
  <el-select
    :model-value="modelValue"
    :placeholder="placeholder"
    :loading="loading"
    filterable
    clearable
    style="width: 100%"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-option
      v-if="legacyValue"
      :label="legacyValue"
      :value="legacyValue"
    />
    <el-option
      v-for="port in ports"
      :key="port.id"
      :label="portLabel(port)"
      :value="port.name"
    />
    <template #empty>
      <span class="empty-tip">暂无启用港口，请先到「公司设置 > 港口管理」配置</span>
    </template>
  </el-select>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { portMasterAPI } from '@/api/portMaster';

const props = defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '请选择港口' },
});
const emit = defineEmits(['update:modelValue']);
const loading = ref(false);
const ports = ref([]);

// 老单据的历史文本不强制迁移，编辑时仍可回显与保存。
const legacyValue = computed(() =>
  props.modelValue && !ports.value.some((port) => port.name === props.modelValue)
    ? props.modelValue
    : ''
);

const portLabel = (port) => (port.code ? `${port.name}（${port.code}）` : port.name);

onMounted(async () => {
  loading.value = true;
  try {
    const data = await portMasterAPI.list({ page: 1, pageSize: 500, enabled: true });
    ports.value = data.list || [];
  } finally {
    loading.value = false;
  }
});
</script>

<style scoped>
.empty-tip {
  display: block;
  padding: 8px 12px;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
