<template>
  <el-select
    v-model="selectedType"
    clearable
    placeholder="请选择箱型"
    style="width: 100%"
    @change="handleTypeChange"
  >
    <el-option
      v-for="type in standardTypes"
      :key="type"
      :label="type"
      :value="type"
    />
    <el-option
      label="自定义"
      :value="CUSTOM_TYPE"
    />
  </el-select>
  <el-input
    v-if="selectedType === CUSTOM_TYPE"
    v-model="customType"
    class="custom-type-input"
    maxlength="20"
    show-word-limit
    placeholder="请输入自定义箱型"
    @update:model-value="handleCustomTypeChange"
  />
</template>

<script setup>
import { ref, watch } from 'vue';

const CUSTOM_TYPE = '__custom__';
const standardTypes = ['20GP', '40GP', '40HQ', 'LCL', 'AIR'];

const props = defineProps({
  modelValue: { type: String, default: '' },
});
const emit = defineEmits(['update:modelValue']);

const selectedType = ref('');
const customType = ref('');

function syncFromModelValue(value) {
  const type = value || '';
  if (standardTypes.includes(type)) {
    selectedType.value = type;
    return;
  }
  selectedType.value = type ? CUSTOM_TYPE : '';
  customType.value = type;
}

function handleTypeChange(type) {
  emit('update:modelValue', type === CUSTOM_TYPE ? customType.value : type || '');
}

function handleCustomTypeChange(type) {
  emit('update:modelValue', type);
}

watch(() => props.modelValue, syncFromModelValue, { immediate: true });
</script>

<style scoped>
.custom-type-input {
  margin-top: 8px;
}
</style>
