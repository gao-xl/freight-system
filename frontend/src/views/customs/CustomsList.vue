<template>
  <div class="customs-container">
    <!-- 顶栏：通关申报工作台 -->
    <div class="page-header">
      <div class="header-left">
        <div class="title-row">
          <h2 class="page-title">通关与报关中枢</h2>
          <span class="total-badge"
            >共 <strong class="tabular-nums">{{ total }}</strong> 笔申报</span
          >
          <span class="channel-status">
            <span class="pulse-dot"></span>
            国际贸易单一窗口直连中
          </span>
        </div>
        <p class="page-desc">进出口报关申报单据管理、海关查验节点监控与放行全链路协同跟踪</p>
      </div>
      <div class="header-actions">
        <el-button
          type="primary"
          class="action-btn primary-glow"
          @click="openDialog()"
        >
          <el-icon><Plus /></el-icon>新增报关单
        </el-button>
      </div>
    </div>

    <!-- 通关态势统计看板 -->
    <div class="customs-kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">待申报 (Draft)</div>
        <div class="kpi-num tabular-nums text-muted-stat">{{ kpiStats.prepared }}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">申报审核中 (Submitted)</div>
        <div class="kpi-num tabular-nums text-info">{{ kpiStats.submitted }}</div>
      </div>
      <div class="kpi-card warn-card">
        <div class="kpi-label">海关查验中 (Inspecting)</div>
        <div class="kpi-num tabular-nums text-warning">{{ kpiStats.inspecting }}</div>
      </div>
      <div class="kpi-card success-card">
        <div class="kpi-label">已放行通关 (Released)</div>
        <div class="kpi-num tabular-nums text-success">{{ kpiStats.released }}</div>
      </div>
      <div class="kpi-card value-card">
        <div class="kpi-label">当前页申报货值合计</div>
        <div class="kpi-money tabular-nums font-mono">¥ {{ pageValueTotal }}</div>
      </div>
    </div>

    <!-- 综合筛选工具栏 -->
    <div class="filter-panel">
      <div class="filter-row">
        <div class="filter-inputs">
          <el-input
            v-model="query.keyword"
            placeholder="搜索报关单号 / 海关编号"
            clearable
            style="width: 240px"
            @keyup.enter="load(1)"
            @clear="load(1)"
          >
            <template #prefix
              ><el-icon><Search /></el-icon
            ></template>
          </el-input>

          <el-select
            v-model="query.status"
            placeholder="通关状态"
            clearable
            style="width: 140px"
            @change="load(1)"
          >
            <el-option
              v-for="(v, k) in CUSTOMS_STATUS"
              :key="k"
              :label="v.text"
              :value="k"
            />
          </el-select>

          <el-button
            type="primary"
            plain
            @click="load(1)"
          >
            <el-icon><Search /></el-icon>查询
          </el-button>
          <el-button @click="resetQuery">
            <el-icon><Refresh /></el-icon>重置
          </el-button>
        </div>
      </div>
    </div>

    <!-- 工业级高密报关单数据表格 -->
    <div class="table-wrapper">
      <el-table
        :data="list"
        v-loading="loading"
        stripe
        class="enterprise-table"
      >
        <el-table-column
          label="报关单号"
          min-width="160"
        >
          <template #default="{ row }">
            <span class="code-chip font-mono">{{ row.declNo || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="关联订单"
          min-width="150"
        >
          <template #default="{ row }">
            <el-link
              v-if="row.order"
              type="primary"
              :underline="false"
              class="order-link font-mono"
              @click="goOrder(row)"
            >
              {{ row.order.orderNo }}
            </el-link>
            <span
              v-else
              class="text-muted"
              >-</span
            >
          </template>
        </el-table-column>

        <el-table-column
          label="报关类型"
          width="110"
        >
          <template #default="{ row }">
            <span
              class="type-pill"
              :class="`type-${row.type}`"
            >
              {{ typeText(row.type) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="指定报关行"
          min-width="160"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="broker-text">{{ row.supplier?.name || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="海关编号"
          width="140"
        >
          <template #default="{ row }">
            <span class="font-mono text-secondary">{{ row.customsNo || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="申报关区"
          width="135"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="text-secondary">{{ row.customsDistrict || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="HS 编码"
          width="120"
        >
          <template #default="{ row }">
            <span
              v-if="row.hsCode"
              class="hs-chip font-mono"
              >{{ row.hsCode }}</span
            >
            <span
              v-else
              class="text-muted"
              >-</span
            >
          </template>
        </el-table-column>

        <el-table-column
          label="申报价值"
          width="130"
          align="right"
        >
          <template #default="{ row }">
            <span class="money-cell font-mono tabular-nums">
              {{ formatMoney(row.customsValue) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="关税税额"
          width="120"
          align="right"
        >
          <template #default="{ row }">
            <span class="money-cell font-mono tabular-nums text-secondary">
              {{ formatMoney(row.taxAmount) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="申报状态"
          width="115"
        >
          <template #default="{ row }">
            <span
              class="customs-pill"
              :class="`status-${row.status}`"
            >
              <span class="pill-dot"></span>
              {{ statusOf(CUSTOMS_STATUS, row.status).text }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="放行日期"
          width="115"
        >
          <template #default="{ row }">
            <span class="font-mono text-secondary">{{ row.releaseDate || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="操作"
          width="170"
          fixed="right"
        >
          <template #default="{ row }">
            <div class="action-btn-group">
              <el-button
                link
                type="primary"
                size="small"
                @click="openDialog(row)"
                >编辑</el-button
              >
              <el-button
                v-if="['prepared', 'submitted', 'inspecting'].includes(row.status)"
                link
                type="success"
                size="small"
                @click="release(row)"
              >
                放行
              </el-button>
              <el-button
                link
                type="danger"
                size="small"
                @click="remove(row)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div class="pagination-footer">
        <div class="page-meta">
          显示第 {{ (query.page - 1) * query.pageSize + 1 }} 到
          {{ Math.min(query.page * query.pageSize, total) }} 条，共 {{ total }} 笔申报单
        </div>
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
    </div>

    <!-- 新增 / 编辑报关单模态框 -->
    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? '编辑报关单' : '新增报关申报单'"
      width="640px"
      destroy-on-close
      class="enterprise-dialog"
    >
      <el-form
        :model="form"
        label-width="95px"
      >
        <el-form-item
          label="关联订单"
          required
        >
          <el-select
            v-model="form.orderId"
            filterable
            style="width: 100%"
            placeholder="请选择需报关的订单"
          >
            <el-option
              v-for="o in orders"
              :key="o.id"
              :label="`${o.orderNo} - ${o.cargoDesc}`"
              :value="o.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="指定报关行">
          <el-select
            v-model="form.supplierId"
            filterable
            clearable
            style="width: 100%"
            placeholder="选择合作报关企业"
          >
            <el-option
              v-for="s in brokers"
              :key="s.id"
              :label="s.name"
              :value="s.id"
            />
          </el-select>
        </el-form-item>
        <el-row :gutter="14">
          <el-col :span="12">
            <el-form-item label="业务类型">
              <el-select
                v-model="form.type"
                style="width: 100%"
              >
                <el-option
                  label="出口清关"
                  value="export_clearance"
                />
                <el-option
                  label="进口清关"
                  value="import_clearance"
                />
                <el-option
                  label="口岸查验"
                  value="inspection"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="通关状态">
              <el-select
                v-model="form.status"
                style="width: 100%"
              >
                <el-option
                  v-for="(v, k) in CUSTOMS_STATUS"
                  :key="k"
                  :label="v.text"
                  :value="k"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="海关编号">
              <el-input
                v-model="form.customsNo"
                placeholder="统一通关编号"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="申报关区">
              <FacilitySelect
                v-model="form.customsDistrict"
                facility-type="customs_district"
                value-mode="codeName"
                placeholder="如 4218 前湾港"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="HS 编码">
              <el-input
                v-model="form.hsCode"
                placeholder="商品编码"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="申报货值">
              <el-input-number
                v-model="form.customsValue"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="核定关税">
              <el-input-number
                v-model="form.taxAmount"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="申报日期">
              <el-date-picker
                v-model="form.submitDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="放行日期">
              <el-date-picker
                v-model="form.releaseDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="save"
          >保存申报单</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { customsAPI, orderAPI, supplierAPI } from '@/api';
import { CUSTOMS_STATUS, statusOf } from '@/utils/dicts';
import FacilitySelect from '@/components/FacilitySelect.vue';

const router = useRouter();
const loading = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const orders = ref([]);
const brokers = ref([]);
const query = reactive({ page: 1, pageSize: 10, keyword: '', status: '' });
const dialogVisible = ref(false);
const form = ref({});

const kpiStats = computed(() => {
  const stats = { prepared: 0, submitted: 0, inspecting: 0, released: 0 };
  list.value.forEach((item) => {
    if (stats[item.status] !== undefined) {
      stats[item.status]++;
    }
  });
  return stats;
});

const pageValueTotal = computed(() => {
  const sum = list.value.reduce((acc, cur) => acc + (Number(cur.customsValue) || 0), 0);
  return sum.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
});

function typeText(type) {
  const map = {
    export_clearance: '出口清关',
    import_clearance: '进口清关',
    inspection: '口岸查验',
  };
  return map[type] || type || '-';
}

function formatMoney(val) {
  const num = Number(val) || 0;
  return `¥ ${num.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function resetQuery() {
  query.keyword = '';
  query.status = '';
  load(1);
}

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await customsAPI.list(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

async function loadOptions() {
  const [o, s] = await Promise.all([
    orderAPI.list({ page: 1, pageSize: 200 }),
    supplierAPI.list({ page: 1, pageSize: 200, category: 'customs_broker' }),
  ]);
  orders.value = o.list;
  brokers.value = s.list;
}

function openDialog(row) {
  form.value = row
    ? { ...row }
    : { type: 'export_clearance', status: 'prepared', customsValue: 0, taxAmount: 0 };
  dialogVisible.value = true;
}

async function save() {
  if (!form.value.orderId) return ElMessage.warning('请选择关联订单');
  saving.value = true;
  try {
    if (form.value.id) await customsAPI.update(form.value.id, form.value);
    else await customsAPI.create(form.value);
    ElMessage.success('保存成功');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function release(row) {
  await ElMessageBox.confirm(`确认将报关单「${row.declNo}」标记为已放行通关？`, '海关放行确认', {
    type: 'success',
    confirmButtonText: '确认放行',
    cancelButtonText: '取消',
  });
  await customsAPI.update(row.id, {
    ...row,
    status: 'released',
    releaseDate: new Date().toISOString().slice(0, 10),
  });
  ElMessage.success('已登记为放行状态');
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`确认删除报关单「${row.declNo}」？`, '删除警告', { type: 'warning' });
  await customsAPI.remove(row.id);
  ElMessage.success('已删除');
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
.customs-container {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 顶栏 */
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: var(--bg-card);
  padding: 18px 24px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm);
}

.header-left {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.title-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: -0.3px;
}

.total-badge {
  font-size: 13px;
  color: var(--text-secondary);
  background: var(--bg-hover);
  padding: 2px 10px;
  border-radius: 12px;
  border: 1px solid var(--border-color);
}

.total-badge strong {
  color: var(--color-primary);
  font-weight: 700;
}

.channel-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  padding: 2px 10px;
  border-radius: 12px;
  background: rgba(16, 185, 129, 0.08);
  color: #059669;
  border: 1px solid rgba(16, 185, 129, 0.2);
}

.pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
  animation: pulse-ring 1.8s infinite cubic-bezier(0.45, 0, 0.55, 1);
}

@keyframes pulse-ring {
  0% {
    transform: scale(0.95);
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.6);
  }
  70% {
    transform: scale(1);
    box-shadow: 0 0 0 6px rgba(16, 185, 129, 0);
  }
  100% {
    transform: scale(0.95);
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0);
  }
}

.page-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.primary-glow {
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25);
}

/* 态势看板卡片 */
.customs-kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
}

.kpi-card {
  background: var(--bg-card);
  padding: 14px 18px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm);
  display: flex;
  flex-direction: column;
  gap: 4px;
  position: relative;
  overflow: hidden;
  transition: transform 0.2s ease;
}

.kpi-card:hover {
  transform: translateY(-2px);
}

.kpi-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: #cbd5e1;
}

.kpi-card.warn-card::before {
  background: #f59e0b;
}
.kpi-card.success-card::before {
  background: #10b981;
}
.kpi-card.value-card::before {
  background: var(--color-primary);
}

.kpi-label {
  font-size: 12px;
  color: var(--text-secondary);
  font-weight: 500;
}

.kpi-num {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-primary);
}

.kpi-money {
  font-size: 18px;
  font-weight: 700;
  color: var(--color-primary);
}

.text-muted-stat {
  color: #64748b;
}
.text-info {
  color: #0284c7;
}
.text-warning {
  color: #d97706;
}
.text-success {
  color: #059669;
}

/* 筛选栏 */
.filter-panel {
  background: var(--bg-card);
  padding: 14px 20px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
}

.filter-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.filter-inputs {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* 表格包装 */
.table-wrapper {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  border: 1px solid var(--border-color);
  padding: 16px;
  box-shadow: var(--shadow-sm);
}

.enterprise-table {
  width: 100%;
}

.code-chip {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
  background: var(--bg-hover);
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
}

.order-link {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.broker-text {
  font-size: 13px;
  color: var(--text-regular);
}

.hs-chip {
  display: inline-block;
  font-size: 12px;
  background: rgba(14, 165, 233, 0.08);
  color: #0284c7;
  padding: 2px 6px;
  border-radius: 4px;
  border: 1px solid rgba(14, 165, 233, 0.2);
}

.money-cell {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
}

/* 类型胶囊 */
.type-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
}
.type-export_clearance {
  background: rgba(37, 99, 235, 0.08);
  color: #2563eb;
}
.type-import_clearance {
  background: rgba(16, 185, 129, 0.08);
  color: #059669;
}
.type-inspection {
  background: rgba(245, 158, 11, 0.08);
  color: #d97706;
}

/* 通关状态胶囊 */
.customs-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 500;
}

.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.status-prepared {
  background: rgba(100, 116, 139, 0.08);
  color: #64748b;
}
.status-prepared .pill-dot {
  background: #94a3b8;
}

.status-submitted {
  background: rgba(14, 165, 233, 0.08);
  color: #0284c7;
}
.status-submitted .pill-dot {
  background: #0284c7;
}

.status-inspecting {
  background: rgba(245, 158, 11, 0.12);
  color: #d97706;
}
.status-inspecting .pill-dot {
  background: #f59e0b;
}

.status-released {
  background: rgba(16, 185, 129, 0.12);
  color: #059669;
}
.status-released .pill-dot {
  background: #10b981;
}

.status-rejected {
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
}
.status-rejected .pill-dot {
  background: #ef4444;
}

/* 操作组 */
.action-btn-group {
  display: flex;
  align-items: center;
  gap: 4px;
}

/* 分页尾部 */
.pagination-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color-light);
}

.page-meta {
  font-size: 13px;
  color: var(--text-secondary);
}

.tabular-nums {
  font-variant-numeric: tabular-nums;
}

.font-mono {
  font-family: var(--font-mono);
}
</style>
