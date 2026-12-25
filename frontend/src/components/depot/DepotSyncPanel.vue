<template>
  <div class="depot-sync-panel">
    <el-tabs v-model="modeTab">
      <!-- 轨道 1：在线连接器拉取 -->
      <el-tab-pane
        label="在线连接器拉取"
        name="pull"
      >
        <el-alert
          v-if="authError"
          type="warning"
          show-icon
          :closable="true"
          class="mb-12"
          @close="authError = ''"
        >
          <template #title>{{ authError }}</template>
          <div class="auth-tip">
            请在本地有桌面环境运行
            <code>node scripts/qingdao-login-session.js yungangtong</code>（或
            <code>luhaitong</code>） 手动登录后，将导出的 Cookie 粘贴至「公司设置 →
            场站对接配置」保存。
          </div>
        </el-alert>

        <el-form
          inline
          class="pull-form"
        >
          <el-form-item label="连接器">
            <el-select
              v-model="pullForm.connectorCode"
              style="width: 240px"
              placeholder="选择已启用连接器"
            >
              <el-option
                v-for="c in pullableConnectors"
                :key="c.code"
                :label="`${c.name}（${PROVIDER_TEXT[c.providerType] || c.providerType}）`"
                :value="c.code"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="提单号 MBL">
            <el-input
              v-model="pullForm.blNo"
              placeholder="如 COSU630001"
              style="width: 170px"
              clearable
            />
          </el-form-item>
          <el-form-item label="订舱号 S/O">
            <el-input
              v-model="pullForm.bookingNo"
              placeholder="可选"
              style="width: 150px"
              clearable
            />
          </el-form-item>
          <el-form-item label="箱号">
            <el-input
              v-model="pullForm.containerNo"
              placeholder="可选"
              style="width: 150px"
              clearable
            />
          </el-form-item>
          <el-form-item>
            <el-button
              type="primary"
              :loading="loadingPreview"
              :disabled="!pullForm.connectorCode"
              @click="doPull"
            >
              拉取并预览
            </el-button>
          </el-form-item>
        </el-form>
      </el-tab-pane>

      <!-- 轨道 2：粘贴场站网页/表格文本 -->
      <el-tab-pane
        label="粘贴场站网页/表格"
        name="paste"
      >
        <div class="paste-toolbar">
          <el-select
            v-model="parserPreset"
            style="width: 230px"
          >
            <el-option
              v-for="p in presets"
              :key="p.code"
              :label="p.label"
              :value="p.code"
            />
          </el-select>
          <el-button
            plain
            @click="fillSampleText"
          >
            填入青岛场站示例文本
          </el-button>
          <el-button
            type="primary"
            :loading="loadingPreview"
            :disabled="!rawText.trim()"
            @click="doPreviewText"
          >
            智能解析并预览
          </el-button>
        </div>
        <el-input
          v-model="rawText"
          type="textarea"
          :rows="6"
          placeholder="直接粘贴从云港通、陆海通、捷丰、港联捷、克运等网页复制的表格（Tab 分隔）、CSV 文本，或逐行键值文本（如 提单号: ... 箱号: ... 场站: ...）"
        />
      </el-tab-pane>

      <!-- 轨道 3：上传场站原始 Excel / CSV -->
      <el-tab-pane
        label="上传场站 Excel / CSV"
        name="file"
      >
        <div class="paste-toolbar">
          <el-select
            v-model="parserPreset"
            style="width: 230px"
          >
            <el-option
              v-for="p in presets"
              :key="p.code"
              :label="p.label"
              :value="p.code"
            />
          </el-select>
          <el-upload
            ref="uploadRef"
            :auto-upload="false"
            :limit="1"
            accept=".xlsx,.xls,.csv"
            :on-change="onFileChange"
            :on-remove="onFileRemove"
          >
            <el-button plain>选择场站导出文件</el-button>
          </el-upload>
          <el-button
            type="primary"
            :loading="loadingPreview"
            :disabled="!selectedFile"
            @click="doPreviewFile"
          >
            解析并预览
          </el-button>
        </div>
        <div class="file-hint">
          支持直接上传场站或口岸平台导出的原始 `.xlsx` / `.xls` / `.csv` 文件，无需手动改表头。
        </div>
      </el-tab-pane>

      <!-- 同步记录 & Webhook 待审核队列 -->
      <el-tab-pane
        label="同步记录 / 待审核"
        name="logs"
      >
        <div class="paste-toolbar">
          <el-button
            size="small"
            :loading="loadingLogs"
            @click="loadLogs"
          >
            刷新记录
          </el-button>
        </div>
        <el-table
          :data="logs"
          v-loading="loadingLogs"
          size="small"
          border
        >
          <el-table-column
            prop="createdAt"
            label="时间"
            width="160"
          >
            <template #default="{ row }">{{ fmtTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column
            prop="sourceType"
            label="来源"
            width="110"
          >
            <template #default="{ row }">{{
              SOURCE_TEXT[row.sourceType] || row.sourceType
            }}</template>
          </el-table-column>
          <el-table-column
            prop="status"
            label="状态"
            width="95"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="LOG_STATUS_TAG[row.status] || 'info'"
              >
                {{ LOG_STATUS_TEXT[row.status] || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            prop="summary"
            label="摘要"
            min-width="240"
            show-overflow-tooltip
          />
          <el-table-column
            prop="operatorName"
            label="操作人"
            width="120"
          />
          <el-table-column
            label="操作"
            width="120"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                v-if="row.status === 'pending'"
                link
                type="primary"
                @click="applyPending(row)"
              >
                审核并应用
              </el-button>
              <span
                v-else
                class="muted"
                >-</span
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 预览与确认回写区域 -->
    <div
      v-if="previewItems.length"
      class="preview-section"
    >
      <div class="preview-head">
        <div class="preview-stats">
          识别 <b>{{ previewSummary.total }}</b> 条，已匹配订单
          <b>{{ previewSummary.matched }}</b> 条，可回写 <b>{{ previewSummary.applicable }}</b> 条
          <el-tag
            v-if="previewSummary.invalidContainer > 0"
            size="small"
            type="danger"
          >
            箱号校验异常 {{ previewSummary.invalidContainer }} 条
          </el-tag>
        </div>
        <div class="preview-actions">
          <el-switch
            v-model="autoAdvanceNodes"
            active-text="自动推进订单节点"
          />
          <el-button
            type="success"
            :loading="applying"
            :disabled="!selectedRows.length"
            @click="doApply"
          >
            确认回写所选记录（{{ selectedRows.length }}）
          </el-button>
        </div>
      </div>

      <el-table
        ref="previewTableRef"
        :data="previewItems"
        size="small"
        border
        @selection-change="onSelectionChange"
      >
        <el-table-column
          type="selection"
          width="42"
          :selectable="(row) => row.canApply"
        />
        <el-table-column
          label="匹配订单"
          width="145"
        >
          <template #default="{ row }">
            <span
              v-if="row.matchedOrder"
              class="order-ok"
              >{{ row.matchedOrder.orderNo }}</span
            >
            <el-tag
              v-else
              size="small"
              type="warning"
            >
              未匹配
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="箱号 / 校验"
          width="160"
        >
          <template #default="{ row }">
            <div>{{ row.containerNo || '-' }}</div>
            <el-tag
              v-if="row.containerNo"
              size="small"
              :type="row.iso6346?.valid ? 'success' : 'danger'"
            >
              {{ row.iso6346?.valid ? 'ISO6346 有效' : '校验异常' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          prop="sealNo"
          label="封号"
          width="100"
        />
        <el-table-column
          prop="sizeType"
          label="箱型"
          width="75"
        />
        <el-table-column
          label="货重/皮重/VGM(t)"
          width="135"
        >
          <template #default="{ row }">
            {{ row.weight ?? '-' }} / {{ row.tareWeight ?? '-' }} / {{ row.vgmWeight ?? '-' }}
          </template>
        </el-table-column>
        <el-table-column
          label="场站 / 码头"
          min-width="145"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            {{ [row.depotName, row.terminal].filter(Boolean).join(' · ') || '-' }}
          </template>
        </el-table-column>
        <el-table-column
          prop="truckPlate"
          label="车牌"
          width="100"
        />
        <el-table-column
          label="进港时间"
          width="145"
        >
          <template #default="{ row }">{{ fmtTime(row.gateInAt) }}</template>
        </el-table-column>
        <el-table-column
          label="海关状态"
          width="90"
        >
          <template #default="{ row }">{{
            CUSTOMS_TEXT[row.customsStatus] || row.customsStatus || '-'
          }}</template>
        </el-table-column>
        <el-table-column
          label="拟推进节点"
          width="130"
        >
          <template #default="{ row }">
            <el-tag
              v-for="n in row.suggestedNodes || []"
              :key="n"
              size="small"
              class="node-tag"
            >
              {{ NODE_TEXT[n] || n }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="提示"
          min-width="160"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span
              v-if="row.warnings?.length"
              class="warn-text"
            >
              {{ row.warnings.join('；') }}
            </span>
            <span
              v-else
              class="muted"
              >正常</span
            >
          </template>
        </el-table-column>
      </el-table>
    </div>

    <el-alert
      v-if="applyResult"
      :type="
        applyResult.status === 'failed'
          ? 'error'
          : applyResult.status === 'partial'
            ? 'warning'
            : 'success'
      "
      show-icon
      :closable="false"
      class="mt-12"
    >
      <template #title>{{ applyResult.summary }}</template>
      <div
        v-if="applyResult.errors?.length"
        class="err-list"
      >
        {{ applyResult.errors.join('；') }}
      </div>
    </el-alert>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { depotConnectorAPI, depotSyncAPI } from '@/api/depotSync';

const props = defineProps({
  orderId: { type: Number, default: null },
  defaultBlNo: { type: String, default: '' },
  defaultBookingNo: { type: String, default: '' },
  defaultContainerNo: { type: String, default: '' },
});
const emit = defineEmits(['applied']);

const PROVIDER_TEXT = {
  mock: '仿真演示',
  http_api: '标准 API',
  webhook_push: 'Webhook',
  yungangtong_session: '云港通会话',
  luhaitong_session: '陆海通会话',
};
const SOURCE_TEXT = {
  paste: '文本粘贴',
  excel: 'Excel 导入',
  csv: 'CSV 导入',
  connector_pull: '连接器拉取',
  webhook: 'Webhook 推送',
};
const LOG_STATUS_TEXT = {
  preview: '预览',
  pending: '待审核',
  applied: '已回写',
  partial: '部分成功',
  failed: '失败',
};
const LOG_STATUS_TAG = {
  pending: 'warning',
  applied: 'success',
  partial: 'warning',
  failed: 'danger',
};
const CUSTOMS_TEXT = {
  arrived: '已运抵',
  released: '已放行',
  inspecting: '查验中',
  submitted: '已申报',
  rejected: '退单',
};
const NODE_TEXT = {
  gate_in: '进港',
  customs: '报关',
  loaded: '装船',
};

const modeTab = ref('pull');
const connectors = ref([]);
const presets = ref([
  { code: 'auto', label: '智能自动识别' },
  { code: 'yungangtong', label: '云港通（通关/场站/集港）' },
  { code: 'luhaitong', label: '陆海通（单箱/箱货动态）' },
  { code: 'jiefeng', label: '捷丰场站' },
  { code: 'ganglian', label: '港联系列场站' },
  { code: 'keyun', label: '克运 / 世腾克运场站' },
]);

const pullForm = reactive({
  connectorCode: '',
  blNo: props.defaultBlNo || '',
  bookingNo: props.defaultBookingNo || '',
  containerNo: props.defaultContainerNo || '',
});
const parserPreset = ref('auto');
const rawText = ref('');
const selectedFile = ref(null);
const uploadRef = ref();
const authError = ref('');

const loadingPreview = ref(false);
const applying = ref(false);
const previewSource = ref({ sourceType: 'paste', connectorCode: null, queryRef: null });
const previewItems = ref([]);
const previewSummary = ref({ total: 0, matched: 0, applicable: 0, invalidContainer: 0 });
const selectedRows = ref([]);
const previewTableRef = ref();
const autoAdvanceNodes = ref(true);
const applyResult = ref(null);

const logs = ref([]);
const loadingLogs = ref(false);

const pullableConnectors = computed(() =>
  connectors.value.filter((c) => c.enabled && c.providerType !== 'webhook_push')
);

function fmtTime(val) {
  if (!val) return '-';
  return String(val).replace('T', ' ').slice(0, 16);
}

function onFileChange(file) {
  selectedFile.value = file.raw;
}
function onFileRemove() {
  selectedFile.value = null;
}
function onSelectionChange(rows) {
  selectedRows.value = rows;
}

function fillSampleText() {
  const mbl = props.defaultBlNo || 'COSU630001';
  const so = props.defaultBookingNo || 'SO2026QD01';
  rawText.value = [
    '提单号\t订舱号\t箱号\t封号\t箱型\t货重(t)\t皮重(t)\t场站\t码头\t车牌号\t进港时间\t海关状态\t箱状态',
    `${mbl}\t${so}\tCOSU8001236\tQD9001\t40HQ\t18.5\t3.9\t捷丰场站\tQQCT\t鲁B8G321\t2026-12-22 10:30\t已放行\t已进港`,
    `${mbl}\t${so}\tMSKU9012348\tQD9002\t40HQ\t17.2\t3.9\t港联捷场站\tQQCTN\t鲁B9H612\t2026-12-22 11:15\t已运抵\t已进港`,
  ].join('\n');
}

async function applyPreviewResponse(data, sourceMeta) {
  previewItems.value = data.items || [];
  previewSummary.value = data.summary || {
    total: 0,
    matched: 0,
    applicable: 0,
    invalidContainer: 0,
  };
  previewSource.value = sourceMeta;
  applyResult.value = null;
  await nextTick();
  previewTableRef.value?.clearSelection();
  for (const row of previewItems.value) {
    if (row.canApply) previewTableRef.value?.toggleRowSelection(row, true);
  }
}

async function loadConnectors() {
  try {
    const data = await depotConnectorAPI.list();
    connectors.value = data?.list || [];
    if (Array.isArray(data?.presets) && data.presets.length) presets.value = data.presets;
    if (!pullForm.connectorCode && pullableConnectors.value.length) {
      pullForm.connectorCode = pullableConnectors.value[0].code;
    }
  } catch {
    // 无权限或未迁移时保持空
  }
}

async function loadLogs() {
  loadingLogs.value = true;
  try {
    const params = { page: 1, pageSize: 20 };
    if (props.orderId) params.orderId = props.orderId;
    const data = await depotSyncAPI.logs(params);
    logs.value = data?.list || [];
  } finally {
    loadingLogs.value = false;
  }
}

async function doPull() {
  authError.value = '';
  loadingPreview.value = true;
  try {
    const res = await depotSyncAPI.pull({
      connectorCode: pullForm.connectorCode,
      orderId: props.orderId || undefined,
      blNo: pullForm.blNo || undefined,
      bookingNo: pullForm.bookingNo || undefined,
      containerNo: pullForm.containerNo || undefined,
    });
    await applyPreviewResponse(res, {
      sourceType: 'connector_pull',
      connectorCode: pullForm.connectorCode,
      parserPreset: res.connector?.parserPreset || 'auto',
      queryRef: pullForm.blNo || pullForm.bookingNo || pullForm.containerNo || '',
    });
    ElMessage.success(res.message || '拉取成功，请核对后确认回写');
  } catch (e) {
    const msg = e?.response?.data?.message || e?.message || '';
    if (e?.response?.status === 401 || /Cookie|验证码|会话/.test(msg)) {
      authError.value = msg;
    }
  } finally {
    loadingPreview.value = false;
  }
}

async function doPreviewText() {
  loadingPreview.value = true;
  try {
    const res = await depotSyncAPI.previewText({
      rawText: rawText.value,
      parserPreset: parserPreset.value,
      orderId: props.orderId || undefined,
    });
    await applyPreviewResponse(res, {
      sourceType: 'paste',
      connectorCode: null,
      parserPreset: parserPreset.value,
      queryRef: '',
    });
  } finally {
    loadingPreview.value = false;
  }
}

async function doPreviewFile() {
  if (!selectedFile.value) return;
  const fd = new FormData();
  fd.append('file', selectedFile.value);
  fd.append('parserPreset', parserPreset.value);
  if (props.orderId) fd.append('orderId', String(props.orderId));
  loadingPreview.value = true;
  try {
    const res = await depotSyncAPI.previewFile(fd);
    await applyPreviewResponse(res, {
      sourceType: res.sourceType || 'excel',
      connectorCode: null,
      parserPreset: parserPreset.value,
      queryRef: selectedFile.value.name,
    });
    selectedFile.value = null;
    uploadRef.value?.clearFiles();
  } finally {
    loadingPreview.value = false;
  }
}

async function doApply() {
  if (!selectedRows.value.length) return;
  applying.value = true;
  try {
    const res = await depotSyncAPI.apply({
      items: selectedRows.value,
      autoAdvanceNodes: autoAdvanceNodes.value,
      ...previewSource.value,
    });
    applyResult.value = res;
    ElMessage.success(res.summary || '回写完成');
    emit('applied', res);
    loadLogs();
  } finally {
    applying.value = false;
  }
}

async function applyPending(row) {
  const res = await depotSyncAPI.applyLog(row.id, { autoAdvanceNodes: autoAdvanceNodes.value });
  ElMessage.success(res.summary || '已应用');
  emit('applied', res);
  loadLogs();
}

watch(
  () => [props.defaultBlNo, props.defaultBookingNo, props.defaultContainerNo],
  ([bl, so, cnt]) => {
    if (bl) pullForm.blNo = bl;
    if (so) pullForm.bookingNo = so;
    if (cnt) pullForm.containerNo = String(cnt).split(',')[0].trim();
  }
);

watch(modeTab, (t) => {
  if (t === 'logs') loadLogs();
});

onMounted(() => {
  loadConnectors();
  loadLogs();
});
</script>

<style scoped>
.mb-12 {
  margin-bottom: 12px;
}
.mt-12 {
  margin-top: 12px;
}
.auth-tip {
  font-size: 12px;
  margin-top: 4px;
}
.pull-form {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.paste-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.file-hint {
  font-size: 12px;
  color: var(--text-muted);
}
.preview-section {
  margin-top: 16px;
  border-top: 1px dashed var(--border, #e2e8f0);
  padding-top: 14px;
}
.preview-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 10px;
}
.preview-stats {
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.preview-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}
.order-ok {
  font-weight: 600;
  color: #0f766e;
}
.node-tag {
  margin-right: 4px;
}
.warn-text {
  color: #b45309;
  font-size: 12px;
}
.err-list {
  font-size: 12px;
  margin-top: 4px;
}
.muted {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
