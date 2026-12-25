<template>
  <div class="customer-workbench">
    <!-- 页面标题与态势 -->
    <div class="page-heading">
      <div class="heading-left">
        <div class="heading-title-row">
          <span class="heading-icon-badge"
            ><el-icon><User /></el-icon
          ></span>
          <h2 class="heading-title">客户画像与资信中心</h2>
          <span class="live-pill active"><span class="live-dot pulse"></span>CRM 协同</span>
        </div>
        <span class="page-desc">全生命周期管理客商资质档案、评级画像、信用账期与收支对账</span>
      </div>
      <div class="heading-metrics">
        <div class="metric-badge">
          <span class="mb-label">系统客户总数</span>
          <span class="mb-val tabular-nums">{{ total }}</span>
        </div>
      </div>
    </div>

    <!-- 顶栏 KPI 态势卡 -->
    <div class="kpi-grid">
      <div
        v-for="(c, i) in topStats"
        :key="i"
        class="kpi-card"
        :class="'kpi-' + i"
      >
        <div class="kpi-body">
          <div class="kpi-label">{{ c.label }}</div>
          <div
            class="kpi-val tabular-nums"
            :style="{ color: c.color }"
          >
            {{ c.value }}
          </div>
          <div class="kpi-sub">{{ c.sub }}</div>
        </div>
      </div>
    </div>

    <!-- 浮动批量操作条 -->
    <transition name="el-fade-in">
      <div
        v-if="multiple.length"
        class="batch-action-bar"
      >
        <div class="bar-info">
          <span class="dot-indicator"></span>
          已勾选 <span class="selected-count tabular-nums">{{ multiple.length }}</span> 位客户
        </div>
        <div class="bar-btns">
          <el-button
            type="success"
            size="small"
            plain
            @click="batchStatus('active')"
            >批量启用</el-button
          >
          <el-button
            type="warning"
            size="small"
            plain
            @click="batchStatus('inactive')"
            >批量停用</el-button
          >
          <el-button
            type="danger"
            size="small"
            plain
            @click="batchRemove"
            >批量删除</el-button
          >
        </div>
      </div>
    </transition>

    <!-- 核心表格工作台 -->
    <div class="page-card table-wrapper">
      <div class="filter-toolbar">
        <div class="toolbar-left">
          <el-input
            v-model="query.keyword"
            placeholder="搜索客户名称 / 编码 / 联系人"
            clearable
            style="width: 280px"
            @keyup.enter="load(1)"
            @clear="load(1)"
          >
            <template #prefix
              ><el-icon><Search /></el-icon
            ></template>
          </el-input>
          <el-select
            v-model="query.type"
            placeholder="全部客户类型"
            clearable
            style="width: 140px"
            @change="load(1)"
          >
            <el-option
              v-for="(t, k) in CUSTOMER_TYPE"
              :key="k"
              :label="t"
              :value="k"
            />
          </el-select>
          <el-select
            v-model="query.status"
            placeholder="状态"
            clearable
            style="width: 110px"
            @change="load(1)"
          >
            <el-option
              label="启用"
              value="active"
            />
            <el-option
              label="停用"
              value="inactive"
            />
          </el-select>
          <el-button
            type="primary"
            @click="load(1)"
          >
            <el-icon><Search /></el-icon>查询
          </el-button>
        </div>
        <div class="toolbar-right">
          <el-button @click="importer.open()"
            ><el-icon><Upload /></el-icon>批量导入</el-button
          >
          <el-button @click="load(1)"
            ><el-icon><Refresh /></el-icon>刷新</el-button
          >
          <el-button
            type="primary"
            data-highlight-step="customer"
            @click="openDialog()"
          >
            <el-icon><Plus /></el-icon>新增客户
          </el-button>
        </div>
      </div>

      <el-table
        :data="list"
        v-loading="loading"
        stripe
        @selection-change="onSelect"
        class="enterprise-table"
      >
        <template #empty>
          <EmptyGuide
            v-if="!loading"
            :mode="isFiltered ? 'filtered' : 'guide'"
            title="还没有客户"
            hint="客户是业务链路的起点。添加第一个客户后，可以继续录入报价、创建订单。"
            action-text="添加第一个客户"
            @action="openDialog()"
            @reset="resetFilters"
          />
        </template>
        <el-table-column
          type="selection"
          width="46"
          align="center"
        />
        <el-table-column
          label="客户编码"
          width="140"
        >
          <template #default="{ row }">
            <span class="code-chip tabular-nums">{{ row.code }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="name"
          label="客户名称"
          min-width="220"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <div class="company-name-cell">
              <span class="company-name text-main">{{ row.name }}</span>
              <span
                v-if="row.shortName"
                class="short-name-tag"
                >{{ row.shortName }}</span
              >
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="类型"
          width="110"
        >
          <template #default="{ row }">
            <span class="type-pill">{{ dictText(CUSTOMER_TYPE, row.type) }}</span>
          </template>
        </el-table-column>
        <el-table-column
          label="资信等级"
          width="100"
          align="center"
        >
          <template #default="{ row }">
            <span
              class="level-chip"
              :class="'level-' + String(row.level).toLowerCase()"
            >
              {{ row.level }} 级
            </span>
          </template>
        </el-table-column>
        <el-table-column
          label="联系人 / 电话"
          width="170"
        >
          <template #default="{ row }">
            <div class="contact-box">
              <span class="contact-name">{{ row.contact || '-' }}</span>
              <span
                v-if="row.phone"
                class="contact-phone tabular-nums"
                >{{ row.phone }}</span
              >
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="信用额度 / 账期"
          width="170"
          align="right"
        >
          <template #default="{ row }">
            <div class="credit-cell tabular-nums">
              <span class="limit-val">{{ money(row.creditLimit || 0) }}</span>
              <span class="terms-sub">{{ row.paymentTerms ?? 30 }} 天账期</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="状态"
          width="100"
          align="center"
        >
          <template #default="{ row }">
            <span
              class="status-indicator"
              :class="row.status"
            >
              <span class="status-dot"></span>
              {{ row.status === 'active' ? '正常启用' : '已停用' }}
            </span>
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          width="220"
          fixed="right"
        >
          <template #default="{ row }">
            <div class="action-btn-group">
              <el-button
                link
                type="primary"
                @click="$router.push(`/customers/${row.id}`)"
                >画像 360°</el-button
              >
              <el-button
                link
                type="primary"
                @click="openDialog(row)"
                >编辑</el-button
              >
              <el-button
                link
                :type="row.status === 'active' ? 'warning' : 'success'"
                @click="toggleStatus(row)"
              >
                {{ row.status === 'active' ? '停用' : '启用' }}
              </el-button>
              <el-button
                link
                type="danger"
                @click="remove(row)"
                >删除</el-button
              >
            </div>
          </template>
        </el-table-column>
      </el-table>

      <div class="pager">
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

    <!-- 新增/编辑弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? '编辑客户档案' : '新建客商档案'"
      width="660px"
      destroy-on-close
      class="enterprise-dialog"
    >
      <el-form
        :model="form"
        label-width="100px"
      >
        <el-row :gutter="16">
          <el-col :span="12"
            ><el-form-item
              label="客户名称"
              required
              ><el-input
                v-model="form.name"
                placeholder="请输入工商登记法定全称" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="客户编码"
              ><el-input
                v-model="form.code"
                :disabled="!!form.id"
                placeholder="留空自动按编号规则生成" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="客户类型"
              ><el-select
                v-model="form.type"
                style="width: 100%"
                ><el-option
                  v-for="(t, k) in CUSTOMER_TYPE"
                  :key="k"
                  :label="t"
                  :value="k" /></el-select></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="客户等级"
              ><el-select
                v-model="form.level"
                style="width: 100%"
                ><el-option
                  v-for="l in ['A', 'B', 'C', 'D']"
                  :key="l"
                  :label="l + ' 级 (资信分类)'"
                  :value="l" /></el-select></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="主联系人"
              ><el-input
                v-model="form.contact"
                placeholder="主要对接人姓名" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="联系电话"
              ><el-input
                v-model="form.phone"
                placeholder="固话或移动电话" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="企业邮箱"
              ><el-input
                v-model="form.email"
                placeholder="商务对账联系邮箱" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="信用额度(元)"
              ><el-input-number
                v-model="form.creditLimit"
                :min="0"
                :step="10000"
                style="width: 100%" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="授信占用修正(元)"
              ><el-input-number
                v-model="form.creditLimitAdjust"
                :step="1000"
                style="width: 100%"
                placeholder="过渡期老账占用手工修正" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="账期（天）"
              ><el-input-number
                v-model="form.paymentTerms"
                :min="0"
                :max="365"
                :step="5"
                style="width: 100%"
                placeholder="默认 30 天" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="统一税号"
              ><el-input
                v-model="form.taxNo"
                placeholder="纳税人识别号（15/18/20位）" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="默认数电票种"
              ><el-select
                v-model="form.defaultVatType"
                style="width: 100%"
                ><el-option
                  label="数电专票"
                  value="vat_special" /><el-option
                  label="数电普票"
                  value="vat_normal" /></el-select></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="开户银行"
              ><el-input
                v-model="form.bankName"
                placeholder="购方开票开户行" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="银行账号"
              ><el-input
                v-model="form.bankAccount"
                placeholder="购方开票银行账号" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="开票电话"
              ><el-input
                v-model="form.invoicePhone"
                placeholder="票面联系电话" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="收票邮箱"
              ><el-input
                v-model="form.invoiceEmail"
                placeholder="数电票自动推送邮箱" /></el-form-item
          ></el-col>
          <el-col :span="24"
            ><el-form-item label="开票地址"
              ><el-input
                v-model="form.invoiceAddress"
                placeholder="票面注册地址（留空默认取办公地址）" /></el-form-item
          ></el-col>
          <el-col :span="24"
            ><el-form-item label="主营货类"
              ><el-input
                v-model="form.businessScope"
                placeholder="例如：机械设备、纺织品、光伏组件" /></el-form-item
          ></el-col>
          <el-col :span="24"
            ><el-form-item label="注册/办公地址"
              ><el-input
                v-model="form.address"
                placeholder="详细地址" /></el-form-item
          ></el-col>
          <el-col :span="24"
            ><el-form-item label="备具备注"
              ><el-input
                v-model="form.remark"
                type="textarea"
                :rows="2"
                placeholder="填写业务背景或风控备忘" /></el-form-item
          ></el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="save"
          >保存档案</el-button
        >
      </template>
    </el-dialog>

    <!-- 批量导入 -->
    <el-dialog
      v-model="importer.visible.value"
      title="批量导入客商档案"
      width="540px"
      @closed="importer.close()"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 14px"
      >
        请先下载标准模板，按格式填写后上传 Excel 文件（.xlsx）。客户编码留空将自动递增生成。
      </el-alert>
      <div class="import-actions">
        <el-button @click="importer.downloadTemplate()"
          ><el-icon><Download /></el-icon>下载客户导入模板</el-button
        >
        <el-upload
          :auto-upload="false"
          :limit="1"
          :on-change="(f) => importer.onFileChange(f.raw)"
          accept=".xlsx,.xls"
          :on-remove="() => importer.onFileChange(null)"
        >
          <el-button
            type="primary"
            plain
            ><el-icon><FolderOpened /></el-icon>选择数据表</el-button
          >
        </el-upload>
      </div>
      <div
        v-if="importer.file.value"
        class="import-file-tip"
      >
        已就绪文件：{{ importer.file.value.name }}
      </div>
      <div
        v-if="importer.result.value"
        class="import-result"
      >
        <el-alert
          :type="importer.result.value.failed ? 'warning' : 'success'"
          :closable="false"
          show-icon
          :title="importer.result.value.msg"
        />
        <ul
          v-if="importer.result.value.errors && importer.result.value.errors.length"
          class="import-errors"
        >
          <li
            v-for="(e, i) in importer.result.value.errors"
            :key="i"
          >
            {{ e }}
          </li>
        </ul>
      </div>
      <template #footer>
        <el-button @click="importer.close()">关闭</el-button>
        <el-button
          type="primary"
          :loading="importer.uploading.value"
          @click="importer.submit()"
          >执行导入</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref, computed, watch, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { customerAPI, customerStatsAPI, customerImportAPI, customerImportTemplateAPI } from '@/api';
import { CUSTOMER_TYPE, dictText, money } from '@/utils/dicts';
import { useImport } from '@/composables/useImport';
import EmptyGuide from '@/components/EmptyGuide.vue';
import { useOnboardingHint } from '@/composables/useOnboardingHint';

const { showHint } = useOnboardingHint();
const route = useRoute();

const isFiltered = computed(() => !!(query.keyword || query.type || query.status));
function resetFilters() {
  query.keyword = '';
  query.type = '';
  query.status = '';
  load(1);
}

watch(
  () => route.query.new,
  (v) => {
    if (v === '1') openDialog();
  },
  { immediate: true }
);

const loading = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const query = reactive({ page: 1, pageSize: 10, keyword: '', type: '', status: '' });
const dialogVisible = ref(false);
const form = ref({});
const multiple = ref([]);

const importer = useImport({
  importAPI: customerImportAPI,
  templateAPI: customerImportTemplateAPI,
  refresh: () => load(1),
  fileName: '客户',
});

function onSelect(rows) {
  multiple.value = rows;
}
const selectedIds = () => multiple.value.map((r) => r.id);

async function batchStatus(status) {
  await ElMessageBox.confirm(
    `确认将选中的 ${selectedIds().length} 位客户${status === 'active' ? '启用' : '停用'}？`,
    '批量操作',
    { type: 'warning' }
  );
  await customerAPI.batchUpdate(selectedIds(), { status });
  ElMessage.success(status === 'active' ? '已批量启用' : '已批量停用');
  multiple.value = [];
  load();
  loadStats();
}

async function batchRemove() {
  await ElMessageBox.confirm(
    `确认删除选中的 ${selectedIds().length} 位客户？删除后可在回收站中恢复。`,
    '批量删除',
    { type: 'warning' }
  );
  await customerAPI.batchRemove(selectedIds());
  ElMessage.success('已批量删除');
  multiple.value = [];
  load();
  loadStats();
}

const topStats = ref([]);

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await customerAPI.list(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

async function loadStats() {
  const rows = await customerStatsAPI();
  const totalCus = rows.length;
  const levelA = rows.filter((r) => r.level === 'A').length;
  const totalOrders = rows.reduce((s, r) => s + r.orderCount, 0);
  const totalRecv = rows.reduce((s, r) => s + r.receivable, 0);
  topStats.value = [
    { label: '客户建档总量', value: totalCus, color: 'var(--brand)', sub: '当前正常合作主体' },
    { label: 'A 级核心客商', value: levelA, color: 'var(--danger)', sub: '重点风控与授信主体' },
    {
      label: '全周期关联订单',
      value: totalOrders,
      color: 'var(--warning)',
      sub: '累计委托货运单量',
    },
    { label: '在途应收余额', value: money(totalRecv), color: '#0284c7', sub: '当前未清算结算款' },
  ];
}

function openDialog(row) {
  form.value = row
    ? { creditLimitAdjust: 0, ...row }
    : {
        type: 'shipper',
        level: 'B',
        status: 'active',
        creditLimit: 0,
        creditLimitAdjust: 0,
        paymentTerms: 30,
      };
  dialogVisible.value = true;
}

async function save() {
  if (!form.value.name) return ElMessage.warning('请填写客户名称');
  saving.value = true;
  try {
    if (form.value.id) await customerAPI.update(form.value.id, form.value);
    else await customerAPI.create(form.value);
    ElMessage.success('保存成功');
    if (!form.value.id) showHint('customer_created');
    dialogVisible.value = false;
    load();
    loadStats();
  } finally {
    saving.value = false;
  }
}

async function toggleStatus(row) {
  await customerAPI.update(row.id, {
    ...row,
    status: row.status === 'active' ? 'inactive' : 'active',
  });
  ElMessage.success('状态已更新');
  load();
  loadStats();
}

async function remove(row) {
  await ElMessageBox.confirm(`确认删除客户「${row.name}」？`, '提示', { type: 'warning' });
  await customerAPI.remove(row.id);
  ElMessage.success('已删除');
  load();
  loadStats();
}

onMounted(() => {
  load(1);
  loadStats();
});
</script>

<style scoped>
.customer-workbench {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 4px 0;
}

.heading-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.heading-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.heading-icon-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  background: var(--brand-light);
  color: var(--brand);
  font-size: 16px;
}

.heading-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-main);
  letter-spacing: -0.02em;
}

.live-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  background: var(--brand-light);
  color: var(--brand);
  border: 1px solid rgba(0, 82, 204, 0.15);
}

.live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--brand);
}

.live-dot.pulse {
  animation: pulse-ring 2s infinite cubic-bezier(0.4, 0, 0.6, 1);
}

@keyframes pulse-ring {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
  }
  50% {
    transform: scale(1.4);
    opacity: 0.6;
  }
}

.page-desc {
  font-size: 13px;
  color: var(--text-muted);
}

.heading-metrics {
  display: flex;
  align-items: center;
  gap: 12px;
}

.metric-badge {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  background: #fff;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  padding: 6px 14px;
  box-shadow: var(--shadow-sm);
}

.mb-label {
  font-size: 11px;
  color: var(--text-muted);
  text-transform: uppercase;
  font-weight: 600;
}

.mb-val {
  font-size: 18px;
  font-weight: 700;
  color: var(--brand);
  font-family: var(--font-mono);
}

/* KPI 卡片网格 */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 14px;
}

.kpi-card {
  position: relative;
  background: #fff;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-md);
  padding: 14px 18px;
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  transition:
    transform 0.2s,
    box-shadow 0.2s;
}

.kpi-card::before {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 4px;
}

.kpi-0::before {
  background: var(--brand);
}
.kpi-1::before {
  background: var(--danger);
}
.kpi-2::before {
  background: var(--warning);
}
.kpi-3::before {
  background: #0284c7;
}

.kpi-card:hover {
  transform: translateY(-2px);
  box-shadow: var(--shadow-md);
}

.kpi-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.kpi-val {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  font-family: var(--font-mono);
  margin-bottom: 4px;
}

.kpi-sub {
  font-size: 12px;
  color: var(--text-muted);
}

/* 浮动批量操作条 */
.batch-action-bar {
  position: sticky;
  top: 60px;
  z-index: 20;
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(8px);
  border: 1px solid var(--brand);
  border-radius: var(--radius-sm);
  padding: 10px 16px;
  box-shadow: 0 4px 14px rgba(0, 82, 204, 0.12);
}

.bar-info {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-main);
}

.dot-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--brand);
}

.selected-count {
  font-weight: 700;
  color: var(--brand);
  font-family: var(--font-mono);
}

.bar-btns {
  display: flex;
  gap: 8px;
}

/* 过滤工具栏 */
.filter-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  flex-wrap: wrap;
  gap: 12px;
}

.toolbar-left,
.toolbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* 表格内部单元格 */
.code-chip {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--brand);
  background: var(--brand-light);
  padding: 2px 6px;
  border-radius: 4px;
}

.company-name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.company-name {
  font-weight: 600;
}

.short-name-tag {
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-canvas);
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  padding: 1px 4px;
}

.type-pill {
  display: inline-block;
  font-size: 12px;
  color: var(--text-secondary);
  background: #f1f5f9;
  border-radius: 4px;
  padding: 2px 6px;
}

.level-chip {
  display: inline-block;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
}

.level-a {
  background: #fef2f2;
  color: #dc2626;
  border: 1px solid #fecaca;
}

.level-b {
  background: #fffbeb;
  color: #d97706;
  border: 1px solid #fde68a;
}

.level-c {
  background: #eff6ff;
  color: #2563eb;
  border: 1px solid #bfdbfe;
}

.level-d {
  background: #f8fafc;
  color: #64748b;
  border: 1px solid #e2e8f0;
}

.contact-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.contact-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-main);
}

.contact-phone {
  font-size: 11px;
  color: var(--text-muted);
  font-family: var(--font-mono);
}

.credit-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-family: var(--font-mono);
}

.limit-val {
  font-weight: 600;
  color: var(--text-main);
}

.terms-sub {
  font-size: 11px;
  color: var(--text-muted);
}

.status-indicator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}

.status-indicator.active {
  color: var(--success);
}

.status-indicator.inactive {
  color: var(--text-muted);
}

.status-indicator .status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.action-btn-group {
  display: flex;
  gap: 4px;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}

.import-actions {
  display: flex;
  gap: 16px;
  align-items: center;
  margin-bottom: 12px;
}

.import-file-tip {
  font-size: 13px;
  color: var(--success);
  margin-bottom: 10px;
}

.import-errors {
  margin: 10px 0 0;
  padding-left: 18px;
  max-height: 160px;
  overflow: auto;
}

.import-errors li {
  font-size: 12px;
  color: var(--danger);
  line-height: 1.7;
}

@media (max-width: 992px) {
  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
</style>
