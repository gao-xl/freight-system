<template>
  <el-dialog
    :model-value="modelValue"
    title="Excel 批量导入 / 电子税务局模板回填"
    width="760px"
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <el-tabs v-model="activeTab">
      <el-tab-pane
        label="批量导入待开票数据"
        name="import"
      >
        <el-alert
          type="info"
          :closable="false"
          show-icon
          style="margin-bottom: 12px"
          title="上传整理好的 Excel，系统按「单据分组号 + 购买方」聚合并执行税号、19 位编码与免税专票合规校验；勾选自动开票后将调用当前激活通道自动签发（超风控阈值自动保留草稿）。"
        />
        <div class="tool-row">
          <el-button @click="downloadTemplate">下载导入模板 (.xlsx)</el-button>
          <el-checkbox v-model="autoIssue">校验通过后自动提交 API 开票</el-checkbox>
        </div>
        <el-upload
          drag
          :auto-upload="false"
          :limit="1"
          accept=".xlsx,.xls,.csv"
          :on-change="(f) => (importFile = f.raw)"
          :on-remove="() => (importFile = null)"
        >
          <div class="upload-tip">拖拽或点击选择待开票 Excel 文件（.xlsx / .xls / .csv）</div>
        </el-upload>
        <div class="action-row">
          <el-button
            type="primary"
            :loading="importing"
            :disabled="!importFile"
            @click="submitImport"
            >开始导入</el-button
          >
        </div>
        <div
          v-if="importReport"
          class="report-box"
        >
          <el-alert
            :type="importReport.errors?.length ? 'warning' : 'success'"
            :closable="false"
            :title="`批次 ${importReport.batchNo}：创建 ${importReport.createdCount} 张，自动开具 ${importReport.issued?.length || 0} 张，风控拦截/跳过 ${importReport.skippedAutoIssue?.length || 0} 张，错误 ${importReport.errors?.length || 0} 行`"
          />
          <el-table
            v-if="importReport.errors?.length"
            :data="importReport.errors"
            size="small"
            border
            max-height="180"
            style="margin-top: 8px"
          >
            <el-table-column
              prop="row"
              label="Excel 行号"
              width="100"
            />
            <el-table-column
              prop="message"
              label="失败原因"
            />
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane
        label="回导电子税务局开票结果"
        name="result"
      >
        <el-alert
          type="success"
          :closable="false"
          show-icon
          style="margin-bottom: 12px"
          title="请在发票列表勾选单据点击「导出税局模板」生成双 Sheet Excel，上传电子税务局完成批量开票后，将开具结果表在此上传，系统自动校验金额并回填 20 位全电发票号。"
        />
        <el-upload
          drag
          :auto-upload="false"
          :limit="1"
          accept=".xlsx,.xls,.csv"
          :on-change="(f) => (resultFile = f.raw)"
          :on-remove="() => (resultFile = null)"
        >
          <div class="upload-tip">拖拽或点击选择电子税务局开具结果 Excel 文件</div>
        </el-upload>
        <div class="action-row">
          <el-button
            type="primary"
            :loading="syncingResult"
            :disabled="!resultFile"
            @click="submitResult"
            >解析并回填发票号</el-button
          >
        </div>
        <div
          v-if="resultReport"
          class="report-box"
        >
          <el-alert
            :type="resultReport.errors?.length ? 'warning' : 'success'"
            :closable="false"
            :title="`回填完成：成功 ${resultReport.succeeded?.length || 0} 张，跳过 ${resultReport.skipped?.length || 0} 张，失败 ${resultReport.errors?.length || 0} 条`"
          />
          <el-table
            v-if="resultReport.errors?.length"
            :data="resultReport.errors"
            size="small"
            border
            max-height="180"
            style="margin-top: 8px"
          >
            <el-table-column
              prop="row"
              label="行号"
              width="70"
            />
            <el-table-column
              prop="serialNo"
              label="流水号"
              width="170"
            />
            <el-table-column
              prop="message"
              label="原因"
            />
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup>
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { vatAPI } from '@/api';

defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue', 'done']);

const activeTab = ref('import');
const autoIssue = ref(false);
const importFile = ref(null);
const importing = ref(false);
const importReport = ref(null);

const resultFile = ref(null);
const syncingResult = ref(false);
const resultReport = ref(null);

async function downloadTemplate() {
  const blob = await vatAPI.downloadImportTemplate();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '待开票数据批量导入模板.xlsx';
  a.click();
  URL.revokeObjectURL(url);
}

async function submitImport() {
  if (!importFile.value) return;
  importing.value = true;
  try {
    const fd = new FormData();
    fd.append('file', importFile.value);
    fd.append('autoIssue', String(autoIssue.value));
    importReport.value = await vatAPI.importExcel(fd);
    ElMessage.success(`已创建 ${importReport.value.createdCount || 0} 张发票`);
    emit('done');
  } catch {
    /* interceptor */
  } finally {
    importing.value = false;
  }
}

async function submitResult() {
  if (!resultFile.value) return;
  syncingResult.value = true;
  try {
    const fd = new FormData();
    fd.append('file', resultFile.value);
    resultReport.value = await vatAPI.importTaxResult(fd);
    ElMessage.success(`回填成功 ${resultReport.value.succeeded?.length || 0} 张`);
    emit('done');
  } catch {
    /* interceptor */
  } finally {
    syncingResult.value = false;
  }
}
</script>

<style scoped>
.tool-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.upload-tip {
  padding: 20px 12px;
  color: var(--text-muted);
}
.action-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.report-box {
  margin-top: 14px;
}
</style>
