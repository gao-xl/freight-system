<template>
  <div class="page-card">
    <div class="page-heading">
      <div>
        <h2>商业结算中心</h2>
        <p class="sub-text">
          应付请款审批与批量打款核销 · 同行客商应收应付对冲 · 金蝶/用友标准凭证导出
        </p>
      </div>
    </div>

    <el-tabs v-model="activeTab">
      <el-tab-pane
        label="应付请款审批与打款"
        name="paymentRequests"
      >
        <div class="toolbar">
          <el-button
            type="primary"
            @click="openCreateReqDlg"
            >发起应付请款单</el-button
          >
          <el-button @click="loadRequests">刷新</el-button>
        </div>
        <el-table
          :data="requests"
          v-loading="loadingReq"
          stripe
          empty-text="暂无应付请款单"
        >
          <el-table-column
            prop="requestNo"
            label="请款单号"
            width="160"
          />
          <el-table-column
            label="供应商"
            min-width="160"
          >
            <template #default="{ row }">{{ row.supplier?.name || `#${row.supplierId}` }}</template>
          </el-table-column>
          <el-table-column
            label="我方抬头"
            min-width="150"
          >
            <template #default="{ row }">{{ row.ourTitle?.titleName || '默认抬头' }}</template>
          </el-table-column>
          <el-table-column
            label="金额"
            width="140"
            align="right"
          >
            <template #default="{ row }"
              >{{ row.currency }} {{ Number(row.totalAmount || 0).toFixed(2) }}</template
            >
          </el-table-column>
          <el-table-column
            label="进项票"
            width="90"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.hasInputInvoice ? 'success' : 'warning'"
              >
                {{ row.hasInputInvoice ? '已收票' : '未收票' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="状态"
            width="110"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="REQ_STATUS_MAP[row.status]?.type || 'info'"
              >
                {{ REQ_STATUS_MAP[row.status]?.label || row.status }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="220"
            fixed="right"
          >
            <template #default="{ row }">
              <template v-if="row.status === 'pending_approval'">
                <el-button
                  link
                  type="primary"
                  @click="doApprove(row)"
                  >批准</el-button
                >
                <el-button
                  link
                  type="danger"
                  @click="doReject(row)"
                  >驳回</el-button
                >
              </template>
              <el-button
                v-else-if="row.status === 'approved'"
                link
                type="success"
                @click="openPay(row)"
              >
                登记打款核销
              </el-button>
              <span
                v-else
                class="muted-text"
                >{{ row.bankRef || '-' }}</span
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane
        label="同行客商对冲（AR/AP）"
        name="nettings"
      >
        <div class="toolbar">
          <el-button
            type="primary"
            @click="openNettingDlg"
            >发起同行客商对冲</el-button
          >
          <el-button @click="loadNettings">刷新</el-button>
        </div>
        <el-table
          :data="nettings"
          v-loading="loadingNet"
          stripe
          empty-text="暂无同行客商对冲记录"
        >
          <el-table-column
            prop="nettingNo"
            label="对冲单号"
            width="160"
          />
          <el-table-column
            label="客户"
            min-width="150"
          >
            <template #default="{ row }">{{ row.customer?.name || `#${row.customerId}` }}</template>
          </el-table-column>
          <el-table-column
            label="关联供应商"
            min-width="150"
          >
            <template #default="{ row }">{{ row.supplier?.name || `#${row.supplierId}` }}</template>
          </el-table-column>
          <el-table-column
            label="应收金额"
            width="140"
            align="right"
          >
            <template #default="{ row }"
              >{{ row.arCurrency }} {{ Number(row.arAmount || 0).toFixed(2) }}</template
            >
          </el-table-column>
          <el-table-column
            label="应付金额"
            width="140"
            align="right"
          >
            <template #default="{ row }"
              >{{ row.apCurrency }} {{ Number(row.apAmount || 0).toFixed(2) }}</template
            >
          </el-table-column>
          <el-table-column
            label="汇兑损益"
            width="120"
            align="right"
          >
            <template #default="{ row }">{{
              Number(row.realizedGainLoss || 0).toFixed(2)
            }}</template>
          </el-table-column>
          <el-table-column
            prop="nettingDate"
            label="对冲日期"
            width="120"
          />
        </el-table>
      </el-tab-pane>

      <el-tab-pane
        label="金蝶/用友标准凭证导出"
        name="vouchers"
      >
        <div class="voucher-panel">
          <el-form inline>
            <el-form-item label="ERP 模板">
              <el-select
                v-model="voucherForm.erpType"
                style="width: 200px"
              >
                <el-option
                  label="金蝶云星空"
                  value="kingdee_cloud"
                />
                <el-option
                  label="金蝶 KIS 专业版"
                  value="kingdee_kis"
                />
                <el-option
                  label="用友畅捷通 T+"
                  value="yonyou_tplus"
                />
                <el-option
                  label="用友畅捷通好会计"
                  value="yonyou_haokuaiji"
                />
              </el-select>
            </el-form-item>
            <el-form-item label="会计期">
              <el-date-picker
                v-model="voucherForm.periodCode"
                type="month"
                value-format="YYYY-MM"
                placeholder="选择月份"
                style="width: 150px"
              />
            </el-form-item>
            <el-form-item label="我方抬头">
              <el-select
                v-model="voucherForm.ourTitleId"
                clearable
                placeholder="全部抬头"
                style="width: 180px"
              >
                <el-option
                  v-for="t in titles"
                  :key="t.id"
                  :label="t.titleName"
                  :value="t.id"
                />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-checkbox v-model="voucherForm.includeExported">包含已导出费用</el-checkbox>
            </el-form-item>
            <el-form-item>
              <el-button
                type="primary"
                :loading="exporting"
                @click="doExportVouchers"
                >导出标准凭证 Excel</el-button
              >
            </el-form-item>
          </el-form>
        </div>

        <div class="section-head">
          <h4 class="section-title">科目映射配置</h4>
          <el-button
            size="small"
            type="primary"
            plain
            @click="openMappingDlg"
            >新增科目映射</el-button
          >
        </div>
        <el-table
          :data="mappings"
          stripe
          size="small"
          empty-text="未自定义映射（将使用标准企业会计准则默认科目）"
        >
          <el-table-column
            prop="mappingType"
            label="类型"
            width="120"
          />
          <el-table-column
            prop="accountCode"
            label="科目编码"
            width="130"
          />
          <el-table-column
            prop="accountName"
            label="科目名称"
            min-width="160"
          />
          <el-table-column
            prop="feeCategory"
            label="费用类别"
            width="130"
          />
          <el-table-column
            prop="auxType"
            label="辅助核算"
            width="110"
          />
          <el-table-column
            label="操作"
            width="90"
          >
            <template #default="{ row }">
              <el-button
                link
                type="danger"
                size="small"
                @click="deleteMapping(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>

        <h4 class="section-title">最近导出批次记录</h4>
        <el-table
          :data="exportLogs"
          stripe
          size="small"
          empty-text="暂无凭证导出记录"
        >
          <el-table-column
            prop="batchNo"
            label="批次号"
            width="170"
          />
          <el-table-column
            prop="erpType"
            label="ERP 模板"
            width="150"
          />
          <el-table-column
            prop="periodCode"
            label="会计期"
            width="110"
          />
          <el-table-column
            prop="recordCount"
            label="费用笔数"
            width="100"
          />
          <el-table-column
            prop="exportedAt"
            label="导出时间"
            min-width="170"
          />
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 发起应付请款单弹窗 -->
    <el-dialog
      v-model="createReqDlg"
      title="发起应付请款单"
      width="680px"
    >
      <el-form label-width="90px">
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="收款供应商">
              <el-select
                v-model="reqForm.supplierId"
                filterable
                style="width: 100%"
                @change="loadSupplierOpenPayables"
              >
                <el-option
                  v-for="s in suppliers"
                  :key="s.id"
                  :label="s.name"
                  :value="s.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="我方抬头">
              <el-select
                v-model="reqForm.ourTitleId"
                clearable
                style="width: 100%"
              >
                <el-option
                  v-for="t in titles"
                  :key="t.id"
                  :label="t.titleName"
                  :value="t.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
        </el-row>
        <el-table
          :data="openPayables"
          max-height="240"
          size="small"
          @selection-change="(rows) => (reqSelectedFees = rows)"
          empty-text="请选择供应商或该供应商无未付费用"
        >
          <el-table-column
            type="selection"
            width="44"
          />
          <el-table-column
            prop="id"
            label="ID"
            width="64"
          />
          <el-table-column
            prop="description"
            label="费用说明"
            min-width="160"
          />
          <el-table-column
            prop="currency"
            label="币种"
            width="70"
          />
          <el-table-column
            label="未付余额"
            width="110"
            align="right"
          >
            <template #default="{ row }">{{ openBal(row).toFixed(2) }}</template>
          </el-table-column>
        </el-table>
        <el-form-item
          label="请款备注"
          style="margin-top: 12px"
        >
          <el-input v-model="reqForm.remark" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createReqDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="creatingReq"
          @click="submitCreateReq"
          >提交审批</el-button
        >
      </template>
    </el-dialog>

    <!-- 发起同行客商对冲弹窗 -->
    <el-dialog
      v-model="netDlg"
      title="发起同行客商应收应付对冲"
      width="720px"
    >
      <el-form label-width="95px">
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="客商客户">
              <el-select
                v-model="netForm.customerId"
                filterable
                style="width: 100%"
                placeholder="仅显示已绑定关联供应商的客户"
                @change="loadNettingCandidates"
              >
                <el-option
                  v-for="c in linkedCustomers"
                  :key="c.id"
                  :label="`${c.name} (供应商#${c.linkedSupplierId})`"
                  :value="c.id"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="折算汇率">
              <el-input-number
                v-model="netForm.exchangeRate"
                :min="0.0001"
                :precision="4"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="对冲日期">
              <el-date-picker
                v-model="netForm.nettingDate"
                type="date"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </el-form-item>
          </el-col>
        </el-row>
        <div class="net-grid">
          <div>
            <div class="net-title">应收未结（AR）</div>
            <el-table
              :data="netArFees"
              max-height="190"
              size="small"
              @selection-change="(r) => (netSelectedAr = r)"
            >
              <el-table-column
                type="selection"
                width="40"
              />
              <el-table-column
                prop="description"
                label="费用"
                min-width="110"
              />
              <el-table-column
                prop="currency"
                label="币种"
                width="60"
              />
              <el-table-column
                label="未收"
                width="80"
                align="right"
                ><template #default="{ row }">{{
                  openBal(row).toFixed(2)
                }}</template></el-table-column
              >
            </el-table>
          </div>
          <div>
            <div class="net-title">应付未结（AP）</div>
            <el-table
              :data="netApFees"
              max-height="190"
              size="small"
              @selection-change="(r) => (netSelectedAp = r)"
            >
              <el-table-column
                type="selection"
                width="40"
              />
              <el-table-column
                prop="description"
                label="费用"
                min-width="110"
              />
              <el-table-column
                prop="currency"
                label="币种"
                width="60"
              />
              <el-table-column
                label="未付"
                width="80"
                align="right"
                ><template #default="{ row }">{{
                  openBal(row).toFixed(2)
                }}</template></el-table-column
              >
            </el-table>
          </div>
        </div>
      </el-form>
      <template #footer>
        <el-button @click="netDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="creatingNet"
          @click="submitNetting"
          >确认对冲</el-button
        >
      </template>
    </el-dialog>

    <!-- 科目映射弹窗 -->
    <el-dialog
      v-model="mapDlg"
      title="新增会计科目映射"
      width="460px"
    >
      <el-form label-width="90px">
        <el-form-item label="映射类型">
          <el-select
            v-model="mapForm.mappingType"
            style="width: 100%"
          >
            <el-option
              label="应收账款 (ar)"
              value="ar"
            />
            <el-option
              label="应付账款 (ap)"
              value="ap"
            />
            <el-option
              label="主营业务收入 (revenue)"
              value="revenue"
            />
            <el-option
              label="主营业务成本 (cost)"
              value="cost"
            />
            <el-option
              label="应交税费 (vat)"
              value="vat"
            />
            <el-option
              label="银行存款 (bank)"
              value="bank"
            />
            <el-option
              label="汇兑损益 (fx_gain_loss)"
              value="fx_gain_loss"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="科目编码"
          ><el-input
            v-model="mapForm.accountCode"
            placeholder="如 1122 / 6001"
        /></el-form-item>
        <el-form-item label="科目名称"
          ><el-input
            v-model="mapForm.accountName"
            placeholder="如 应收账款-货代"
        /></el-form-item>
        <el-form-item label="费用类别"
          ><el-input
            v-model="mapForm.feeCategory"
            placeholder="选填，如 ocean_freight"
        /></el-form-item>
        <el-form-item label="辅助核算"
          ><el-input
            v-model="mapForm.auxType"
            placeholder="选填，customer/supplier/bank"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="mapDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="savingMap"
          @click="submitMapping"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 登记打款弹窗 -->
    <el-dialog
      v-model="payDlg"
      title="登记打款并批量核销"
      width="420px"
    >
      <el-form label-width="90px">
        <el-form-item label="付款日期">
          <el-date-picker
            v-model="payForm.paidAt"
            type="date"
            value-format="YYYY-MM-DD"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="银行水单号">
          <el-input
            v-model="payForm.bankRef"
            placeholder="输入银行回单号/转账流水号"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input
            v-model="payForm.remark"
            type="textarea"
            :rows="2"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="payDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="paying"
          @click="submitPay"
          >确认核销</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { companyAPI, customerAPI, financeAPI, supplierAPI } from '@/api';
import { paymentRequestAPI, nettingAPI, voucherAPI } from '@/api/commercialFinance';

const REQ_STATUS_MAP = {
  pending_approval: { label: '待审批', type: 'warning' },
  approved: { label: '待打款', type: 'primary' },
  paid: { label: '已打款核销', type: 'success' },
  rejected: { label: '已驳回', type: 'danger' },
};

const activeTab = ref('paymentRequests');
const requests = ref([]);
const nettings = ref([]);
const mappings = ref([]);
const exportLogs = ref([]);
const titles = ref([]);
const suppliers = ref([]);
const customers = ref([]);
const loadingReq = ref(false);
const loadingNet = ref(false);
const exporting = ref(false);
const payDlg = ref(false);
const paying = ref(false);
const currentReqId = ref(null);

const createReqDlg = ref(false);
const creatingReq = ref(false);
const openPayables = ref([]);
const reqSelectedFees = ref([]);
const reqForm = reactive({ supplierId: null, ourTitleId: null, remark: '' });

const netDlg = ref(false);
const creatingNet = ref(false);
const netArFees = ref([]);
const netApFees = ref([]);
const netSelectedAr = ref([]);
const netSelectedAp = ref([]);
const netForm = reactive({
  customerId: null,
  exchangeRate: 1,
  nettingDate: new Date().toISOString().slice(0, 10),
});

const mapDlg = ref(false);
const savingMap = ref(false);
const mapForm = reactive({
  mappingType: 'ar',
  accountCode: '',
  accountName: '',
  feeCategory: '',
  auxType: '',
});

const payForm = reactive({
  paidAt: new Date().toISOString().slice(0, 10),
  bankRef: '',
  remark: '',
});
const voucherForm = reactive({
  erpType: 'kingdee_cloud',
  periodCode: new Date().toISOString().slice(0, 7),
  ourTitleId: null,
  includeExported: false,
});

const linkedCustomers = computed(() => customers.value.filter((c) => c.linkedSupplierId));
const openBal = (row) => Math.max(0, Number(row.amount || 0) - Number(row.paidAmount || 0));

async function loadMeta() {
  try {
    const [t, s, c] = await Promise.all([
      companyAPI.titles().catch(() => []),
      supplierAPI.list({ pageSize: 200 }).catch(() => ({ list: [] })),
      customerAPI.list({ pageSize: 200 }).catch(() => ({ list: [] })),
    ]);
    titles.value = Array.isArray(t) ? t : [];
    suppliers.value = s?.list || (Array.isArray(s) ? s : []);
    customers.value = c?.list || (Array.isArray(c) ? c : []);
  } catch {
    // 忽略非核心下拉加载异常
  }
}

async function loadRequests() {
  loadingReq.value = true;
  try {
    const res = await paymentRequestAPI.list();
    requests.value = res?.list || [];
  } finally {
    loadingReq.value = false;
  }
}

async function loadNettings() {
  loadingNet.value = true;
  try {
    const res = await nettingAPI.list();
    nettings.value = res?.list || [];
  } finally {
    loadingNet.value = false;
  }
}

async function loadVoucherMeta() {
  try {
    const [mRes, lRes] = await Promise.all([voucherAPI.listMappings(), voucherAPI.exportLogs()]);
    mappings.value = mRes?.list || [];
    exportLogs.value = Array.isArray(lRes) ? lRes : [];
  } catch {
    // 忽略
  }
}

function openCreateReqDlg() {
  reqForm.supplierId = null;
  reqForm.remark = '';
  openPayables.value = [];
  reqSelectedFees.value = [];
  createReqDlg.value = true;
}

async function loadSupplierOpenPayables(supplierId) {
  if (!supplierId) {
    openPayables.value = [];
    return;
  }
  const res = await financeAPI.list({
    direction: 'payable',
    counterpartyId: supplierId,
    pageSize: 100,
  });
  const list = res?.list || [];
  openPayables.value = list.filter((f) => openBal(f) > 0.005);
}

async function submitCreateReq() {
  if (!reqForm.supplierId || !reqSelectedFees.value.length) {
    return ElMessage.warning('请选择供应商并至少勾选一笔未付应付费用');
  }
  creatingReq.value = true;
  try {
    await paymentRequestAPI.create({
      supplierId: reqForm.supplierId,
      ourTitleId: reqForm.ourTitleId || null,
      remark: reqForm.remark,
      items: reqSelectedFees.value.map((f) => ({ financeRecordId: f.id, amount: openBal(f) })),
    });
    ElMessage.success('应付请款单已提交审批');
    createReqDlg.value = false;
    loadRequests();
  } finally {
    creatingReq.value = false;
  }
}

function openNettingDlg() {
  netForm.customerId = null;
  netArFees.value = [];
  netApFees.value = [];
  netSelectedAr.value = [];
  netSelectedAp.value = [];
  netDlg.value = true;
}

async function loadNettingCandidates(customerId) {
  const cust = customers.value.find((c) => c.id === customerId);
  if (!cust?.linkedSupplierId) return;
  const [arRes, apRes] = await Promise.all([
    financeAPI.list({ direction: 'receivable', counterpartyId: customerId, pageSize: 100 }),
    financeAPI.list({ direction: 'payable', counterpartyId: cust.linkedSupplierId, pageSize: 100 }),
  ]);
  netArFees.value = (arRes?.list || []).filter((f) => openBal(f) > 0.005);
  netApFees.value = (apRes?.list || []).filter((f) => openBal(f) > 0.005);
}

async function submitNetting() {
  const cust = customers.value.find((c) => c.id === netForm.customerId);
  if (!cust?.linkedSupplierId || !netSelectedAr.value.length || !netSelectedAp.value.length) {
    return ElMessage.warning('请选择客商并勾选应收与应付费用');
  }
  creatingNet.value = true;
  try {
    await nettingAPI.create({
      customerId: cust.id,
      supplierId: cust.linkedSupplierId,
      exchangeRate: netForm.exchangeRate,
      nettingDate: netForm.nettingDate,
      arItems: netSelectedAr.value.map((f) => ({ financeRecordId: f.id, amount: openBal(f) })),
      apItems: netSelectedAp.value.map((f) => ({ financeRecordId: f.id, amount: openBal(f) })),
    });
    ElMessage.success('客商对冲核销成功');
    netDlg.value = false;
    loadNettings();
  } finally {
    creatingNet.value = false;
  }
}

function openMappingDlg() {
  mapForm.mappingType = 'ar';
  mapForm.accountCode = '';
  mapForm.accountName = '';
  mapForm.feeCategory = '';
  mapForm.auxType = '';
  mapDlg.value = true;
}

async function submitMapping() {
  if (!mapForm.accountCode || !mapForm.accountName) {
    return ElMessage.warning('科目编码与科目名称必填');
  }
  savingMap.value = true;
  try {
    await voucherAPI.saveMapping({ ...mapForm });
    ElMessage.success('科目映射已保存');
    mapDlg.value = false;
    loadVoucherMeta();
  } finally {
    savingMap.value = false;
  }
}

async function deleteMapping(row) {
  await ElMessageBox.confirm(`确认删除映射 ${row.accountCode} ${row.accountName}？`, '确认');
  await voucherAPI.deleteMapping(row.id);
  ElMessage.success('已删除');
  loadVoucherMeta();
}

async function doApprove(row) {
  await ElMessageBox.confirm(
    `确认批准请款单 ${row.requestNo}（${row.currency} ${row.totalAmount}）？`,
    '审批确认'
  );
  await paymentRequestAPI.approve(row.id, { remark: '审批通过' });
  ElMessage.success('请款单已批准');
  loadRequests();
}

async function doReject(row) {
  const { value } = await ElMessageBox.prompt('请输入驳回原因', `驳回 ${row.requestNo}`, {
    inputValue: '',
  });
  await paymentRequestAPI.reject(row.id, { remark: value });
  ElMessage.success('已驳回');
  loadRequests();
}

function openPay(row) {
  currentReqId.value = row.id;
  payForm.bankRef = '';
  payForm.remark = '';
  payDlg.value = true;
}

async function submitPay() {
  paying.value = true;
  try {
    await paymentRequestAPI.pay(currentReqId.value, { ...payForm });
    ElMessage.success('打款并批量核销成功');
    payDlg.value = false;
    loadRequests();
  } finally {
    paying.value = false;
  }
}

async function doExportVouchers() {
  exporting.value = true;
  try {
    const resp = await voucherAPI.exportVouchers({ ...voucherForm });
    const blob = new Blob([resp.data], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vouchers-${voucherForm.erpType}-${voucherForm.periodCode}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    ElMessage.success('标准财务凭证 Excel 已生成');
    loadVoucherMeta();
  } catch {
    ElMessage.error('凭证导出失败');
  } finally {
    exporting.value = false;
  }
}

onMounted(() => {
  loadMeta();
  loadRequests();
  loadNettings();
  loadVoucherMeta();
});
</script>

<style scoped>
.page-heading {
  margin-bottom: 14px;
}
.page-heading h2 {
  margin: 0 0 4px;
  font-size: 18px;
}
.sub-text,
.muted-text {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}
.toolbar {
  margin-bottom: 12px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.voucher-panel {
  padding: 14px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
  margin-bottom: 16px;
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 16px 0 8px;
}
.section-title {
  margin: 16px 0 8px;
  font-size: 14px;
}
.section-head .section-title {
  margin: 0;
}
.net-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 8px;
}
.net-title {
  font-size: 12.5px;
  font-weight: 600;
  margin-bottom: 6px;
}
</style>
