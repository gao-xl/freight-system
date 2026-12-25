<template>
  <div>
    <div class="page-heading">
      <div class="title-wrap">
        <div class="title">
          <el-icon><Ticket /></el-icon>发票结算中心
        </div>
        <span class="metric-badge">总发票 {{ total }} 张</span>
      </div>
      <span class="page-desc"
        >销项应收发票 / 进项应付发票 · 中国增值税数电票（专/普）· 跨订单合拆票 · 双向 Excel /
        税局导入导出 · API 自动开具 · 红冲归档</span
      >
    </div>

    <div class="page-card filter-card">
      <div class="filter-bar">
        <el-select
          v-model="query.invoiceType"
          placeholder="发票类型"
          clearable
          style="width: 130px"
          @change="load(1)"
        >
          <el-option
            label="全部类型"
            :value="null"
          />
          <el-option
            label="应收发票"
            value="receivable"
          />
          <el-option
            label="应付发票"
            value="payable"
          />
        </el-select>
        <el-select
          v-model="query.status"
          placeholder="发票状态"
          clearable
          style="width: 130px"
          @change="load(1)"
        >
          <el-option
            label="全部状态"
            :value="null"
          />
          <el-option
            v-for="(v, k) in INV_STATUS"
            :key="k"
            :label="v.text"
            :value="k"
          />
        </el-select>
        <el-select
          v-model="query.vatStatus"
          placeholder="数电票状态"
          clearable
          style="width: 130px"
          @change="load(1)"
        >
          <el-option
            v-for="(v, k) in VAT_STATUS"
            :key="k"
            :label="v.text"
            :value="k"
          />
        </el-select>
        <el-select
          v-model="query.vatInvoiceType"
          placeholder="数电票种"
          clearable
          style="width: 120px"
          @change="load(1)"
        >
          <el-option
            label="数电专票"
            value="vat_special"
          />
          <el-option
            label="数电普票"
            value="vat_normal"
          />
        </el-select>
        <el-select
          v-model="query.invoiceKind"
          placeholder="蓝/红字"
          clearable
          style="width: 100px"
          @change="load(1)"
        >
          <el-option
            label="蓝字"
            value="blue"
          />
          <el-option
            label="红字"
            value="red"
          />
        </el-select>
        <el-input
          v-model="query.keyword"
          placeholder="搜索发票号 / 全电票号 / 购方"
          clearable
          style="width: 220px"
          @keyup.enter="load(1)"
          @clear="load(1)"
        >
          <template #prefix
            ><el-icon><Search /></el-icon
          ></template>
        </el-input>
        <el-button
          type="primary"
          @click="load(1)"
          ><el-icon><Search /></el-icon>查询</el-button
        >
        <el-button
          v-permission="'finance:create'"
          type="success"
          @click="vatFromFeesVisible = true"
          ><el-icon><DocumentAdd /></el-icon>跨订单合票/数电开票</el-button
        >
        <el-button
          v-permission="'finance:create'"
          type="warning"
          plain
          @click="excelModalVisible = true"
          >Excel 导入 / 税局回填</el-button
        >
        <el-button
          v-permission="'finance:update'"
          plain
          @click="$router.push('/finance/vat-settings')"
          >数电票与 API 设置</el-button
        >
      </div>
    </div>

    <!-- 浮动批量操作栏 -->
    <transition name="el-fade-in">
      <div
        v-if="selectedRows.length"
        class="batch-action-bar"
      >
        <div class="bar-info">
          <span class="dot-indicator"></span>
          已勾选 <span class="selected-count tabular-nums">{{ selectedRows.length }}</span> 张发票
        </div>
        <div class="bar-btns">
          <el-button
            v-permission="'finance:update'"
            type="primary"
            size="small"
            @click="doVatBatchIssue"
          >
            <el-icon><Check /></el-icon>批量 API 开具
          </el-button>
          <el-button
            v-permission="'finance:read'"
            type="warning"
            size="small"
            plain
            @click="doExportTaxExcel"
          >
            导出税局模板 (.xlsx)
          </el-button>
          <el-button
            v-permission="'finance:update'"
            type="info"
            size="small"
            plain
            @click="doBatchIssue"
          >
            仅内部标记已开
          </el-button>
        </div>
      </div>
    </transition>

    <div class="page-card table-card">
      <!-- PC 端高密企业级表格 -->
      <div v-if="!isMobile">
        <el-table
          :data="list"
          v-loading="loading"
          stripe
          @selection-change="onSelectionChange"
        >
          <el-table-column
            type="selection"
            width="40"
          />
          <el-table-column
            prop="invoiceNo"
            label="发票号"
            min-width="170"
          >
            <template #default="{ row }">
              <span class="code-chip">{{ row.invoiceNo || '草稿发票' }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="类型 / 票种"
            width="130"
          >
            <template #default="{ row }">
              <el-tag
                :type="row.vatInvoiceType === 'vat_special' ? 'primary' : 'success'"
                size="small"
                effect="plain"
              >
                {{ row.vatInvoiceType === 'vat_special' ? '数电专票' : '数电普票' }}
              </el-tag>
              <el-tag
                v-if="row.invoiceKind === 'red'"
                type="danger"
                size="small"
                style="margin-left: 4px"
                >红</el-tag
              >
            </template>
          </el-table-column>
          <el-table-column
            label="20位全电发票号"
            min-width="180"
          >
            <template #default="{ row }">
              <span
                v-if="row.taxInvoiceNo"
                class="code-chip"
                >{{ row.taxInvoiceNo }}</span
              >
              <span
                v-else
                class="text-muted"
                >待开具</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="客户/购买方"
            min-width="160"
          >
            <template #default="{ row }">
              <span class="entity-name">{{
                row.buyerName || row.customer?.name || row.supplier?.name || '-'
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="关联订单"
            width="150"
          >
            <template #default="{ row }">
              <span
                v-if="row.order?.orderNo"
                class="order-link"
                >{{ row.order.orderNo }}</span
              >
              <span
                v-else
                class="text-muted"
                >-</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="净额"
            width="120"
            align="right"
          >
            <template #default="{ row }">
              <span class="money-val tabular-nums">{{ row.currency }} {{ money(row.amount) }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="税额"
            width="100"
            align="right"
          >
            <template #default="{ row }">
              <span class="tax-val tabular-nums">{{ money(row.taxAmount) }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="价税合计"
            width="130"
            align="right"
          >
            <template #default="{ row }">
              <span class="total-val tabular-nums">{{ money(row.totalAmount) }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="税务状态"
            width="115"
          >
            <template #default="{ row }">
              <el-tooltip
                :disabled="!row.issueError"
                :content="row.issueError"
                placement="top"
              >
                <el-tag
                  :type="VAT_STATUS[row.vatStatus]?.type || 'info'"
                  size="small"
                >
                  {{ VAT_STATUS[row.vatStatus]?.text || row.vatStatus || '未提交' }}
                </el-tag>
              </el-tooltip>
            </template>
          </el-table-column>
          <el-table-column
            label="版式文件"
            width="110"
          >
            <template #default="{ row }">
              <template v-if="row.pdfLocalPath || row.pdfUrl">
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="downloadVatFile(row, 'pdf')"
                  >PDF</el-button
                >
                <el-button
                  link
                  type="info"
                  size="small"
                  @click="downloadVatFile(row, 'xml')"
                  >XML</el-button
                >
              </template>
              <span
                v-else
                class="text-muted"
                >-</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="开票日期"
            width="115"
          >
            <template #default="{ row }">
              <span class="date-val">{{
                row.issuedAt ? String(row.issuedAt).slice(0, 10) : '-'
              }}</span>
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="280"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                v-if="
                  ['not_submitted', 'exported', 'issue_failed'].includes(
                    row.vatStatus || 'not_submitted'
                  ) && row.status !== 'cancelled'
                "
                v-permission="'finance:update'"
                link
                type="primary"
                @click="doVatIssue(row)"
                >{{ row.vatStatus === 'issue_failed' ? '重试开具' : 'API开具' }}</el-button
              >
              <el-button
                v-if="row.vatStatus === 'issuing'"
                v-permission="'finance:update'"
                link
                type="warning"
                @click="doVatSync(row)"
                >同步</el-button
              >
              <el-button
                v-if="
                  row.invoiceKind !== 'red' && ['issued', 'partial_red'].includes(row.vatStatus)
                "
                v-permission="'finance:update'"
                link
                type="danger"
                @click="openRedFlush(row)"
                >红冲</el-button
              >
              <el-button
                v-if="row.vatStatus === 'issued' || row.vatStatus === 'red_reversed'"
                v-permission="'finance:update'"
                link
                type="success"
                @click="doSendEmail(row)"
                >邮件</el-button
              >
              <el-button
                v-if="
                  !['issuing', 'issued', 'partial_red', 'red_reversed'].includes(row.vatStatus) &&
                  row.status !== 'cancelled' &&
                  row.status !== 'paid'
                "
                v-permission="'finance:update'"
                link
                type="danger"
                @click="doCancel(row)"
                >作废</el-button
              >
              <el-button
                v-permission="'print:read'"
                link
                type="primary"
                @click="printInv(row)"
                >打印</el-button
              >
              <el-button
                link
                type="info"
                @click="openDetail(row)"
                >明细</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </div>

      <!-- 移动端卡片列表 -->
      <div
        v-else
        class="mobile-list"
        v-loading="loading"
      >
        <div
          v-for="row in list"
          :key="row.id"
          class="mobile-card"
        >
          <div class="mc-header">
            <span class="mc-no">{{ row.invoiceNo || '草稿' }}</span>
            <el-tag
              :type="INV_STATUS[row.status]?.type || 'info'"
              size="small"
              >{{ INV_STATUS[row.status]?.text || row.status }}</el-tag
            >
          </div>
          <div class="mc-body">
            <div class="mc-row">
              <span class="mc-label">类型</span
              ><el-tag
                :type="row.invoiceType === 'receivable' ? 'danger' : 'success'"
                size="small"
                effect="plain"
                >{{ row.invoiceType === 'receivable' ? '应收' : '应付' }}</el-tag
              >
            </div>
            <div class="mc-row">
              <span class="mc-label">收付方</span
              ><span>{{ row.customer?.name || row.supplier?.name || '-' }}</span>
            </div>
            <div class="mc-row">
              <span class="mc-label">订单</span><span>{{ row.order?.orderNo || '-' }}</span>
            </div>
            <div class="mc-row">
              <span class="mc-label">含税金额</span
              ><b style="color: var(--el-color-danger)"
                >{{ row.currency }} {{ money(row.totalAmount) }}</b
              >
            </div>
          </div>
          <div class="mc-actions">
            <el-button
              v-if="row.status === 'draft'"
              v-permission="'finance:update'"
              type="primary"
              plain
              size="small"
              @click="doIssue(row)"
              >开具</el-button
            >
            <el-button
              v-permission="'print:read'"
              type="primary"
              plain
              size="small"
              @click="printInv(row)"
              >打印</el-button
            >
            <el-button
              size="small"
              @click="openDetail(row)"
              >明细</el-button
            >
          </div>
        </div>
        <el-empty
          v-if="!list.length"
          description="暂无发票数据"
        />
      </div>

      <div class="pager">
        <el-pagination
          background
          layout="total, prev, pager, next"
          :total="total"
          :page-size="query.pageSize"
          :current-page="query.page"
          @current-change="(p) => load(p)"
        />
      </div>
    </div>

    <!-- 从费用生成发票 -->
    <el-dialog
      v-model="fromFeesVisible"
      title="从费用生成发票"
      width="720px"
    >
      <div class="ff-filters">
        <el-select
          v-model="ffOrderId"
          filterable
          remote
          :remote-method="searchOrder"
          :loading="orderLoading"
          placeholder="选择订单（自动带出未开票应收费用）"
          style="width: 340px"
        >
          <el-option
            v-for="o in orderOptions"
            :key="o.id"
            :label="`${o.orderNo} · ${o.customer?.name || ''}`"
            :value="o.id"
          />
        </el-select>
        <el-input-number
          v-model="ffTaxRate"
          :min="0"
          :max="100"
          :precision="2"
          placeholder="税率%"
          style="width: 120px"
        />
        <span class="ff-hint">税率(%)，留空=按类别/国内外自动带出，可手动覆盖</span>
      </div>
      <div
        class="ff-filters"
        style="margin-top: 8px"
      >
        <span class="ff-hint">仅列出未开票的应收费用（可勾选部分开票）</span>
      </div>
      <el-table
        :data="ffFees"
        size="small"
        stripe
        max-height="260"
        @selection-change="onFeesSelect"
      >
        <el-table-column
          type="selection"
          width="40"
        />
        <el-table-column
          prop="description"
          label="费用说明"
          min-width="150"
        />
        <el-table-column
          label="类别"
          width="110"
          ><template #default="{ row }">{{
            dictText(FIN_CATEGORY, row.category)
          }}</template></el-table-column
        >
        <el-table-column
          label="国内外"
          width="80"
          ><template #default="{ row }">{{
            TRANSPORT_SCOPE[row.transportScope] || '-'
          }}</template></el-table-column
        >
        <el-table-column
          label="税率"
          width="70"
          align="center"
          ><template #default="{ row }">{{
            taxRateLabel(row.category, row.transportScope)
          }}</template></el-table-column
        >
        <el-table-column
          label="金额"
          width="110"
          align="right"
          ><template #default="{ row }"
            >{{ row.currency }} {{ row.amount }}</template
          ></el-table-column
        >
        <el-table-column
          label="状态"
          width="90"
          ><template #default="{ row }">{{
            FIN_STATUS[row.status]?.text || row.status
          }}</template></el-table-column
        >
      </el-table>
      <div
        v-if="ffSelected.length"
        class="ff-sum"
      >
        已选 <b>{{ ffSelected.length }}</b> 项，合计 <b>{{ ffCurrency }} {{ money(ffTotal) }}</b>
        <span
          v-if="!ffTaxRate"
          class="ff-tax-note"
          >· 预提税额 <b>{{ ffCurrency }} {{ money(ffTaxEstimate) }}</b></span
        >
      </div>
      <template #footer>
        <el-button @click="fromFeesVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="ffSaving"
          @click="doFromFees"
          >生成发票</el-button
        >
      </template>
    </el-dialog>

    <!-- 发票明细 -->
    <el-dialog
      v-model="detailVisible"
      title="发票明细"
      width="640px"
    >
      <template v-if="detail">
        <el-descriptions
          :column="2"
          border
          size="small"
        >
          <el-descriptions-item label="发票号">{{ detail.invoiceNo }}</el-descriptions-item>
          <el-descriptions-item label="类型">{{
            detail.invoiceType === 'receivable' ? '应收' : '应付'
          }}</el-descriptions-item>
          <el-descriptions-item label="客户/供应商">{{
            detail.customer?.name || detail.supplier?.name || '-'
          }}</el-descriptions-item>
          <el-descriptions-item label="订单">{{
            detail.order?.orderNo || '-'
          }}</el-descriptions-item>
          <el-descriptions-item label="金额"
            >{{ detail.currency }} {{ money(detail.amount) }}</el-descriptions-item
          >
          <el-descriptions-item label="税率/税额"
            >{{ detail.taxRate }}% / {{ money(detail.taxAmount) }}</el-descriptions-item
          >
          <el-descriptions-item
            label="含税总额"
            :span="2"
            ><b>{{ money(detail.totalAmount) }}</b></el-descriptions-item
          >
        </el-descriptions>
        <div
          class="ff-sum"
          style="margin: 10px 0"
        >
          开票明细行（来自费用）
        </div>
        <el-table
          :data="detailItems"
          size="small"
          border
          max-height="220"
        >
          <el-table-column
            prop="description"
            label="费用说明"
            min-width="180"
          />
          <el-table-column
            label="金额"
            width="130"
            align="right"
            ><template #default="{ row }"
              >{{ row.currency }} {{ money(row.amount) }}</template
            ></el-table-column
          >
        </el-table>
      </template>
    </el-dialog>

    <VatFromFeesDialog
      v-model="vatFromFeesVisible"
      @done="load(1)"
    />
    <VatExcelModal
      v-model="excelModalVisible"
      @done="load(1)"
    />
    <VatRedFlushDialog
      v-model="redFlushVisible"
      :invoice="redFlushTarget"
      @done="load(query.page)"
    />
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { invoiceAPI, financeAPI, orderAPI, debitNotePdfAPI, vatAPI } from '@/api';
import { FIN_CATEGORY, FIN_STATUS, TRANSPORT_SCOPE, dictText, money } from '@/utils/dicts';
import { taxRateLabel, resolveTaxRate } from '@/utils/taxRate';
import { useAuthStore } from '@/stores/auth';
import { openPrintDocument, PRINT_WINDOW_BLOCKED_MESSAGE } from '@/utils/openPrintDocument';
import VatFromFeesDialog from '@/components/finance/VatFromFeesDialog.vue';
import VatExcelModal from '@/components/finance/VatExcelModal.vue';
import VatRedFlushDialog from '@/components/finance/VatRedFlushDialog.vue';

const auth = useAuthStore();
const INV_STATUS = {
  draft: { text: '草稿', type: 'info' },
  issued: { text: '已开票', type: 'success' },
  paid: { text: '已核销', type: 'primary' },
  cancelled: { text: '已作废', type: 'danger' },
};
const VAT_STATUS = {
  not_submitted: { text: '未提交', type: 'info' },
  exported: { text: '已导税局', type: 'warning' },
  issuing: { text: '开票中', type: 'warning' },
  issued: { text: '已开具', type: 'success' },
  issue_failed: { text: '开票失败', type: 'danger' },
  partial_red: { text: '部分红冲', type: 'warning' },
  red_reversed: { text: '已全额红冲', type: 'danger' },
};

const vatFromFeesVisible = ref(false);
const excelModalVisible = ref(false);
const redFlushVisible = ref(false);
const redFlushTarget = ref(null);

const query = reactive({
  page: 1,
  pageSize: 10,
  invoiceType: null,
  status: null,
  vatStatus: null,
  vatInvoiceType: null,
  invoiceKind: null,
  keyword: '',
});
const list = ref([]);
const total = ref(0);
const loading = ref(false);
const selectedRows = ref([]);

async function load(page) {
  query.page = page || 1;
  loading.value = true;
  try {
    const d = await invoiceAPI.list({
      page: query.page,
      pageSize: query.pageSize,
      invoiceType: query.invoiceType || undefined,
      status: query.status || undefined,
      vatStatus: query.vatStatus || undefined,
      vatInvoiceType: query.vatInvoiceType || undefined,
      invoiceKind: query.invoiceKind || undefined,
      keyword: query.keyword || undefined,
    });
    list.value = (d.list || []).map((r) => ({ ...r, items: parseItems(r.items) }));
    total.value = d.total || 0;
  } catch {
    /* 拦截器 */
  } finally {
    loading.value = false;
  }
}

function parseItems(items) {
  try {
    return typeof items === 'string' ? JSON.parse(items) : items || [];
  } catch {
    return [];
  }
}

async function doIssue(row) {
  try {
    await ElMessageBox.confirm(`确认开具发票「${row.invoiceNo}」？`, '开具确认', {
      type: 'warning',
    });
    await invoiceAPI.issue(row.id);
    ElMessage.success('已开票');
    load(query.page);
  } catch {
    /* 取消 */
  }
}
async function doBatchIssue() {
  const draftRows = selectedRows.value.filter((r) => r.status === 'draft');
  if (!draftRows.length) {
    ElMessage.warning('所选发票均非草稿状态，无法开具');
    return;
  }
  try {
    await ElMessageBox.confirm(
      `确认批量开具 ${draftRows.length} 张草稿发票？非草稿发票将被跳过。`,
      '批量开具确认',
      { type: 'warning' }
    );
    const res = await invoiceAPI.batchIssue(draftRows.map((r) => r.id));
    ElMessage.success(
      `批量开具完成：成功 ${res.succeeded?.length || 0} 张${res.failed?.length ? `，失败 ${res.failed.length} 张：${res.failed.map((f) => f.reason).join('; ')}` : ''}`
    );
    load(query.page);
  } catch {
    /* 取消 */
  }
}
async function doCancel(row) {
  try {
    await ElMessageBox.confirm(`确认作废发票「${row.invoiceNo}」？作废后不可恢复。`, '作废确认', {
      type: 'warning',
    });
    await invoiceAPI.cancel(row.id);
    ElMessage.success('已作废');
    load(query.page);
  } catch {
    /* 取消 */
  }
}
async function printInv(row) {
  if (!auth.isPdfEnabled) {
    ElMessage.warning('PDF 功能已关闭，请开启后再导出');
    return;
  }
  if (!row.orderId) {
    ElMessage.warning('该发票未关联订单，暂不支持按订单导出费用账单 PDF');
    return;
  }
  try {
    await openPrintDocument(() => debitNotePdfAPI(row.orderId));
  } catch (error) {
    if (error.message === PRINT_WINDOW_BLOCKED_MESSAGE) ElMessage.warning(error.message);
  }
}

function onSelectionChange(rows) {
  selectedRows.value = rows;
}

async function doVatIssue(row) {
  try {
    await ElMessageBox.confirm(
      `确认通过当前激活开票通道正式开具数电票「${row.invoiceNo}」？`,
      'API 开具确认',
      {
        type: 'warning',
      }
    );
    const res = await vatAPI.issue(row.id);
    if (res.vatStatus === 'issued') ElMessage.success(`已开具：${res.taxInvoiceNo}`);
    else if (res.vatStatus === 'issuing') ElMessage.info('已受理开票，请稍后刷新或同步状态');
    else ElMessage.warning(res.issueError || res.reason || '开票未成功');
    load(query.page);
  } catch {
    /* 取消 */
  }
}

async function doVatBatchIssue() {
  if (!selectedRows.value.length) return;
  try {
    await ElMessageBox.confirm(
      `确认批量调用 API 开具所选 ${selectedRows.value.length} 张发票？`,
      '批量 API 开具',
      {
        type: 'warning',
      }
    );
    const res = await vatAPI.batchIssue(selectedRows.value.map((r) => r.id));
    ElMessage.success(
      `完成：成功 ${res.issuedCount || 0}，受理中 ${res.issuingCount || 0}，失败 ${res.failedCount || 0}`
    );
    load(query.page);
  } catch {
    /* 取消 */
  }
}

async function doVatSync(row) {
  const res = await vatAPI.sync(row.id);
  ElMessage.success(`同步完成：${VAT_STATUS[res.vatStatus]?.text || res.vatStatus}`);
  load(query.page);
}

async function doExportTaxExcel() {
  if (!selectedRows.value.length) return;
  const blob = await vatAPI.exportTaxExcel(selectedRows.value.map((r) => r.id));
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `数电票批量开票-${Date.now()}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
  ElMessage.success('已导出电子税务局双 Sheet 批量开票模板');
  load(query.page);
}

function openRedFlush(row) {
  redFlushTarget.value = row;
  redFlushVisible.value = true;
}

async function downloadVatFile(row, format) {
  const blob = await vatAPI.downloadFile(row.id, format);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${row.taxInvoiceNo || row.invoiceNo}.${format}`;
  a.click();
  URL.revokeObjectURL(url);
}

async function doSendEmail(row) {
  const defaultMail = row.buyerEmail || '';
  try {
    const { value } = await ElMessageBox.prompt('请输入收票邮箱', '推送电子发票', {
      inputValue: defaultMail,
      inputPattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
      inputErrorMessage: '请输入有效邮箱地址',
    });
    await vatAPI.sendEmail(row.id, { email: value });
    ElMessage.success('发票邮件已发送');
  } catch {
    /* 取消 */
  }
}

const detailVisible = ref(false);
const detail = ref(null);
const detailItems = ref([]);
function openDetail(row) {
  detail.value = row;
  detailItems.value = parseItems(row.items);
  detailVisible.value = true;
}

// 从费用生成发票
const fromFeesVisible = ref(false);
const orderLoading = ref(false);
const orderOptions = ref([]);
const ffOrderId = ref(null);
const ffTaxRate = ref(0);
const ffFees = ref([]);
const ffSelected = ref([]);
const ffSaving = ref(false);
const ffTotal = ref(0);
const ffCurrency = ref('USD');

// 预提税额（按类别/国内外自动带出），仅当未手动指定税率时展示
const ffTaxEstimate = computed(() => {
  return ffSelected.value.reduce((s, r) => {
    const t = resolveTaxRate(r.category, r.transportScope);
    return s + Number(((Number(r.amount) * t.rate) / 100).toFixed(2));
  }, 0);
});

function openFromFees() {
  ffOrderId.value = null;
  ffFees.value = [];
  ffSelected.value = [];
  ffTotal.value = 0;
  fromFeesVisible.value = true;
  searchOrder('');
}
async function searchOrder(keyword) {
  orderLoading.value = true;
  try {
    const d = await orderAPI.list({ pageSize: 50, keyword: keyword || undefined });
    orderOptions.value = d.list || [];
  } catch {
    orderOptions.value = [];
  } finally {
    orderLoading.value = false;
  }
}
async function onOrderChange(id) {
  ffFees.value = [];
  ffSelected.value = [];
  ffTotal.value = 0;
  if (!id) return;
  try {
    const d = await financeAPI.list({ orderId: id, pageSize: 200 });
    // 未开票的应收费用（invoiceNo 为空）
    ffFees.value = (d.list || []).filter(
      (f) => f.direction === 'receivable' && !f.invoiceNo && Number(f.amount) > 0
    );
    if (!ffFees.value.length) ElMessage.info('该订单没有未开票的应收费用');
  } catch {
    /* 拦截器 */
  }
}
function onFeesSelect(rows) {
  ffSelected.value = rows;
  ffTotal.value = rows.reduce((s, r) => s + Number(r.amount), 0);
  ffCurrency.value = rows.length ? rows[0].currency : 'USD';
}
async function doFromFees() {
  if (!ffOrderId.value) {
    ElMessage.warning('请先选择订单');
    return;
  }
  if (!ffSelected.value.length) {
    ElMessage.warning('请勾选要开票的费用');
    return;
  }
  ffSaving.value = true;
  try {
    const res = await invoiceAPI.fromFees({
      orderId: ffOrderId.value,
      feeIds: ffSelected.value.map((f) => f.id),
      invoiceType: 'receivable',
      taxRate: ffTaxRate.value || 0,
    });
    ElMessage.success(res.msg || `已生成 ${res.count} 张发票`);
    fromFeesVisible.value = false;
    load(1);
  } catch (e) {
    /* 拦截器 */
  } finally {
    ffSaving.value = false;
  }
}

const isMobile = ref(false);
let mql = null;

onMounted(() => {
  mql = window.matchMedia('(max-width: 768px)');
  isMobile.value = mql.matches;
  mql.addEventListener('change', (e) => (isMobile.value = e.matches));
  load(1);
});
</script>

<style scoped>
.page-heading {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 16px;
}
.title-wrap {
  display: flex;
  align-items: center;
  gap: 12px;
}
.title-wrap .title {
  font-size: 20px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-strong);
}
.metric-badge {
  font-size: 12px;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: var(--radius-full);
  background: var(--surface-bg);
  border: 1px solid var(--border-subtle);
  color: var(--text-muted);
}
.page-desc {
  font-size: 13px;
  color: var(--text-muted);
}

.filter-card {
  margin-bottom: 14px;
}
.filter-bar {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
.ff-filters {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.ff-hint {
  font-size: 12px;
  color: var(--text-muted);
}
.ff-sum {
  font-size: 13px;
  color: var(--text-strong, #333);
  margin-top: 8px;
}
.ff-tax-note {
  color: var(--el-text-color-secondary);
}

/* 浮动批量操作条 */
.batch-action-bar {
  position: sticky;
  top: 60px;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: var(--bg-card);
  border: 1px solid var(--primary-light, #bfdbfe);
  border-left: 4px solid var(--primary-color, #2563eb);
  border-radius: var(--radius-md);
  padding: 10px 18px;
  margin-bottom: 14px;
  box-shadow: var(--shadow-md);
  backdrop-filter: blur(8px);
}
.bar-info {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-strong);
}
.dot-indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary-color, #2563eb);
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.2);
  animation: pulse-ring 1.8s infinite;
}
.selected-count {
  font-weight: 700;
  color: var(--primary-color, #2563eb);
  padding: 0 2px;
}
.bar-btns {
  display: flex;
  gap: 8px;
  align-items: center;
}

/* 发票专属视觉元素 */
.inv-type-pill {
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--radius-full);
}
.inv-type-pill.receivable {
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
  border: 1px solid rgba(239, 68, 68, 0.2);
}
.inv-type-pill.payable {
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
  border: 1px solid rgba(16, 185, 129, 0.2);
}
.entity-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-strong);
}
.order-link {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-color);
}
.money-val,
.tax-val {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--text-color);
}
.total-val {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  color: var(--text-strong);
}
.date-val {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-muted);
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  font-size: 12px;
  font-weight: 500;
}
.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.inv-draft {
  background: var(--surface-bg);
  color: var(--text-muted);
}
.inv-draft .pill-dot {
  background: var(--text-muted);
}
.inv-issued {
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
}
.inv-issued .pill-dot {
  background: #10b981;
}
.inv-paid {
  background: rgba(37, 99, 235, 0.1);
  color: #2563eb;
}
.inv-paid .pill-dot {
  background: #2563eb;
}
.inv-cancelled {
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
}
.inv-cancelled .pill-dot {
  background: #ef4444;
}

/* 移动端卡片样式 */
.mobile-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mobile-card {
  padding: 14px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-lg);
  background: var(--bg-card);
  box-shadow: var(--shadow-sm);
}
.mc-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  border-bottom: 1px solid var(--border-subtle);
  padding-bottom: 8px;
}
.mc-no {
  font-family: var(--font-mono);
  font-weight: 700;
  font-size: 14px;
  color: var(--text-strong);
}
.mc-body {
  font-size: 13px;
  color: var(--text-color);
  line-height: 1.8;
  margin-bottom: 12px;
}
.mc-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.mc-label {
  color: var(--text-muted);
}
.mc-actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
}

@keyframes pulse-ring {
  0% {
    box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.4);
  }
  70% {
    box-shadow: 0 0 0 6px rgba(37, 99, 235, 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(37, 99, 235, 0);
  }
}
</style>
