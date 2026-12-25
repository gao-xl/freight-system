<template>
  <div class="quotation-page page-card">
    <!-- 顶部数据态势指标 -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">报价单总量</span>
          <span class="kpi-icon-wrap blue"
            ><el-icon><Document /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ stats?.total ?? 0 }}</span>
          <span class="kpi-sub">累计商机记录</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">报价总金额</span>
          <span class="kpi-icon-wrap green"
            ><el-icon><Money /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">¥{{ money(stats?.totalAmount) }}</span>
          <span class="kpi-sub">全渠道意向报价敞口</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">预估运价成本</span>
          <span class="kpi-icon-wrap purple"
            ><el-icon><Wallet /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">¥{{ money(stats?.costAmount) }}</span>
          <span class="kpi-sub">船东与承运外包底价</span>
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-header">
          <span class="kpi-title">成单转化率</span>
          <span class="kpi-icon-wrap amber"
            ><el-icon><TrendCharts /></el-icon
          ></span>
        </div>
        <div class="kpi-body">
          <span class="kpi-value font-mono">{{ stats?.conversionRate ?? 0 }}%</span>
          <span class="kpi-sub">报价转订单效能</span>
        </div>
      </div>
    </div>

    <!-- 检索与功能工具条 -->
    <div class="action-bar">
      <div class="search-group">
        <el-input
          v-model="query.keyword"
          placeholder="搜索报价单号 / 品名 / 起止港口..."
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
          placeholder="报价状态"
          clearable
          class="status-select"
          @change="load(1)"
        >
          <el-option
            v-for="(v, k) in QUOTATION_STATUS"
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

      <div class="button-group">
        <el-button
          v-if="aiStore.isEnabled('quotation_assist')"
          type="success"
          plain
          class="ai-btn"
          @click="aiQuoteDrawerVisible = true"
        >
          <el-icon><MagicStick /></el-icon>AI 智能报价生成
        </el-button>
        <el-button
          type="primary"
          class="create-btn"
          @click="$router.push('/quotations/edit')"
        >
          <el-icon><Plus /></el-icon>新建报价单
        </el-button>
      </div>
    </div>

    <!-- 报价数据核心表格 -->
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
            title="还没有报价单"
            hint="报价是业务链路的关键发起点。录入一份航线报价，客户确认后可一键流转为业务订单。"
            action-text="录入第一份报价"
            @action="router.push('/quotations/edit')"
            @reset="resetFilters"
          />
        </template>

        <el-table-column
          label="报价单号"
          width="160"
        >
          <template #default="{ row }">
            <span
              class="quote-chip font-mono"
              @click="$router.push(`/quotations/${row.id}`)"
            >
              <el-icon class="chip-icon"><Document /></el-icon>
              {{ row.quoteNo }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="客户信息"
          min-width="180"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <div class="cust-cell">
              <span class="cust-name">{{ row.customer?.name || '-' }}</span>
              <span
                v-if="row.customer?.code"
                class="cust-code font-mono"
                >{{ row.customer.code }}</span
              >
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="航线流向"
          min-width="190"
        >
          <template #default="{ row }">
            <div class="route-badge">
              <span class="port port-origin">{{ row.originPort || '起运港' }}</span>
              <span class="route-arrow">→</span>
              <span class="port port-dest">{{ row.destPort || '目的港' }}</span>
            </div>
          </template>
        </el-table-column>

        <el-table-column
          prop="cargoDesc"
          label="货物品名"
          min-width="130"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="cargo-text">{{ row.cargoDesc || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="运输模式"
          width="130"
        >
          <template #default="{ row }">
            <span class="mode-tag">
              {{ MODE[row.mode] || row.mode }} ·
              {{ SERVICE_TYPE[row.serviceType] || row.serviceType }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="报价总额"
          width="140"
          align="right"
        >
          <template #default="{ row }">
            <div class="amount-cell font-mono font-semibold">
              <span class="curr-symbol">{{ row.currency === 'USD' ? '$' : '¥' }}</span>
              {{ money(row.totalAmount) }}
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="预估毛利率"
          width="110"
          align="right"
        >
          <template #default="{ row }">
            <span
              class="margin-pill font-mono"
              :class="{
                'margin-high': Number(row.profitRate) >= 20,
                'margin-mid': Number(row.profitRate) >= 10 && Number(row.profitRate) < 20,
                'margin-low': Number(row.profitRate) < 10,
              }"
            >
              {{ row.profitRate }}%
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="有效期至"
          width="120"
        >
          <template #default="{ row }">
            <span class="valid-date font-mono">{{ row.validUntil || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="状态"
          width="100"
          align="center"
        >
          <template #default="{ row }">
            <span :class="['status-pill', 'status-' + row.status]">
              <span class="status-dot"></span>
              {{ statusOf(QUOTATION_STATUS, row.status).text }}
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
                @click="$router.push(`/quotations/${row.id}`)"
              >
                详情
              </el-button>
              <el-button
                v-if="row.status === 'draft'"
                link
                type="primary"
                size="small"
                @click="$router.push(`/quotations/edit/${row.id}`)"
              >
                编辑
              </el-button>
              <el-button
                v-if="row.status === 'draft'"
                link
                type="warning"
                size="small"
                @click="send(row)"
              >
                发送
              </el-button>
              <el-button
                v-if="row.status === 'sent'"
                link
                type="success"
                size="small"
                @click="confirm(row)"
              >
                确认
              </el-button>
              <el-button
                v-if="row.status === 'confirmed'"
                link
                type="success"
                size="small"
                class="convert-btn"
                @click="convert(row)"
              >
                转订单
              </el-button>
              <el-button
                v-if="row.status === 'draft' || row.status === 'cancelled'"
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

    <!-- AI 智能报价 Copilot 弹窗 -->
    <el-dialog
      v-model="aiVisible"
      title="AI 智能报价生成工作箱"
      width="720px"
      custom-class="ai-dialog"
      destroy-on-close
      @closed="
        aiText = '';
        aiDraft = '';
      "
    >
      <div class="ai-box">
        <div class="ai-banner">
          <div class="banner-title">
            <el-icon><MagicStick /></el-icon>
            AI 航运询价自动解析与报价邮件草稿生成
          </div>
          <div class="banner-desc">
            粘贴客户的微信聊天记录、邮件询盘或即时消息，算法将自动提取起运港、目的港、柜型品名，并装配标准海运报价草案。
          </div>
        </div>

        <div class="sample-tags">
          <span class="sample-label">快捷示例：</span>
          <el-tag
            size="small"
            class="sample-tag"
            @click="aiText = '下周去汉堡，2个40HQ，FOB上海，货品为汽车配件，报个海运费底价'"
          >
            上海至汉堡 40HQ 询价
          </el-tag>
          <el-tag
            size="small"
            class="sample-tag"
            @click="aiText = '宁波到洛杉矶，1个20GP，普通纺织品，需要含THC和文件费报价'"
          >
            宁波至美西 20GP 询价
          </el-tag>
        </div>

        <el-input
          type="textarea"
          :rows="4"
          v-model="aiText"
          placeholder="例如：您好，下周我们有一批机器要从深圳蛇口发往鹿特丹，1个40HQ，约18吨，请提供海运及港杂费报价..."
          class="ai-input"
        />

        <div
          v-if="aiDraft"
          class="ai-result-panel"
        >
          <div class="result-header">
            <span class="result-title">
              <el-icon><Check /></el-icon> AI 生成的标准报价单邮件草稿
            </span>
            <el-button
              size="small"
              type="primary"
              plain
              @click="copyDraft"
            >
              <el-icon><CopyDocument /></el-icon> 一键复制文本
            </el-button>
          </div>
          <el-input
            type="textarea"
            :rows="9"
            v-model="aiDraft"
            readonly
            class="result-textarea"
          />
        </div>
      </div>

      <template #footer>
        <span class="dialog-footer">
          <el-button @click="aiVisible = false">关闭</el-button>
          <el-button
            type="success"
            :loading="aiGenerating"
            :disabled="!aiText.trim()"
            @click="doAiGenerate"
          >
            <el-icon><MagicStick /></el-icon> 开始智能解析
          </el-button>
        </span>
      </template>
    </el-dialog>

    <AiExtractDrawer
      v-model="aiQuoteDrawerVisible"
      module-code="quotation_assist"
      title="AI 微信/邮件询价解析与报价生成"
      @confirmed="load()"
    />
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Search,
  Plus,
  MagicStick,
  Document,
  Money,
  Wallet,
  TrendCharts,
  CopyDocument,
  Check,
} from '@element-plus/icons-vue';
import { useQuotationStore } from '@/stores/quotation';
import { useAiConfigStore } from '@/stores/aiConfig';
import AiExtractDrawer from '@/components/ai/AiExtractDrawer.vue';
const aiStore = useAiConfigStore();
const aiQuoteDrawerVisible = ref(false);
import { QUOTATION_STATUS, MODE, SERVICE_TYPE, statusOf, money } from '@/utils/dicts';
import EmptyGuide from '@/components/EmptyGuide.vue';
import request from '@/api/request';

const router = useRouter();
const store = useQuotationStore();

const aiVisible = ref(false);
const aiText = ref('');
const aiDraft = ref('');
const aiGenerating = ref(false);

const doAiGenerate = async () => {
  if (!aiText.value.trim()) return;
  aiGenerating.value = true;
  aiDraft.value = '';
  try {
    const res = await request.post('/quotations/ai-parse', { text: aiText.value });
    const parsedData = res;

    const rateData = {
      oceanFreight: 'USD 1250 / 40HQ',
      thc: 'CNY 1000 / 40HQ',
      doc: 'CNY 500 / BL',
      validUntil: '2026-10-31',
    };

    const generateRes = await request.post('/quotations/ai-generate', { parsedData, rateData });
    aiDraft.value = generateRes.emailDraft;
    ElMessage.success('AI 报价草案生成完毕');
  } catch (error) {
    ElMessage.error(error.message || 'AI 解析生成失败');
  } finally {
    aiGenerating.value = false;
  }
};

const copyDraft = () => {
  navigator.clipboard.writeText(aiDraft.value);
  ElMessage.success('报价草稿已复制到系统剪贴板');
};

const loading = ref(false);
const list = ref([]);
const total = ref(0);
const stats = ref(null);
const query = reactive({ page: 1, pageSize: 10, keyword: '', status: '' });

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
    const data = await store.fetchList(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

async function send(row) {
  await store.send(row.id);
  ElMessage.success('已正式向客户发送报价');
  load();
}

async function confirm(row) {
  await store.confirm(row.id);
  ElMessage.success('客户已确认报价接受');
  load();
}

async function convert(row) {
  await ElMessageBox.confirm(
    `确认将报价单「${row.quoteNo}」转化为正式订单？系统将同步生成对应订单及收支应收应付科目。`,
    '转订单确认',
    { type: 'warning' }
  );
  const res = await store.convertOrder(row.id, {});
  ElMessage.success(`订单已生成并就绪：${res.order.orderNo}`);
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`确认删除报价单「${row.quoteNo}」？删除后将无法恢复。`, '删除确认', {
    type: 'warning',
  });
  await store.remove(row.id);
  ElMessage.success('报价单已移除');
  load();
}

onMounted(async () => {
  load(1);
  stats.value = await store.fetchStats();
});
</script>

<style scoped>
.quotation-page {
  padding: 20px;
  background: var(--color-bg-container, #ffffff);
  border-radius: var(--radius-lg, 8px);
  border: 1px solid var(--color-border-subtle, #f0f0f0);
}

/* 4联 KPI 统计大盘 */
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

.kpi-sub {
  font-size: 12px;
  color: var(--color-text-tertiary, #94a3b8);
  margin-top: 4px;
}

/* 操作检索工具条 */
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

.dot-draft {
  background: #94a3b8;
}
.dot-sent {
  background: #3b82f6;
}
.dot-confirmed {
  background: #10b981;
}
.dot-converted {
  background: #8b5cf6;
}
.dot-cancelled {
  background: #ef4444;
}

.button-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ai-btn {
  background: #f0fdf4;
  border-color: #86efac;
  color: #15803d;
  font-weight: 500;
}

.ai-btn:hover {
  background: #dcfce7;
  border-color: #4ade80;
  color: #166534;
}

/* 表格主体及单元格样式 */
.table-container {
  overflow-x: auto;
}

.enterprise-table {
  width: 100%;
}

.quote-chip {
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
  cursor: pointer;
  transition: all 0.15s ease;
}

.quote-chip:hover {
  background: #e2e8f0;
  color: #0284c7;
  border-color: #38bdf8;
}

.chip-icon {
  font-size: 12px;
  color: #64748b;
}

.cust-cell {
  display: flex;
  flex-direction: column;
}

.cust-name {
  font-size: 13px;
  font-weight: 500;
  color: #1e293b;
}

.cust-code {
  font-size: 11px;
  color: #94a3b8;
}

.route-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f8fafc;
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  font-size: 12px;
}

.port {
  font-weight: 500;
  color: #334155;
}

.route-arrow {
  color: #94a3b8;
  font-weight: 600;
}

.cargo-text {
  font-size: 13px;
  color: #475569;
}

.mode-tag {
  display: inline-block;
  padding: 2px 6px;
  background: #f1f5f9;
  border-radius: 3px;
  font-size: 11px;
  color: #475569;
}

.amount-cell {
  font-size: 14px;
  color: #0f172a;
}

.curr-symbol {
  font-size: 12px;
  color: #64748b;
  margin-right: 2px;
}

.margin-pill {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
}

.margin-high {
  background: #ecfdf5;
  color: #059669;
}

.margin-mid {
  background: #eff6ff;
  color: #2563eb;
}

.margin-low {
  background: #fff7ed;
  color: #ea580c;
}

.valid-date {
  font-size: 12px;
  color: #64748b;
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

.row-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.convert-btn {
  font-weight: 600;
}

.pager-wrap {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

/* AI 对话框专属样式 */
.ai-box {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ai-banner {
  background: linear-gradient(135deg, #f0fdf4 0%, #ecfdf5 100%);
  border: 1px solid #bbf7d0;
  border-radius: 6px;
  padding: 12px 14px;
}

.banner-title {
  font-size: 14px;
  font-weight: 600;
  color: #166534;
  display: flex;
  align-items: center;
  gap: 6px;
}

.banner-desc {
  font-size: 12px;
  color: #15803d;
  margin-top: 4px;
  line-height: 1.5;
}

.sample-tags {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sample-label {
  font-size: 12px;
  color: #64748b;
}

.sample-tag {
  cursor: pointer;
  transition: all 0.2s;
}

.sample-tag:hover {
  border-color: #10b981;
  color: #059669;
}

.ai-result-panel {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  padding: 12px;
}

.result-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.result-title {
  font-size: 13px;
  font-weight: 600;
  color: #059669;
  display: flex;
  align-items: center;
  gap: 4px;
}

.result-textarea :deep(.el-textarea__inner) {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  line-height: 1.6;
  background: #ffffff;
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
