<template>
  <div class="tab-grid">
    <!-- 提单 SSOT 编辑卡片 -->
    <div class="section-card">
      <div class="card-head">
        <div>
          <h3 class="card-title">提单要素（Bill of Lading SSOT）</h3>
          <span class="card-sub">支持主提单 MBL / 分单 HBL 录入与一键从客户/订单/箱单预填</span>
        </div>
        <div class="head-btns">
          <el-button
            :loading="prefilling"
            @click="prefillFromOrder"
          >
            从客户/订单预填
          </el-button>
          <el-button
            type="primary"
            :loading="savingBl"
            @click="saveBl"
          >
            {{ blForm.id ? '保存提单修改' : '保存并签发提单草稿' }}
          </el-button>
        </div>
      </div>

      <el-form
        :model="blForm"
        label-width="110px"
      >
        <el-row :gutter="14">
          <el-col :span="8">
            <el-form-item label="提单号 B/L No.">
              <el-input
                v-model="blForm.blNo"
                placeholder="必填"
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="提单类型">
              <el-select
                v-model="blForm.blType"
                style="width: 100%"
              >
                <el-option
                  label="主单 MBL"
                  value="master"
                />
                <el-option
                  label="分单 HBL"
                  value="house"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="电放标识">
              <el-switch
                v-model="blForm.telexRelease"
                active-text="电放"
                inactive-text="正本"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="发货人 Shipper">
              <el-input v-model="blForm.shipperName" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="发货人地址">
              <el-input v-model="blForm.shipperAddress" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="收货人 Consignee">
              <el-input v-model="blForm.consigneeName" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="收货人地址">
              <el-input v-model="blForm.consigneeAddress" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="通知人 Notify">
              <el-input
                v-model="blForm.notifyParty"
                placeholder="SAME AS CONSIGNEE"
              />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="起运港 POL">
              <el-input v-model="blForm.portOfLoading" />
            </el-form-item>
          </el-col>
          <el-col :span="6">
            <el-form-item label="目的港 POD">
              <el-input v-model="blForm.portOfDischarge" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="船名 / 航次">
              <el-input
                :model-value="[blForm.vessel, blForm.voyage].filter(Boolean).join(' / ')"
                placeholder="通过预填或分栏填写"
                readonly
              />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="运费条款">
              <el-select
                v-model="blForm.freightClause"
                clearable
                style="width: 100%"
              >
                <el-option
                  label="FREIGHT PREPAID"
                  value="FREIGHT PREPAID"
                />
                <el-option
                  label="FREIGHT COLLECT"
                  value="FREIGHT COLLECT"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="集装箱号">
              <el-input v-model="blForm.containerNo" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="唛头 Marks">
              <el-input
                v-model="blForm.marksNumbers"
                type="textarea"
                :rows="2"
              />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="货描 Cargo Desc">
              <el-input
                v-model="blForm.cargoDesc"
                type="textarea"
                :rows="2"
              />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
    </div>

    <!-- 报关记录 -->
    <div class="section-card">
      <div class="card-head">
        <h3 class="card-title">报关申报记录</h3>
        <el-button
          size="small"
          type="primary"
          plain
          @click="openCustomsDialog"
        >
          + 新增报关单
        </el-button>
      </div>
      <el-table
        :data="customsList"
        border
        size="small"
      >
        <el-table-column
          prop="declNo"
          label="报关单号"
          width="160"
        />
        <el-table-column
          prop="hsCode"
          label="HS 编码"
          width="120"
        />
        <el-table-column
          prop="goodsDesc"
          label="申报品名"
          min-width="150"
        />
        <el-table-column
          label="申报金额"
          width="130"
          align="right"
        >
          <template #default="{ row }">{{ money(row.declaredValue || 0, row.currency) }}</template>
        </el-table-column>
        <el-table-column
          label="状态"
          width="105"
        >
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="CUSTOMS_STATUS[row.status]?.type || 'info'"
            >
              {{ CUSTOMS_STATUS[row.status]?.text || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="操作"
          width="120"
          align="right"
        >
          <template #default="{ row }">
            <el-button
              v-if="row.status !== 'released'"
              link
              type="success"
              @click="markCustomsReleased(row)"
            >
              放行
            </el-button>
            <el-button
              link
              type="danger"
              @click="removeCustoms(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 随附单证清单 -->
    <div class="section-card">
      <div class="card-head">
        <h3 class="card-title">随附单证与附件归档</h3>
        <el-button
          size="small"
          @click="docDialog = true"
        >
          + 登记单证
        </el-button>
      </div>
      <el-table
        :data="docList"
        border
        size="small"
      >
        <el-table-column
          prop="docNo"
          label="单证号"
          width="160"
        />
        <el-table-column
          label="类型"
          width="110"
        >
          <template #default="{ row }">{{ DOC_TYPE[row.docType] || row.docType }}</template>
        </el-table-column>
        <el-table-column
          prop="title"
          label="单证标题"
          min-width="160"
        />
        <el-table-column
          label="状态"
          width="100"
        >
          <template #default="{ row }">
            <el-tag
              size="small"
              :type="DOC_STATUS[row.status]?.type || 'info'"
            >
              {{ DOC_STATUS[row.status]?.text || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          label="附件"
          width="180"
          align="right"
        >
          <template #default="{ row }">
            <el-upload
              :show-file-list="false"
              :http-request="(opt) => uploadDocFile(row.id, opt.file)"
              style="display: inline-block; margin-right: 8px"
            >
              <el-button
                link
                type="primary"
              >
                上传
              </el-button>
            </el-upload>
            <el-button
              v-if="row.filePath"
              link
              @click="downloadDoc(row)"
            >
              下载
            </el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>

    <!-- 新增报关单弹窗 -->
    <el-dialog
      v-model="customsDialog"
      title="新增报关记录"
      width="500px"
    >
      <el-form
        :model="customsForm"
        label-width="95px"
      >
        <el-form-item label="报关单号">
          <el-input v-model="customsForm.declNo" />
        </el-form-item>
        <el-form-item label="HS 编码">
          <el-input v-model="customsForm.hsCode" />
        </el-form-item>
        <el-form-item label="申报品名">
          <el-input v-model="customsForm.goodsDesc" />
        </el-form-item>
        <el-form-item label="申报金额">
          <el-input-number
            v-model="customsForm.declaredValue"
            :min="0"
            :precision="2"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="customsDialog = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveCustoms"
        >
          保存
        </el-button>
      </template>
    </el-dialog>

    <!-- 登记单证弹窗 -->
    <el-dialog
      v-model="docDialog"
      title="登记随附单证"
      width="460px"
    >
      <el-form
        :model="docForm"
        label-width="90px"
      >
        <el-form-item label="单证类型">
          <el-select
            v-model="docForm.docType"
            style="width: 100%"
          >
            <el-option
              v-for="(v, k) in DOC_TYPE"
              :key="k"
              :label="v"
              :value="k"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="标题">
          <el-input v-model="docForm.title" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="docDialog = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveDoc"
        >
          保存
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  billOfLadingAPI,
  orderBlDefaultsAPI,
  customsAPI,
  documentAPI,
  documentUploadAPI,
  documentDownloadAPI,
} from '@/api';
import { CUSTOMS_STATUS, DOC_STATUS, DOC_TYPE, money } from '@/utils/dicts';

const props = defineProps({
  order: { type: Object, required: true },
});
const emit = defineEmits(['refresh']);

const prefilling = ref(false);
const savingBl = ref(false);
const blForm = ref({ blType: 'master', telexRelease: false, freightClause: 'FREIGHT PREPAID' });
const customsList = ref([]);
const docList = ref([]);

const customsDialog = ref(false);
const customsForm = ref({});
const docDialog = ref(false);
const docForm = ref({ docType: 'packing_list', title: '' });

async function loadAll() {
  if (!props.order?.id) return;
  const [bls, cus, docs] = await Promise.all([
    billOfLadingAPI.byOrder(props.order.id).catch(() => ({ list: [] })),
    customsAPI.list({ orderId: props.order.id, pageSize: 50 }).catch(() => ({ list: [] })),
    documentAPI.list({ orderId: props.order.id, pageSize: 50 }).catch(() => ({ list: [] })),
  ]);
  const firstBl = (bls?.list || [])[0];
  if (firstBl) {
    blForm.value = { ...firstBl };
  } else {
    blForm.value = {
      orderId: props.order.id,
      blNo: props.order.mblNo || '',
      blType: 'master',
      vessel: props.order.vessel || '',
      voyage: props.order.voyage || '',
      portOfLoading: props.order.originPort || '',
      portOfDischarge: props.order.destPort || '',
      telexRelease: false,
      freightClause: 'FREIGHT PREPAID',
    };
  }
  customsList.value = cus?.list || [];
  docList.value = docs?.list || [];
}

watch(
  () => props.order?.id,
  () => loadAll(),
  { immediate: true }
);

async function prefillFromOrder() {
  prefilling.value = true;
  try {
    const def = await orderBlDefaultsAPI(props.order.id);
    blForm.value = {
      ...blForm.value,
      ...def,
      id: blForm.value.id,
      blNo: blForm.value.blNo || def.blNo || props.order.mblNo || props.order.orderNo,
    };
    ElMessage.success('已从客户档案与箱单预填提单要素');
  } finally {
    prefilling.value = false;
  }
}

async function saveBl() {
  if (!blForm.value.blNo) return ElMessage.warning('请填写提单号 B/L No.');
  savingBl.value = true;
  try {
    if (blForm.value.id) {
      await billOfLadingAPI.update(blForm.value.id, blForm.value);
    } else {
      const created = await billOfLadingAPI.create({ ...blForm.value, orderId: props.order.id });
      blForm.value.id = created.id;
    }
    ElMessage.success('提单要素已保存（并同步订单 MBL）');
    emit('refresh');
    await loadAll();
  } finally {
    savingBl.value = false;
  }
}

function openCustomsDialog() {
  customsForm.value = {
    orderId: props.order.id,
    type: props.order.type === 'import' ? 'import' : 'export',
    goodsDesc: props.order.cargoDesc || '',
    currency: 'USD',
    declaredValue: 0,
    status: 'prepared',
  };
  customsDialog.value = true;
}

async function saveCustoms() {
  await customsAPI.create(customsForm.value);
  ElMessage.success('报关单已添加');
  customsDialog.value = false;
  loadAll();
}

async function markCustomsReleased(row) {
  await customsAPI.update(row.id, { status: 'released' });
  ElMessage.success('已标记报关放行');
  loadAll();
  emit('refresh');
}

async function removeCustoms(row) {
  await customsAPI.remove(row.id);
  ElMessage.success('已删除');
  loadAll();
}

async function saveDoc() {
  await documentAPI.create({ ...docForm.value, orderId: props.order.id });
  ElMessage.success('单证记录已登记');
  docDialog.value = false;
  docForm.value = { docType: 'packing_list', title: '' };
  loadAll();
}

async function uploadDocFile(docId, file) {
  const fd = new FormData();
  fd.append('file', file);
  await documentUploadAPI(docId, fd);
  ElMessage.success('附件上传成功');
  loadAll();
}

async function downloadDoc(row) {
  const resp = await documentDownloadAPI(row.id);
  const url = URL.createObjectURL(new Blob([resp.data]));
  const a = document.createElement('a');
  a.href = url;
  a.download = row.fileName || `${row.docNo || 'document'}`;
  a.click();
  URL.revokeObjectURL(url);
}
</script>

<style scoped>
.tab-grid {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.section-card {
  background: var(--bg-elevated);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 20px;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  gap: 12px;
}
.card-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-primary);
}
.card-sub {
  font-size: 12px;
  color: var(--text-muted);
}
.head-btns {
  display: flex;
  gap: 8px;
}
</style>
