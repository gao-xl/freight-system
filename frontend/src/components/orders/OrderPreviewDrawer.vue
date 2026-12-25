<template>
  <el-drawer
    :model-value="modelValue"
    size="580px"
    :with-header="false"
    destroy-on-close
    class="order-preview-drawer"
    @update:model-value="$emit('update:modelValue', $event)"
  >
    <div class="drawer-shell">
      <div class="drawer-head">
        <div class="head-main">
          <div class="order-no-row">
            <span class="mono order-no">{{ order?.orderNo || `#${orderId}` }}</span>
            <el-tag
              v-if="order?.type"
              size="small"
              effect="light"
            >
              {{ ORDER_TYPE[order.type] || order.type }} ·
              {{ SERVICE_TYPE[order.serviceType] || 'FCL' }}
            </el-tag>
            <el-tag
              v-if="order?.status"
              size="small"
              :type="ORDER_STATUS[order.status]?.type || 'info'"
            >
              {{ ORDER_STATUS[order.status]?.text || order.status }}
            </el-tag>
            <el-tag
              v-if="order?.releaseStatus && order.releaseStatus !== 'none'"
              size="small"
              :type="releaseTagType(order.releaseStatus)"
              effect="plain"
            >
              {{ releaseText(order.releaseStatus) }}
            </el-tag>
          </div>
          <div class="customer-sub">
            {{ order?.customer?.name || '加载客户信息中...' }}
            <span v-if="order?.incoterms"> · {{ order.incoterms }}</span>
          </div>
        </div>
        <el-button
          link
          class="close-btn"
          @click="close"
        >
          Esc ✕
        </el-button>
      </div>

      <AsyncStateWrapper
        :loading="loading"
        :error="error"
        :empty="!loading && !error && !order"
        empty-title="未找到订单"
        @retry="load"
      >
        <div
          v-if="order"
          class="drawer-body"
        >
          <!-- 航线与船期概览 -->
          <div class="surface-card route-card">
            <div class="route-line">
              <div class="port-block">
                <span class="port-label">起运港 POL</span>
                <span class="port-name">{{ order.originPort || '-' }}</span>
              </div>
              <div class="route-mid">
                <span class="carrier-pill">{{ order.carrier || '船司待定' }}</span>
                <span class="route-arrow">────── ➔</span>
                <span class="vessel-text">
                  {{ [order.vessel, order.voyage].filter(Boolean).join(' / ') || '船名航次待填' }}
                </span>
              </div>
              <div class="port-block right">
                <span class="port-label">目的港 POD</span>
                <span class="port-name">{{ order.destPort || '-' }}</span>
              </div>
            </div>
            <div class="meta-grid">
              <div class="meta-item">
                <span class="k">订舱号 S/O</span>
                <span class="v mono">{{ order.bookingNo || '-' }}</span>
              </div>
              <div class="meta-item">
                <span class="k">主提单 MBL</span>
                <span class="v mono">{{ order.mblNo || '-' }}</span>
              </div>
              <div class="meta-item">
                <span class="k">开船 ETD</span>
                <span class="v tabular-nums">{{ fmtDate(order.etd) }}</span>
              </div>
              <div class="meta-item">
                <span class="k">到港 ETA</span>
                <span class="v tabular-nums">{{ fmtDate(order.eta) }}</span>
              </div>
            </div>
          </div>

          <!-- 四截与免箱期预警 -->
          <div class="surface-card">
            <div class="section-title">关键截关时间 & 免箱期</div>
            <div class="cutoff-grid">
              <div
                v-for="item in cutoffItems"
                :key="item.label"
                class="cutoff-chip"
                :class="item.tone"
              >
                <span class="c-label">{{ item.label }}</span>
                <span class="c-time tabular-nums">{{ item.dateText }}</span>
                <span class="c-badge">{{ item.hint }}</span>
              </div>
            </div>
          </div>

          <!-- 业务节点进度 -->
          <div class="surface-card">
            <div class="section-head">
              <span class="section-title">节点流转进度</span>
              <span class="muted tabular-nums">
                {{ flow?.reachedCount || 0 }} / {{ flow?.total || 0 }}
              </span>
            </div>
            <div class="node-pills">
              <span
                v-for="n in flow?.nodes || []"
                :key="n.key"
                class="node-pill"
                :class="{ reached: n.reached, current: n.current }"
              >
                {{ n.label }}
              </span>
              <span
                v-if="!(flow?.nodes || []).length"
                class="muted"
              >
                暂无节点记录
              </span>
            </div>
          </div>

          <!-- 箱量与收付汇总 -->
          <div class="two-col">
            <div class="surface-card">
              <div class="section-title">集装箱与货量</div>
              <div class="kv-row">
                <span class="k">箱数</span>
                <span class="v tabular-nums">{{ containers.length }} 箱</span>
              </div>
              <div class="kv-row">
                <span class="k">箱型分布</span>
                <span class="v mono">{{ containerSummary }}</span>
              </div>
              <div class="kv-row">
                <span class="k">毛重 / 体积</span>
                <span class="v tabular-nums">
                  {{ order.cargoWeight || 0 }} t / {{ order.cargoVolume || 0 }} m³
                </span>
              </div>
            </div>

            <div class="surface-card">
              <div class="section-title">本票收付汇总</div>
              <div class="kv-row">
                <span class="k">应收合计</span>
                <span class="v tabular-nums text-brand">
                  {{ money(profit?.receivable ?? profit?.receivableTotal ?? 0) }}
                </span>
              </div>
              <div class="kv-row">
                <span class="k">应付合计</span>
                <span class="v tabular-nums">
                  {{ money(profit?.payable ?? profit?.payableTotal ?? 0) }}
                </span>
              </div>
              <div class="kv-row">
                <span class="k">单票毛利</span>
                <span
                  class="v tabular-nums"
                  :class="(profit?.profit ?? 0) >= 0 ? 'text-success' : 'text-danger'"
                >
                  {{ money(profit?.profit ?? 0) }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </AsyncStateWrapper>

      <div class="drawer-foot">
        <el-button @click="close">关闭</el-button>
        <div class="foot-right">
          <el-button
            :loading="duplicating"
            @click="handleDuplicate"
          >
            复制建单
          </el-button>
          <el-button
            type="primary"
            @click="enterWorkspace"
          >
            进入完整单票工作台 ↗
          </el-button>
        </div>
      </div>
    </div>
  </el-drawer>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  orderAPI,
  orderFlowAPI,
  orderProfitAPI,
  orderContainersAPI,
  orderDuplicateAPI,
} from '@/api';
import { ORDER_STATUS, ORDER_TYPE, SERVICE_TYPE, money } from '@/utils/dicts';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  orderId: { type: [Number, String], default: null },
  initialOrder: { type: Object, default: null },
});

const emit = defineEmits(['update:modelValue', 'duplicated']);
const router = useRouter();

const loading = ref(false);
const error = ref('');
const duplicating = ref(false);
const order = ref(null);
const flow = ref(null);
const profit = ref(null);
const containers = ref([]);
let activeToken = 0;

function close() {
  emit('update:modelValue', false);
}

function fmtDate(val) {
  if (!val) return '-';
  return String(val).slice(0, 10);
}

function cutoffTone(val) {
  if (!val) return { dateText: '未填写', hint: '待录入', tone: 'tone-muted' };
  const target = new Date(val);
  if (Number.isNaN(target.getTime()))
    return { dateText: String(val), hint: '-', tone: 'tone-muted' };
  const diffHours = (target.getTime() - Date.now()) / 3600000;
  const dateText = String(val).replace('T', ' ').slice(0, 16);
  if (diffHours < 0) return { dateText, hint: '已过期', tone: 'tone-danger' };
  if (diffHours <= 48) {
    return { dateText, hint: `${Math.max(1, Math.ceil(diffHours))}h 内`, tone: 'tone-warning' };
  }
  const days = Math.ceil(diffHours / 24);
  return { dateText, hint: `${days}天后`, tone: 'tone-ok' };
}

const cutoffItems = computed(() => {
  const o = order.value || {};
  return [
    { label: 'SI 截单', ...cutoffTone(o.siCutoff) },
    { label: 'VGM 截止', ...cutoffTone(o.vgmCutoff) },
    { label: '截关', ...cutoffTone(o.customsCutoff) },
    { label: '截港', ...cutoffTone(o.portCutoff) },
    {
      label: '免箱到期',
      ...cutoffTone(
        o.freeTimeExpireAt ? `${String(o.freeTimeExpireAt).slice(0, 10)}T23:59:59` : null
      ),
    },
  ];
});

const containerSummary = computed(() => {
  if (!containers.value.length) return '-';
  const counts = {};
  for (const c of containers.value) {
    const t = c.containerType || '40HQ';
    counts[t] = (counts[t] || 0) + 1;
  }
  return Object.entries(counts)
    .map(([k, v]) => `${v}×${k}`)
    .join(' / ');
});

function releaseText(s) {
  return (
    { none: '未申请', pending: '待审批放单', approved: '已批待交', delivered: '已交付' }[s] || s
  );
}
function releaseTagType(s) {
  return { pending: 'warning', approved: 'primary', delivered: 'success' }[s] || 'info';
}

async function load() {
  const id = props.orderId;
  if (!id) return;
  const token = ++activeToken;
  loading.value = !order.value;
  error.value = '';
  try {
    const [o, f, p, c] = await Promise.all([
      orderAPI.get(id),
      orderFlowAPI(id).catch(() => null),
      orderProfitAPI(id).catch(() => null),
      orderContainersAPI(id).catch(() => []),
    ]);
    if (token !== activeToken) return;
    order.value = o;
    flow.value = f;
    profit.value = p;
    containers.value = Array.isArray(c) ? c : c?.list || [];
  } catch (e) {
    if (token !== activeToken) return;
    error.value = e?.response?.data?.msg || e?.message || '加载订单详情失败';
  } finally {
    if (token === activeToken) loading.value = false;
  }
}

watch(
  () => [props.modelValue, props.orderId],
  ([open, id]) => {
    if (!open || !id) return;
    order.value =
      props.initialOrder && props.initialOrder.id === id ? { ...props.initialOrder } : null;
    load();
  },
  { immediate: true }
);

function enterWorkspace() {
  if (!props.orderId) return;
  close();
  router.push(`/orders/${props.orderId}`);
}

async function handleDuplicate() {
  if (!props.orderId) return;
  duplicating.value = true;
  try {
    const created = await orderDuplicateAPI(props.orderId);
    ElMessage.success(`已复制生成新订单 ${created.orderNo || ''}`);
    emit('duplicated', created);
    close();
    if (created?.id) router.push(`/orders/${created.id}`);
  } finally {
    duplicating.value = false;
  }
}
</script>

<style scoped>
.drawer-shell {
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-surface);
}
.drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elevated);
}
.order-no-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.order-no {
  font-size: 16px;
  font-weight: 700;
  color: var(--text-primary);
}
.customer-sub {
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--text-secondary);
}
.close-btn {
  font-size: 12px;
  color: var(--text-muted);
}
.drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.surface-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 14px 16px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.section-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 10px;
}
.section-head .section-title {
  margin-bottom: 0;
}
.route-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px dashed var(--border);
}
.port-block {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.port-block.right {
  text-align: right;
}
.port-label {
  font-size: 11px;
  color: var(--text-muted);
}
.port-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary);
}
.route-mid {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.carrier-pill {
  font-size: 11px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--brand-soft);
  color: var(--brand-primary);
  font-weight: 600;
}
.route-arrow {
  font-size: 12px;
  color: var(--text-muted);
}
.vessel-text {
  font-size: 11.5px;
  color: var(--text-secondary);
}
.meta-grid {
  margin-top: 12px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
}
.meta-item {
  display: flex;
  justify-content: space-between;
  font-size: 12.5px;
}
.meta-item .k,
.kv-row .k {
  color: var(--text-muted);
}
.meta-item .v,
.kv-row .v {
  color: var(--text-primary);
  font-weight: 500;
}
.cutoff-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.cutoff-chip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--bg-subtle);
  font-size: 12px;
}
.cutoff-chip.tone-danger {
  border-color: var(--danger);
  background: var(--danger-soft);
}
.cutoff-chip.tone-warning {
  border-color: var(--warning);
  background: var(--warning-soft);
}
.c-label {
  color: var(--text-secondary);
  font-weight: 500;
}
.c-time {
  color: var(--text-primary);
  font-size: 11.5px;
}
.c-badge {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
}
.node-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.node-pill {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  background: var(--bg-subtle);
  color: var(--text-muted);
  border: 1px solid var(--border);
}
.node-pill.reached {
  background: var(--brand-soft);
  color: var(--brand-primary);
  border-color: transparent;
}
.node-pill.current {
  font-weight: 600;
  box-shadow: 0 0 0 1px var(--brand-primary);
}
.two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.kv-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 0;
  font-size: 12.5px;
  border-bottom: 1px solid var(--border);
}
.kv-row:last-child {
  border-bottom: none;
}
.drawer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px;
  border-top: 1px solid var(--border);
  background: var(--bg-elevated);
}
.foot-right {
  display: flex;
  gap: 8px;
}
.mono {
  font-family: var(--font-mono);
}
.muted {
  color: var(--text-muted);
  font-size: 12px;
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
