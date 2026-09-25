<template>
  <el-drawer
    v-model="show"
    :title="`AI 生成字段 - ${doc.title || doc.docNo || '单证'}`"
    size="60%"
    destroy-on-close
    @open="runGenerate"
  >
    <div
      v-loading="loading"
      class="gen-wrap"
    >
      <template v-if="!loading && generated">
        <div class="gen-head">
          <span
            v-if="doc.docType"
            class="gen-type"
            >{{ dictText(DOC_TYPE, doc.docType) }}</span
          >
          <el-tag
            size="small"
            :type="confType"
            >{{ 'AI 置信度 ' + (generated.confidence || 'low') }}</el-tag
          >
        </div>

        <template v-if="fieldKeys.length">
          <div class="gen-label">确认字段（{{ fieldKeys.length }} 项，可修改后落单）</div>
          <div class="fields-box">
            <div
              v-for="k in fieldKeys"
              :key="k"
              class="field-item"
            >
              <span class="field-name">
                {{ labelOf(k) }}
                <el-tag
                  v-if="isMissing(k)"
                  size="small"
                  type="warning"
                  class="miss-tag"
                  >待补</el-tag
                >
              </span>
              <el-input
                v-model="editable[k]"
                :placeholder="labelOf(k)"
                clearable
              />
            </div>
          </div>
        </template>
        <el-alert
          v-else
          type="info"
          :closable="false"
          title="AI 未生成可用字段"
          description="请检查订单数据与客户补料是否完整，或稍后重试。"
        />

        <el-alert
          v-if="appliedResult"
          class="apply-result"
          type="success"
          :closable="false"
          title="落单成功"
          :description="
            appliedResult.appliedMode === 'created'
              ? '已生成正式提单并套用打印模板，可点击下方打印。'
              : '已更新单据字段，可点击下方打印。'
          "
        />

        <div class="gen-foot">
          <el-button
            type="primary"
            :loading="applying"
            :disabled="!fieldKeys.length"
            @click="applyFields"
            >确认落单</el-button
          >
          <el-button
            v-if="!appliedResult"
            @click="copyFields"
            ><el-icon><CopyDocument /></el-icon>复制字段</el-button
          >
          <el-button
            v-if="appliedResult"
            type="success"
            @click="downloadPdf"
            ><el-icon><Document /></el-icon>打印 / 下载 PDF</el-button
          >
          <span class="gen-tip">字段由 AI 生成，请核对后再落单。</span>
        </div>
      </template>

      <el-empty
        v-else-if="!loading"
        :description="error || '暂无内容'"
      />
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, computed, reactive } from 'vue';
import { ElMessage } from 'element-plus';
import { documentAPI, documentAIGenerateAPI, documentAIApplyAPI, printAPI } from '@/api';
import { DOC_TYPE, dictText } from '@/utils/dicts';
import { openPrintDocument } from '@/utils/openPrintDocument';

const props = defineProps({ modelValue: Boolean, docId: [Number, String] });
const emit = defineEmits(['update:modelValue']);

const show = computed({
  get: () => props.modelValue,
  set: (v) => emit('update:modelValue', v),
});

const loading = ref(false);
const error = ref('');
const doc = ref({});
const generated = ref(null);
const fieldKeys = ref([]);
const editable = reactive({});
const missingSet = ref(new Set());
const applying = ref(false);
const appliedResult = ref(null);

// aiService.generateDocument 的字段键 → 中文标签（按单证类型取并集）
const GENERATE_FIELDS = {
  shipper: '发货人',
  consignee: '收货人',
  notifyParty: '通知方',
  vessel: '船名',
  voyage: '航次',
  pol: '起运港',
  pod: '目的港',
  containerNo: '箱号',
  sealNo: '封号',
  marksNumbers: '唛头',
  cargoDesc: '品名',
  grossWeight: '毛重',
  netWeight: '净重',
  volume: '体积',
  packageCount: '件数',
  packageUnit: '包装单位',
  placeOfReceipt: '收货地',
  placeOfDelivery: '交货地',
  freightCharges: '运费条款',
  originalBLCount: '正本份数',
  invoiceNo: '发票号',
  date: '日期',
  seller: '卖方',
  buyer: '买方',
  quantity: '数量',
  unitPrice: '单价',
  amount: '金额',
  currency: '币种',
  terms: '条款',
  exporter: '出口商',
  origin: '原产地',
  hsCode: 'HS 编码',
  insured: '被保险人',
  subject: '保险标的',
  coverage: '险别',
  title: '标题',
  refNo: '编号',
  partyFrom: '由',
  partyTo: '至',
  remark: '备注',
};

const confType = computed(() => {
  const c = generated.value?.confidence;
  return c === 'high' ? 'success' : c === 'medium' ? 'warning' : 'danger';
});

function labelOf(key) {
  return GENERATE_FIELDS[key] || key;
}
function isMissing(k) {
  return missingSet.value.has(k);
}

function collectFields() {
  const fields = {};
  for (const k of fieldKeys.value) {
    const v = editable[k];
    if (v === null || v === undefined || String(v).trim() === '') continue;
    fields[k] = String(v).trim();
  }
  return fields;
}

async function runGenerate() {
  if (!props.docId) return;
  loading.value = true;
  error.value = '';
  doc.value = {};
  generated.value = null;
  appliedResult.value = null;
  fieldKeys.value = [];
  missingSet.value = new Set();
  for (const k of Object.keys(editable)) delete editable[k];
  try {
    doc.value = (await documentAPI.get(props.docId)) || {};
    generated.value = await documentAIGenerateAPI(props.docId);
    const miss = generated.value.missingFields || [];
    missingSet.value = new Set(miss);
    fieldKeys.value = [...new Set([...Object.keys(generated.value.fields || {}), ...miss])];
    for (const k of fieldKeys.value) editable[k] = (generated.value.fields || {})[k] ?? '';
  } catch (e) {
    error.value = e?.message || 'AI 生成失败，请检查 AI 对接配置';
  } finally {
    loading.value = false;
  }
}

async function applyFields() {
  applying.value = true;
  try {
    appliedResult.value = await documentAIApplyAPI(props.docId, { fields: collectFields() });
    ElMessage.success('落单成功');
  } catch (e) {
    ElMessage.error(e?.message || '落单失败');
  } finally {
    applying.value = false;
  }
}

async function downloadPdf() {
  const r = appliedResult.value;
  if (!r) return;
  try {
    await openPrintDocument(() => printAPI(r.printDocType, r.bizId));
  } catch (e) {
    ElMessage.error(e?.message || '打印失败，请重试');
  }
}

async function copyFields() {
  const rows = fieldKeys.value
    .filter(
      (k) => editable[k] !== null && editable[k] !== undefined && String(editable[k]).trim() !== ''
    )
    .map((k) => `${labelOf(k)}: ${String(editable[k]).trim()}`);
  try {
    await navigator.clipboard.writeText(rows.join('\n'));
    ElMessage.success('已复制字段到剪贴板');
  } catch {
    ElMessage.warning('复制失败，请手动选择复制');
  }
}
</script>

<style scoped>
.gen-wrap {
  height: 100%;
  display: flex;
  flex-direction: column;
}
.gen-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.gen-type {
  font-weight: 600;
  color: #303133;
}
.gen-label {
  font-weight: 600;
  margin: 8px 0;
  color: #303133;
}
.fields-box {
  flex: 1;
  overflow: auto;
  border: 1px solid #ebeef5;
  border-radius: 6px;
  padding: 8px 14px;
}
.field-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 0;
  border-bottom: 1px dashed #ebeef5;
}
.field-item:last-child {
  border-bottom: none;
}
.field-name {
  width: 116px;
  flex-shrink: 0;
  color: #606266;
  font-size: 13px;
  display: flex;
  align-items: center;
  gap: 4px;
}
.miss-tag {
  transform: scale(0.85);
}
.apply-result {
  margin-top: 14px;
}
.gen-foot {
  margin-top: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.gen-tip {
  color: #909399;
  font-size: 12px;
}
</style>
