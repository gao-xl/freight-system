<template>
  <div class="order-header-card">
    <div class="top-row">
      <div class="left-info">
        <el-button
          link
          @click="router.push('/orders')"
        >
          ← 返回订单列表
        </el-button>
        <div class="title-line">
          <h1 class="mono order-no">{{ order.orderNo }}</h1>
          <el-tag
            size="small"
            effect="light"
          >
            {{ ORDER_TYPE[order.type] || order.type }} · FCL
          </el-tag>
          <el-tag
            size="small"
            :type="ORDER_STATUS[order.status]?.type || 'info'"
          >
            {{ ORDER_STATUS[order.status]?.text || order.status }}
          </el-tag>
          <el-tag
            v-if="order.releaseStatus && order.releaseStatus !== 'none'"
            size="small"
            :type="releaseTagType(order.releaseStatus)"
            effect="plain"
          >
            放单: {{ releaseText(order.releaseStatus) }}
          </el-tag>
        </div>
        <div class="sub-line">
          <span class="cust-name">{{ order.customer?.name || '-' }}</span>
          <span class="sep">·</span>
          <span>{{ order.originPort || '-' }} → {{ order.destPort || '-' }}</span>
          <span
            v-if="order.carrier || order.vessel"
            class="sep"
          >
            ·
          </span>
          <span v-if="order.carrier || order.vessel">
            {{ [order.carrier, order.vessel, order.voyage].filter(Boolean).join(' / ') }}
          </span>
          <span
            v-if="order.bookingNo"
            class="sep"
          >
            ·
          </span>
          <span
            v-if="order.bookingNo"
            class="copy-chip mono"
            @click="copyText(order.bookingNo, 'S/O 号')"
          >
            S/O: {{ order.bookingNo }}
          </span>
          <span
            v-if="order.mblNo"
            class="copy-chip mono"
            @click="copyText(order.mblNo, 'MBL 号')"
          >
            MBL: {{ order.mblNo }}
          </span>
        </div>
      </div>

      <div class="right-actions">
        <div class="fin-pills">
          <div class="pill">
            <span class="k">应收</span>
            <span class="v tabular-nums text-brand">
              <ProfitValue
                :masked="Boolean(profit?._profitMasked)"
                :value="money(profit?.receivable ?? profit?.receivableTotal ?? 0)"
              />
            </span>
          </div>
          <div class="pill">
            <span class="k">应付</span>
            <span class="v tabular-nums">{{
              money(profit?.payable ?? profit?.payableTotal ?? 0)
            }}</span>
          </div>
          <div class="pill">
            <span class="k">毛利</span>
            <span
              class="v tabular-nums"
              :class="(profit?.profit ?? 0) >= 0 ? 'text-success' : 'text-danger'"
            >
              <ProfitValue
                :masked="Boolean(profit?._profitMasked)"
                :value="money(profit?.profit ?? 0)"
              />
            </span>
          </div>
        </div>

        <el-dropdown @command="handlePdf">
          <el-button :loading="printing">
            <el-icon><Printer /></el-icon>导出单据 PDF
          </el-button>
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item command="booking"
                >订舱确认书 (Booking Confirmation)</el-dropdown-item
              >
              <el-dropdown-item command="bl">提单确认件 (B/L Confirmation)</el-dropdown-item>
              <el-dropdown-item
                v-if="!uiConfig.isProfitMasked"
                command="debit"
              >
                账单 (Debit Note)
              </el-dropdown-item>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <el-button
          :loading="duplicating"
          @click="handleDuplicate"
        >
          复制建单
        </el-button>
      </div>
    </div>

    <div class="cutoff-strip">
      <div
        v-for="item in cutoffs"
        :key="item.label"
        class="cutoff-pill"
        :class="item.tone"
      >
        <span class="c-k">{{ item.label }}</span>
        <span class="c-v tabular-nums">{{ item.val }}</span>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { bookingPdfAPI, blPdfAPI, debitNotePdfAPI, orderDuplicateAPI } from '@/api';
import { ORDER_STATUS, ORDER_TYPE, money } from '@/utils/dicts';
import { openPrintDocument } from '@/utils/openPrintDocument';
import { useUiConfigStore } from '@/stores/uiConfig';
import ProfitValue from '@/components/common/ProfitValue.vue';

const uiConfig = useUiConfigStore();

const props = defineProps({
  order: { type: Object, required: true },
  profit: { type: Object, default: null },
});

const emit = defineEmits(['refresh']);
const router = useRouter();
const printing = ref(false);
const duplicating = ref(false);

function releaseText(s) {
  return { pending: '待审批', approved: '已批待交', delivered: '已交付' }[s] || s;
}
function releaseTagType(s) {
  return { pending: 'warning', approved: 'primary', delivered: 'success' }[s] || 'info';
}

function fmtCutoff(label, raw, dateOnly = false) {
  if (!raw) return { label, val: '未填', tone: '' };
  const target = new Date(dateOnly ? `${String(raw).slice(0, 10)}T23:59:59` : raw);
  const diffH = Number.isNaN(target.getTime()) ? null : (target.getTime() - Date.now()) / 3600000;
  let tone = '';
  if (diffH !== null) {
    if (diffH < 0) tone = 'tone-danger';
    else if (diffH <= 48) tone = 'tone-warning';
  }
  const text = dateOnly ? String(raw).slice(0, 10) : String(raw).replace('T', ' ').slice(0, 16);
  return { label, val: text, tone };
}

const cutoffs = computed(() => [
  fmtCutoff('ETD', props.order.etd, true),
  fmtCutoff('SI 截单', props.order.siCutoff),
  fmtCutoff('VGM', props.order.vgmCutoff),
  fmtCutoff('截关', props.order.customsCutoff),
  fmtCutoff('截港', props.order.portCutoff),
  fmtCutoff('免箱到期', props.order.freeTimeExpireAt, true),
]);

async function copyText(val, label) {
  try {
    await navigator.clipboard.writeText(String(val));
    ElMessage.success(`已复制${label}: ${val}`);
  } catch {
    ElMessage.info(`${label}: ${val}`);
  }
}

async function handlePdf(cmd) {
  printing.value = true;
  try {
    const loader =
      cmd === 'booking'
        ? () => bookingPdfAPI(props.order.id)
        : cmd === 'bl'
          ? () => blPdfAPI(props.order.id)
          : () => debitNotePdfAPI(props.order.id);
    await openPrintDocument(loader);
  } catch (e) {
    ElMessage.error(e?.message || 'PDF 导出失败');
  } finally {
    printing.value = false;
  }
}

async function handleDuplicate() {
  duplicating.value = true;
  try {
    const created = await orderDuplicateAPI(props.order.id);
    ElMessage.success(`已复制生成 ${created.orderNo || '新订单'}`);
    if (created?.id) router.push(`/orders/${created.id}`);
    else emit('refresh');
  } finally {
    duplicating.value = false;
  }
}
</script>

<style scoped>
.order-header-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.top-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}
.title-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
}
.order-no {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
}
.sub-line {
  margin-top: 6px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13px;
  color: var(--text-secondary);
}
.cust-name {
  font-weight: 600;
  color: var(--text-primary);
}
.sep {
  color: var(--text-muted);
}
.copy-chip {
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  font-size: 12px;
  cursor: pointer;
}
.copy-chip:hover {
  border-color: var(--brand-primary);
  color: var(--brand-primary);
}
.right-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.fin-pills {
  display: flex;
  gap: 8px;
}
.pill {
  padding: 6px 10px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
}
.pill .k {
  color: var(--text-muted);
}
.pill .v {
  font-weight: 600;
}
.cutoff-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
}
.cutoff-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: var(--radius-md);
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  font-size: 12px;
}
.cutoff-pill.tone-danger {
  border-color: var(--danger);
  background: var(--danger-soft);
}
.cutoff-pill.tone-warning {
  border-color: var(--warning);
  background: var(--warning-soft);
}
.c-k {
  color: var(--text-muted);
}
.c-v {
  font-weight: 500;
  color: var(--text-primary);
}
.mono {
  font-family: var(--font-mono);
}
.text-brand {
  color: var(--brand-primary);
}
.text-success {
  color: var(--success);
}
.text-danger {
  color: var(--danger);
}
</style>
