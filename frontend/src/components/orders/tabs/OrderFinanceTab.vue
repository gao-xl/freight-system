<template>
  <div class="tab-grid">
    <el-alert
      v-if="isReleaseLocked"
      type="warning"
      show-icon
      :closable="false"
      title="本订单已批准/交付放单，费用金额与币种已受保护锁定（如需调整请先撤销放单批准或使用红字冲销）"
    />

    <!-- 操作栏 + 单票收付汇总 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">单票应收应付明细</h3>
          <span class="card-sub">
            支持单价 × 数量自动计价、费用模板套用、锁费防篡改与红字冲销
          </span>
        </div>
        <div class="head-btns">
          <el-button
            :disabled="!canLockOrder"
            @click="lockOrderFees"
          >
            整票锁费
          </el-button>
          <el-button
            type="warning"
            plain
            @click="coDialog = true"
          >
            发起更改单
          </el-button>
          <el-button
            type="primary"
            :disabled="isReleaseLocked"
            @click="openAddDialog"
          >
            + 新增费用
          </el-button>
        </div>
      </div>

      <!-- 应收表（操作岗脱敏时隐藏对客卖价，保留下方应付成本录入） -->
      <MaskedBlock>
        <div class="sub-label">应收费用 (AR) · {{ receivables.length }} 笔</div>
        <el-table
          :data="receivables"
          border
          size="small"
          style="margin-bottom: 16px"
        >
          <el-table-column
            label="类别"
            width="110"
          >
            <template #default="{ row }">{{ FIN_CATEGORY[row.category] || row.category }}</template>
          </el-table-column>
          <el-table-column
            prop="description"
            label="费用名称"
            min-width="150"
          />
          <el-table-column
            label="计价明细"
            width="145"
          >
            <template #default="{ row }">
              <span
                v-if="row.unitPrice"
                class="tabular-nums"
              >
                {{ row.unitPrice }} × {{ row.quantity || 1 }} {{ row.unitType || '票' }}
              </span>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column
            label="金额"
            width="130"
            align="right"
          >
            <template #default="{ row }">
              <span class="tabular-nums">{{ money(row.amount, row.currency) }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="已收 / 状态"
            width="155"
          >
            <template #default="{ row }">
              <span class="tabular-nums">{{ money(row.paidAmount || 0) }} · </span>
              <el-tag
                size="small"
                :type="FIN_STATUS[row.status]?.type || 'info'"
              >
                {{ FIN_STATUS[row.status]?.text || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="锁费"
            width="82"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.feeStatus === 'locked' ? 'warning' : 'info'"
                effect="plain"
              >
                {{ row.feeStatus === 'locked' ? '已锁' : '草稿' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="210"
            align="right"
          >
            <template #default="{ row }">
              <el-button
                v-if="row.feeStatus !== 'locked'"
                link
                type="warning"
                @click="toggleLock(row, true)"
              >
                锁定
              </el-button>
              <el-button
                v-else
                link
                @click="toggleLock(row, false)"
              >
                解锁
              </el-button>
              <el-button
                v-if="row.status !== 'paid' && row.status !== 'waived'"
                link
                type="primary"
                @click="openWriteoff(row)"
              >
                核销
              </el-button>
              <el-button
                v-if="row.status !== 'paid' && row.status !== 'waived' && !row.reverseRef"
                link
                type="danger"
                @click="reverseFee(row)"
              >
                红冲
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </MaskedBlock>

      <!-- 应付表 -->
      <div class="sub-label">应付成本 (AP) · {{ payables.length }} 笔</div>
      <el-table
        :data="payables"
        border
        size="small"
      >
        <el-table-column
          label="类别"
          width="110"
        >
          <template #default="{ row }">{{ FIN_CATEGORY[row.category] || row.category }}</template>
        </el-table-column>
        <el-table-column
          prop="description"
          label="费用名称"
          min-width="150"
        />
        <el-table-column
          label="计价明细"
          width="145"
        >
          <template #default="{ row }">
            <span
              v-if="row.unitPrice"
              class="tabular-nums"
            >
              {{ row.unitPrice }} × {{ row.quantity || 1 }} {{ row.unitType || '票' }}
            </span>
            <span v-else>-</span>
          </template>
        </el-table-column>
        <el-table-column
          label="金额"
          width="130"
          align="right"
        >
          <template #default="{ row }">
            <span class="tabular-nums">{{ money(row.amount, row.currency) }}</span>
          </template>
        </el-table-column>
        <el-table-column
          label="已付 / 状态"
          width="155"
        >
          <template #default="{ row }">
            <span class="tabular-nums">{{ money(row.paidAmount || 0) }} · </span>
            <el-tag
              size="small"
              :type="FIN_STATUS[row.status]?.type || 'info'"
            >
              {{ FIN_STATUS[row.status]?.text || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="锁费"
          width="82"
        >
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="row.feeStatus === 'locked' ? 'warning' : 'info'"
              effect="plain"
            >
              {{ row.feeStatus === 'locked' ? '已锁' : '草稿' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          width="210"
          align="right"
        >
          <template #default="{ row }">
            <el-button
              v-if="row.feeStatus !== 'locked'"
              link
              type="warning"
              @click="toggleLock(row, true)"
            >
              锁定
            </el-button>
            <el-button
              v-else
              link
              @click="toggleLock(row, false)"
            >
              解锁
            </el-button>
            <el-button
              v-if="row.status !== 'paid' && row.status !== 'waived'"
              link
              type="primary"
              @click="openWriteoff(row)"
            >
              核销
            </el-button>
            <el-button
              v-if="row.status !== 'paid' && row.status !== 'waived' && !row.reverseRef"
              link
              type="danger"
              @click="reverseFee(row)"
            >
              红冲
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新增费用弹窗 -->
    <el-dialog
      v-model="addDialog"
      title="新增单票费用（支持单价 × 数量）"
      width="540px"
    >
      <el-form
        :model="feeForm"
        label-width="95px"
      >
        <el-form-item
          v-if="templates.length"
          label="快速套用模板"
        >
          <el-select
            placeholder="选择常用费用模板（可选）"
            clearable
            style="width: 100%"
            @change="applyTemplate"
          >
            <el-option
              v-for="t in templates"
              :key="t.id"
              :label="`${t.name} (${t.direction === 'receivable' ? '应收' : '应付'} · ${t.defaultAmount || 0} ${t.currency || 'USD'})`"
              :value="t.id"
            />
          </el-select>
        </el-form-item>
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="方向">
              <el-select
                v-model="feeForm.direction"
                style="width: 100%"
                :disabled="uiConfig.isProfitMasked"
              >
                <el-option
                  v-if="!uiConfig.isProfitMasked"
                  label="应收 AR"
                  value="receivable"
                />
                <el-option
                  label="应付 AP"
                  value="payable"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="费用类别">
              <el-select
                v-model="feeForm.category"
                style="width: 100%"
              >
                <el-option
                  v-for="(v, k) in FIN_CATEGORY"
                  :key="k"
                  :label="v"
                  :value="k"
                  :disabled="k === 'commission'"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="费用说明">
              <el-input
                v-model="feeForm.description"
                placeholder="如 海运费 Ocean Freight / 港杂费 THC"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="单价">
              <el-input-number
                v-model="feeForm.unitPrice"
                :min="0"
                :precision="2"
                style="width: 100%"
                @change="recalcFeeAmount"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="数量">
              <el-input-number
                v-model="feeForm.quantity"
                :min="0"
                :precision="2"
                style="width: 100%"
                @change="recalcFeeAmount"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="计价单位">
              <el-select
                v-model="feeForm.unitType"
                style="width: 100%"
              >
                <el-option
                  v-for="u in ['箱', '票', '吨', '方', '次']"
                  :key="u"
                  :label="u"
                  :value="u"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="合计金额">
              <el-input-number
                v-model="feeForm.amount"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="币种">
              <el-select
                v-model="feeForm.currency"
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
          <el-col :span="12">
            <el-form-item label="应收/付到期">
              <el-date-picker
                v-model="feeForm.dueDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="结算账期">
              <el-input
                v-model="feeForm.settleMonth"
                placeholder="YYYY-MM"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="addDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="savingFee"
          @click="createFee"
        >
          保存费用
        </el-button>
      </template>
    </el-dialog>

    <!-- 核销弹窗 -->
    <el-dialog
      v-model="woDialog"
      title="单笔收付核销"
      width="420px"
    >
      <el-form
        :model="woForm"
        label-width="90px"
      >
        <el-form-item label="核销金额">
          <el-input-number
            v-model="woForm.amount"
            :min="0.01"
            :precision="2"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="核销备注">
          <el-input v-model="woForm.remark" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="woDialog = false">取消</el-button>
        <el-button
          type="primary"
          @click="submitWriteoff"
        >
          确认核销
        </el-button>
      </template>
    </el-dialog>

    <FeeChangeOrderDialog
      v-model="coDialog"
      :order-id="order?.id"
      :order-no="order?.orderNo || ''"
      :fees="records"
      @submitted="onChangeOrderSubmitted"
    />
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useUiConfigStore } from '@/stores/uiConfig';
import MaskedBlock from '@/components/common/MaskedBlock.vue';
import FeeChangeOrderDialog from '@/components/finance/FeeChangeOrderDialog.vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  financeAPI,
  feeTemplateAPI,
  financeLockAPI,
  financeUnlockAPI,
  financeLockOrderFeesAPI,
  financeWriteoffAPI,
  financeReverseAPI,
} from '@/api';
import { FIN_CATEGORY, FIN_STATUS, CURRENCIES, money } from '@/utils/dicts';

const props = defineProps({
  order: { type: Object, required: true },
});
const emit = defineEmits(['refresh']);
const uiConfig = useUiConfigStore();

const records = ref([]);
const templates = ref([]);
const addDialog = ref(false);
const savingFee = ref(false);
const feeForm = ref({});
const woDialog = ref(false);
const woTargetId = ref(null);
const woForm = ref({ amount: 0, remark: '' });
const coDialog = ref(false);

async function onChangeOrderSubmitted() {
  await loadFees();
  emit('refresh');
}

const receivables = computed(() => records.value.filter((r) => r.direction === 'receivable'));
const payables = computed(() => records.value.filter((r) => r.direction === 'payable'));
const isReleaseLocked = computed(() =>
  ['approved', 'delivered'].includes(props.order?.releaseStatus)
);
const canLockOrder = computed(() => records.value.some((r) => r.feeStatus !== 'locked'));

async function loadFees() {
  if (!props.order?.id) return;
  const [res, tpl] = await Promise.all([
    financeAPI.list({ orderId: props.order.id, pageSize: 200 }).catch(() => ({ list: [] })),
    feeTemplateAPI.list().catch(() => []),
  ]);
  records.value = res?.list || [];
  templates.value = Array.isArray(tpl) ? tpl : tpl?.list || [];
}

watch(
  () => props.order?.id,
  () => loadFees(),
  { immediate: true }
);

function openAddDialog() {
  feeForm.value = {
    orderId: props.order.id,
    direction: uiConfig.isProfitMasked ? 'payable' : 'receivable',
    category: 'ocean_freight',
    description: '',
    unitPrice: 0,
    quantity: 1,
    unitType: '箱',
    amount: 0,
    currency: props.order.currency || 'USD',
    settleMonth: new Date().toISOString().slice(0, 7),
  };
  addDialog.value = true;
}

function applyTemplate(id) {
  const t = templates.value.find((x) => x.id === id);
  if (!t) return;
  feeForm.value.direction = t.direction || 'receivable';
  feeForm.value.category = t.category || 'other';
  feeForm.value.description = t.name;
  feeForm.value.unitPrice = Number(t.defaultAmount || 0);
  feeForm.value.currency = t.currency || 'USD';
  recalcFeeAmount();
}

function recalcFeeAmount() {
  const up = Number(feeForm.value.unitPrice || 0);
  const qty = Number(feeForm.value.quantity || 1);
  if (up > 0 && qty > 0) feeForm.value.amount = Number((up * qty).toFixed(2));
}

async function createFee() {
  savingFee.value = true;
  try {
    await financeAPI.create(feeForm.value);
    ElMessage.success('费用已添加');
    addDialog.value = false;
    await loadFees();
    emit('refresh');
  } finally {
    savingFee.value = false;
  }
}

async function toggleLock(row, lock) {
  if (lock) await financeLockAPI(row.id);
  else await financeUnlockAPI(row.id);
  ElMessage.success(lock ? '已锁定' : '已解锁');
  loadFees();
}

async function lockOrderFees() {
  const res = await financeLockOrderFeesAPI(props.order.id);
  ElMessage.success(`整票锁定 ${res?.lockedCount ?? 0} 条费用`);
  loadFees();
}

function openWriteoff(row) {
  woTargetId.value = row.id;
  const openAmt = Math.max(0, Number(row.amount || 0) - Number(row.paidAmount || 0));
  woForm.value = { amount: Number(openAmt.toFixed(2)), remark: '' };
  woDialog.value = true;
}

async function submitWriteoff() {
  await financeWriteoffAPI(woTargetId.value, woForm.value);
  ElMessage.success('核销成功');
  woDialog.value = false;
  await loadFees();
  emit('refresh');
}

async function reverseFee(row) {
  const { value } = await ElMessageBox.prompt('请输入红字冲销原因', '红字冲销', {
    confirmButtonText: '确认冲销',
    cancelButtonText: '取消',
    inputPlaceholder: '如：录错币种或金额',
  });
  await financeReverseAPI(row.id, { reason: value || '红字冲销' });
  ElMessage.success('已红字冲销');
  await loadFees();
  emit('refresh');
}
</script>

<style scoped>
.tab-grid {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.section-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
  gap: 12px;
}
.card-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.card-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.head-btns {
  display: flex;
  gap: 8px;
}
.sub-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}
</style>
