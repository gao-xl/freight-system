<template>
  <div class="booking-page page-card">
    <!-- 顶部数据态势大盘 -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">订舱单总量</span>
          <span class="kpi-icon-wrap blue"
            ><el-icon><Tickets /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ total || 0 }}</span>
          <span class="kpi-sub">当前全部舱位调度记录</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">待确认舱位</span>
          <span class="kpi-icon-wrap amber"
            ><el-icon><Clock /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ newBookingsCount }}</span>
          <span class="kpi-sub">等待承运人确认 SO</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">已确认配舱</span>
          <span class="kpi-icon-wrap green"
            ><el-icon><CircleCheck /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ confirmedCount }}</span>
          <span class="kpi-sub">已锁舱待装箱集港</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">调度集装箱量</span>
          <span class="kpi-icon-wrap purple"
            ><el-icon><Box /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ totalTeu }} <span class="teu-unit">TEU</span></span>
          <span class="kpi-sub">折算标准箱运力规模</span>
        </div>
      </div>
    </div>

    <!-- 检索与功能工具条 -->
    <div class="action-bar">
      <div class="search-group">
        <el-input
          v-model="query.keyword"
          placeholder="搜索订舱号 / 船名 / 航次 / 航班..."
          clearable
          class="search-input"
          @keyup.enter="load(1)"
          @clear="load(1)"
        >
          <template #prefix
            ><el-icon><Search /></el-icon
          ></template>
        </el-input>

        <el-select
          v-model="query.status"
          placeholder="配载状态"
          clearable
          class="status-select"
          @change="load(1)"
        >
          <el-option
            v-for="(v, k) in BOOKING_STATUS"
            :key="k"
            :label="v.text"
            :value="k"
          >
            <span class="select-option-item">
              <span
                class="option-dot"
                :class="'dot-' + k"
              ></span>
              {{ v.text }}
            </span>
          </el-option>
        </el-select>

        <el-button
          type="primary"
          class="query-btn"
          @click="load(1)"
        >
          <el-icon><Search /></el-icon>查询
        </el-button>
        <el-button
          v-if="isFiltered"
          plain
          @click="resetFilters"
          >重置</el-button
        >
      </div>

      <el-button
        type="primary"
        class="create-btn"
        @click="openDialog()"
      >
        <el-icon><Plus /></el-icon>新增订舱
      </el-button>
    </div>

    <!-- 订舱列表表格 -->
    <div class="table-container">
      <el-table
        :data="list"
        v-loading="loading"
        stripe
        row-key="id"
        class="enterprise-table"
      >
        <template #empty>
          <EmptyGuide
            v-if="!loading"
            :mode="isFiltered ? 'filtered' : 'guide'"
            title="还没有订舱记录"
            hint="订舱是班轮运输的起点。为已确认订单发起订舱，锁定船名、航次与箱型配载。"
            action-text="发起首单订舱"
            @action="openDialog()"
            @reset="resetFilters"
          />
        </template>

        <el-table-column
          label="订舱号 (SO)"
          width="160"
        >
          <template #default="{ row }">
            <span class="booking-chip font-mono">
              <el-icon class="chip-icon"><Tickets /></el-icon>
              {{ row.bookingNo }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="关联业务订单"
          min-width="170"
        >
          <template #default="{ row }">
            <div class="order-link-cell">
              <el-link
                type="primary"
                class="font-mono font-semibold"
                @click="goOrder(row)"
              >
                {{ row.order?.orderNo || '-' }}
              </el-link>
              <span
                v-if="row.order?.cargoDesc"
                class="order-cargo text-muted"
              >
                {{ row.order.cargoDesc }}
              </span>
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="承运人 / 船东"
          min-width="160"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <div class="carrier-cell">
              <span class="carrier-tag">船司</span>
              <span class="carrier-name">{{ row.supplier?.name || '-' }}</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="船名 / 航次"
          min-width="180"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <div class="vessel-cell">
              <span class="vessel-name font-semibold">{{ row.vesselName || 'TBN (待指定)' }}</span>
              <span
                v-if="row.voyageNo"
                class="voyage-no font-mono"
                >VOY: {{ row.voyageNo }}</span
              >
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="箱型箱量"
          width="130"
          align="center"
        >
          <template #default="{ row }">
            <span class="cnt-badge font-mono font-semibold">
              {{ row.containerQty || 1 }} × {{ row.containerType || '40HQ' }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="开航日 (ETD)"
          width="120"
        >
          <template #default="{ row }">
            <span class="etd-cell font-mono">
              {{ row.etd || row.bookingDate || '-' }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="订舱运费"
          width="120"
          align="right"
        >
          <template #default="{ row }">
            <span class="font-mono text-primary font-semibold">
              ¥{{ money(row.freightCharge) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="配载状态"
          width="110"
          align="center"
        >
          <template #default="{ row }">
            <span :class="['status-pill', 'status-' + row.status]">
              <span class="status-dot"></span>
              {{ statusOf(BOOKING_STATUS, row.status).text }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="操作"
          width="220"
          fixed="right"
          align="center"
        >
          <template #default="{ row }">
            <div class="row-actions">
              <el-button
                link
                type="primary"
                size="small"
                @click="openDialog(row)"
              >
                编辑
              </el-button>
              <el-button
                link
                type="success"
                size="small"
                @click="copyBooking(row)"
              >
                复制续订
              </el-button>
              <el-button
                v-if="row.status === 'new'"
                link
                type="warning"
                size="small"
                @click="setStatus(row, 'confirmed')"
              >
                确认放舱
              </el-button>
              <el-button
                link
                type="danger"
                size="small"
                @click="remove(row)"
              >
                删除
              </el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 分页控制栏 -->
    <div class="pager-wrap">
      <el-pagination
        background
        layout="total, prev, pager, next, sizes"
        :total="total"
        v-model:current-page="query.page"
        v-model:page-size="query.pageSize"
        :page-sizes="[10, 20, 50]"
        @current-change="load()"
        @size-change="load(1)"
      />
    </div>

    <!-- 订舱新增/编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? '编辑订舱配载' : '新增订舱委托'"
      width="680px"
      destroy-on-close
      custom-class="booking-dialog"
    >
      <el-form
        :model="form"
        label-width="100px"
        class="booking-form"
      >
        <el-form-item
          label="关联业务订单"
          required
        >
          <el-select
            v-model="form.orderId"
            filterable
            placeholder="请选择需要排舱出运的订单"
            style="width: 100%"
          >
            <el-option
              v-for="o in orders"
              :key="o.id"
              :label="`${o.orderNo} - ${o.cargoDesc || '通用货物'} (${o.customer?.name || ''})`"
              :value="o.id"
            />
          </el-select>
        </el-form-item>

        <el-form-item
          label="船东承运人"
          required
        >
          <el-select
            v-model="form.supplierId"
            filterable
            placeholder="请选择船公司或航空承运商"
            style="width: 100%"
          >
            <el-option
              v-for="s in suppliers"
              :key="s.id"
              :label="`${s.name} (${s.code || '承运商'})`"
              :value="s.id"
            />
          </el-select>
        </el-form-item>

        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="船名 / 航班">
              <el-input
                v-model="form.vesselName"
                placeholder="例如：COSCO SHIPPING TAURUS"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="航次 / 班期">
              <el-input
                v-model="form.voyageNo"
                placeholder="例如：025W"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="装货码头">
              <FacilitySelect
                v-model="form.terminal"
                facility-type="terminal"
                value-mode="code"
                placeholder="如 QQCT / QQCTN / QQCTU"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="提箱/装箱场站">
              <FacilitySelect
                v-model="form.depot"
                facility-type="depot"
                value-mode="shortName"
                placeholder="如 捷丰场站 / 中创场站"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="配载箱型">
              <ContainerTypeSelect v-model="form.containerType" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="订舱箱量">
              <el-input-number
                v-model="form.containerQty"
                :min="1"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="配舱状态">
              <el-select
                v-model="form.status"
                style="width: 100%"
              >
                <el-option
                  v-for="(v, k) in BOOKING_STATUS"
                  :key="k"
                  :label="v.text"
                  :value="k"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="订舱运费(¥)">
              <el-input-number
                v-model="form.freightCharge"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="委托日期">
              <el-date-picker
                v-model="form.bookingDate"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="选择委托订舱日期"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="预计离港(ETD)">
              <el-date-picker
                v-model="form.etd"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="选择预计离港日期"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>

      <template #footer>
        <span class="dialog-footer">
          <el-button @click="dialogVisible = false">取消</el-button>
          <el-button
            type="primary"
            :loading="saving"
            @click="save"
          >
            确认保存订舱单
          </el-button>
        </span>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search, Plus, Tickets, Clock, CircleCheck, Box } from '@element-plus/icons-vue';
import { bookingAPI, orderAPI, supplierAPI } from '@/api';
import { BOOKING_STATUS, statusOf, money } from '@/utils/dicts';
import ContainerTypeSelect from '@/components/ContainerTypeSelect.vue';
import FacilitySelect from '@/components/FacilitySelect.vue';
import EmptyGuide from '@/components/EmptyGuide.vue';
import { useOnboardingHint } from '@/composables/useOnboardingHint';

const { showHint } = useOnboardingHint();

const router = useRouter();
const loading = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const orders = ref([]);
const suppliers = ref([]);
const query = reactive({ page: 1, pageSize: 10, keyword: '', status: '' });
const dialogVisible = ref(false);
const form = ref({});

// 计算指标
const newBookingsCount = computed(() => list.value.filter((b) => b.status === 'new').length);
const confirmedCount = computed(() => list.value.filter((b) => b.status === 'confirmed').length);
const totalTeu = computed(() => {
  return list.value.reduce((acc, cur) => {
    const qty = Number(cur.containerQty) || 1;
    const is40 = (cur.containerType || '').includes('40');
    return acc + (is40 ? qty * 2 : qty);
  }, 0);
});

const isFiltered = computed(() => !!(query.keyword || query.status));
function resetFilters() {
  query.keyword = '';
  query.status = '';
  load(1);
}

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await bookingAPI.list(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  const [o, s] = await Promise.all([
    orderAPI.list({ page: 1, pageSize: 200, status: ['confirmed', 'in_progress'] }),
    supplierAPI.list({ page: 1, pageSize: 200 }),
  ]);
  orders.value = o.list;
  suppliers.value = s.list;
}

function openDialog(row) {
  form.value = row
    ? { ...row }
    : { status: 'new', containerQty: 1, containerType: '40HQ', freightCharge: 0 };
  dialogVisible.value = true;
}

async function save() {
  if (!form.value.orderId) return ElMessage.warning('请选择关联业务订单');
  saving.value = true;
  try {
    if (form.value.id) {
      await bookingAPI.update(form.value.id, form.value);
    } else {
      await bookingAPI.create(form.value);
    }
    ElMessage.success('订舱记录已成功保存');
    if (!form.value.id) showHint('booking_created');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function setStatus(row, status) {
  await bookingAPI.update(row.id, { ...row, status });
  ElMessage.success('订舱状态已确认更新');
  load();
}

async function copyBooking(row) {
  await ElMessageBox.confirm(
    `确认基于订舱「${row.bookingNo}」发起续订？将复制承运人、船名航次与箱型配置生成新委托。`,
    '复制续订',
    { type: 'info' }
  );
  await bookingAPI.copy(row.id);
  ElMessage.success('新订舱记录已生成');
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(
    `确认删除订舱记录「${row.bookingNo}」？删除后将不可恢复。`,
    '删除确认',
    { type: 'warning' }
  );
  await bookingAPI.remove(row.id);
  ElMessage.success('订舱单已删除');
  load();
}

function goOrder(row) {
  if (row.order?.id) router.push(`/orders/${row.order.id}`);
}

onMounted(() => {
  load(1);
  loadOptions();
});
</script>

<style scoped>
.booking-page {
  padding: 20px;
  background: var(--color-bg-container, #ffffff);
  border-radius: var(--radius-lg, 8px);
  border: 1px solid var(--color-border-subtle, #f0f0f0);
}

/* 4联 KPI 态势卡片 */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
  margin-bottom: 20px;
}

.kpi-card {
  background: var(--color-bg-layout, #f8fafc);
  border: 1px solid var(--color-border-subtle, #e2e8f0);
  border-radius: 8px;
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  transition: all 0.2s ease;
}

.kpi-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05);
  border-color: var(--color-primary-border, #cbd5e1);
}

.kpi-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.kpi-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--color-text-secondary, #64748b);
}

.kpi-icon-wrap {
  width: 32px;
  height: 32px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
}

.kpi-icon-wrap.blue {
  background: #eff6ff;
  color: #2563eb;
}
.kpi-icon-wrap.green {
  background: #f0fdf4;
  color: #16a34a;
}
.kpi-icon-wrap.purple {
  background: #faf5ff;
  color: #9333ea;
}
.kpi-icon-wrap.amber {
  background: #fffbeb;
  color: #d97706;
}

.kpi-body {
  display: flex;
  flex-direction: column;
}

.kpi-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--color-text-primary, #0f172a);
  line-height: 1.2;
}

.teu-unit {
  font-size: 14px;
  font-weight: 500;
  color: #64748b;
  margin-left: 2px;
}

.kpi-sub {
  font-size: 12px;
  color: var(--color-text-tertiary, #94a3b8);
  margin-top: 4px;
}

/* 操作与检索工具条 */
.action-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}

.search-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.search-input {
  width: 280px;
}

.status-select {
  width: 140px;
}

.select-option-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.option-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.dot-new {
  background: #f59e0b;
}
.dot-confirmed {
  background: #10b981;
}
.dot-completed {
  background: #3b82f6;
}
.dot-cancelled {
  background: #ef4444;
}

/* 表格主体样式 */
.table-container {
  overflow-x: auto;
}

.enterprise-table {
  width: 100%;
}

.booking-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  background: #f1f5f9;
  border: 1px solid #e2e8f0;
  border-radius: 4px;
  font-size: 13px;
  color: #0f172a;
  font-weight: 500;
}

.chip-icon {
  font-size: 12px;
  color: #64748b;
}

.order-link-cell {
  display: flex;
  flex-direction: column;
}

.order-cargo {
  font-size: 11px;
  color: #94a3b8;
}

.carrier-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}

.carrier-tag {
  display: inline-block;
  padding: 1px 6px;
  background: #e0f2fe;
  color: #0369a1;
  border-radius: 3px;
  font-size: 11px;
  font-weight: 500;
}

.carrier-name {
  font-size: 13px;
  color: #1e293b;
}

.vessel-cell {
  display: flex;
  flex-direction: column;
}

.vessel-name {
  font-size: 13px;
  color: #0f172a;
}

.voyage-no {
  font-size: 11px;
  color: #64748b;
}

.cnt-badge {
  display: inline-block;
  padding: 2px 8px;
  background: #f8fafc;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  font-size: 12px;
  color: #1e293b;
}

.etd-cell {
  font-size: 12px;
  color: #475569;
}

/* 状态药丸 */
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.status-new {
  background: #fffbeb;
  color: #b45309;
}
.status-new .status-dot {
  background: #f59e0b;
}

.status-confirmed {
  background: #ecfdf5;
  color: #059669;
}
.status-confirmed .status-dot {
  background: #10b981;
}

.status-completed {
  background: #eff6ff;
  color: #2563eb;
}
.status-completed .status-dot {
  background: #3b82f6;
}

.status-cancelled {
  background: #fef2f2;
  color: #dc2626;
}
.status-cancelled .status-dot {
  background: #ef4444;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.pager-wrap {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

@media (max-width: 992px) {
  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 576px) {
  .kpi-grid {
    grid-template-columns: 1fr;
  }
  .action-bar {
    flex-direction: column;
    align-items: stretch;
  }
  .search-input {
    width: 100%;
  }
}
</style>
