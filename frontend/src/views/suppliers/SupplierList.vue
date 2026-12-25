<template>
  <div class="supplier-page">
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

    <div class="page-card table-card">
      <!-- 过滤与工具栏 -->
      <div class="table-topbar">
        <div class="filter-group">
          <el-input
            v-model="query.keyword"
            placeholder="搜索供应商名称 / 编码 / 业务联系人"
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
            v-model="query.category"
            placeholder="运力与服务类型"
            clearable
            style="width: 150px"
            @change="load(1)"
          >
            <el-option
              v-for="(t, k) in SUPPLIER_CATEGORY"
              :key="k"
              :label="t"
              :value="k"
            />
          </el-select>
          <el-select
            v-model="query.status"
            placeholder="合作状态"
            clearable
            style="width: 110px"
            @change="load(1)"
          >
            <el-option
              label="正常合作"
              value="active"
            />
            <el-option
              label="已停用"
              value="inactive"
            />
          </el-select>
          <el-button
            type="primary"
            @click="load(1)"
          >
            <el-icon><Search /></el-icon>检索
          </el-button>
        </div>
        <div class="action-group">
          <el-button @click="importer.open()">
            <el-icon><Upload /></el-icon>批量导入
          </el-button>
          <el-button
            type="primary"
            class="primary-action-btn"
            @click="openDialog()"
          >
            <el-icon><Plus /></el-icon>新增运力供应商
          </el-button>
        </div>
      </div>

      <!-- 悬浮批量操作栏 -->
      <transition name="el-fade-in">
        <div
          v-if="multiple.length"
          class="batch-action-bar"
        >
          <div class="bar-info">
            <span class="dot-indicator"></span>
            已勾选 <span class="selected-count tabular-nums">{{ multiple.length }}</span> 家供应商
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

      <!-- 供应商数据表格 -->
      <el-table
        :data="list"
        v-loading="loading"
        stripe
        class="enterprise-table"
        @selection-change="onSelect"
      >
        <el-table-column
          type="selection"
          width="46"
          align="center"
        />
        <el-table-column
          prop="code"
          label="供应商编码"
          width="140"
        >
          <template #default="{ row }">
            <span class="code-chip font-mono">{{ row.code }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="name"
          label="供应商名称"
          min-width="220"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span class="vendor-name">{{ row.name }}</span>
          </template>
        </el-table-column>
        <el-table-column
          label="服务类型"
          width="130"
        >
          <template #default="{ row }">
            <span
              class="category-chip"
              :class="'cat-' + (row.category || 'other')"
            >
              {{ dictText(SUPPLIER_CATEGORY, row.category) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column
          prop="contact"
          label="主要对接人"
          width="120"
        >
          <template #default="{ row }">
            <span class="contact-name">{{ row.contact || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="phone"
          label="联系电话"
          width="130"
        >
          <template #default="{ row }">
            <span class="font-mono text-muted">{{ row.phone || '-' }}</span>
          </template>
        </el-table-column>
        <el-table-column
          prop="ports"
          label="主营航线 / 港区范围"
          min-width="180"
          show-overflow-tooltip
        >
          <template #default="{ row }">
            <span
              v-if="row.ports"
              class="ports-tag"
              >{{ row.ports }}</span
            >
            <span
              v-else
              class="text-muted"
              >-</span
            >
          </template>
        </el-table-column>
        <el-table-column
          prop="paymentTerms"
          label="结算条款"
          width="120"
        >
          <template #default="{ row }">
            <span class="font-mono">{{ row.paymentTerms || '现结/月结30天' }}</span>
          </template>
        </el-table-column>
        <el-table-column
          label="状态"
          width="100"
          align="center"
        >
          <template #default="{ row }">
            <span
              :class="[
                'status-pill',
                row.status === 'active' ? 'status-active' : 'status-inactive',
              ]"
            >
              <span class="dot"></span>
              {{ row.status === 'active' ? '合作中' : '已停用' }}
            </span>
          </template>
        </el-table-column>
        <el-table-column
          label="评分 / 合同"
          width="150"
        >
          <template #default="{ row }">
            <div style="font-size: 12px; line-height: 1.5">
              <span v-if="row.rating">{{ '★'.repeat(row.rating) }}</span>
              <span
                v-else
                class="text-muted"
                >未评分</span
              >
              <div v-if="row.contractExpireAt">
                <el-tag
                  size="small"
                  :type="contractTagType(row.contractExpireAt)"
                >
                  {{ String(row.contractExpireAt).slice(0, 10) }}
                </el-tag>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column
          label="管理操作"
          width="215"
          fixed="right"
          align="right"
        >
          <template #default="{ row }">
            <el-button
              link
              type="info"
              size="small"
              @click="openOverview(row)"
              >360°</el-button
            >
            <el-button
              link
              type="primary"
              size="small"
              @click="openDialog(row)"
              >编辑</el-button
            >
            <el-button
              link
              type="warning"
              size="small"
              @click="toggleStatus(row)"
            >
              {{ row.status === 'active' ? '停用' : '启用' }}
            </el-button>
            <el-button
              link
              type="danger"
              size="small"
              @click="remove(row)"
              >删除</el-button
            >
          </template>
        </el-table-column>
      </el-table>

      <div class="pager-wrap">
        <div class="total-info text-muted font-mono">共 {{ total }} 家入库运力供应商</div>
        <el-pagination
          background
          layout="prev, pager, next, sizes"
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
      :title="form.id ? '编辑供应商档案' : '录入新运力供应商'"
      width="640px"
      destroy-on-close
    >
      <el-form
        :model="form"
        label-width="110px"
      >
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item
              label="供应商全称"
              required
            >
              <el-input
                v-model="form.name"
                placeholder="请输入供应商企业名称"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="统一编码">
              <el-input
                v-model="form.code"
                :disabled="!!form.id"
                placeholder="系统自动生成"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="运力分类">
              <el-select
                v-model="form.category"
                style="width: 100%"
              >
                <el-option
                  v-for="(t, k) in SUPPLIER_CATEGORY"
                  :key="k"
                  :label="t"
                  :value="k"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="首要联系人">
              <el-input
                v-model="form.contact"
                placeholder="商务或操作联络人"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="联系电话">
              <el-input
                v-model="form.phone"
                placeholder="手机或座机号码"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="电子邮箱">
              <el-input
                v-model="form.email"
                placeholder="订舱/业务对接邮箱"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="主营航线/港区">
              <el-input
                v-model="form.ports"
                placeholder="如：美西、欧地、东南亚"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="长期协议号">
              <el-input
                v-model="form.contractNo"
                placeholder="框架合同或协议编号"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="结算账期">
              <el-input
                v-model="form.paymentTerms"
                placeholder="如：月结30天、票结"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="合同到期日">
              <el-date-picker
                v-model="form.contractExpireAt"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="合作评分(1-5)">
              <el-rate v-model="form.rating" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="收款账户(JSON)">
              <el-input
                v-model="bankAccountsText"
                type="textarea"
                :rows="3"
                placeholder='示例：[{"currency":"USD","bankName":"HSBC","accountNo":"123","swift":"HSBCHKHH"}]'
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="经营地址">
              <el-input
                v-model="form.address"
                placeholder="办公地址或码头堆场地址"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="档案备注">
              <el-input
                v-model="form.remark"
                type="textarea"
                :rows="2"
                placeholder="放舱速度、配合度评价等"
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
          >保存归档</el-button
        >
      </template>
    </el-dialog>

    <!-- 批量导入 -->
    <el-dialog
      v-model="importer.visible.value"
      title="批量导入供应商档案"
      width="520px"
      @closed="importer.close()"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 16px"
      >
        请先下载导入模板，按列要求填写后上传 Excel
        文件（.xlsx/.xls）。若编码留空，系统将按规则自动分配唯一编码。
      </el-alert>
      <div class="import-actions">
        <el-button @click="importer.downloadTemplate()">
          <el-icon><Download /></el-icon>下载供应商标准模板
        </el-button>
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
          >
            <el-icon><FolderOpened /></el-icon>选取本地 Excel 文件
          </el-button>
        </el-upload>
      </div>
      <div
        v-if="importer.file.value"
        class="import-file-tip font-mono"
      >
        已准备上传文件：{{ importer.file.value.name }}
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
          >执行数据导入</el-button
        >
      </template>
    </el-dialog>

    <!-- 供应商 360° 应付概览抽屉 -->
    <el-drawer
      v-model="ovDrawer"
      :title="`供应商 360° 概览 - ${ovData?.supplier?.name || ''}`"
      size="460px"
    >
      <div
        v-if="ovData"
        style="display: flex; flex-direction: column; gap: 14px"
      >
        <el-descriptions
          :column="1"
          border
          size="small"
        >
          <el-descriptions-item label="合同状态">
            {{
              {
                none: '未维护到期日',
                valid: '有效',
                expiring_soon: '30 天内到期',
                expired: '已过期',
              }[ovData.contractStatus] || ovData.contractStatus
            }}
          </el-descriptions-item>
          <el-descriptions-item label="分币种未付应付">
            {{
              Object.keys(ovData.payableByCurrency || {}).length
                ? Object.entries(ovData.payableByCurrency)
                    .map(([c, v]) => `${c} ${v}`)
                    .join(' / ')
                : '无未付余额'
            }}
          </el-descriptions-item>
          <el-descriptions-item label="应付账龄">
            未到期 {{ ovData.aging?.current || 0 }} / 1-30天 {{ ovData.aging?.d1_30 || 0 }} /
            31-60天 {{ ovData.aging?.d31_60 || 0 }} / 61天+ {{ ovData.aging?.d61Plus || 0 }}
          </el-descriptions-item>
          <el-descriptions-item label="关联客户互抵">
            <span v-if="ovData.linkedCustomer">
              {{ ovData.linkedCustomer.name }}（应收：{{
                Object.entries(ovData.linkedReceivableByCurrency || {})
                  .map(([c, v]) => `${c} ${v}`)
                  .join(' / ') || '0'
              }}）
            </span>
            <span v-else>未关联同主体客户</span>
          </el-descriptions-item>
        </el-descriptions>
        <div>
          <h4 style="margin: 0 0 8px">常用收款账户 (SWIFT / 银行账号)</h4>
          <el-table
            :data="ovData.bankAccounts || []"
            size="small"
            border
          >
            <el-table-column
              prop="currency"
              label="币种"
              width="70"
            />
            <el-table-column
              prop="bankName"
              label="开户行"
            />
            <el-table-column
              prop="accountNo"
              label="账号"
            />
            <el-table-column
              prop="swift"
              label="SWIFT"
              width="105"
            />
          </el-table>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { reactive, ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  supplierAPI,
  supplierOverviewAPI,
  supplierImportAPI,
  supplierImportTemplateAPI,
} from '@/api';
import { SUPPLIER_CATEGORY, dictText } from '@/utils/dicts';
import { useImport } from '@/composables/useImport';

const loading = ref(false);
const saving = ref(false);
const list = ref([]);
const total = ref(0);
const query = reactive({ page: 1, pageSize: 10, keyword: '', category: '', status: '' });
const dialogVisible = ref(false);
const form = ref({});
const bankAccountsText = ref('');
const ovDrawer = ref(false);
const ovData = ref(null);
const multiple = ref([]);

function contractTagType(d) {
  const days = Math.ceil((new Date(d).getTime() - Date.now()) / (24 * 3600 * 1000));
  if (days < 0) return 'danger';
  if (days <= 30) return 'warning';
  return 'success';
}
async function openOverview(row) {
  ovData.value = await supplierOverviewAPI(row.id);
  ovDrawer.value = true;
}

// 顶部轻量 KPI 统计
const topStats = computed(() => {
  const allCount = total.value || list.value.length || 0;
  const carrierCount = list.value.filter((s) => s.category === 'carrier').length;
  const activeCount = list.value.filter((s) => s.status === 'active').length;
  return [
    { label: '入库运力商总数', value: allCount, sub: '全网注册供应商', color: 'var(--primary)' },
    {
      label: '核心干线船东/航司',
      value: carrierCount,
      sub: '直属船东/航空承运人',
      color: '#0ca678',
    },
    { label: '正常合作中', value: activeCount, sub: '可用信用账户', color: '#1e5af2' },
    { label: '主营航线覆盖', value: '全球干支线', sub: '港区/陆运网络联动', color: '#7950f2' },
  ];
});

const importer = useImport({
  importAPI: supplierImportAPI,
  templateAPI: supplierImportTemplateAPI,
  refresh: () => load(1),
  fileName: '供应商',
});

function onSelect(rows) {
  multiple.value = rows;
}
const selectedIds = () => multiple.value.map((r) => r.id);

async function batchStatus(status) {
  await ElMessageBox.confirm(
    `确认将选中的 ${selectedIds().length} 家供应商${status === 'active' ? '启用' : '停用'}？`,
    '批量变更合作状态',
    { type: 'warning' }
  );
  await supplierAPI.batchUpdate(selectedIds(), { status });
  ElMessage.success(status === 'active' ? '已批量启用' : '已批量停用');
  multiple.value = [];
  load();
}

async function batchRemove() {
  await ElMessageBox.confirm(
    `确认删除选中的 ${selectedIds().length} 家供应商？删除后可在回收站中恢复。`,
    '批量删除警告',
    { type: 'warning' }
  );
  await supplierAPI.batchRemove(selectedIds());
  ElMessage.success('已批量删除');
  multiple.value = [];
  load();
}

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await supplierAPI.list(query);
    list.value = data.list;
    total.value = data.total;
  } finally {
    loading.value = false;
  }
}

function openDialog(row) {
  form.value = row ? { ...row } : { category: 'carrier', status: 'active', rating: 3 };
  bankAccountsText.value =
    row && Array.isArray(row.bankAccounts) && row.bankAccounts.length
      ? JSON.stringify(row.bankAccounts, null, 2)
      : '';
  dialogVisible.value = true;
}

async function save() {
  if (!form.value.name) return ElMessage.warning('请填写供应商名称');
  let bankAccounts = form.value.bankAccounts || null;
  if (bankAccountsText.value.trim()) {
    try {
      const parsed = JSON.parse(bankAccountsText.value);
      if (!Array.isArray(parsed)) return ElMessage.warning('收款账户必须是 JSON 数组');
      bankAccounts = parsed;
    } catch {
      return ElMessage.warning('收款账户 JSON 格式无效');
    }
  } else {
    bankAccounts = null;
  }
  saving.value = true;
  try {
    const payload = { ...form.value, bankAccounts };
    if (payload.id) await supplierAPI.update(payload.id, payload);
    else await supplierAPI.create(payload);
    ElMessage.success('供应商档案保存成功');
    dialogVisible.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function toggleStatus(row) {
  await supplierAPI.update(row.id, {
    ...row,
    status: row.status === 'active' ? 'inactive' : 'active',
  });
  ElMessage.success('状态已更新');
  load();
}

async function remove(row) {
  await ElMessageBox.confirm(`确认删除供应商「${row.name}」？`, '删除确认', { type: 'warning' });
  await supplierAPI.remove(row.id);
  ElMessage.success('已删除');
  load();
}

onMounted(() => load(1));
</script>

<style scoped>
.supplier-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* KPI 态势卡片 */
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}
.kpi-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
  padding: 14px 16px;
  position: relative;
  overflow: hidden;
  transition: all var(--duration-fast);
}
.kpi-card:hover {
  box-shadow: var(--shadow-sm);
  border-color: var(--border-focus);
}
.kpi-label {
  font-size: 12px;
  color: var(--text-secondary);
  font-weight: 500;
  margin-bottom: 4px;
}
.kpi-val {
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
}
.kpi-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 4px;
}

.table-card {
  position: relative;
  padding: 16px 20px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius);
}

.table-topbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
  gap: 12px;
  flex-wrap: wrap;
}
.filter-group {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.action-group {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 浮动吸顶批量操作条 */
.batch-action-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  background: rgba(30, 90, 242, 0.05);
  border: 1px solid rgba(30, 90, 242, 0.2);
  border-radius: 6px;
  padding: 8px 14px;
  margin-bottom: 14px;
}
.bar-info {
  font-size: 13px;
  color: var(--primary);
  display: flex;
  align-items: center;
  gap: 8px;
}
.dot-indicator {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary);
  box-shadow: 0 0 0 2px rgba(30, 90, 242, 0.2);
}
.selected-count {
  font-weight: 700;
  font-size: 14px;
}

/* 表格定制 */
.code-chip {
  padding: 2px 6px;
  background: var(--fill-tertiary);
  border: 1px solid var(--border-subtle);
  border-radius: 4px;
  font-size: 12px;
  color: var(--text-primary);
}
.vendor-name {
  font-weight: 600;
  color: var(--text-primary);
}
.category-chip {
  display: inline-block;
  padding: 2px 8px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 4px;
}
.cat-carrier {
  background: rgba(30, 90, 242, 0.08);
  color: var(--primary);
}
.cat-trucker {
  background: rgba(245, 159, 0, 0.08);
  color: #d97706;
}
.cat-customs {
  background: rgba(18, 184, 134, 0.08);
  color: #0ca678;
}
.cat-warehouse {
  background: rgba(132, 94, 247, 0.08);
  color: #7950f2;
}
.cat-other {
  background: rgba(140, 150, 165, 0.1);
  color: #64748b;
}

.contact-name {
  color: var(--text-primary);
}
.ports-tag {
  background: var(--fill-quaternary);
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 12px;
  color: var(--text-secondary);
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 12px;
  font-weight: 500;
}
.status-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
}
.status-active {
  background: rgba(18, 184, 134, 0.08);
  color: #0ca678;
}
.status-active .dot {
  background: #0ca678;
  box-shadow: 0 0 0 2px rgba(12, 166, 120, 0.2);
}
.status-inactive {
  background: rgba(140, 150, 165, 0.1);
  color: #868e96;
}
.status-inactive .dot {
  background: #868e96;
}

.pager-wrap {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 16px;
  padding-top: 8px;
}

.import-actions {
  display: flex;
  gap: 12px;
  align-items: center;
  margin-bottom: 12px;
}
.import-file-tip {
  font-size: 13px;
  color: #0ca678;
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
  color: #e03131;
  line-height: 1.7;
}

@media (max-width: 900px) {
  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}
@media (max-width: 640px) {
  .kpi-grid {
    grid-template-columns: 1fr;
  }
  .table-topbar {
    flex-direction: column;
    align-items: stretch;
  }
  .filter-group,
  .action-group {
    width: 100%;
  }
}
</style>
