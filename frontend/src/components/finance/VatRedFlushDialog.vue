<template>
  <el-dialog
    :model-value="modelValue"
    title="数电票红字冲红"
    width="540px"
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <template v-if="invoice">
      <el-alert
        type="warning"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
        title="已正式开具的数电票不可直接作废。全额红冲后将自动释放关联费用的已开票锁定，允许重新开票。"
      />
      <el-descriptions
        :column="2"
        border
        size="small"
        style="margin-bottom: 14px"
      >
        <el-descriptions-item label="内部单号">{{ invoice.invoiceNo }}</el-descriptions-item>
        <el-descriptions-item label="20位发票号">{{
          invoice.taxInvoiceNo || '-'
        }}</el-descriptions-item>
        <el-descriptions-item label="原价税合计"
          >¥{{ money(invoice.totalAmount) }}</el-descriptions-item
        >
        <el-descriptions-item label="剩余可红冲">
          <b style="color: var(--el-color-danger)">¥{{ money(remaining) }}</b>
        </el-descriptions-item>
      </el-descriptions>

      <el-form
        :model="form"
        label-width="100px"
      >
        <el-form-item label="红冲方式">
          <el-radio-group v-model="form.redType">
            <el-radio value="full">全额红冲（释放费用）</el-radio>
            <el-radio value="partial">部分红冲</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item
          v-if="form.redType === 'partial'"
          label="红冲金额(¥)"
        >
          <el-input-number
            v-model="form.amount"
            :min="0.01"
            :max="remaining"
            :precision="2"
            style="width: 220px"
          />
        </el-form-item>
        <el-form-item label="红冲原因">
          <el-select
            v-model="form.redReasonCode"
            style="width: 220px"
          >
            <el-option
              label="01 - 开票有误"
              value="01"
            />
            <el-option
              label="02 - 销货退回"
              value="02"
            />
            <el-option
              label="03 - 服务中止"
              value="03"
            />
            <el-option
              label="04 - 销售折让"
              value="04"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="备注说明">
          <el-input
            v-model="form.remark"
            type="textarea"
            :rows="2"
            placeholder="填写红冲业务原因"
          />
        </el-form-item>
      </el-form>
    </template>
    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button
        type="danger"
        :loading="submitting"
        @click="submit"
        >确认红冲</el-button
      >
    </template>
  </el-dialog>
</template>

<script setup>
import { reactive, ref, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { vatAPI } from '@/api';
import { money } from '@/utils/dicts';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  invoice: { type: Object, default: null },
});
const emit = defineEmits(['update:modelValue', 'done']);

const submitting = ref(false);
const form = reactive({ redType: 'full', redReasonCode: '01', amount: 0, remark: '' });

const remaining = computed(() => {
  if (!props.invoice) return 0;
  return Number(
    (Number(props.invoice.totalAmount || 0) - Number(props.invoice.redFlushedAmount || 0)).toFixed(
      2
    )
  );
});

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      form.redType = 'full';
      form.redReasonCode = '01';
      form.amount = remaining.value;
      form.remark = '';
    }
  }
);

async function submit() {
  if (!props.invoice) return;
  submitting.value = true;
  try {
    const res = await vatAPI.redFlush(props.invoice.id, {
      redType: form.redType,
      redReasonCode: form.redReasonCode,
      amount: form.redType === 'partial' ? form.amount : remaining.value,
      remark: form.remark,
    });
    ElMessage.success(
      `红冲成功，已生成红字发票 ${res.redInvoice?.taxInvoiceNo || res.redInvoice?.invoiceNo || ''}`
    );
    emit('update:modelValue', false);
    emit('done');
  } catch {
    /* interceptor */
  } finally {
    submitting.value = false;
  }
}
</script>
