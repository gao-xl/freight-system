<template>
  <div class="page-card">
    <div class="table-topbar">
      <div class="left">
        <el-radio-group
          v-model="query.status"
          @change="load(1)"
        >
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="pending">待确认</el-radio-button>
          <el-radio-button value="auto_created">已自动建单</el-radio-button>
          <el-radio-button value="converted">已建单</el-radio-button>
          <el-radio-button value="ignored">已忽略</el-radio-button>
        </el-radio-group>
        <el-input
          v-model="query.keyword"
          placeholder="搜索发件人/主题"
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
      </div>
      <el-button
        :loading="running"
        @click="runPull"
        ><el-icon><Refresh /></el-icon>手动拉取</el-button
      >
    </div>

    <el-alert
      v-if="!listenerEnabled"
      type="info"
      :closable="false"
      show-icon
      style="margin-bottom: 12px"
      title="邮件监听未启用：请在 .env 设置 EMAIL_LISTENER_ENABLED=true 并配置 IMAP 账号后重启后端"
    />

    <el-table
      :data="list"
      v-loading="loading"
      stripe
    >
      <el-table-column
        label="发件人"
        min-width="180"
      >
        <template #default="{ row }">
          <div>{{ row.fromName || '-' }}</div>
          <div class="sub-text">{{ row.fromEmail }}</div>
        </template>
      </el-table-column>
      <el-table-column
        prop="subject"
        label="主题"
        min-width="200"
        show-overflow-tooltip
      />
      <el-table-column
        label="意图"
        width="110"
      >
        <template #default="{ row }">
          <el-tag
            :type="statusOf(EMAIL_INTENT, row.intent).type"
            size="small"
            >{{ statusOf(EMAIL_INTENT, row.intent).text }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="置信度"
        width="120"
      >
        <template #default="{ row }">
          <el-progress
            :percentage="Math.round((Number(row.confidence) || 0) * 100)"
            :stroke-width="8"
            :color="confColor(row.confidence)"
          />
        </template>
      </el-table-column>
      <el-table-column
        label="客户"
        width="140"
      >
        <template #default="{ row }">{{ row.customer?.name || '未匹配' }}</template>
      </el-table-column>
      <el-table-column
        label="状态"
        width="110"
      >
        <template #default="{ row }">
          <el-tag
            :type="statusOf(EMAIL_TASK_STATUS, row.status).type"
            size="small"
            >{{ statusOf(EMAIL_TASK_STATUS, row.status).text }}</el-tag
          >
        </template>
      </el-table-column>
      <el-table-column
        label="订单"
        width="130"
      >
        <template #default="{ row }">
          <el-link
            v-if="row.order"
            type="primary"
            @click="goOrder(row.order.id)"
            >{{ row.order.orderNo }}</el-link
          >
          <span v-else>-</span>
        </template>
      </el-table-column>
      <el-table-column
        label="收件时间"
        width="150"
      >
        <template #default="{ row }">{{ formatTime(row.receivedAt) }}</template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="150"
        fixed="right"
      >
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            @click="openDetail(row)"
            >详情</el-button
          >
          <el-button
            v-if="canConfirm(row)"
            link
            type="success"
            @click="openDetail(row)"
            >确认建单</el-button
          >
          <el-button
            v-else-if="row.status === 'ignored'"
            link
            disabled
            >已忽略</el-button
          >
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

    <!-- 详情抽屉：左邮件原文 / 右 AI 抽取字段（可编辑） -->
    <el-drawer
      v-model="detailVisible"
      :title="detail?.subject || '邮件详情'"
      size="70%"
      destroy-on-close
    >
      <div
        v-if="detail"
        class="detail-wrap"
      >
        <div class="mail-raw">
          <div class="raw-meta">
            <p><b>发件人：</b>{{ detail.fromName }} &lt;{{ detail.fromEmail }}&gt;</p>
            <p><b>收件时间：</b>{{ formatTime(detail.receivedAt) }}</p>
            <p v-if="detail.attachmentList.length">
              <b>附件（{{ detail.attachmentList.length }}）：</b>
              <span
                v-for="(a, i) in detail.attachmentList"
                :key="i"
                class="att-name"
                >{{ a.filename }}</span
              >
            </p>
          </div>
          <el-divider />
          <pre class="raw-body">{{ detail.bodyText || '（无正文）' }}</pre>
        </div>

        <div class="extract-form">
          <div class="form-title">AI 抽取字段（可修正后建单）</div>
          <el-form
            :model="form"
            label-width="90px"
            size="default"
          >
            <el-form-item
              label="归属客户"
              required
            >
              <el-select
                v-model="form.customerId"
                filterable
                remote
                :remote-method="searchCustomers"
                :loading="customerLoading"
                placeholder="输入名称/编码搜索客户"
                style="width: 100%"
              >
                <el-option
                  v-for="c in customers"
                  :key="c.id"
                  :label="`${c.code} - ${c.name}`"
                  :value="c.id"
                />
              </el-select>
            </el-form-item>
            <el-row :gutter="10">
              <el-col :span="8">
                <el-form-item label="类型">
                  <el-select
                    v-model="form.type"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="(t, k) in ORDER_TYPE"
                      :key="k"
                      :label="t"
                      :value="k"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="运输">
                  <el-select
                    v-model="form.mode"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="(t, k) in MODE"
                      :key="k"
                      :label="t"
                      :value="k"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
              <el-col :span="8">
                <el-form-item label="服务">
                  <el-select
                    v-model="form.serviceType"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="(t, k) in SERVICE_TYPE"
                      :key="k"
                      :label="t"
                      :value="k"
                    />
                  </el-select>
                </el-form-item>
              </el-col>
            </el-row>
            <el-row :gutter="10">
              <el-col :span="12"
                ><el-form-item label="起运港"><el-input v-model="form.originPort" /></el-form-item
              ></el-col>
              <el-col :span="12"
                ><el-form-item label="目的港"><el-input v-model="form.destPort" /></el-form-item
              ></el-col>
            </el-row>
            <el-row :gutter="10">
              <el-col :span="12"
                ><el-form-item label="发货人"><el-input v-model="form.shipperName" /></el-form-item
              ></el-col>
              <el-col :span="12"
                ><el-form-item label="收货人"
                  ><el-input v-model="form.consigneeName" /></el-form-item
              ></el-col>
            </el-row>
            <el-form-item label="品名"><el-input v-model="form.cargoDesc" /></el-form-item>
            <el-row :gutter="10">
              <el-col :span="8"
                ><el-form-item label="毛重kg"
                  ><el-input-number
                    v-model="form.cargoWeight"
                    :min="0"
                    :controls="false"
                    style="width: 100%" /></el-form-item
              ></el-col>
              <el-col :span="8"
                ><el-form-item label="体积cbm"
                  ><el-input-number
                    v-model="form.cargoVolume"
                    :min="0"
                    :controls="false"
                    style="width: 100%" /></el-form-item
              ></el-col>
              <el-col :span="8"
                ><el-form-item label="件数"
                  ><el-input-number
                    v-model="form.packageCount"
                    :min="0"
                    :controls="false"
                    style="width: 100%" /></el-form-item
              ></el-col>
            </el-row>
            <el-form-item label="箱号"
              ><el-input
                v-model="form.containerNo"
                placeholder="多个用逗号分隔"
            /></el-form-item>
            <el-row :gutter="10">
              <el-col :span="12"
                ><el-form-item label="ETD"
                  ><el-date-picker
                    v-model="form.etd"
                    type="date"
                    value-format="YYYY-MM-DD"
                    style="width: 100%" /></el-form-item
              ></el-col>
              <el-col :span="12"
                ><el-form-item label="ETA"
                  ><el-date-picker
                    v-model="form.eta"
                    type="date"
                    value-format="YYYY-MM-DD"
                    style="width: 100%" /></el-form-item
              ></el-col>
            </el-row>
          </el-form>
          <div class="form-actions">
            <el-button
              v-if="canConfirm(detail)"
              type="primary"
              :loading="confirming"
              @click="confirmCreate"
              >确认建单</el-button
            >
            <el-button
              v-if="canConfirm(detail)"
              @click="ignoreTask"
              >忽略</el-button
            >
            <el-button
              v-if="detail.order"
              type="success"
              plain
              @click="goOrder(detail.order.id)"
              >查看订单</el-button
            >
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { emailTaskAPI, customerAPI } from '@/api';
import { useAuthStore } from '@/stores/auth';
import {
  EMAIL_INTENT,
  EMAIL_TASK_STATUS,
  ORDER_TYPE,
  MODE,
  SERVICE_TYPE,
  statusOf,
} from '@/utils/dicts';

const router = useRouter();
const auth = useAuthStore();
const formatTime = (t) => (t ? String(t).replace('T', ' ').slice(0, 16) : '-');

const query = reactive({ status: 'pending', keyword: '', page: 1, pageSize: 20 });
const list = ref([]);
const total = ref(0);
const loading = ref(false);
const running = ref(false);
const listenerEnabled = ref(true);

const detailVisible = ref(false);
const detail = ref(null);
const confirming = ref(false);

const customers = ref([]);
const customerLoading = ref(false);

const form = reactive({
  customerId: null,
  type: 'export',
  mode: 'sea',
  serviceType: 'fcl',
  originPort: '',
  destPort: '',
  shipperName: '',
  consigneeName: '',
  cargoDesc: '',
  cargoWeight: null,
  cargoVolume: null,
  packageCount: null,
  containerNo: '',
  etd: null,
  eta: null,
});

const canConfirm = (row) =>
  !!row && ['pending', 'auto_created'].includes(row.status) && auth.hasPermission('order:create');
const confColor = (c) => (Number(c) >= 0.85 ? '#67c23a' : Number(c) >= 0.5 ? '#e6a23c' : '#f56c6c');

async function load(page) {
  if (page) query.page = page;
  loading.value = true;
  try {
    const data = await emailTaskAPI.list({ ...query });
    list.value = data.list || [];
    total.value = data.total || 0;
  } finally {
    loading.value = false;
  }
}

async function runPull() {
  running.value = true;
  try {
    const data = await emailTaskAPI.run();
    ElMessage.success(data?.pending != null ? `拉取完成，待确认 ${data.pending} 条` : '拉取完成');
    listenerEnabled.value = true;
    load(1);
  } catch (e) {
    listenerEnabled.value = false;
  } finally {
    running.value = false;
  }
}

async function openDetail(row) {
  detail.value = null;
  detailVisible.value = true;
  const data = await emailTaskAPI.detail(row.id);
  detail.value = data;
  const ex = data.extract || {};
  const o = ex.order || {};
  Object.assign(form, {
    customerId: data.customerId || null,
    type: o.type || 'export',
    mode: o.mode || 'sea',
    serviceType: o.serviceType || 'fcl',
    originPort: o.originPort || '',
    destPort: o.destPort || '',
    shipperName: o.shipperName || '',
    consigneeName: o.consigneeName || '',
    cargoDesc: o.cargoDesc || '',
    cargoWeight: o.cargoWeight ?? null,
    cargoVolume: o.cargoVolume ?? null,
    packageCount: o.packageCount ?? null,
    containerNo: o.containerNo || '',
    etd: o.etd || null,
    eta: o.eta || null,
  });
  // 预载可选客户（当前匹配客户 + 搜索入口）
  customers.value = data.customer ? [data.customer] : [];
  if (form.customerId) searchCustomers('');
}

async function searchCustomers(kw) {
  customerLoading.value = true;
  try {
    const data = await customerAPI.list({
      keyword: kw || '',
      page: 1,
      pageSize: 30,
      status: 'active',
    });
    const rows = data.list || [];
    // 远程搜索结果合并已选中项，避免选中值在列表中消失
    if (form.customerId && !rows.some((c) => c.id === form.customerId)) {
      rows.unshift(
        detail.value?.customer || { id: form.customerId, code: '', name: `#${form.customerId}` }
      );
    }
    customers.value = rows;
  } finally {
    customerLoading.value = false;
  }
}

async function confirmCreate() {
  if (!form.customerId) {
    ElMessage.warning('请先选择订单归属客户');
    return;
  }
  confirming.value = true;
  try {
    const data = await emailTaskAPI.confirm(detail.value.id, { ...form });
    ElMessage.success(`建单成功：${data.orderNo}`);
    detailVisible.value = false;
    load();
    if (data.orderId) router.push(`/orders/${data.orderId}`);
  } finally {
    confirming.value = false;
  }
}

async function ignoreTask() {
  await emailTaskAPI.ignore(detail.value.id);
  ElMessage.success('已忽略');
  detailVisible.value = false;
  load();
}

const goOrder = (id) => router.push(`/orders/${id}`);

onMounted(() => load(1));
</script>

<style scoped>
.sub-text {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.detail-wrap {
  display: flex;
  gap: 16px;
  height: 100%;
}
.mail-raw {
  flex: 1;
  overflow: auto;
  border-right: 1px solid var(--el-border-color-lighter);
  padding-right: 16px;
}
.raw-meta p {
  margin: 4px 0;
  font-size: 13px;
}
.att-name {
  margin-right: 10px;
  color: var(--el-color-primary);
}
.raw-body {
  white-space: pre-wrap;
  word-break: break-all;
  font-size: 13px;
  line-height: 1.7;
}
.extract-form {
  width: 460px;
  overflow: auto;
}
.form-title {
  font-weight: 600;
  margin-bottom: 12px;
}
.form-actions {
  margin-top: 16px;
}
</style>
