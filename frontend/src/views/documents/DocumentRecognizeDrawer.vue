<template>
  <el-drawer
    v-model="show"
    :title="doc.title || doc.docNo || '单证识别'"
    size="72%"
    destroy-on-close
    @open="loadDetail"
  >
    <div
      v-loading="loading"
      class="rec-wrap"
    >
      <div class="rec-left">
        <div class="rec-label">识别文本（{{ methodText }}）</div>
        <pre class="raw-body">{{ doc.extractedText || '（暂无识别文本）' }}</pre>
      </div>
      <div class="rec-right">
        <template v-if="!ai.done">
          <el-empty :description="ai.notes || '暂无识别结果，请先执行识别'" />
        </template>
        <template v-else>
          <div class="rec-label">
            AI 抽取字段
            <el-tag
              size="small"
              :type="confidenceType"
              >{{ confidenceText }}</el-tag
            >
            <el-tag
              v-if="doc.aiAppliedAt"
              size="small"
              type="info"
              >已应用 {{ shortTime(doc.aiAppliedAt) }}</el-tag
            >
          </div>
          <div class="fields-form">
            <div
              v-for="f in fieldDefs"
              :key="f.key"
              class="field-item"
            >
              <el-checkbox
                v-model="checked[f.key]"
                :disabled="isEmpty(form[f.key])"
              />
              <span class="field-name">{{ f.label }}</span>
              <el-input-number
                v-if="f.numeric"
                v-model="form[f.key]"
                :controls="false"
                style="width: 140px"
              />
              <el-input
                v-else
                v-model="form[f.key]"
                style="width: 220px"
              />
            </div>
          </div>
          <div
            v-if="ai.notes"
            class="ai-notes"
          >
            AI 说明：{{ ai.notes }}
          </div>
          <div class="apply-bar">
            <el-select
              v-model="orderId"
              filterable
              remote
              :remote-method="searchOrders"
              placeholder="选择要应用的订单"
              style="width: 100%"
              clearable
            >
              <el-option
                v-for="o in orders"
                :key="o.id"
                :label="`${o.orderNo}${o.cargoDesc ? ' - ' + o.cargoDesc : ''}`"
                :value="o.id"
              />
            </el-select>
            <el-button
              type="primary"
              :loading="applying"
              @click="apply"
              >应用到订单</el-button
            >
          </div>
        </template>
      </div>
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, reactive, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { documentAPI, orderAPI, documentApplyAI } from '@/api';

const props = defineProps({
  modelValue: Boolean,
  docId: [Number, String],
  linkedOrderId: [Number, String, null],
});
const emit = defineEmits(['update:modelValue', 'refresh']);

const show = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
});

const loading = ref(false);
const applying = ref(false);
const doc = ref({});
const ai = reactive({ done: false, fields: {}, notes: '', method: '' });
const form = reactive({});
const checked = reactive({});
const orderId = ref(null);
const orders = ref([]);

// aiService.extract 的字段键 → 展示定义（label / 是否数值）
const fieldDefs = [
  { key: 'billOfLadingNo', label: '提单号' },
  { key: 'invoiceNo', label: '发票号' },
  { key: 'shipper', label: '发货人' },
  { key: 'consignee', label: '收货人' },
  { key: 'notifyParty', label: '通知方' },
  { key: 'vessel', label: '船名' },
  { key: 'voyage', label: '航次' },
  { key: 'pol', label: '起运港' },
  { key: 'pod', label: '目的港' },
  { key: 'containerNo', label: '箱号' },
  { key: 'sealNo', label: '封号' },
  { key: 'cargoDesc', label: '品名' },
  { key: 'grossWeight', label: '毛重', numeric: true },
  { key: 'netWeight', label: '净重', numeric: true },
  { key: 'volume', label: '体积', numeric: true },
  { key: 'packageCount', label: '件数', numeric: true },
  { key: 'packageUnit', label: '包装单位' },
  { key: 'amount', label: '金额', numeric: true },
  { key: 'currency', label: '币种' },
  { key: 'remark', label: '备注' },
];

const methodText = computed(() => (ai.method === 'ocr' ? '图片/扫描件 OCR' : '文件文本层'));
const confidenceText = computed(() => (ai.confidence ? `置信度 ${ai.confidence}` : ''));
const confidenceType = computed(() =>
  ai.confidence === 'high' ? 'success' : ai.confidence === 'medium' ? 'warning' : 'danger'
);

function isEmpty(v) {
  return v === null || v === undefined || String(v).trim() === '';
}

async function loadDetail() {
  if (!props.docId) return;
  loading.value = true;
  try {
    const data = await documentAPI.get(props.docId);
    doc.value = data || {};
    let parsed = null;
    try {
      parsed = JSON.parse(doc.value.aiResult || 'null');
    } catch {
      parsed = null;
    }
    ai.done = doc.value.aiStatus === 'done' && !!parsed;
    ai.fields = parsed?.fields || {};
    ai.notes = parsed?.notes || '';
    ai.method = parsed?.method || '';
    ai.confidence = parsed?.confidence || '';
    for (const f of fieldDefs) {
      form[f.key] = ai.fields[f.key] ?? (f.numeric ? undefined : '');
      checked[f.key] = !isEmpty(form[f.key]);
    }
    orderId.value = doc.value.orderId || null;
    if (!orderId.value) searchOrders('');
  } finally {
    loading.value = false;
  }
}

async function searchOrders(kw) {
  const params = { page: 1, pageSize: 30 };
  if (kw) params.keyword = kw;
  const o = await orderAPI.list(params);
  orders.value = o.list || [];
}

async function apply() {
  const fields = {};
  for (const f of fieldDefs) {
    if (checked[f.key] && !isEmpty(form[f.key])) fields[f.key] = form[f.key];
  }
  const target = orderId.value || doc.value.orderId;
  if (!target) return ElMessage.warning('请选择要应用的订单');
  if (!Object.keys(fields).length) return ElMessage.warning('请至少勾选一个字段');
  applying.value = true;
  try {
    const data = await documentApplyAI(props.docId, { fields, orderId: target });
    ElMessage.success(`已应用到订单 ${data.orderNo}（${(data.appliedKeys || []).length} 个字段）`);
    emit('refresh');
    show.value = false;
  } finally {
    applying.value = false;
  }
}

function shortTime(t) {
  return String(t || '')
    .replace('T', ' ')
    .slice(0, 16);
}

watch(
  () => props.modelValue,
  (v) => {
    if (v) loadDetail();
  }
);
</script>

<style scoped>
.rec-wrap {
  display: flex;
  gap: 16px;
  height: 100%;
}
.rec-left {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rec-right {
  flex: 1.2;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.rec-label {
  font-weight: 600;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  gap: 8px;
}
.raw-body {
  flex: 1;
  overflow: auto;
  background: #f7f8fa;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 12px;
  font-size: 12px;
  white-space: pre-wrap;
  word-break: break-all;
  margin: 0;
}
.fields-form {
  flex: 1;
  overflow: auto;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 10px 12px;
}
.field-item {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.field-name {
  width: 84px;
  color: #606266;
  font-size: 13px;
  flex-shrink: 0;
}
.ai-notes {
  margin-top: 8px;
  color: #909399;
  font-size: 12px;
}
.apply-bar {
  display: flex;
  gap: 10px;
  margin-top: 12px;
}
</style>
