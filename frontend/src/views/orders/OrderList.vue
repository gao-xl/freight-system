<template>
  <div class="orders-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">订单管理</h1>
        <p class="page-sub">海运整箱（FCL）全流程调度 · 单击行快速预览，或进入完整单票工作台</p>
      </div>
      <div class="head-actions">
        <el-button
          v-if="
            !trashView &&
            uiConfig.isModuleEnabled('ai_copilot') &&
            aiStore.isEnabled('order_booking_extract')
          "
          plain
          type="primary"
          @click="aiBookingVisible = true"
        >
          AI 识托书建单
        </el-button>
        <el-button @click="exportExcel">
          <el-icon><Download /></el-icon>导出 Excel
        </el-button>
        <el-button
          v-if="!trashView"
          type="primary"
          @click="openDialog()"
        >
          <el-icon><Plus /></el-icon>新建订单
        </el-button>
      </div>
    </div>

    <div class="surface-panel">
      <div class="tabs-bar">
        <el-tabs
          v-model="activeTab"
          @tab-change="onTabChange"
        >
          <el-tab-pane
            label="全部订单"
            name="all"
          />
          <el-tab-pane
            label="海运出口"
            name="export"
          />
          <el-tab-pane
            label="海运进口"
            name="import"
          />
          <el-tab-pane
            v-if="uiConfig.isModuleEnabled('release_lock')"
            label="待放单"
            name="pending_release"
          />
        </el-tabs>
        <el-switch
          v-model="isTrash"
          active-text="回收站"
          @change="load(1)"
        />
      </div>

      <div class="filter-bar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索订单号 / S/O / MBL / 箱号 / 港口"
          clearable
          style="width: 280px"
          @keyup.enter="load(1)"
          @clear="load(1)"
        />
        <el-select
          v-model="query.status"
          placeholder="订单状态"
          clearable
          style="width: 140px"
          @change="load(1)"
        >
          <el-option
            v-for="(v, k) in ORDER_STATUS"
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
          查询
        </el-button>
        <el-button
          v-if="hasActiveFilter"
          @click="resetFilters"
        >
          重置
        </el-button>

        <div
          v-if="multiple.length && !trashView"
          class="batch-bar"
        >
          <span class="batch-count">已选 {{ multiple.length }} 项</span>
          <el-button
            size="small"
            @click="advanceDialog = true"
          >
            批量推进
          </el-button>
          <el-button
            size="small"
            @click="statusDialog = true"
          >
            批量完成/取消
          </el-button>
          <el-button
            size="small"
            type="danger"
            plain
            @click="batchRemove"
          >
            批量删除
          </el-button>
        </div>
      </div>

      <AsyncStateWrapper
        :loading="loading"
        :error="loadError"
        :empty="!loading && !loadError && !list.length"
        :empty-title="hasActiveFilter ? '未找到匹配订单' : '还没有海运订单'"
        :empty-hint="
          hasActiveFilter
            ? '请尝试调整关键词或切换分组标签'
            : '点击右上角「新建订单」录入第一票 FCL 业务'
        "
        @retry="load()"
      >
        <el-table
          :data="list"
          stripe
          row-key="id"
          @selection-change="onSelect"
          @row-click="openPreview"
        >
          <el-table-column
            type="selection"
            width="44"
          />
          <el-table-column
            label="订单号"
            width="155"
          >
            <template #default="{ row }">
              <span class="mono link-no">{{ row.orderNo }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="流向"
            width="76"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="
                  row.type === 'import' ? 'warning' : row.type === 'transit' ? 'info' : 'primary'
                "
                effect="light"
              >
                {{ ORDER_TYPE[row.type] || row.type }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="委托客户"
            min-width="160"
            show-overflow-tooltip
          >
            <template #default="{ row }">{{ row.customer?.name || '-' }}</template>
          </el-table-column>
          <el-table-column
            label="航线 POL → POD"
            min-width="170"
          >
            <template #default="{ row }">
              {{ row.originPort || '-' }} → {{ row.destPort || '-' }}
            </template>
          </el-table-column>
          <el-table-column
            label="S/O · MBL"
            min-width="150"
            show-overflow-tooltip
          >
            <template #default="{ row }">
              <span class="mono">{{ row.bookingNo || row.mblNo || '-' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="船期 ETD"
            width="110"
          >
            <template #default="{ row }">{{
              row.etd ? String(row.etd).slice(0, 10) : '-'
            }}</template>
          </el-table-column>
          <el-table-column
            label="状态"
            width="95"
          >
            <template #default="{ row }">
              <el-tag
                v-if="row.deletedAt"
                size="small"
                type="info"
              >
                已删除
              </el-tag>
              <el-tag
                v-else
                size="small"
                :type="ORDER_STATUS[row.status]?.type || 'info'"
              >
                {{ ORDER_STATUS[row.status]?.text || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="放单"
            width="92"
          >
            <template #default="{ row }">
              <el-tag
                v-if="row.releaseStatus && row.releaseStatus !== 'none'"
                size="small"
                :type="releaseTagType(row.releaseStatus)"
                effect="plain"
              >
                {{ releaseText(row.releaseStatus) }}
              </el-tag>
              <span
                v-else
                class="muted"
              >
                -
              </span>
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="210"
            fixed="right"
            align="right"
          >
            <template #default="{ row }">
              <template v-if="row.deletedAt">
                <el-button
                  link
                  type="primary"
                  @click.stop="restoreOrder(row)"
                >
                  恢复
                </el-button>
              </template>
              <template v-else>
                <el-button
                  link
                  type="primary"
                  @click.stop="goWorkspace(row.id)"
                >
                  工作台
                </el-button>
                <el-button
                  link
                  @click.stop="duplicateOrder(row)"
                >
                  复制建单
                </el-button>
                <el-button
                  v-if="row.status === 'draft'"
                  link
                  type="success"
                  @click.stop="confirmOrder(row)"
                >
                  确认
                </el-button>
                <el-button
                  link
                  type="danger"
                  @click.stop="removeOrder(row)"
                >
                  删除
                </el-button>
              </template>
            </template>
          </el-table-column>
        </el-table>

        <div class="pager-row">
          <el-pagination
            v-model:current-page="query.page"
            v-model:page-size="query.pageSize"
            :total="total"
            :page-sizes="[10, 20, 50]"
            layout="total, sizes, prev, pager, next"
            @current-change="load()"
            @size-change="load(1)"
          />
        </div>
      </AsyncStateWrapper>
    </div>

    <!-- 右侧 580px 快速预览抽屉 -->
    <OrderPreviewDrawer
      v-model="previewOpen"
      :order-id="previewOrderId"
      :initial-order="previewOrderObj"
      @duplicated="load(1)"
    />

    <!-- 新建 FCL 订单弹窗（含客户信用/逾期即时提醒） -->
    <el-dialog
      v-model="dialogVisible"
      title="新建海运 FCL 订单"
      width="680px"
    >
      <el-alert
        v-if="
          creditSummary &&
          (creditSummary.isOverCredit || creditSummary.hasOverdue || creditSummary.warningMessage)
        "
        :type="creditSummary.isOverCredit ? 'error' : 'warning'"
        show-icon
        :closable="false"
        class="credit-alert"
        :title="creditSummary.warningMessage || '该客户存在未核销应收或逾期记录'"
      >
        <template #default>
          <div class="credit-meta">
            信用额度：{{ creditSummary.creditLimit || '不限' }} {{ creditSummary.creditCurrency }} ·
            已占额度：{{ creditSummary.usedInCreditCurrency }} {{ creditSummary.creditCurrency }} ·
            逾期笔数：{{ creditSummary.overdueCount || 0 }}
          </div>
          <el-checkbox
            v-if="creditSummary.isOverCredit"
            v-model="form.forceCredit"
            style="margin-top: 6px"
          >
            仍强制下单（跳过信用额度拦截）
          </el-checkbox>
        </template>
      </el-alert>

      <el-form
        ref="formRef"
        :model="form"
        :rules="formRules"
        label-width="96px"
      >
        <el-row :gutter="14">
          <el-col :span="12">
            <el-form-item
              label="委托客户"
              prop="customerId"
            >
              <el-select
                v-model="form.customerId"
                filterable
                remote
                :remote-method="searchCustomer"
                :loading="customerLoading"
                placeholder="输入客户名称/编码搜索"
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
          <el-col :span="12">
            <el-form-item
              label="业务流向"
              prop="type"
            >
              <el-select
                v-model="form.type"
                style="width: 100%"
              >
                <el-option
                  label="海运出口"
                  value="export"
                />
                <el-option
                  label="海运进口"
                  value="import"
                />
                <el-option
                  label="中转"
                  value="transit"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item
              label="起运港"
              prop="originPort"
            >
              <PortSelect v-model="form.originPort" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item
              label="目的港"
              prop="destPort"
            >
              <PortSelect v-model="form.destPort" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="贸易条款">
              <el-select
                v-model="form.incoterms"
                clearable
                style="width: 100%"
              >
                <el-option
                  v-for="t in ['FOB', 'CIF', 'CFR', 'EXW', 'DDP', 'DAP']"
                  :key="t"
                  :label="t"
                  :value="t"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="船公司">
              <el-select
                v-model="form.carrier"
                filterable
                allow-create
                default-first-option
                clearable
                placeholder="如 COSCO / MSK"
                style="width: 100%"
              >
                <el-option
                  v-for="c in carrierOptions"
                  :key="c.code || c.name"
                  :label="c.code ? `${c.name}（${c.code}）` : c.name"
                  :value="c.name"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="结算币种">
              <el-select
                v-model="form.currency"
                style="width: 100%"
              >
                <el-option
                  v-for="c in CURRENCIES"
                  :key="c.value"
                  :label="`${c.value} (${c.label})`"
                  :value="c.value"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="预计开船 ETD">
              <el-date-picker
                v-model="form.etd"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="预计到港 ETA">
              <el-date-picker
                v-model="form.eta"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="免箱天数">
              <el-input-number
                v-model="form.freeTimeDays"
                :min="0"
                :max="60"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="16">
            <el-form-item label="品名描述">
              <el-input
                v-model="form.cargoDesc"
                placeholder="如 机械配件 / 日用百货"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="预估毛重(t)">
              <el-input-number
                v-model="form.cargoWeight"
                :min="0"
                :precision="2"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="备注">
              <el-input
                v-model="form.remark"
                type="textarea"
                :rows="2"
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
          @click="saveOrder"
        >
          创建并进入工作台
        </el-button>
      </template>
    </el-dialog>

    <!-- 批量推进 / 批量状态弹窗 -->
    <el-dialog
      v-model="advanceDialog"
      title="批量推进节点"
      width="420px"
    >
      <el-select
        v-model="advanceNode"
        placeholder="选择目标节点"
        style="width: 100%"
      >
        <el-option
          v-for="(v, k) in ORDER_NODE_OPTIONS"
          :key="k"
          :label="v"
          :value="k"
        />
      </el-select>
      <template #footer>
        <el-button @click="advanceDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="advancing"
          @click="batchAdvance"
        >
          确认推进
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="statusDialog"
      title="批量完成 / 取消"
      width="420px"
    >
      <el-select
        v-model="targetStatus"
        placeholder="选择终态操作"
        style="width: 100%"
      >
        <el-option
          label="标记完成"
          value="completed"
        />
        <el-option
          label="取消订单"
          value="cancelled"
        />
      </el-select>
      <template #footer>
        <el-button @click="statusDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="updatingStatus"
          @click="batchStatus"
        >
          执行
        </el-button>
      </template>
    </el-dialog>

    <AiExtractDrawer
      v-model="aiBookingVisible"
      module-code="order_booking_extract"
      title="AI 识托书建单 / 识 S/O"
      @confirmed="load(1)"
    />
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  orderAPI,
  customerAPI,
  supplierAPI,
  customerCreditSummaryAPI,
  orderDuplicateAPI,
  orderExportAPI,
  orderBatchAdvanceAPI,
  orderBatchStatusAPI,
  systemDefaultsAPI,
} from '@/api';
import { ORDER_STATUS, ORDER_TYPE, CURRENCIES } from '@/utils/dicts';
import AsyncStateWrapper from '@/components/AsyncStateWrapper.vue';
import PortSelect from '@/components/PortSelect.vue';
import OrderPreviewDrawer from '@/components/orders/OrderPreviewDrawer.vue';
import AiExtractDrawer from '@/components/ai/AiExtractDrawer.vue';
import { useAiConfigStore } from '@/stores/aiConfig';
import { useUiConfigStore } from '@/stores/uiConfig';

const router = useRouter();
const route = useRoute();
const aiStore = useAiConfigStore();
const uiConfig = useUiConfigStore();
const aiBookingVisible = ref(false);

const loading = ref(false);
const loadError = ref('');
const list = ref([]);
const total = ref(0);
const activeTab = ref('all');
const isTrash = ref(false);
const multiple = ref([]);
const defaultCurrency = ref('USD');

const query = reactive({
  page: 1,
  pageSize: 10,
  keyword: '',
  status: '',
  type: '',
  releaseStatus: '',
});

const previewOpen = ref(false);
const previewOrderId = ref(null);
const previewOrderObj = ref(null);

const dialogVisible = ref(false);
const saving = ref(false);
const formRef = ref(null);
const form = ref({});
const customers = ref([]);
const carrierOptions = ref([]);
const customerLoading = ref(false);
const creditSummary = ref(null);

const advanceDialog = ref(false);
const statusDialog = ref(false);
const advancing = ref(false);
const updatingStatus = ref(false);
const advanceNode = ref('');
const targetStatus = ref('');

const ORDER_NODE_OPTIONS = {
  booked: '订舱',
  gate_in: '进港',
  customs: '报关',
  loaded: '装船',
  arrived: '到港',
  cleared: '清关',
  delivered: '送达',
};

const formRules = {
  customerId: [{ required: true, message: '请选择委托客户', trigger: 'change' }],
  type: [{ required: true, message: '请选择业务流向', trigger: 'change' }],
  originPort: [{ required: true, message: '请选择起运港', trigger: 'change' }],
  destPort: [{ required: true, message: '请选择目的港', trigger: 'change' }],
};

const trashView = computed(() => isTrash.value);
const hasActiveFilter = computed(
  () => !!(query.keyword || query.status || query.type || query.releaseStatus || isTrash.value)
);

function releaseText(s) {
  return { pending: '待审批', approved: '已批待交', delivered: '已交付' }[s] || s;
}
function releaseTagType(s) {
  return { pending: 'warning', approved: 'primary', delivered: 'success' }[s] || 'info';
}

function onTabChange(tab) {
  query.type = tab === 'export' || tab === 'import' ? tab : '';
  query.releaseStatus = tab === 'pending_release' ? 'pending' : '';
  load(1);
}

function resetFilters() {
  activeTab.value = 'all';
  isTrash.value = false;
  query.keyword = '';
  query.status = '';
  query.type = '';
  query.releaseStatus = '';
  load(1);
}

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  loadError.value = '';
  try {
    const params = {
      page: query.page,
      pageSize: query.pageSize,
      keyword: query.keyword || undefined,
      status: query.status || undefined,
      type: query.type || undefined,
      releaseStatus: query.releaseStatus || undefined,
      deleted: isTrash.value ? '1' : undefined,
    };
    const data = await orderAPI.list(params);
    list.value = data?.list || [];
    total.value = data?.total || 0;
  } catch (e) {
    loadError.value = e?.response?.data?.msg || e?.message || '加载订单列表失败';
  } finally {
    loading.value = false;
  }
}

function openPreview(row) {
  if (!row?.id || row.deletedAt) return;
  previewOrderId.value = row.id;
  previewOrderObj.value = row;
  previewOpen.value = true;
}

function goWorkspace(id) {
  router.push(`/orders/${id}`);
}

function onSelect(rows) {
  multiple.value = rows;
}

function openDialog() {
  creditSummary.value = null;
  form.value = {
    type: query.type || 'export',
    mode: 'sea',
    serviceType: 'fcl',
    currency: defaultCurrency.value,
    incoterms: 'FOB',
    freeTimeDays: 7,
    forceCredit: false,
  };
  dialogVisible.value = true;
  searchCustomer('');
}

async function searchCustomer(keyword) {
  customerLoading.value = true;
  try {
    const res = await customerAPI.list({
      page: 1,
      pageSize: 20,
      status: 'active',
      keyword: keyword || undefined,
    });
    customers.value = res?.list || [];
  } finally {
    customerLoading.value = false;
  }
}

watch(
  () => form.value.customerId,
  async (cid) => {
    creditSummary.value = null;
    if (!cid || !dialogVisible.value) return;
    try {
      creditSummary.value = await customerCreditSummaryAPI(cid);
    } catch {
      creditSummary.value = null;
    }
  }
);

async function saveOrder() {
  await formRef.value.validate();
  saving.value = true;
  try {
    const created = await orderAPI.create(form.value);
    ElMessage.success('订单已创建');
    dialogVisible.value = false;
    if (created?.id) router.push(`/orders/${created.id}`);
    else load(1);
  } finally {
    saving.value = false;
  }
}

async function duplicateOrder(row) {
  const created = await orderDuplicateAPI(row.id);
  ElMessage.success(`已复制生成 ${created.orderNo || '新订单'}`);
  if (created?.id) router.push(`/orders/${created.id}`);
  else load(1);
}

async function confirmOrder(row) {
  await orderAPI.update(row.id, { status: 'confirmed' });
  ElMessage.success('订单已确认');
  load();
}

async function removeOrder(row) {
  await ElMessageBox.confirm(`确认删除订单「${row.orderNo}」？（可在回收站恢复）`, '确认删除', {
    type: 'warning',
  });
  await orderAPI.remove(row.id);
  ElMessage.success('已移入回收站');
  load();
}

async function restoreOrder(row) {
  await orderAPI.restore(row.id);
  ElMessage.success('订单已恢复');
  load();
}

async function batchAdvance() {
  if (!advanceNode.value) return;
  advancing.value = true;
  try {
    const res = await orderBatchAdvanceAPI(
      multiple.value.map((r) => r.id),
      advanceNode.value
    );
    ElMessage.success(res.msg || '批量推进完成');
    advanceDialog.value = false;
    advanceNode.value = '';
    load();
  } finally {
    advancing.value = false;
  }
}

async function batchStatus() {
  if (!targetStatus.value) return;
  updatingStatus.value = true;
  try {
    const res = await orderBatchStatusAPI(
      multiple.value.map((r) => r.id),
      targetStatus.value
    );
    ElMessage.success(res.msg || '批量状态更新完成');
    statusDialog.value = false;
    targetStatus.value = '';
    load();
  } finally {
    updatingStatus.value = false;
  }
}

async function batchRemove() {
  await ElMessageBox.confirm(`确认删除选中的 ${multiple.value.length} 张订单？`, '批量删除', {
    type: 'warning',
  });
  await orderAPI.batchRemove(multiple.value.map((r) => r.id));
  ElMessage.success('已批量移入回收站');
  load();
}

async function exportExcel() {
  const resp = await orderExportAPI({
    keyword: query.keyword,
    status: query.status,
    type: query.type,
    releaseStatus: query.releaseStatus,
  });
  const blob = new Blob([resp.data], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `orders_${new Date().toISOString().slice(0, 10)}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}

onMounted(async () => {
  if (route.query.type === 'export' || route.query.type === 'import') {
    activeTab.value = route.query.type;
    query.type = route.query.type;
  } else if (route.query.releaseStatus === 'pending') {
    activeTab.value = 'pending_release';
    query.releaseStatus = 'pending';
  }
  load(1);
  systemDefaultsAPI
    .get()
    .then((d) => {
      if (d?.defaultCurrency) defaultCurrency.value = d.defaultCurrency;
    })
    .catch(() => {});
  supplierAPI
    .list({ page: 1, pageSize: 200, category: 'carrier', status: 'active' })
    .then((d) => {
      carrierOptions.value = d?.list || [];
    })
    .catch(() => {});
  if (route.query.new === '1') openDialog();
});
</script>

<style scoped>
.orders-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.page-title {
  margin: 0;
  font-size: 20px;
  font-weight: 700;
  color: var(--text-primary);
}
.page-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--text-secondary);
}
.head-actions {
  display: flex;
  gap: 8px;
}
.surface-panel {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 14px 18px;
}
.tabs-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.tabs-bar :deep(.el-tabs__header) {
  margin-bottom: 10px;
}
.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.batch-bar {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}
.batch-count {
  font-size: 12.5px;
  color: var(--text-secondary);
}
.pager-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
.credit-alert {
  margin-bottom: 14px;
}
.credit-meta {
  font-size: 12px;
  margin-top: 2px;
}
.link-no {
  color: var(--brand-primary);
  font-weight: 600;
  cursor: pointer;
}
.mono {
  font-family: var(--font-mono);
}
.muted {
  color: var(--text-muted);
}
</style>
