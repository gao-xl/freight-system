<template>
  <el-dialog
    :model-value="modelValue"
    title="跨订单合票 / 数电票智能开具"
    width="880px"
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <div class="ff-grid">
      <el-select
        v-model="customerId"
        filterable
        remote
        :remote-method="searchCustomers"
        :loading="customerLoading"
        placeholder="选择客户（自动带出跨订单全部未开票应收费用）"
        style="width: 280px"
        @change="onCustomerChange"
      >
        <el-option
          v-for="c in customerOptions"
          :key="c.id"
          :label="`${c.name}${c.taxNo ? ' (' + c.taxNo.slice(-6) + ')' : ''}`"
          :value="c.id"
        />
      </el-select>

      <el-select
        v-model="sellerTitleId"
        clearable
        placeholder="销方抬头（默认）"
        style="width: 200px"
      >
        <el-option
          v-for="t in titleOptions"
          :key="t.id"
          :label="`${t.titleName}${t.isDefault ? ' (默认)' : ''}`"
          :value="t.id"
        />
      </el-select>

      <el-select
        v-model="vatInvoiceType"
        style="width: 140px"
      >
        <el-option
          label="数电专票"
          value="vat_special"
        />
        <el-option
          label="数电普票"
          value="vat_normal"
        />
      </el-select>

      <el-input-number
        v-model="exchangeRateOverride"
        :min="0"
        :precision="4"
        :step="0.01"
        placeholder="汇率(留空自动)"
        style="width: 150px"
      />
    </div>

    <div class="ff-options">
      <el-checkbox v-model="allowAutoSplit">自动拆票（免税项拆普票 / 超单张限额拆分）</el-checkbox>
      <el-checkbox v-model="autoIssue">生成后立即调用通道 API 开票</el-checkbox>
      <el-input
        v-model="customRemark"
        placeholder="附加备注（可选，自动拼装订单/提单/航次/原币汇率）"
        style="width: 300px"
      />
    </div>

    <el-table
      :data="fees"
      v-loading="feesLoading"
      size="small"
      stripe
      border
      max-height="240"
      @selection-change="(rows) => (selectedFees = rows)"
    >
      <el-table-column
        type="selection"
        width="40"
      />
      <el-table-column
        prop="orderNo"
        label="订单号"
        width="145"
      />
      <el-table-column
        prop="description"
        label="费用说明"
        min-width="160"
      />
      <el-table-column
        label="类别"
        width="105"
      >
        <template #default="{ row }">{{ dictText(FIN_CATEGORY, row.category) }}</template>
      </el-table-column>
      <el-table-column
        label="税率"
        width="75"
        align="center"
      >
        <template #default="{ row }">{{ taxRateLabel(row.category, row.transportScope) }}</template>
      </el-table-column>
      <el-table-column
        label="原币金额"
        width="125"
        align="right"
      >
        <template #default="{ row }">{{ row.currency }} {{ money(row.amount) }}</template>
      </el-table-column>
    </el-table>

    <div
      v-if="previewResult"
      class="preview-box"
    >
      <div class="preview-title">
        拆票计划预览：预计生成 <b>{{ previewResult.planCount }}</b> 张人民币（CNY）数电票
      </div>
      <div
        v-for="(p, idx) in previewResult.plans"
        :key="idx"
        class="plan-card"
      >
        <div class="plan-head">
          <el-tag
            :type="p.vatInvoiceType === 'vat_special' ? 'primary' : 'success'"
            size="small"
          >
            第 {{ idx + 1 }} 张 · {{ p.vatInvoiceType === 'vat_special' ? '数电专票' : '数电普票' }}
          </el-tag>
          <span
            v-if="p.splitReason"
            class="split-reason"
            >{{ p.splitReason }}</span
          >
          <span class="plan-amt">
            不含税 ¥{{ money(p.amount) }} + 税额 ¥{{ money(p.taxAmount) }} =
            <b>¥{{ money(p.totalAmount) }}</b>
          </span>
        </div>
        <div
          v-if="p.invoiceRemark"
          class="plan-remark"
        >
          票面备注：{{ p.invoiceRemark }}
        </div>
        <el-alert
          v-if="p.compliance && !p.compliance.ok"
          type="error"
          :closable="false"
          :title="p.compliance.errors.join('；')"
          style="margin-top: 6px"
        />
      </div>
    </div>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button
        :loading="previewing"
        :disabled="!selectedFees.length"
        @click="doPreview"
        >预览拆票与 CNY 折算</el-button
      >
      <el-button
        type="primary"
        :loading="saving"
        :disabled="!selectedFees.length"
        @click="doSubmit"
        >{{ autoIssue ? '生成并立即开票' : '生成数电票草稿' }}</el-button
      >
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { customerAPI, orderAPI, financeAPI, vatAPI } from '@/api';
import request from '@/api/request';
import { FIN_CATEGORY, dictText, money } from '@/utils/dicts';
import { taxRateLabel } from '@/utils/taxRate';

const props = defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue', 'done']);

const customerLoading = ref(false);
const customerOptions = ref([]);
const titleOptions = ref([]);
const customerId = ref(null);
const sellerTitleId = ref(null);
const vatInvoiceType = ref('vat_special');
const exchangeRateOverride = ref(null);
const allowAutoSplit = ref(true);
const autoIssue = ref(false);
const customRemark = ref('');

const feesLoading = ref(false);
const fees = ref([]);
const selectedFees = ref([]);
const previewing = ref(false);
const previewResult = ref(null);
const saving = ref(false);

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      previewResult.value = null;
      selectedFees.value = [];
      fees.value = [];
      customerId.value = null;
      searchCustomers('');
      try {
        titleOptions.value = (await request.get('/invoice-titles')) || [];
        const def = titleOptions.value.find((t) => t.isDefault);
        if (def) sellerTitleId.value = def.id;
      } catch {
        titleOptions.value = [];
      }
    }
  }
);

async function searchCustomers(keyword) {
  customerLoading.value = true;
  try {
    const d = await customerAPI.list({ pageSize: 50, keyword: keyword || undefined });
    customerOptions.value = d.list || [];
  } finally {
    customerLoading.value = false;
  }
}

async function onCustomerChange(cid) {
  fees.value = [];
  selectedFees.value = [];
  previewResult.value = null;
  if (!cid) return;
  const c = customerOptions.value.find((x) => x.id === cid);
  if (c?.defaultVatType) vatInvoiceType.value = c.defaultVatType;

  feesLoading.value = true;
  try {
    const ordersRes = await orderAPI.list({ customerId: cid, pageSize: 100 });
    const orders = ordersRes.list || [];
    const allFees = [];
    for (const o of orders) {
      const fr = await financeAPI.list({ orderId: o.id, pageSize: 200 });
      (fr.list || [])
        .filter(
          (f) =>
            f.direction === 'receivable' &&
            !f.invoiceNo &&
            Number(f.amount) > 0 &&
            f.category !== 'commission'
        )
        .forEach((f) => allFees.push({ ...f, orderNo: o.orderNo }));
    }
    fees.value = allFees;
    if (!allFees.length) ElMessage.info('该客户名下暂无未开票的应收费用');
  } finally {
    feesLoading.value = false;
  }
}

function buildPayload(dryRun) {
  return {
    customerId: customerId.value,
    feeIds: selectedFees.value.map((f) => f.id),
    sellerTitleId: sellerTitleId.value || undefined,
    vatInvoiceType: vatInvoiceType.value,
    exchangeRateOverride: exchangeRateOverride.value > 0 ? exchangeRateOverride.value : undefined,
    allowAutoSplit: allowAutoSplit.value,
    autoIssue: dryRun ? false : autoIssue.value,
    customRemark: customRemark.value || undefined,
    dryRun,
  };
}

async function doPreview() {
  previewing.value = true;
  try {
    previewResult.value = await vatAPI.fromFeesVat(buildPayload(true));
  } finally {
    previewing.value = false;
  }
}

async function doSubmit() {
  saving.value = true;
  try {
    const res = await vatAPI.fromFeesVat(buildPayload(false));
    ElMessage.success(`已生成 ${res.count} 张数电票${autoIssue.value ? '并提交通道处理' : '草稿'}`);
    emit('update:modelValue', false);
    emit('done');
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.ff-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 10px;
}
.ff-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-bottom: 12px;
}
.preview-box {
  margin-top: 14px;
  padding: 12px;
  border-radius: 8px;
  background: var(--surface-bg, #f8fafc);
  border: 1px solid var(--border-subtle, #e2e8f0);
}
.preview-title {
  font-size: 13px;
  margin-bottom: 8px;
}
.plan-card {
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 8px 12px;
  margin-bottom: 8px;
}
.plan-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.split-reason {
  font-size: 12px;
  color: #64748b;
}
.plan-amt {
  margin-left: auto;
  font-size: 13px;
}
.plan-remark {
  margin-top: 6px;
  font-size: 12px;
  color: #475569;
}
</style>
