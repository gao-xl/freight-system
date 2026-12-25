<template>
  <el-dialog
    :model-value="modelValue"
    title="发起财务费用更改单"
    width="760px"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <el-alert
      type="info"
      show-icon
      :closable="false"
      style="margin-bottom: 14px"
      title="审批通过后不动历史记录，统一在目标开放账期按同方向正/负差额追加调整费用；若毛利由盈转亏或涉及已封账年度，将自动升级经理终审。"
    />
    <el-form
      label-width="96px"
      size="small"
    >
      <el-row :gutter="12">
        <el-col :span="12">
          <el-form-item label="关联订单">
            <b>{{ orderNo || `#${orderId}` }}</b>
          </el-form-item>
        </el-col>
        <el-col :span="12">
          <el-form-item label="目标落账账期">
            <el-input
              v-model="form.targetPeriodCode"
              placeholder="留空自动选当前开放账期（YYYY-MM）"
            />
          </el-form-item>
        </el-col>
      </el-row>
      <el-form-item
        label="更改原因"
        required
      >
        <el-input
          v-model="form.reason"
          type="textarea"
          :rows="2"
          placeholder="请详细说明调整背景与依据（必填）"
        />
      </el-form-item>
    </el-form>

    <div
      style="display: flex; justify-content: space-between; align-items: center; margin: 10px 0 6px"
    >
      <b>更改明细行</b>
      <el-button
        size="small"
        type="primary"
        plain
        @click="addRow"
        >+ 添加明细行</el-button
      >
    </div>

    <el-table
      :data="form.items"
      border
      size="small"
    >
      <el-table-column
        label="动作"
        width="105"
      >
        <template #default="{ row }">
          <el-select
            v-model="row.action"
            size="small"
            @change="onActionChange(row)"
          >
            <el-option
              label="增补"
              value="add"
            />
            <el-option
              label="调增"
              value="increase"
            />
            <el-option
              label="调减"
              value="decrease"
            />
            <el-option
              label="作废"
              value="void"
            />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column
        label="原费用 / 方向"
        min-width="210"
      >
        <template #default="{ row }">
          <el-select
            v-if="row.action !== 'add'"
            v-model="row.originalFinanceRecordId"
            size="small"
            placeholder="选择原费用"
            style="width: 100%"
            @change="onSelectOrig(row)"
          >
            <el-option
              v-for="f in adjustableFees"
              :key="f.id"
              :label="`#${f.id} ${f.direction === 'receivable' ? '应收' : '应付'} ${f.description || f.category} (${f.currency} ${f.amount})`"
              :value="f.id"
            />
          </el-select>
          <div
            v-else
            style="display: flex; gap: 6px"
          >
            <el-select
              v-model="row.direction"
              size="small"
              style="width: 82px"
            >
              <el-option
                label="应收"
                value="receivable"
              />
              <el-option
                label="应付"
                value="payable"
              />
            </el-select>
            <el-input
              v-model="row.description"
              size="small"
              placeholder="费用说明"
            />
          </div>
        </template>
      </el-table-column>
      <el-table-column
        label="币种"
        width="84"
      >
        <template #default="{ row }">
          <el-select
            v-model="row.currency"
            size="small"
            :disabled="row.action !== 'add'"
          >
            <el-option
              v-for="c in ['CNY', 'USD', 'EUR', 'HKD', 'JPY']"
              :key="c"
              :label="c"
              :value="c"
            />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column
        label="调整后金额"
        width="128"
      >
        <template #default="{ row }">
          <el-input-number
            v-model="row.targetAmount"
            size="small"
            :min="0"
            :precision="2"
            :disabled="row.action === 'void'"
            :controls="false"
            style="width: 100%"
          />
        </template>
      </el-table-column>
      <el-table-column
        label="差额预览"
        width="110"
        align="right"
      >
        <template #default="{ row }">
          <span
            :style="{
              color: previewDelta(row) < 0 ? 'var(--danger)' : 'var(--success)',
              fontWeight: 600,
            }"
          >
            {{ previewDelta(row) > 0 ? '+' : '' }}{{ previewDelta(row).toFixed(2) }}
          </span>
        </template>
      </el-table-column>
      <el-table-column
        width="56"
        align="center"
      >
        <template #default="{ $index }">
          <el-button
            link
            type="danger"
            :disabled="form.items.length <= 1"
            @click="form.items.splice($index, 1)"
          >
            删
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      <el-button @click="$emit('update:modelValue', false)">取消</el-button>
      <el-button
        type="primary"
        :loading="submitting"
        @click="submit"
        >提交审批</el-button
      >
    </template>
  </el-dialog>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { feeChangeOrderAPI } from '@/api';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  orderId: { type: [Number, String], default: null },
  orderNo: { type: String, default: '' },
  fees: { type: Array, default: () => [] },
});
const emit = defineEmits(['update:modelValue', 'submitted']);

const submitting = ref(false);
const form = reactive({
  targetPeriodCode: '',
  reason: '',
  items: [],
});

const adjustableFees = computed(() =>
  (props.fees || []).filter((f) => f && f.recordType !== 'reversal' && f.reverseRef == null)
);

function makeEmptyRow() {
  return {
    action: adjustableFees.value.length ? 'increase' : 'add',
    originalFinanceRecordId: adjustableFees.value[0]?.id || null,
    direction: adjustableFees.value[0]?.direction || 'payable',
    description: '',
    currency: adjustableFees.value[0]?.currency || 'CNY',
    originalAmount: Number(adjustableFees.value[0]?.amount || 0),
    targetAmount: Number(adjustableFees.value[0]?.amount || 0),
  };
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      form.targetPeriodCode = '';
      form.reason = '';
      form.items = [makeEmptyRow()];
    }
  }
);

function addRow() {
  form.items.push(makeEmptyRow());
}

function onActionChange(row) {
  if (row.action === 'add') {
    row.originalFinanceRecordId = null;
    row.originalAmount = 0;
  } else if (row.action === 'void') {
    row.targetAmount = 0;
  }
}

function onSelectOrig(row) {
  const f = adjustableFees.value.find((x) => x.id === row.originalFinanceRecordId);
  if (!f) return;
  row.direction = f.direction;
  row.currency = f.currency || 'CNY';
  row.originalAmount = Number(f.amount || 0);
  row.targetAmount = row.action === 'void' ? 0 : Number(f.amount || 0);
}

function previewDelta(row) {
  const orig = Number(row.originalAmount || 0);
  const target = Number(row.targetAmount || 0);
  if (row.action === 'add') return target;
  if (row.action === 'void') return -orig;
  return target - orig;
}

async function submit() {
  if (!props.orderId) return ElMessage.warning('缺少订单 ID');
  if (!form.reason.trim()) return ElMessage.warning('请填写更改原因');
  submitting.value = true;
  try {
    await feeChangeOrderAPI.create({
      orderId: Number(props.orderId),
      targetPeriodCode: form.targetPeriodCode.trim() || null,
      reason: form.reason.trim(),
      items: form.items.map((it) => ({
        action: it.action,
        originalFinanceRecordId: it.action === 'add' ? null : it.originalFinanceRecordId,
        direction: it.direction,
        description: it.description,
        currency: it.currency,
        targetAmount: it.action === 'void' ? 0 : Number(it.targetAmount || 0),
      })),
    });
    ElMessage.success('费用更改单已提交，等待审批');
    emit('update:modelValue', false);
    emit('submitted');
  } finally {
    submitting.value = false;
  }
}
</script>
