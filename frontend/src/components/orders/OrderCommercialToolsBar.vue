<template>
  <div class="commercial-bar">
    <span class="bar-label">商业化工具：</span>
    <el-button
      size="small"
      plain
      @click="openModeDlg"
    >
      LCL / 空运 / 主单关联
    </el-button>
    <el-button
      size="small"
      plain
      type="primary"
      @click="openAllocDlg"
    >
      主单成本分摊
    </el-button>
    <el-button
      size="small"
      plain
      type="success"
      @click="openShareDlg"
    >
      微信免登录确认短链
    </el-button>
    <el-select
      v-model="selectedTitleId"
      size="small"
      clearable
      placeholder="默认我方抬头"
      style="width: 160px"
    >
      <el-option
        v-for="t in titles"
        :key="t.id"
        :label="t.titleName"
        :value="t.id"
      />
    </el-select>
    <el-dropdown
      trigger="click"
      @command="downloadBrandedPdf"
    >
      <el-button
        size="small"
        :loading="pdfLoading"
      >
        导出标准框线 PDF ▾
      </el-button>
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item command="booking">订舱确认书（Booking）</el-dropdown-item>
          <el-dropdown-item command="bl">海运提单确认件（B/L Draft）</el-dropdown-item>
          <el-dropdown-item command="debit-note">费用通知单（Debit Note / SWIFT）</el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>

    <!-- LCL / 空运 / 一主多分快捷维护 -->
    <el-dialog
      v-model="modeDlg"
      title="LCL / 空运 / 一主多分关联"
      width="480px"
    >
      <el-form label-width="110px">
        <el-form-item label="运输模式">
          <el-select
            v-model="modeForm.mode"
            style="width: 100%"
          >
            <el-option
              label="海运 (Sea)"
              value="sea"
            />
            <el-option
              label="空运 (Air)"
              value="air"
            />
            <el-option
              label="陆运 (Land)"
              value="land"
            />
            <el-option
              label="铁运 (Rail)"
              value="rail"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="服务类型">
          <el-select
            v-model="modeForm.serviceType"
            style="width: 100%"
          >
            <el-option
              label="整箱 (FCL)"
              value="fcl"
            />
            <el-option
              label="拼箱 (LCL)"
              value="lcl"
            />
            <el-option
              label="包机/包船"
              value="charter"
            />
            <el-option
              label="快递/散货"
              value="express"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="航班号">
          <el-input
            v-model="modeForm.flightNo"
            placeholder="空运选填，如 CA981"
          />
        </el-form-item>
        <el-form-item label="空运运单号 AWB">
          <el-input
            v-model="modeForm.awbNo"
            placeholder="如 999-12345678"
          />
        </el-form-item>
        <el-form-item label="计费重 (KG)">
          <el-input-number
            v-model="modeForm.chargeableWeight"
            :min="0"
            :precision="2"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="关联主订单 ID">
          <el-input-number
            v-model="modeForm.masterOrderId"
            :min="1"
            :controls="false"
            placeholder="一主多分挂接主单 ID"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="modeDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="savingMode"
          @click="saveMode"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 一主多分成本分摊 -->
    <el-dialog
      v-model="allocDlg"
      title="主单海运费/成本一键分摊到子单"
      width="460px"
    >
      <el-alert
        type="info"
        :closable="false"
        show-icon
        style="margin-bottom: 12px"
        title="将按所选口径分摊至所有 masterOrderId 指向当前订单的子单，末票自动吸收尾差（零分差）。"
      />
      <el-form label-width="95px">
        <el-form-item label="分摊总额">
          <el-input-number
            v-model="allocForm.totalAmount"
            :min="0.01"
            :precision="2"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="币种">
          <el-select
            v-model="allocForm.currency"
            style="width: 100%"
          >
            <el-option
              v-for="c in ['USD', 'CNY', 'EUR', 'HKD']"
              :key="c"
              :label="c"
              :value="c"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="分摊口径">
          <el-select
            v-model="allocForm.method"
            style="width: 100%"
          >
            <el-option
              label="按体积 (CBM)"
              value="volume"
            />
            <el-option
              label="按毛重 (KG)"
              value="weight"
            />
            <el-option
              label="按计费重"
              value="chargeable_weight"
            />
            <el-option
              label="按票数均摊"
              value="equal"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="费用说明">
          <el-input v-model="allocForm.description" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="allocDlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="allocating"
          @click="submitAlloc"
          >立即分摊</el-button
        >
      </template>
    </el-dialog>

    <!-- 生成微信免登录确认短链 -->
    <el-dialog
      v-model="shareDlg"
      title="生成微信免登录在线确认短链"
      width="480px"
    >
      <el-form label-width="95px">
        <el-form-item label="确认类型">
          <el-radio-group v-model="shareForm.shareType">
            <el-radio value="bl_draft">海运提单草件</el-radio>
            <el-radio value="debit_note">费用通知单</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="有效天数">
          <el-input-number
            v-model="shareForm.expiresInDays"
            :min="1"
            :max="90"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="访问提取码">
          <el-input
            v-model="shareForm.accessCode"
            maxlength="10"
            placeholder="可选，如 8866"
          />
        </el-form-item>
      </el-form>
      <div
        v-if="shareUrl"
        class="share-result"
      >
        <el-input
          :model-value="shareUrl"
          readonly
        >
          <template #append>
            <el-button @click="copyShareUrl">复制</el-button>
          </template>
        </el-input>
      </div>
      <template #footer>
        <el-button @click="shareDlg = false">关闭</el-button>
        <el-button
          type="primary"
          :loading="creatingShare"
          @click="submitShare"
          >生成短链</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { companyAPI, orderAPI } from '@/api';
import request from '@/api/request';
import { externalShareAPI } from '@/api/commercialFinance';

const props = defineProps({
  order: { type: Object, required: true },
});
const emit = defineEmits(['refresh']);

const titles = ref([]);
const selectedTitleId = ref(null);
const pdfLoading = ref(false);

const modeDlg = ref(false);
const savingMode = ref(false);
const modeForm = reactive({
  mode: 'sea',
  serviceType: 'fcl',
  flightNo: '',
  awbNo: '',
  chargeableWeight: null,
  masterOrderId: null,
});

const allocDlg = ref(false);
const allocating = ref(false);
const allocForm = reactive({
  totalAmount: 1000,
  currency: 'USD',
  method: 'volume',
  description: '主单海运费分摊',
});

const shareDlg = ref(false);
const creatingShare = ref(false);
const shareUrl = ref('');
const shareForm = reactive({
  shareType: 'bl_draft',
  expiresInDays: 7,
  accessCode: '',
});

async function loadTitles() {
  try {
    const res = await companyAPI.titles();
    titles.value = Array.isArray(res) ? res : [];
  } catch {
    titles.value = [];
  }
}

function openModeDlg() {
  modeForm.mode = props.order.mode || 'sea';
  modeForm.serviceType = props.order.serviceType || 'fcl';
  modeForm.flightNo = props.order.flightNo || '';
  modeForm.awbNo = props.order.awbNo || '';
  modeForm.chargeableWeight = props.order.chargeableWeight
    ? Number(props.order.chargeableWeight)
    : null;
  modeForm.masterOrderId = props.order.masterOrderId || null;
  modeDlg.value = true;
}

async function saveMode() {
  savingMode.value = true;
  try {
    await orderAPI.update(props.order.id, { ...modeForm });
    ElMessage.success('运输模式与关联字段已更新');
    modeDlg.value = false;
    emit('refresh');
  } finally {
    savingMode.value = false;
  }
}

function openAllocDlg() {
  allocDlg.value = true;
}

async function submitAlloc() {
  allocating.value = true;
  try {
    const res = await request.post(`/orders/${props.order.id}/allocate-cost`, {
      ...allocForm,
      ourTitleId: selectedTitleId.value || null,
    });
    ElMessage.success(`已分摊至 ${res?.items?.length || 0} 票子单`);
    allocDlg.value = false;
    emit('refresh');
  } finally {
    allocating.value = false;
  }
}

function openShareDlg() {
  shareUrl.value = '';
  shareDlg.value = true;
}

async function submitShare() {
  creatingShare.value = true;
  try {
    const o = props.order;
    const res = await externalShareAPI.create({
      shareType: shareForm.shareType,
      targetId: o.id,
      customerId: o.customerId || null,
      ourTitleId: selectedTitleId.value || null,
      expiresInDays: shareForm.expiresInDays,
      accessCode: shareForm.accessCode.trim(),
      snapshot: {
        orderNo: o.orderNo,
        mblNo: o.mblNo,
        bookingNo: o.bookingNo,
        originPort: o.originPort,
        destPort: o.destPort,
        vessel: o.vessel,
        voyage: o.voyage,
        containerNo: o.containerNo,
        cargoDesc: o.cargoDesc,
      },
    });
    shareUrl.value = `${window.location.origin}${res.sharePath}`;
    ElMessage.success('外部确认短链已生成');
  } finally {
    creatingShare.value = false;
  }
}

async function copyShareUrl() {
  try {
    await navigator.clipboard.writeText(shareUrl.value);
    ElMessage.success('已复制链接，可直接粘贴发给微信客户');
  } catch {
    ElMessage.warning('请手动复制输入框链接');
  }
}

async function downloadBrandedPdf(docType) {
  pdfLoading.value = true;
  try {
    const resp = await request.get(`/documents/pdf/${docType}/${props.order.id}`, {
      params: selectedTitleId.value ? { titleId: selectedTitleId.value } : {},
      responseType: 'blob',
    });
    const blob = new Blob([resp.data], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${docType}-${props.order.orderNo || props.order.id}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  } catch {
    ElMessage.error('导出标准 PDF 失败');
  } finally {
    pdfLoading.value = false;
  }
}

onMounted(loadTitles);
</script>

<style scoped>
.commercial-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 14px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-elevated);
}
.bar-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}
.share-result {
  margin-top: 12px;
}
</style>
