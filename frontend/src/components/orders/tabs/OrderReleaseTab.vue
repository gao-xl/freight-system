<template>
  <div class="tab-grid">
    <!-- 客户信用/逾期预警 -->
    <el-alert
      v-if="credit && (credit.isOverCredit || credit.hasOverdue || credit.warningMessage)"
      :type="credit.isOverCredit ? 'error' : 'warning'"
      show-icon
      :closable="false"
      :title="`客户信用与回款提示：${credit.warningMessage}`"
    />

    <!-- 放单决策与分币种应收评估 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">放单控制与交付跟踪</h3>
          <span class="card-sub">
            当前状态：<b>{{ releaseText(order.releaseStatus) }}</b> ·
            未收核销完可自动批复，有欠款需经理审批
          </span>
        </div>
        <div class="head-btns">
          <el-button
            v-if="['none', 'pending'].includes(order.releaseStatus || 'none') && !latestPending"
            type="primary"
            @click="applyDialog = true"
          >
            申请放单
          </el-button>
          <el-button
            v-if="latestPending && canApproveRelease"
            type="success"
            @click="decideRelease(latestPending.id, true)"
          >
            批准放单
          </el-button>
          <el-button
            v-if="latestPending && canApproveRelease"
            type="danger"
            plain
            @click="decideRelease(latestPending.id, false)"
          >
            驳回申请
          </el-button>
          <el-button
            v-if="order.releaseStatus === 'approved'"
            type="primary"
            @click="deliverDialog = true"
          >
            登记实际交付
          </el-button>
          <el-button
            v-if="order.releaseStatus === 'approved' && canApproveRelease"
            type="warning"
            plain
            @click="revokeRelease"
          >
            撤销放单批准
          </el-button>
        </div>
      </div>

      <div class="currency-strip">
        <div
          v-for="item in currencyBalances"
          :key="item.currency"
          class="cur-box"
        >
          <span class="c-cur">{{ item.currency }}</span>
          <span class="c-bal tabular-nums">未收 <ProfitValue :value="money(item.balance)" /></span>
          <span class="c-sub tabular-nums"
            >应收 <ProfitValue :value="money(item.total)" /> / 已收
            <ProfitValue :value="money(item.paid)"
          /></span>
        </div>
        <div
          v-if="!currencyBalances.length"
          class="muted"
        >
          暂无本单应收费用明细
        </div>
      </div>
    </div>

    <!-- 放单流转记录 -->
    <div class="section-card">
      <div class="card-head">
        <h3 class="card-title">放单申请 / 审批 / 撤销 / 交付台账</h3>
      </div>
      <el-table
        :data="records"
        border
        size="small"
      >
        <el-table-column
          prop="releaseNo"
          label="放单号"
          width="150"
        />
        <el-table-column
          prop="releaseType"
          label="放单方式"
          width="100"
        />
        <el-table-column
          label="审批状态"
          width="105"
        >
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="approvalTagType(row.approvalStatus)"
            >
              {{ approvalText(row.approvalStatus) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          prop="operatorName"
          label="申请人"
          width="100"
        />
        <el-table-column
          label="审批/撤销/交付摘要"
          min-width="260"
        >
          <template #default="{ row }">
            <div v-if="row.deliveredAt">
              已交付 ({{ row.deliveryMethod }} {{ row.deliveryRef || '' }}) ·
              {{ fmtTime(row.deliveredAt) }}
            </div>
            <div v-else-if="row.revokedAt">
              已撤销 ({{ row.revokeReason }}) · {{ fmtTime(row.revokedAt) }}
            </div>
            <div v-else-if="row.approvedAt">
              审批人 {{ row.approverName || '-' }} · {{ row.reviewRemark || '已批准' }}
            </div>
            <div v-else>{{ row.applyRemark || '等待人工核验' }}</div>
          </template>
        </el-table-column>
        <el-table-column
          label="申请时间"
          width="155"
        >
          <template #default="{ row }">{{ fmtTime(row.createdAt) }}</template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 申请放单弹窗 -->
    <el-dialog
      v-model="applyDialog"
      title="发起放单申请"
      width="440px"
    >
      <el-form
        :model="applyForm"
        label-width="90px"
      >
        <el-form-item label="放单方式">
          <el-select
            v-model="applyForm.releaseType"
            style="width: 100%"
          >
            <el-option
              label="电放 (Telex Release)"
              value="telex"
            />
            <el-option
              label="正本提单 (Original B/L)"
              value="original"
            />
            <el-option
              label="海运单 (Sea Waybill)"
              value="seaway"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="申请说明">
          <el-input
            v-model="applyForm.remark"
            type="textarea"
            :rows="2"
            placeholder="如客户水单已到待认领"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="applyDialog = false">取消</el-button>
        <el-button
          type="primary"
          @click="submitApply"
        >
          提交申请
        </el-button>
      </template>
    </el-dialog>

    <!-- 登记交付凭证弹窗 -->
    <el-dialog
      v-model="deliverDialog"
      title="登记放单实际交付"
      width="460px"
    >
      <el-form
        :model="deliverForm"
        label-width="95px"
      >
        <el-form-item label="交付方式">
          <el-select
            v-model="deliverForm.deliveryMethod"
            style="width: 100%"
          >
            <el-option
              label="电放确认回执"
              value="telex"
            />
            <el-option
              label="正本快递寄送"
              value="courier"
            />
            <el-option
              label="当面签收"
              value="handover"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="快递/回执单号">
          <el-input
            v-model="deliverForm.deliveryRef"
            placeholder="如 SF123456 / 船司电放参考号"
          />
        </el-form-item>
        <el-form-item label="交付备注">
          <el-input v-model="deliverForm.deliveryRemark" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="deliverDialog = false">取消</el-button>
        <el-button
          type="primary"
          @click="submitDeliver"
        >
          确认已交付
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { releaseAPI } from '@/api';
import { money } from '@/utils/dicts';
import { useAuthStore } from '@/stores/auth';
import { useUiConfigStore } from '@/stores/uiConfig';
import ProfitValue from '@/components/common/ProfitValue.vue';

const auth = useAuthStore();
const uiConfig = useUiConfigStore();
const canApproveRelease = computed(
  () => auth.hasPermission('release:approve') && uiConfig.activeRole !== 'operator'
);

const props = defineProps({
  order: { type: Object, required: true },
});
const emit = defineEmits(['refresh']);

const credit = ref(null);
const records = ref([]);
const assessment = ref({});

const applyDialog = ref(false);
const applyForm = ref({ releaseType: 'telex', remark: '' });
const deliverDialog = ref(false);
const deliverForm = ref({ deliveryMethod: 'telex', deliveryRef: '', deliveryRemark: '' });

const latestPending = computed(
  () => records.value.find((r) => r.approvalStatus === 'pending') || null
);

const currencyBalances = computed(() => {
  const byCur = assessment.value?.balancesByCurrency || {};
  return Object.entries(byCur).map(([currency, info]) => ({
    currency,
    total: info?.total ?? 0,
    paid: info?.paid ?? 0,
    balance: info?.balance ?? info ?? 0,
  }));
});

function releaseText(s) {
  return (
    { none: '未申请', pending: '待审批', approved: '已批待交', delivered: '已交付' }[s] ||
    s ||
    '未申请'
  );
}
function approvalText(s) {
  return { pending: '待审批', approved: '已批准', rejected: '已驳回', revoked: '已撤销' }[s] || s;
}
function approvalTagType(s) {
  return (
    { pending: 'warning', approved: 'success', rejected: 'danger', revoked: 'info' }[s] || 'info'
  );
}
function fmtTime(val) {
  return val ? String(val).replace('T', ' ').slice(0, 16) : '-';
}

async function loadData() {
  if (!props.order?.id) return;
  const res = await releaseAPI.records(props.order.id);
  records.value = res?.records || [];
  credit.value = res?.customerCredit || null;
  assessment.value = res || {};
}

watch(
  () => props.order?.id,
  () => loadData(),
  { immediate: true }
);

async function submitApply() {
  const res = await releaseAPI.apply(props.order.id, {
    releaseType: applyForm.value.releaseType,
    remark: applyForm.value.remark,
  });
  ElMessage.success(res?.autoApproved ? '应收已结清，放单已自动批准' : '放单申请已提交');
  applyDialog.value = false;
  await loadData();
  emit('refresh');
}

async function decideRelease(id, approve) {
  const { value } = await ElMessageBox.prompt(
    approve ? '可选填批准意见' : '请输入驳回原因',
    approve ? '批准放单' : '驳回放单',
    { confirmButtonText: approve ? '批准' : '驳回', cancelButtonText: '取消' }
  );
  await releaseAPI.approve(id, { approve, remark: value || '' });
  ElMessage.success(approve ? '已批准放单' : '已驳回放单');
  await loadData();
  emit('refresh');
}

async function revokeRelease() {
  const { value } = await ElMessageBox.prompt(
    '请输入撤销原因（撤销后费用将解除放单锁定）',
    '撤销放单批准',
    {
      confirmButtonText: '确认撤销',
      cancelButtonText: '取消',
    }
  );
  await releaseAPI.revoke(props.order.id, { reason: value || '操作撤销' });
  ElMessage.success('已撤销放单批准');
  await loadData();
  emit('refresh');
}

async function submitDeliver() {
  await releaseAPI.deliver(props.order.id, deliverForm.value);
  ElMessage.success('已登记放单交付');
  deliverDialog.value = false;
  await loadData();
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
  flex-wrap: wrap;
  gap: 8px;
}
.currency-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.cur-box {
  padding: 10px 14px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 170px;
}
.c-cur {
  font-size: 12px;
  font-weight: 700;
  color: var(--brand-primary);
}
.c-bal {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-primary);
}
.c-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.muted {
  font-size: 13px;
  color: var(--text-muted);
}
</style>
