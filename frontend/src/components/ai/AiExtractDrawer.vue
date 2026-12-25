<template>
  <el-drawer
    :model-value="modelValue"
    :title="title || 'AI 单据识读与人工确认'"
    size="680px"
    @close="$emit('update:modelValue', false)"
  >
    <!-- 1. 上传与粘贴区 -->
    <div
      v-if="!task"
      class="upload-stage"
    >
      <el-alert
        v-if="dualVerify"
        type="info"
        :closable="false"
        title="已开启双模型并行盲审：系统将独立调用两个模型并逐字段比对，分歧项自动标红供您二选一"
        style="margin-bottom: 12px"
      />
      <el-upload
        drag
        :auto-upload="false"
        :limit="1"
        :on-change="onFileChange"
        :on-remove="() => (selectedFile = null)"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.txt"
      >
        <div class="upload-hint">
          <div>拖拽 PDF / 截图 / Excel 账单到此处，或点击选择文件</div>
          <div class="sub">
            自动走 4 层本地省 Token 漏斗（指纹缓存 + 提单背面条款剥离 + Excel 字典 0 Token 直解）
          </div>
        </div>
      </el-upload>
      <el-input
        v-model="inputText"
        type="textarea"
        :rows="5"
        placeholder="或直接粘贴微信订舱消息 / 邮件正文 / 客户补料文本..."
        style="margin-top: 12px"
      />
      <div class="stage-actions">
        <el-button
          type="primary"
          :loading="extracting"
          @click="runExtract"
          >开始 AI 智能识别</el-button
        >
      </div>
    </div>

    <!-- 2. 结果确认与双模型分歧裁决区 -->
    <div
      v-else
      class="review-stage"
    >
      <div class="meta-bar">
        <el-tag
          :type="modeTagType"
          size="small"
          >{{ modeLabel }}</el-tag
        >
        <el-tag
          v-if="unresolvedCount > 0"
          type="danger"
          size="small"
          >存在 {{ unresolvedCount }} 处双模型分歧待裁决</el-tag
        >
        <el-tag
          v-else-if="task.resolutionMode === 'dual_ai'"
          type="success"
          size="small"
          >双模型全字段一致</el-tag
        >
        <el-button
          link
          type="primary"
          @click="resetStage"
          >重新上传</el-button
        >
      </div>

      <!-- 交叉审单差异报告视图 -->
      <template v-if="crossCheckReport">
        <el-alert
          :type="crossCheckReport.summary.passed ? 'success' : 'error'"
          :closable="false"
          :title="
            crossCheckReport.summary.passed
              ? '交叉审单全部一致通过'
              : `发现 ${crossCheckReport.summary.mismatchCount} 处高风险不一致，请核对防改单费`
          "
          style="margin-bottom: 12px"
        />
        <el-table
          :data="crossCheckReport.items"
          size="small"
          border
        >
          <el-table-column
            prop="label"
            label="字段"
            width="110"
          />
          <el-table-column
            prop="systemValue"
            label="系统值"
            min-width="140"
          />
          <el-table-column
            prop="docValue"
            label="待审单据值"
            min-width="140"
          />
          <el-table-column
            label="核对结果"
            width="120"
          >
            <template #default="{ row }">
              <el-tag
                :type="
                  row.status === 'match'
                    ? 'success'
                    : row.status === 'mismatch'
                      ? 'danger'
                      : 'warning'
                "
                size="small"
              >
                {{ row.note }}
              </el-tag>
            </template>
          </el-table-column>
        </el-table>
        <div
          v-if="crossCheckReport.containerIssues?.length"
          style="margin-top: 12px"
        >
          <el-alert
            v-for="(ci, idx) in crossCheckReport.containerIssues"
            :key="idx"
            type="error"
            :closable="false"
            :title="ci.message"
            style="margin-bottom: 6px"
          />
        </div>
      </template>

      <!-- 供应商跨单应付对账视图 -->
      <template v-else-if="apReconcile">
        <el-alert
          type="info"
          :closable="false"
          :title="`共 ${apReconcile.summary.total} 条：一致 ${apReconcile.summary.matched} · 漏录可补 ${apReconcile.summary.missingInSystem} · 金额差额 ${apReconcile.summary.amountDiff}（其中锁费/锁账期受保护 ${apReconcile.summary.protectedCount}）`"
          style="margin-bottom: 12px"
        />
        <el-table
          :data="apReconcile.items"
          size="small"
          border
          @selection-change="(rows) => (selectedApRows = rows)"
        >
          <el-table-column
            type="selection"
            width="42"
            :selectable="(row) => row.canAutoCreateDraft && !row.protected"
          />
          <el-table-column
            prop="orderNo"
            label="匹配订单"
            width="120"
          />
          <el-table-column
            prop="description"
            label="费用项目"
            min-width="110"
          />
          <el-table-column
            label="对账金额"
            width="110"
          >
            <template #default="{ row }">{{ row.currency }} {{ row.statementAmount }}</template>
          </el-table-column>
          <el-table-column
            label="系统应付"
            width="100"
          >
            <template #default="{ row }">{{ row.systemAmount ?? '-' }}</template>
          </el-table-column>
          <el-table-column
            prop="reason"
            label="核对结论"
            min-width="180"
          />
        </el-table>
      </template>

      <!-- 通用字段草稿编辑与双模型分歧二选一 -->
      <template v-else>
        <div
          v-if="conflicts.length"
          class="conflict-box"
        >
          <div class="conflict-title">双模型分歧项（请逐一点选采纳值）</div>
          <div
            v-for="c in conflicts"
            :key="c.field"
            class="conflict-row"
          >
            <span class="c-field">{{ c.field }}</span>
            <el-button
              size="small"
              :type="c.picked === 'primary' ? 'primary' : 'default'"
              @click="pickConflict(c, 'primary')"
            >
              模型 A: {{ formatVal(c.primaryValue) }}
            </el-button>
            <el-button
              size="small"
              :type="c.picked === 'secondary' ? 'primary' : 'default'"
              @click="pickConflict(c, 'secondary')"
            >
              模型 B: {{ formatVal(c.secondaryValue) }}
            </el-button>
            <el-tag
              v-if="c.hint === 'primary_valid_iso6346'"
              type="success"
              size="small"
              >A 通过箱号校验</el-tag
            >
            <el-tag
              v-if="c.hint === 'secondary_valid_iso6346'"
              type="success"
              size="small"
              >B 通过箱号校验</el-tag
            >
          </div>
        </div>

        <el-form
          label-width="120px"
          size="small"
          style="margin-top: 12px"
        >
          <el-form-item
            v-for="key in editableKeys"
            :key="key"
            :label="key"
          >
            <el-input v-model="draftForm[key]" />
          </el-form-item>
        </el-form>

        <div
          v-if="draftForm._recommendedAllocations?.items?.length"
          class="rec-box"
        >
          <div class="rec-title">
            本地算法推荐核销应收（策略：{{ draftForm._recommendedAllocations.strategy }}，合计
            {{ draftForm._recommendedAllocations.recommendedTotal }}）
          </div>
          <el-table
            :data="draftForm._recommendedAllocations.items"
            size="small"
            border
          >
            <el-table-column
              prop="orderNo"
              label="订单号"
              width="120"
            />
            <el-table-column
              prop="description"
              label="费用项"
              min-width="110"
            />
            <el-table-column
              prop="allocateAmount"
              label="建议核销"
              width="100"
            />
            <el-table-column
              prop="reason"
              label="推荐依据"
              min-width="150"
            />
          </el-table>
        </div>

        <el-checkbox
          v-if="draftForm.customerId && (draftForm.customerName || draftForm.payerName)"
          v-model="rememberCustomerAlias"
          style="margin-top: 10px"
        >
          记住简称映射「{{ draftForm.customerName || draftForm.payerName }}」→「{{
            draftForm._matchedCustomerName || draftForm.customerId
          }}」
        </el-checkbox>
      </template>

      <div
        class="stage-actions"
        v-if="!crossCheckReport"
      >
        <el-button @click="rejectCurrent">驳回废弃</el-button>
        <el-button
          type="primary"
          :disabled="unresolvedCount > 0"
          :loading="confirming"
          @click="confirmCurrent"
        >
          确认入库并归档原件
        </el-button>
      </div>
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { aiAPI } from '@/api/ai';
import { useAiConfigStore } from '@/stores/aiConfig';

const props = defineProps({
  modelValue: Boolean,
  moduleCode: { type: String, required: true },
  title: { type: String, default: '' },
  orderId: { type: [Number, String], default: null },
  initialTask: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'confirmed']);

const aiStore = useAiConfigStore();
const selectedFile = ref(null);
const inputText = ref('');
const extracting = ref(false);
const confirming = ref(false);
const task = ref(null);
const draftForm = ref({});
const conflicts = ref([]);
const crossCheckReport = ref(null);
const apReconcile = ref(null);
const selectedApRows = ref([]);
const rememberCustomerAlias = ref(true);

const dualVerify = computed(() => aiStore.isDualVerify(props.moduleCode));
const unresolvedCount = computed(() => conflicts.value.filter((c) => !c.resolved).length);
const editableKeys = computed(() =>
  Object.keys(draftForm.value || {}).filter(
    (k) => !k.startsWith('_') && typeof draftForm.value[k] !== 'object'
  )
);

const modeLabel = computed(() => {
  const m = task.value?.resolutionMode;
  return (
    {
      cache_hit: 'L1 指纹缓存命中 (0 Token)',
      local_rule: 'L2 本地引擎直解 (0 Token)',
      single_ai: '标准 OpenAI 单模型解析',
      dual_ai: '双模型并行盲审',
      dual_degraded: '双模型降级单模型',
    }[m] || '已解析'
  );
});

const modeTagType = computed(() => {
  const m = task.value?.resolutionMode;
  if (m === 'cache_hit' || m === 'local_rule') return 'success';
  if (m === 'dual_degraded') return 'warning';
  return 'primary';
});

watch(
  () => props.initialTask,
  (t) => {
    if (t) loadExistingTask(t);
  },
  { immediate: true }
);

function loadExistingTask(t) {
  task.value = t;
  draftForm.value = { ...(t.mergedDraft || {}) };
  conflicts.value = (Array.isArray(t.conflicts) ? t.conflicts : []).map((c) => ({
    ...c,
    picked: null,
    resolved: Boolean(c.resolved),
  }));
}

function onFileChange(file) {
  selectedFile.value = file?.raw || null;
}

function resetStage() {
  task.value = null;
  draftForm.value = {};
  conflicts.value = [];
  crossCheckReport.value = null;
  apReconcile.value = null;
  selectedApRows.value = [];
}

function formatVal(v) {
  if (v === null || v === undefined || v === '') return '(空)';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function pickConflict(c, side) {
  c.picked = side;
  c.resolved = true;
  draftForm.value[c.field] = side === 'primary' ? c.primaryValue : c.secondaryValue;
}

async function runExtract() {
  if (!selectedFile.value && !inputText.value.trim()) {
    return ElMessage.warning('请先选择文件或粘贴文本');
  }
  extracting.value = true;
  try {
    const fd = new FormData();
    fd.append('moduleCode', props.moduleCode);
    if (props.orderId) fd.append('orderId', String(props.orderId));
    if (selectedFile.value) fd.append('file', selectedFile.value);
    if (inputText.value.trim()) fd.append('text', inputText.value.trim());

    if (props.moduleCode === 'doc_cross_check') {
      const res = await aiAPI.crossCheck(fd);
      loadExistingTask(res.task);
      crossCheckReport.value = res.report;
    } else if (props.moduleCode === 'finance_ap_reconcile') {
      const res = await aiAPI.reconcileAp(fd);
      loadExistingTask(res.task);
      apReconcile.value = res.reconcile;
    } else {
      const res = await aiAPI.extract(fd);
      loadExistingTask(res.task);
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || 'AI 识别失败');
  } finally {
    extracting.value = false;
  }
}

async function confirmCurrent() {
  confirming.value = true;
  try {
    const finalDraft = apReconcile.value
      ? { ...draftForm.value, selectedItems: selectedApRows.value }
      : { ...draftForm.value };
    const aliasesToSave = [];
    if (
      rememberCustomerAlias.value &&
      draftForm.value.customerId &&
      (draftForm.value.customerName || draftForm.value.payerName)
    ) {
      aliasesToSave.push({
        scope: 'customer',
        aliasRaw: draftForm.value.customerName || draftForm.value.payerName,
        targetId: draftForm.value.customerId,
        targetLabel: draftForm.value._matchedCustomerName || String(draftForm.value.customerId),
      });
    }
    const res = await aiAPI.confirmTask(task.value.id, {
      finalDraft,
      targetOrderId: props.orderId || draftForm.value.orderId || null,
      aliasesToSave,
    });
    ElMessage.success('已确认入库并自动归档原件');
    await aiStore.refresh();
    emit('confirmed', res);
    emit('update:modelValue', false);
    resetStage();
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '确认入库失败');
  } finally {
    confirming.value = false;
  }
}

async function rejectCurrent() {
  await aiAPI.rejectTask(task.value.id, '用户手动驳回');
  ElMessage.info('已驳回草稿');
  await aiStore.refresh();
  resetStage();
}
</script>

<style scoped>
.upload-hint {
  padding: 16px;
  color: var(--el-text-color-regular);
}
.upload-hint .sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 6px;
}
.stage-actions {
  margin-top: 16px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.meta-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.conflict-box {
  border: 1px solid var(--el-color-danger-light-5);
  background: var(--el-color-danger-light-9);
  border-radius: 8px;
  padding: 10px 12px;
}
.conflict-title {
  font-weight: 600;
  color: var(--el-color-danger);
  margin-bottom: 8px;
  font-size: 13px;
}
.conflict-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}
.c-field {
  font-weight: 600;
  min-width: 90px;
  font-size: 12px;
}
.rec-box {
  margin-top: 12px;
}
.rec-title {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
}
</style>
