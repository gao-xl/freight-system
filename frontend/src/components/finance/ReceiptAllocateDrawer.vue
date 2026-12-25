<template>
  <el-drawer
    :model-value="modelValue"
    title="收款水单与跨单拆分核销"
    size="700px"
    destroy-on-close
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="drawer-wrap">
      <!-- 第一步：选择已有未核销水单 或 登记新水单 -->
      <div class="block-card">
        <div class="block-head">
          <span class="block-title">1. 选择或登记收款水单 (PaymentReceipt)</span>
          <el-button
            link
            type="primary"
            @click="createMode = !createMode"
          >
            {{ createMode ? '选择已有未核销水单' : '+ 登记新水单' }}
          </el-button>
        </div>

        <el-form
          v-if="createMode"
          :model="receiptForm"
          label-width="95px"
          size="small"
        >
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="付款客户">
                <el-select
                  v-model="receiptForm.customerId"
                  filterable
                  remote
                  :remote-method="searchCustomer"
                  placeholder="搜索客户"
                  style="width: 100%"
                >
                  <el-option
                    v-for="c in customers"
                    :key="c.id"
                    :label="`${c.name} (${c.code || c.id})`"
                    :value="c.id"
                  />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="6">
              <el-form-item label="币种">
                <el-select
                  v-model="receiptForm.currency"
                  style="width: 100%"
                >
                  <el-option
                    v-for="c in CURRENCIES"
                    :key="c.value"
                    :label="c.value"
                    :value="c.value"
                  />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="6">
              <el-form-item label="到账金额">
                <el-input-number
                  v-model="receiptForm.totalAmount"
                  :min="0.01"
                  :precision="2"
                  :controls="false"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="到账日期">
                <el-date-picker
                  v-model="receiptForm.receivedDate"
                  type="date"
                  value-format="YYYY-MM-DD"
                  style="width: 100%"
                />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="银行流水号">
                <el-input v-model="receiptForm.bankRef" />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="备注">
                <el-input v-model="receiptForm.remark" />
              </el-form-item>
            </el-col>
          </el-row>
          <div style="text-align: right">
            <el-button
              type="primary"
              :loading="creating"
              @click="createReceipt"
            >
              保存水单并加载待核销应收
            </el-button>
          </div>
        </el-form>

        <div v-else>
          <el-select
            v-model="selectedReceiptId"
            filterable
            placeholder="请选择未核销完的客户水单"
            style="width: 100%"
            @change="onSelectReceipt"
          >
            <el-option
              v-for="r in receipts"
              :key="r.id"
              :label="`${r.receiptNo} · ${r.customer?.name || '客户#' + r.customerId} · ${r.currency} 未分 ${(Number(r.totalAmount) - Number(r.allocatedAmount)).toFixed(2)}`"
              :value="r.id"
            />
          </el-select>
        </div>
      </div>

      <!-- 第二步：选择同客户同币种未结清应收单据 -->
      <div
        v-if="currentReceipt"
        class="block-card"
      >
        <div class="block-head">
          <span class="block-title">
            2. 跨单拆分核销（水单 {{ currentReceipt.receiptNo }} · {{ currentReceipt.currency }}）
          </span>
          <span
            class="remain-badge tabular-nums"
            :class="{ over: overAllocated }"
          >
            水单可分余额: {{ remainingReceiptAmt.toFixed(2) }} · 本次拟分:
            {{ currentAllocateTotal.toFixed(2) }}
          </span>
        </div>

        <el-table
          :data="openReceivables"
          border
          size="small"
          max-height="340"
        >
          <el-table-column
            label="订单号"
            width="135"
          >
            <template #default="{ row }">{{ row.order?.orderNo || `#${row.orderId}` }}</template>
          </el-table-column>
          <el-table-column
            prop="description"
            label="费用说明"
            min-width="130"
            show-overflow-tooltip
          />
          <el-table-column
            label="未收余额"
            width="110"
            align="right"
          >
            <template #default="{ row }">
              <span class="tabular-nums">{{ row.openAmount.toFixed(2) }} {{ row.currency }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="本次核销"
            width="180"
          >
            <template #default="{ row }">
              <div style="display: flex; gap: 6px; align-items: center">
                <el-input-number
                  v-model="row.allocAmount"
                  :min="0"
                  :max="row.openAmount"
                  :precision="2"
                  :controls="false"
                  size="small"
                  style="width: 110px"
                />
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="fillMax(row)"
                >
                  全额填入
                </el-button>
              </div>
            </template>
          </el-table-column>
        </el-table>

        <div class="foot-actions">
          <el-button
            type="primary"
            :disabled="overAllocated || currentAllocateTotal <= 0"
            :loading="allocating"
            @click="submitAllocate"
          >
            确认拆分核销 ({{ currentAllocateTotal.toFixed(2) }} {{ currentReceipt.currency }})
          </el-button>
        </div>
      </div>
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { receiptAPI, customerAPI, financeAPI } from '@/api';
import { CURRENCIES } from '@/utils/dicts';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'allocated']);

const createMode = ref(false);
const creating = ref(false);
const allocating = ref(false);

const customers = ref([]);
const receipts = ref([]);
const selectedReceiptId = ref(null);
const currentReceipt = ref(null);
const openReceivables = ref([]);

const receiptForm = ref({
  customerId: null,
  currency: 'USD',
  totalAmount: 0,
  receivedDate: new Date().toISOString().slice(0, 10),
  bankRef: '',
  remark: '',
});

const remainingReceiptAmt = computed(() => {
  if (!currentReceipt.value) return 0;
  return Math.max(
    0,
    Number(currentReceipt.value.totalAmount || 0) -
      Number(currentReceipt.value.allocatedAmount || 0)
  );
});

const currentAllocateTotal = computed(() =>
  openReceivables.value.reduce((s, r) => s + Number(r.allocAmount || 0), 0)
);

const overAllocated = computed(
  () => currentAllocateTotal.value > remainingReceiptAmt.value + 0.001
);

async function searchCustomer(keyword) {
  const res = await customerAPI.list({
    page: 1,
    pageSize: 20,
    status: 'active',
    keyword: keyword || undefined,
  });
  customers.value = res?.list || [];
}

async function loadReceipts() {
  const res = await receiptAPI
    .list({ unallocatedOnly: '1', pageSize: 50 })
    .catch(() => ({ list: [] }));
  receipts.value = res?.list || [];
}

async function loadOpenReceivables(receipt) {
  if (!receipt) {
    openReceivables.value = [];
    return;
  }
  const res = await financeAPI.list({
    direction: 'receivable',
    currency: receipt.currency,
    pageSize: 150,
  });
  const rows = (res?.list || []).filter((r) => {
    if (r.status === 'paid' || r.status === 'waived') return false;
    if (
      receipt.customerId &&
      r.order?.customerId &&
      Number(r.order.customerId) !== Number(receipt.customerId)
    ) {
      return false;
    }
    return Number(r.amount || 0) - Number(r.paidAmount || 0) > 0.001;
  });
  openReceivables.value = rows.map((r) => ({
    ...r,
    openAmount: Number((Number(r.amount || 0) - Number(r.paidAmount || 0)).toFixed(2)),
    allocAmount: 0,
  }));
}

function onSelectReceipt(id) {
  const found = receipts.value.find((r) => r.id === id) || null;
  currentReceipt.value = found;
  loadOpenReceivables(found);
}

async function createReceipt() {
  creating.value = true;
  try {
    const created = await receiptAPI.create(receiptForm.value);
    ElMessage.success(`水单 ${created.receiptNo || ''} 登记成功`);
    await loadReceipts();
    selectedReceiptId.value = created.id;
    currentReceipt.value = created;
    createMode.value = false;
    await loadOpenReceivables(created);
  } finally {
    creating.value = false;
  }
}

function fillMax(row) {
  const otherAllocated = openReceivables.value
    .filter((r) => r.id !== row.id)
    .reduce((s, r) => s + Number(r.allocAmount || 0), 0);
  const avail = Math.max(0, Number((remainingReceiptAmt.value - otherAllocated).toFixed(2)));
  row.allocAmount = Math.min(row.openAmount, avail);
}

async function submitAllocate() {
  const items = openReceivables.value
    .filter((r) => Number(r.allocAmount) > 0)
    .map((r) => ({ financeRecordId: r.id, amount: Number(r.allocAmount) }));
  if (!items.length) return ElMessage.warning('请填写至少一笔核销金额');
  allocating.value = true;
  try {
    const res = await receiptAPI.allocate(currentReceipt.value.id, { allocations: items });
    ElMessage.success(res?.msg || '水单拆分核销成功');
    emit('allocated');
    emit('update:modelValue', false);
  } finally {
    allocating.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    currentReceipt.value = null;
    selectedReceiptId.value = null;
    openReceivables.value = [];
    searchCustomer('');
    loadReceipts();
  }
);
</script>

<style scoped>
.drawer-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.block-card {
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 14px 16px;
}
.block-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  gap: 8px;
}
.block-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.remain-badge {
  font-size: 12px;
  font-weight: 600;
  color: var(--brand-primary);
}
.remain-badge.over {
  color: var(--danger);
}
.foot-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
</style>
