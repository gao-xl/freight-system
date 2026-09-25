<template>
  <div
    class="quotation-detail-page page-card"
    v-loading="loading"
  >
    <!-- 顶部状态与操作工具栏 -->
    <div class="detail-header">
      <div class="header-left">
        <el-button
          class="back-btn"
          @click="$router.push('/quotations')"
        >
          <el-icon><ArrowLeft /></el-icon> 返回报价列表
        </el-button>
        <div class="title-wrap">
          <h2 class="quote-title font-mono">{{ detail?.quoteNo || '报价单详情' }}</h2>
          <span
            v-if="detail"
            :class="['status-pill', 'status-' + detail.status]"
          >
            <span class="status-dot"></span>
            {{ statusOf(QUOTATION_STATUS, detail.status).text }}
          </span>
        </div>
      </div>

      <div
        class="header-right"
        v-if="detail"
      >
        <el-button
          v-if="detail.status === 'draft'"
          type="primary"
          plain
          @click="goEdit"
        >
          <el-icon><Edit /></el-icon> 编辑报价
        </el-button>

        <el-button
          v-if="detail.status === 'draft'"
          type="warning"
          @click="action('send')"
        >
          <el-icon><Promotion /></el-icon> 发送客户
        </el-button>

        <el-button
          v-if="detail.status === 'sent'"
          type="success"
          @click="action('confirm')"
        >
          <el-icon><Check /></el-icon> 客户确认
        </el-button>

        <el-button
          v-if="detail.status === 'confirmed'"
          type="success"
          class="convert-btn"
          @click="convert"
        >
          <el-icon><Right /></el-icon> 一键转为订单
        </el-button>
      </div>
    </div>

    <!-- 顶栏 KPI 财务态势条 -->
    <div
      class="kpi-banner"
      v-if="detail"
    >
      <div class="kpi-cell">
        <span class="cell-label">报价总额 (应收)</span>
        <span class="cell-val text-primary font-mono">
          <span class="curr">{{ detail.currency === 'USD' ? '$' : '¥' }}</span>
          {{ money(detail.totalAmount) }}
        </span>
        <span class="cell-desc">向客户收取的综合运价</span>
      </div>

      <div class="kpi-cell">
        <span class="cell-label">预估成本 (应付)</span>
        <span class="cell-val text-muted font-mono">
          <span class="curr">{{ detail.currency === 'USD' ? '$' : '¥' }}</span>
          {{ money(detail.costAmount) }}
        </span>
        <span class="cell-desc">包含海运及港杂外包底价</span>
      </div>

      <div class="kpi-cell">
        <span class="cell-label">预估毛利</span>
        <span class="cell-val text-success font-mono">
          <span class="curr">{{ detail.currency === 'USD' ? '$' : '¥' }}</span>
          {{ money(detail.profitAmount) }}
        </span>
        <span class="cell-desc">预期净贡献额</span>
      </div>

      <div class="kpi-cell">
        <span class="cell-label">预估毛利率</span>
        <span
          class="cell-val font-mono"
          :class="{
            'text-success': Number(detail.profitRate) >= 20,
            'text-primary': Number(detail.profitRate) >= 10 && Number(detail.profitRate) < 20,
            'text-warning': Number(detail.profitRate) < 10,
          }"
        >
          {{ detail.profitRate }}%
        </span>
        <span class="cell-desc">综合利润率水平</span>
      </div>

      <div class="kpi-cell">
        <span class="cell-label">报价有效期</span>
        <span class="cell-val font-mono text-dark">{{ detail.validUntil || '长期有效' }}</span>
        <span class="cell-desc">过期需重新核价核舱</span>
      </div>
    </div>

    <!-- 航线与货物核心看板 -->
    <div
      class="content-grid"
      v-if="detail"
    >
      <!-- 航线轨迹与流向卡片 -->
      <div class="card-box route-card">
        <div class="box-title">
          <el-icon><Location /></el-icon> 航线流向与班轮属性
        </div>
        <div class="route-display">
          <div class="port-point origin">
            <span class="port-type">起运港 (POL)</span>
            <span class="port-name">{{ detail.originPort || '-' }}</span>
          </div>
          <div class="route-path">
            <div class="path-line"></div>
            <div class="path-badge font-mono">
              {{ MODE[detail.mode] || detail.mode }} ·
              {{ SERVICE_TYPE[detail.serviceType] || detail.serviceType }}
            </div>
            <el-icon class="ship-icon"><Promotion /></el-icon>
          </div>
          <div class="port-point dest">
            <span class="port-type">目的港 (POD)</span>
            <span class="port-name">{{ detail.destPort || '-' }}</span>
          </div>
        </div>

        <el-descriptions
          :column="cols"
          border
          class="mt-14"
        >
          <el-descriptions-item label="客户名称">{{
            detail.customer?.name || '-'
          }}</el-descriptions-item>
          <el-descriptions-item label="贸易条款">{{
            ORDER_TYPE[detail.type] || detail.type || 'FOB'
          }}</el-descriptions-item>
          <el-descriptions-item label="结算币种">{{ detail.currency }}</el-descriptions-item>
          <el-descriptions-item label="货物品名">{{
            detail.cargoDesc || '-'
          }}</el-descriptions-item>
          <el-descriptions-item label="货物重量">{{
            detail.cargoWeight ? `${detail.cargoWeight} kg` : '-'
          }}</el-descriptions-item>
          <el-descriptions-item label="货物体积">{{
            detail.cargoVolume ? `${detail.cargoVolume} CBM` : '-'
          }}</el-descriptions-item>
          <el-descriptions-item
            label="商务备注"
            :span="cols"
            >{{ detail.remark || '暂无补充说明' }}</el-descriptions-item
          >
        </el-descriptions>
      </div>

      <!-- 费用构成明细清单 -->
      <div class="card-box fee-card">
        <div class="box-title-row">
          <div class="box-title">
            <el-icon><Money /></el-icon> 运价与港杂费用明细
          </div>
          <span class="fee-count">共 {{ detail.items?.length || 0 }} 笔收支科目</span>
        </div>

        <el-table
          :data="detail.items || []"
          border
          stripe
          class="fee-table"
        >
          <el-table-column
            prop="name"
            label="费用科目名称"
            min-width="160"
          >
            <template #default="{ row }">
              <span class="fee-name font-semibold">{{ row.name }}</span>
            </template>
          </el-table-column>

          <el-table-column
            label="费用类型"
            width="120"
          >
            <template #default="{ row }">
              <span class="category-tag">
                {{ QUO_ITEM_CATEGORY[row.category] || row.category }}
              </span>
            </template>
          </el-table-column>

          <el-table-column
            label="收支方向"
            width="90"
            align="center"
          >
            <template #default="{ row }">
              <span :class="['direction-pill', row.direction === 'revenue' ? 'rev' : 'exp']">
                {{ row.direction === 'revenue' ? '应收' : '应付' }}
              </span>
            </template>
          </el-table-column>

          <el-table-column
            prop="quantity"
            label="数量"
            width="90"
            align="right"
          >
            <template #default="{ row }">
              <span class="font-mono">{{ row.quantity }}</span>
            </template>
          </el-table-column>

          <el-table-column
            prop="unitPrice"
            label="单价"
            width="110"
            align="right"
          >
            <template #default="{ row }">
              <span class="font-mono">{{ money(row.unitPrice) }}</span>
            </template>
          </el-table-column>

          <el-table-column
            label="金额"
            width="130"
            align="right"
          >
            <template #default="{ row }">
              <span
                class="font-mono font-semibold"
                :class="row.direction === 'revenue' ? 'text-primary' : 'text-danger'"
              >
                {{ row.direction === 'revenue' ? '+' : '-' }} {{ money(row.amount) }}
              </span>
            </template>
          </el-table-column>

          <el-table-column
            label="成本来源 / 供应商"
            min-width="150"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              <span
                v-if="row.supplier?.name"
                class="supplier-text font-mono"
              >
                {{ row.supplier.name }}
              </span>
              <span
                v-else
                class="text-muted"
                >-</span
              >
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, Edit, Promotion, Check, Right, Location, Money } from '@element-plus/icons-vue';
import { useQuotationStore } from '@/stores/quotation';
import {
  MODE,
  SERVICE_TYPE,
  ORDER_TYPE,
  QUOTATION_STATUS,
  QUO_ITEM_CATEGORY,
  statusOf,
  money,
} from '@/utils/dicts';
import { useResponsiveColumns } from '@/composables/useResponsive';

const cols = useResponsiveColumns(3, 1);
const route = useRoute();
const router = useRouter();
const store = useQuotationStore();

const detail = ref(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    detail.value = await store.fetchDetail(route.params.id);
  } finally {
    loading.value = false;
  }
}

async function action(type) {
  if (type === 'send') {
    await store.send(detail.value.id);
    ElMessage.success('报价单已正式向客户发出');
  } else {
    await store.confirm(detail.value.id);
    ElMessage.success('客户已确认接受此报价');
  }
  load();
}

async function convert() {
  await ElMessageBox.confirm(
    '确认将本报价单转化为正式订单？系统将同步生成对应业务订单以及财务应收应付科目。',
    '转化订单',
    { type: 'warning' }
  );
  const res = await store.convertOrder(detail.value.id, {});
  ElMessage.success(`订单已转化生成：${res.order.orderNo}`);
  router.push(`/orders/${res.order.id}`);
}

function goEdit() {
  router.push(`/quotations/edit/${detail.value.id}`);
}

onMounted(load);
</script>

<style scoped>
.quotation-detail-page {
  padding: 20px;
  background: var(--color-bg-container, #ffffff);
  border-radius: var(--radius-lg, 8px);
  border: 1px solid var(--color-border-subtle, #f0f0f0);
}

/* 顶部操作与标题工具栏 */
.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
  flex-wrap: wrap;
  gap: 12px;
}

.header-left {
  display: flex;
  align-items: center;
  gap: 14px;
}

.back-btn {
  font-size: 13px;
}

.title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
}

.quote-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: #0f172a;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.convert-btn {
  font-weight: 600;
}

/* KPI 财务态势条 */
.kpi-banner {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 12px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 16px 20px;
  margin-bottom: 20px;
}

.kpi-cell {
  display: flex;
  flex-direction: column;
}

.cell-label {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 4px;
}

.cell-val {
  font-size: 20px;
  font-weight: 700;
  line-height: 1.2;
}

.curr {
  font-size: 14px;
  color: #64748b;
  margin-right: 2px;
}

.cell-desc {
  font-size: 11px;
  color: #94a3b8;
  margin-top: 4px;
}

.text-primary {
  color: #2563eb;
}
.text-success {
  color: #16a34a;
}
.text-warning {
  color: #d97706;
}
.text-danger {
  color: #dc2626;
}
.text-muted {
  color: #64748b;
}
.text-dark {
  color: #1e293b;
}

/* 内容区域布局 */
.content-grid {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.card-box {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 18px 20px;
}

.box-title-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
}

.box-title {
  font-size: 15px;
  font-weight: 600;
  color: #0f172a;
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 14px;
}

.fee-count {
  font-size: 12px;
  color: #94a3b8;
}

/* 航线流向展示图 */
.route-display {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #f1f5f9;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  padding: 18px 30px;
  margin-bottom: 16px;
}

.port-point {
  display: flex;
  flex-direction: column;
}

.port-type {
  font-size: 12px;
  color: #64748b;
}

.port-name {
  font-size: 18px;
  font-weight: 700;
  color: #0f172a;
  margin-top: 2px;
}

.origin {
  align-items: flex-start;
}
.dest {
  align-items: flex-end;
}

.route-path {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  margin: 0 40px;
}

.path-line {
  width: 100%;
  height: 2px;
  background: #94a3b8;
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
}

.path-badge {
  position: relative;
  z-index: 2;
  background: #ffffff;
  border: 1px solid #cbd5e1;
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  margin-bottom: 6px;
}

.ship-icon {
  position: relative;
  z-index: 2;
  background: #2563eb;
  color: #ffffff;
  border-radius: 50%;
  padding: 4px;
  font-size: 14px;
}

.mt-14 {
  margin-top: 14px;
}

/* 费用明细表格 */
.fee-table {
  width: 100%;
}

.fee-name {
  font-size: 13px;
  color: #1e293b;
}

.category-tag {
  display: inline-block;
  padding: 2px 8px;
  background: #f1f5f9;
  border-radius: 4px;
  font-size: 12px;
  color: #475569;
}

.direction-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 11px;
  font-weight: 600;
}

.direction-pill.rev {
  background: #eff6ff;
  color: #2563eb;
}

.direction-pill.exp {
  background: #fef2f2;
  color: #dc2626;
}

.supplier-text {
  font-size: 12px;
  color: #475569;
}

/* 状态药丸 */
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 12px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}

.status-draft {
  background: #f1f5f9;
  color: #475569;
}
.status-draft .status-dot {
  background: #94a3b8;
}

.status-sent {
  background: #eff6ff;
  color: #2563eb;
}
.status-sent .status-dot {
  background: #3b82f6;
}

.status-confirmed {
  background: #ecfdf5;
  color: #059669;
}
.status-confirmed .status-dot {
  background: #10b981;
}

.status-converted {
  background: #f5f3ff;
  color: #7c3aed;
}
.status-converted .status-dot {
  background: #8b5cf6;
}

.status-cancelled {
  background: #fef2f2;
  color: #dc2626;
}
.status-cancelled .status-dot {
  background: #ef4444;
}

@media (max-width: 992px) {
  .kpi-banner {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 576px) {
  .kpi-banner {
    grid-template-columns: 1fr;
  }
  .route-display {
    flex-direction: column;
    gap: 16px;
  }
  .route-path {
    margin: 10px 0;
    width: 100%;
  }
}
</style>
