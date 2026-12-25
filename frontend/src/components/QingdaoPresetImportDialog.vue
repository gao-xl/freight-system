<template>
  <el-dialog
    :model-value="modelValue"
    title="一键引入青岛港主数据包"
    width="680px"
    destroy-on-close
    @update:model-value="emit('update:modelValue', $event)"
  >
    <el-alert
      type="info"
      :closable="false"
      show-icon
      class="preset-alert"
    >
      <div>
        勾选需要引入的青岛港主数据模块，系统按编码/名称<strong>幂等补齐</strong>，已有数据不会重复覆盖。
        前湾港区关区代码已统一采用 <code>4218</code>（原 <code>4258</code> 默认停用留作历史对照）。
      </div>
    </el-alert>

    <div
      v-loading="loading"
      class="module-list"
    >
      <el-checkbox-group
        v-model="selected"
        class="module-grid"
      >
        <div
          v-for="mod in MODULE_DEFS"
          :key="mod.key"
          class="module-card"
        >
          <el-checkbox :value="mod.key">
            <span class="mod-title">{{ mod.label }}</span>
          </el-checkbox>
          <div class="mod-desc">{{ mod.desc }}</div>
          <div
            v-if="summary?.modules?.[mod.key]"
            class="mod-stats"
          >
            <span
              >预置 <b>{{ summary.modules[mod.key].presetTotal }}</b></span
            >
            <span
              >已有 <b>{{ summary.modules[mod.key].existingMatched }}</b></span
            >
            <el-tag
              size="small"
              :type="summary.modules[mod.key].remaining > 0 ? 'success' : 'info'"
            >
              {{
                summary.modules[mod.key].remaining > 0
                  ? `待引入 ${summary.modules[mod.key].remaining}`
                  : '已就绪'
              }}
            </el-tag>
          </div>
        </div>
      </el-checkbox-group>
    </div>

    <el-alert
      v-if="result"
      type="success"
      :closable="false"
      show-icon
      class="result-alert"
    >
      <template #title>
        引入完成：新增 <b>{{ result.addedTotal }}</b> 条，跳过已有
        <b>{{ result.skippedTotal }}</b> 条
      </template>
      <div class="result-detail">
        <span
          v-for="mod in MODULE_DEFS.filter((m) => result.results?.[m.key])"
          :key="mod.key"
          class="result-chip"
        >
          {{ mod.shortLabel }}：+{{ result.results[mod.key].added }}（跳过
          {{ result.results[mod.key].skipped }}）
        </span>
      </div>
    </el-alert>

    <template #footer>
      <div class="dlg-footer">
        <el-button
          :loading="exporting"
          @click="downloadWorkbook"
        >
          <el-icon><Download /></el-icon>下载青岛港 Excel 总包
        </el-button>
        <div class="dlg-footer-right">
          <el-button @click="emit('update:modelValue', false)">关闭</el-button>
          <el-button
            type="primary"
            :loading="importing"
            :disabled="!selected.length"
            @click="doImport"
          >
            一键导入所选模块
          </el-button>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { qingdaoPresetAPI } from '@/api/portFacility';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'imported']);

const MODULE_DEFS = [
  {
    key: 'ports',
    label: '主力航线港口库（UN/LOCODE）',
    shortLabel: '港口',
    desc: '青岛/董家口/山东支线及日韩、东南亚、欧美、中东印巴、澳新非南美航线',
  },
  {
    key: 'terminals',
    label: '青岛港集装箱码头',
    shortLabel: '码头',
    desc: 'QQCT / QQCTN 自动化码头 / QQCTU / QQCTUA / 董家口 / 大港',
  },
  {
    key: 'depots',
    label: '常用场站 / 堆场',
    shortLabel: '场站',
    desc: '捷丰、中创、胜狮、港联系列、神州行、克运、中外运、中远、海丰等',
  },
  {
    key: 'customsDistricts',
    label: '青岛口岸海关关区代码',
    shortLabel: '关区',
    desc: '4218 前湾港 / 4227 黄岛 / 4210 保税港区 / 4200 / 4220 / 4258(历史)',
  },
  {
    key: 'carriers',
    label: '常用船公司（供应商档案）',
    shortLabel: '船公司',
    desc: 'COSCO / MAERSK / MSC / CMA / SITC / ONE / EMC 等 20 家（含 SCAC）',
  },
  {
    key: 'feeTemplates',
    label: '青岛港 FCL 本地港杂费模板',
    shortLabel: '港杂费模板',
    desc: '出口 40HQ / 20GP 与进口换单清关本地费参考组合',
  },
];

const loading = ref(false);
const importing = ref(false);
const exporting = ref(false);
const summary = ref(null);
const result = ref(null);
const selected = ref(MODULE_DEFS.map((m) => m.key));

async function loadSummary() {
  loading.value = true;
  try {
    summary.value = await qingdaoPresetAPI.summary();
  } finally {
    loading.value = false;
  }
}

async function doImport() {
  if (!selected.value.length) return;
  importing.value = true;
  try {
    const res = await qingdaoPresetAPI.importPack(selected.value);
    result.value = res;
    ElMessage.success(`已引入 ${res.addedTotal} 条，跳过已有 ${res.skippedTotal} 条`);
    await loadSummary();
    emit('imported', res);
  } finally {
    importing.value = false;
  }
}

async function downloadWorkbook() {
  exporting.value = true;
  try {
    const resp = await qingdaoPresetAPI.exportWorkbook();
    const blob = new Blob([resp.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '青岛港主数据标准包.xlsx';
    a.click();
    URL.revokeObjectURL(url);
  } catch (e) {
    ElMessage.error('Excel 总包下载失败');
  } finally {
    exporting.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      result.value = null;
      loadSummary();
    }
  }
);
</script>

<style scoped>
.preset-alert {
  margin-bottom: 14px;
}
.module-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.module-card {
  border: 1px solid var(--border, #e2e8f0);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--bg-elevated, #ffffff);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.mod-title {
  font-weight: 600;
  color: var(--text-primary);
}
.mod-desc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.45;
  padding-left: 22px;
}
.mod-stats {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
  color: var(--text-secondary);
  padding-left: 22px;
}
.result-alert {
  margin-top: 14px;
}
.result-detail {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12px;
}
.result-chip {
  padding: 2px 8px;
  border-radius: 4px;
  background: rgba(15, 118, 110, 0.08);
  color: #0f766e;
}
.dlg-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
.dlg-footer-right {
  display: flex;
  gap: 8px;
}
@media (max-width: 680px) {
  .module-grid {
    grid-template-columns: 1fr;
  }
}
</style>
