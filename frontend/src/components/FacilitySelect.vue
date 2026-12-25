<template>
  <el-select
    :model-value="modelValue"
    :placeholder="placeholder"
    :loading="loading"
    :allow-create="allowCreate"
    default-first-option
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
      v-for="item in items"
      :key="item.id || item.code"
      :label="optionLabel(item)"
      :value="optionValue(item)"
    >
      <div class="facility-option">
        <span class="facility-main">{{ optionLabel(item) }}</span>
        <span
          v-if="item.platform"
          class="facility-tag"
          >{{ item.platform }}</span
        >
      </div>
    </el-option>
    <template #empty>
      <span class="empty-tip">{{ emptyTip }}</span>
    </template>
  </el-select>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { portFacilityAPI } from '@/api/portFacility';

const props = defineProps({
  modelValue: { type: String, default: '' },
  facilityType: {
    type: String,
    default: 'depot',
    validator: (v) => ['terminal', 'depot', 'customs_district'].includes(v),
  },
  portCode: { type: String, default: '' },
  valueMode: {
    type: String,
    default: 'shortName',
    validator: (v) => ['code', 'shortName', 'codeName', 'name'].includes(v),
  },
  placeholder: { type: String, default: '请选择或输入' },
  allowCreate: { type: Boolean, default: true },
});

const emit = defineEmits(['update:modelValue']);
const loading = ref(false);
const items = ref([]);

const EMPTY_TIPS = {
  terminal: '暂无启用码头，可到「公司设置 > 码头/场站/关区」配置或一键导入青岛港数据包',
  depot: '暂无启用场站/堆场，可到「公司设置 > 码头/场站/关区」配置或一键导入青岛港数据包',
  customs_district: '暂无启用关区代码，可到「公司设置 > 码头/场站/关区」配置或一键导入青岛港数据包',
};

const emptyTip = computed(() => EMPTY_TIPS[props.facilityType] || EMPTY_TIPS.depot);

function optionValue(item) {
  if (props.valueMode === 'code') return item.code;
  if (props.valueMode === 'name') return item.name;
  if (props.valueMode === 'codeName') return `${item.code} ${item.shortName || item.name}`.trim();
  return item.shortName || item.name;
}

function optionLabel(item) {
  if (props.facilityType === 'customs_district') {
    return item.shortName ? `${item.code} - ${item.shortName}` : `${item.code} - ${item.name}`;
  }
  const title = item.shortName || item.name;
  return item.code && !title.includes(item.code) ? `${title}（${item.code}）` : title;
}

const legacyValue = computed(() =>
  props.modelValue && !items.value.some((it) => optionValue(it) === props.modelValue)
    ? props.modelValue
    : ''
);

async function load() {
  loading.value = true;
  try {
    const params = {
      page: 1,
      pageSize: 500,
      facilityType: props.facilityType,
      enabled: true,
    };
    if (props.portCode) params.portCode = props.portCode;
    const data = await portFacilityAPI.list(params);
    items.value = data.list || [];
  } finally {
    loading.value = false;
  }
}

watch(() => [props.facilityType, props.portCode], load);
onMounted(load);
</script>

<style scoped>
.facility-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.facility-main {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.facility-tag {
  flex-shrink: 0;
  font-size: 11px;
  padding: 0 6px;
  line-height: 18px;
  border-radius: 999px;
  background: var(--bg-subtle, #f1f5f9);
  color: var(--text-muted, #64748b);
}
.empty-tip {
  display: block;
  padding: 8px 12px;
  color: var(--text-muted);
  font-size: 12px;
}
</style>
