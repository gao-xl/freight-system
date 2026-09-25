<template>
  <div class="document-container">
    <!-- 企业级单证工作台中枢顶栏 -->
    <div class="page-header">
      <div class="header-left">
        <div class="title-row">
          <h2 class="page-title">单证管理中枢</h2>
          <span class="total-badge"
            >共 <strong class="tabular-nums">{{ total }}</strong> 份单据</span
          >
          <span class="ai-status-pill">
            <span class="pulse-dot"></span>
            AI OCR 抽取引擎在线
          </span>
        </div>
        <p class="page-desc">
          提单 (B/L)、装箱单、发票等全套海空运物流单证的电子化归档、OCR 字段识别与智能生成
        </p>
      </div>
      <div class="header-actions">
        <el-button
          class="action-btn"
          plain
          @click="genDialog = true"
        >
          <el-icon><MagicStick /></el-icon>从订单智能生成
        </el-button>
        <el-button
          type="primary"
          class="action-btn primary-glow"
          @click="openDialog()"
        >
          <el-icon><Plus /></el-icon>新增单证
        </el-button>
      </div>
    </div>

    <!-- 综合检索与快捷筛选工具栏 -->
    <div class="filter-panel">
      <div class="filter-row">
        <div class="filter-inputs">
          <el-input
            v-model="query.keyword"
            placeholder="搜索单证号 / 标题"
            clearable
            style="width: 220px"
            @keyup.enter="load(1)"
            @clear="load(1)"
          >
            <template #prefix
              ><el-icon><Search /></el-icon
            ></template>
          </el-input>

          <el-select
            v-model="query.docType"
            placeholder="单证类型"
            clearable
            style="width: 140px"
            @change="load(1)"
          >
            <el-option
              v-for="(t, k) in DOC_TYPE"
              :key="k"
              :label="t"
              :value="k"
            />
          </el-select>

          <el-select
            v-model="query.status"
            placeholder="流转状态"
            clearable
            style="width: 130px"
            @change="load(1)"
          >
            <el-option
              v-for="(v, k) in DOC_STATUS"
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
        </div>

        <div class="content-search-box">
          <el-input
            v-model="contentKw"
            placeholder="全文深度检索 (Word / PDF / Excel)..."
            clearable
            style="width: 280px"
            @keyup.enter="searchContent"
            @clear="clearSearch"
          >
            <template #prefix
              ><el-icon><Document /></el-icon
            ></template>
          </el-input>
          <el-button
            type="warning"
            plain
            @click="searchContent"
          >
            <el-icon><Search /></el-icon>全文提取
          </el-button>
        </div>
      </div>
    </div>

    <!-- 高密工业级单证数据表 -->
    <div class="table-wrapper">
      <el-table
        :data="list"
        v-loading="loading"
        stripe
        class="enterprise-table"
      >
        <el-table-column
          label="类型"
          width="130"
        >
          <template #default="{ row }">
            <span
              class="doc-type-pill"
              :class="`doc-${row.docType}`"
            >
              {{ dictText(DOC_TYPE, row.docType) }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="单证编号"
          min-width="160"
        >
          <template #default="{ row }">
            <span class="code-chip font-mono">{{ row.docNo || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          prop="title"
          label="单证标题"
          min-width="190"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="doc-title-text">{{ row.title || '-' }}</span>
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
          prop="issuedBy"
          label="签发方"
          width="130"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="issuer-text">{{ row.issuedBy || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          prop="issueDate"
          label="签发日期"
          width="115"
        >
          <template #default="{ row }">
            <span class="font-mono text-secondary">{{ row.issueDate || '-' }}</span>
          </template>
        </el-table-column>

        <el-table-column
          label="状态"
          width="110"
        >
          <template #default="{ row }">
            <span
              class="status-pill"
              :class="`status-${row.status}`"
            >
              <span class="pill-dot"></span>
              {{ statusOf(DOC_STATUS, row.status).text }}
            </span>
          </template>
        </el-table-column>

        <el-table-column
          label="附件与识别"
          width="150"
        >
          <template #default="{ row }">
            <div class="attachment-stack">
              <span
                v-if="row.filePath"
                class="badge-mini success"
                >已上传</span
              >
              <span
                v-else
                class="badge-mini muted"
                >无文件</span
              >

              <span
                v-if="row.extractionStatus === 'done'"
                class="badge-mini info"
                >已识别</span
              >
              <span
                v-else-if="row.extractionStatus === 'pending'"
                class="badge-mini warning"
                >识别中</span
              >
              <span
                v-else-if="row.extractionStatus === 'failed'"
                class="badge-mini danger"
                >识别失败</span
              >
            </div>
          </template>
        </el-table-column>

        <el-table-column
          label="AI 抽取"
          width="115"
        >
          <template #default="{ row }">
            <span
              v-if="row.aiStatus === 'done'"
              class="ai-badge"
              :class="row.aiAppliedAt ? 'applied' : 'ready'"
            >
              {{ row.aiAppliedAt ? '已应用' : '待确认' }}
            </span>
            <span
              v-else-if="row.aiStatus === 'pending'"
              class="ai-badge pending"
              >处理中</span
            >
            <span
              v-else-if="row.aiStatus === 'failed'"
              class="ai-badge error"
              >失败</span
            >
            <span
              v-else
              class="text-muted"
              >-</span
            >
          </template>
        </el-table-column>

        <el-table-column
          label="操作"
          width="320"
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
                link
                type="primary"
                size="small"
                @click="triggerUpload(row)"
                >上传</el-button
              >

              <template v-if="row.filePath">
                <el-button
                  link
                  type="success"
                  size="small"
                  @click="recognize(row)"
                  >识别</el-button
                >
                <el-button
                  link
                  type="info"
                  size="small"
                  @click="preview(row)"
                  >预览</el-button
                >
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="download(row)"
                  >下载</el-button
                >
              </template>

              <el-button
                v-if="row.aiStatus === 'done'"
                link
                type="warning"
                size="small"
                @click="openRecognize(row)"
                >字段</el-button
              >
              <el-button
                v-if="row.orderId"
                link
                type="success"
                size="small"
                @click="openGenerate(row)"
                >AI生成</el-button
              >

              <el-dropdown
                v-if="(DOC_FLOW[row.status] || []).length"
                trigger="click"
                @command="(to) => changeStatus(row, to)"
              >
                <el-button
                  link
                  type="warning"
                  size="small"
                >
                  流转<el-icon><ArrowDown /></el-icon>
                </el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item
                      v-for="s in DOC_FLOW[row.status]"
                      :key="s"
                      :command="s"
                    >
                      {{ dictText(DOC_STATUS, s) }}
                    </el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>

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

      <input
        ref="fileInput"
        type="file"
        style="display: none"
        @change="onFileChange"
      />

      <div class="pagination-footer">
        <div class="page-meta">
          显示第 {{ (query.page - 1) * query.pageSize + 1 }} 到
          {{ Math.min(query.page * query.pageSize, total) }} 条，共 {{ total }} 条单据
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

    <!-- 新增 / 编辑单证模态框 -->
    <el-dialog
      v-model="dialogVisible"
      :title="form.id ? '编辑单证' : '新增单证'"
      width="560px"
      destroy-on-close
      class="enterprise-dialog"
    >
      <el-form
        :model="form"
        label-width="90px"
      >
        <el-form-item label="单证类型">
          <el-select
            v-model="form.docType"
            style="width: 100%"
          >
            <el-option
              v-for="(t, k) in DOC_TYPE"
              :key="k"
              :label="t"
              :value="k"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="关联订单">
          <el-select
            v-model="form.orderId"
            filterable
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="o in orders"
              :key="o.id"
              :label="`${o.orderNo} - ${o.cargoDesc}`"
              :value="o.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="单证号"
          ><el-input
            v-model="form.docNo"
            placeholder="如：COSU123456789"
        /></el-form-item>
        <el-form-item label="标题"
          ><el-input
            v-model="form.title"
            placeholder="如：提单副本 / 商业发票正本"
        /></el-form-item>
        <el-row :gutter="12">
          <el-col :span="12"
            ><el-form-item label="签发方"
              ><el-input
                v-model="form.issuedBy"
                placeholder="船司/航司/货代" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="签发日期"
              ><el-date-picker
                v-model="form.issueDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%" /></el-form-item
          ></el-col>
          <el-col :span="12"
            ><el-form-item label="状态"
              ><el-select
                v-model="form.status"
                style="width: 100%"
                ><el-option
                  v-for="(v, k) in DOC_STATUS"
                  :key="k"
                  :label="v.text"
                  :value="k" /></el-select></el-form-item
          ></el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="save"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 从订单一键生成单证 -->
    <el-dialog
      v-model="genDialog"
      title="从订单生成单证"
      width="480px"
      destroy-on-close
      class="enterprise-dialog"
    >
      <el-form label-width="90px">
        <el-form-item label="关联订单">
          <el-select
            v-model="genForm.orderId"
            filterable
            style="width: 100%"
          >
            <el-option
              v-for="o in orders"
              :key="o.id"
              :label="`${o.orderNo} - ${o.cargoDesc}`"
              :value="o.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="单证类型">
          <el-select
            v-model="genForm.docType"
            style="width: 100%"
          >
            <el-option
              v-for="(t, k) in DOC_TYPE"
              :key="k"
              :label="t"
              :value="k"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="genDialog = false">取消</el-button>
        <el-button
          type="primary"
          :loading="genLoading"
          @click="doGenerate"
          >生成草稿</el-button
        >
      </template>
    </el-dialog>

    <!-- F7 OCR 识别结果抽屉：左栏识别文本，右栏 AI 抽取字段可编辑后应用到订单 -->
    <DocumentRecognizeDrawer
      v-model="recognizeVisible"
      :doc-id="recognizeDocId"
      @refresh="load()"
    />

    <!-- Track 1: AI 自动生成单证字段预览抽屉 -->
    <DocumentGenerateDrawer
      v-model="generateVisible"
      :doc-id="generateDocId"
    />
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  documentAPI,
  orderAPI,
  documentUploadAPI,
  documentDownloadAPI,
  documentPreviewAPI,
  documentGenerateAPI,
  documentChangeStatusAPI,
  documentSearchAPI,
  documentRecognizeAPI,
} from '@/api';
import { DOC_TYPE, DOC_STATUS, DOC_FLOW, dictText, statusOf } from '@/utils/dicts';
import DocumentRecognizeDrawer from './DocumentRecognizeDrawer.vue';
import DocumentGenerateDrawer from './DocumentGenerateDrawer.vue';

const router = useRouter();
const loading = ref(false);
const saving = ref(false);
const genLoading = ref(false);
const list = ref([]);
const total = ref(0);
const orders = ref([]);
const query = reactive({ page: 1, pageSize: 10, keyword: '', docType: '', status: '' });
const contentKw = ref('');
const dialogVisible = ref(false);
const form = ref({});
const fileInput = ref(null);
const uploadTarget = ref(null);
const genDialog = ref(false);
const genForm = reactive({ orderId: '', docType: 'bl' });
const recognizeVisible = ref(false);
const recognizeDocId = ref(null);
const generateVisible = ref(false);
const generateDocId = ref(null);

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await documentAPI.list(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

// B5 全文内容搜索
async function searchContent() {
  if (!contentKw.value.trim()) return load(1);
  loading.value = true;
  try {
    const data = await documentSearchAPI(contentKw.value.trim());
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}
function clearSearch() {
  load(1);
}

async function loadOptions() {
  const o = await orderAPI.list({ page: 1, pageSize: 200 });
  orders.value = o.list;
}

function openDialog(row) {
  form.value = row ? { ...row } : { docType: 'bl', status: 'draft' };
  dialogVisible.value = true;
}

async function save() {
  saving.value = true;
  try {
    if (form.value.id) await documentAPI.update(form.value.id, form.value);
    else await documentAPI.create(form.value);
    ElMessage.success('保存成功');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

function triggerUpload(row) {
  uploadTarget.value = row;
  fileInput.value?.click();
}

async function onFileChange(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file || !uploadTarget.value) return;
  const fd = new FormData();
  fd.append('file', file);
  await documentUploadAPI(uploadTarget.value.id, fd);
  ElMessage.success('上传成功');
  load();
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function download(row) {
  const resp = await documentDownloadAPI(row.id);
  const name = row.originalName || `document-${row.id}.bin`;
  saveBlob(resp.data, name);
}

async function preview(row) {
  const resp = await documentPreviewAPI(row.id);
  const url = URL.createObjectURL(resp.data);
  window.open(url, '_blank');
}

async function remove(row) {
  await ElMessageBox.confirm(`确认删除单证「${row.title || row.docNo}」？`, '提示', {
    type: 'warning',
  });
  await documentAPI.remove(row.id);
  ElMessage.success('已删除');
  load();
}

function goOrder(row) {
  if (row.order?.id) router.push(`/orders/${row.order.id}`);
}

// F7：手动（重新）识别 + 打开识别结果抽屉
async function recognize(row) {
  await documentRecognizeAPI(row.id);
  ElMessage.success('识别已开始，稍后点击「字段」查看结果');
  load();
}
function openRecognize(row) {
  recognizeDocId.value = row.id;
  recognizeVisible.value = true;
}

// Track 1: 打开 AI 自动生成字段预览抽屉
function openGenerate(row) {
  generateDocId.value = row.id;
  generateVisible.value = true;
}

// 从订单一键生成单证草稿
async function doGenerate() {
  if (!genForm.orderId) return ElMessage.warning('请选择订单');
  genLoading.value = true;
  try {
    const data = await documentGenerateAPI({ orderId: genForm.orderId, docType: genForm.docType });
    ElMessage.success(`已生成「${data.document.docNo}」`);
    genDialog.value = false;
    load(1);
  } finally {
    genLoading.value = false;
  }
}

// 单证状态流转
async function changeStatus(row, to) {
  await documentChangeStatusAPI(row.id, to);
  ElMessage.success(`已流转为「${dictText(DOC_STATUS, to)}」`);
  load();
}

onMounted(() => {
  load(1);
  loadOptions();
});
</script>

<style scoped>
.document-container {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* 顶栏设计 */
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

.ai-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  padding: 2px 10px;
  border-radius: 12px;
  background: rgba(14, 165, 233, 0.08);
  color: #0284c7;
  border: 1px solid rgba(14, 165, 233, 0.2);
}

.pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #0284c7;
  box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.4);
  animation: pulse-ring 1.8s infinite cubic-bezier(0.45, 0, 0.55, 1);
}

@keyframes pulse-ring {
  0% {
    transform: scale(0.95);
    box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.6);
  }
  70% {
    transform: scale(1);
    box-shadow: 0 0 0 6px rgba(14, 165, 233, 0);
  }
  100% {
    transform: scale(0.95);
    box-shadow: 0 0 0 0 rgba(14, 165, 233, 0);
  }
}

.page-desc {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.header-actions {
  display: flex;
  gap: 12px;
}

.primary-glow {
  box-shadow: 0 2px 8px rgba(37, 99, 235, 0.25);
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

.content-search-box {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 数据表格与卡片包裹器 */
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

/* 编号与链接 */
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

.doc-title-text {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-primary);
}

.issuer-text {
  font-size: 13px;
  color: var(--text-regular);
}

/* 单证类型胶囊 */
.doc-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 10px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 600;
}

.doc-bl {
  background: rgba(37, 99, 235, 0.08);
  color: #2563eb;
  border: 1px solid rgba(37, 99, 235, 0.2);
}

.doc-packing_list {
  background: rgba(245, 158, 11, 0.08);
  color: #d97706;
  border: 1px solid rgba(245, 158, 11, 0.2);
}

.doc-invoice {
  background: rgba(16, 185, 129, 0.08);
  color: #059669;
  border: 1px solid rgba(16, 185, 129, 0.2);
}

.doc-customs_decl,
.doc-power_of_attorney {
  background: rgba(139, 92, 246, 0.08);
  color: #7c3aed;
  border: 1px solid rgba(139, 92, 246, 0.2);
}

/* 状态指示灯胶囊 */
.status-pill {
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

.status-draft {
  background: rgba(100, 116, 139, 0.08);
  color: #64748b;
}
.status-draft .pill-dot {
  background: #94a3b8;
}

.status-pending,
.status-submitted {
  background: rgba(245, 158, 11, 0.08);
  color: #d97706;
}
.status-pending .pill-dot,
.status-submitted .pill-dot {
  background: #f59e0b;
}

.status-issued,
.status-released {
  background: rgba(16, 185, 129, 0.08);
  color: #059669;
}
.status-issued .pill-dot,
.status-released .pill-dot {
  background: #10b981;
}

.status-voided,
.status-rejected {
  background: rgba(239, 68, 68, 0.08);
  color: #dc2626;
}
.status-voided .pill-dot,
.status-rejected .pill-dot {
  background: #ef4444;
}

/* 附件与识别叠堆 */
.attachment-stack {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.badge-mini {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  font-weight: 500;
}
.badge-mini.success {
  background: rgba(16, 185, 129, 0.1);
  color: #059669;
}
.badge-mini.muted {
  background: var(--bg-hover);
  color: var(--text-muted);
  border: 1px solid var(--border-color);
}
.badge-mini.info {
  background: rgba(14, 165, 233, 0.1);
  color: #0284c7;
}
.badge-mini.warning {
  background: rgba(245, 158, 11, 0.1);
  color: #d97706;
}
.badge-mini.danger {
  background: rgba(239, 68, 68, 0.1);
  color: #dc2626;
}

/* AI 抽取标记 */
.ai-badge {
  display: inline-block;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 10px;
  font-weight: 600;
}
.ai-badge.ready {
  background: rgba(16, 185, 129, 0.12);
  color: #059669;
  border: 1px solid rgba(16, 185, 129, 0.25);
}
.ai-badge.applied {
  background: var(--bg-hover);
  color: var(--text-secondary);
  border: 1px solid var(--border-color);
}
.ai-badge.pending {
  background: rgba(245, 158, 11, 0.12);
  color: #d97706;
}
.ai-badge.error {
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
}

/* 动作操作按钮组 */
.action-btn-group {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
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
