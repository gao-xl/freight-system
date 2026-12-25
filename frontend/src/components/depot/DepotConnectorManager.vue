<template>
  <div>
    <div class="section-head">
      <el-button
        v-permission="'system:company'"
        type="primary"
        @click="openDlg()"
      >
        <el-icon><Plus /></el-icon>新增连接器
      </el-button>
      <span class="head-tip">
        所有 API Key、会话 Cookie、Webhook 密钥均采用 AES-256-GCM 加密存储；出站请求受 SSRF
        防护保护。
      </span>
    </div>

    <el-table
      :data="list"
      v-loading="loading"
      stripe
    >
      <el-table-column
        prop="code"
        label="编码"
        width="140"
      />
      <el-table-column
        prop="name"
        label="名称"
        min-width="190"
      />
      <el-table-column
        label="接入模式"
        width="120"
      >
        <template #default="{ row }">
          <el-tag size="small">{{ PROVIDER_LABELS[row.providerType] || row.providerType }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column
        label="凭据状态"
        width="125"
      >
        <template #default="{ row }">
          <el-tag
            v-if="row.hasApiKey"
            size="small"
            type="success"
            >API Key 已存</el-tag
          >
          <el-tag
            v-else-if="row.hasCookie"
            size="small"
            type="success"
            >Cookie 已存</el-tag
          >
          <el-tag
            v-else-if="row.hasWebhookSecret"
            size="small"
            type="success"
            >密钥已存</el-tag
          >
          <span
            v-else
            class="muted"
            >{{ row.providerType === 'mock' ? '免凭据' : '未配置' }}</span
          >
        </template>
      </el-table-column>
      <el-table-column
        label="最近测试"
        min-width="180"
        show-overflow-tooltip
      >
        <template #default="{ row }">
          <span v-if="row.lastTestStatus">
            <el-tag
              size="small"
              :type="row.lastTestStatus === 'ok' ? 'success' : 'warning'"
            >
              {{ row.lastTestStatus }}
            </el-tag>
            {{ row.lastTestMessage }}
          </span>
          <span
            v-else
            class="muted"
            >未测试</span
          >
        </template>
      </el-table-column>
      <el-table-column
        label="状态"
        width="75"
      >
        <template #default="{ row }">
          <el-tag
            size="small"
            :type="row.enabled ? 'success' : 'info'"
          >
            {{ row.enabled ? '启用' : '停用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="175"
        fixed="right"
      >
        <template #default="{ row }">
          <el-button
            v-if="row.providerType !== 'webhook_push'"
            link
            type="success"
            @click="doTest(row)"
          >
            试拉
          </el-button>
          <el-button
            link
            type="primary"
            @click="openDlg(row)"
          >
            编辑
          </el-button>
          <el-button
            link
            type="danger"
            @click="doRemove(row)"
          >
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dlg"
      :title="form.id ? '编辑场站连接器' : '新增场站连接器'"
      width="640px"
    >
      <el-form
        :model="form"
        label-width="115px"
      >
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item
              label="编码"
              required
              ><el-input
                v-model="form.code"
                :disabled="!!form.id"
                placeholder="如 yungangtong / api_ft"
            /></el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item
              label="接入模式"
              required
            >
              <el-select
                v-model="form.providerType"
                style="width: 100%"
              >
                <el-option
                  v-for="(label, k) in PROVIDER_LABELS"
                  :key="k"
                  :label="label"
                  :value="k"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="16">
            <el-form-item
              label="名称"
              required
              ><el-input v-model="form.name"
            /></el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="启用">
              <el-switch v-model="form.enabled" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="解析预设">
              <el-select
                v-model="form.parserPreset"
                style="width: 100%"
              >
                <el-option
                  v-for="p in presets"
                  :key="p.code"
                  :label="p.label"
                  :value="p.code"
                />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="自动推进节点">
              <el-switch v-model="form.autoAdvanceNodes" />
            </el-form-item>
          </el-col>

          <template v-if="form.providerType !== 'mock' && form.providerType !== 'webhook_push'">
            <el-col :span="24">
              <el-form-item label="接口 URL 模板">
                <el-input
                  v-model="form.endpointTemplate"
                  placeholder="支持 {{blNo}} / {{bookingNo}} / {{containerNo}}"
                />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="认证方式">
                <el-select
                  v-model="form.authType"
                  style="width: 100%"
                >
                  <el-option
                    label="无认证"
                    value="none"
                  />
                  <el-option
                    label="Bearer Token"
                    value="bearer"
                  />
                  <el-option
                    label="自定义 Header Key"
                    value="api_key_header"
                  />
                  <el-option
                    label="会话 Cookie"
                    value="cookie_session"
                  />
                </el-select>
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="允许内网地址">
                <el-switch v-model="form.allowPrivateNetwork" />
              </el-form-item>
            </el-col>
          </template>

          <el-col
            v-if="form.authType === 'bearer' || form.authType === 'api_key_header'"
            :span="24"
          >
            <el-form-item label="API Key">
              <el-input
                v-model="form.apiKey"
                type="password"
                show-password
                :placeholder="form.hasApiKey ? '已加密保存，留空不修改' : '请输入 API Key'"
              />
            </el-form-item>
          </el-col>

          <el-col
            v-if="isSessionType || form.authType === 'cookie_session'"
            :span="24"
          >
            <el-form-item label="会话 Cookie">
              <el-input
                v-model="form.cookie"
                type="textarea"
                :rows="3"
                :placeholder="
                  form.hasCookie ? '已加密保存，留空不修改' : '粘贴人工登录后的 Cookie 请求头'
                "
              />
            </el-form-item>
            <el-alert
              type="info"
              :closable="false"
              show-icon
              class="mb-12"
            >
              合规说明：仅复用您本人在可见浏览器登录后导出的 Cookie。运行
              <code>node scripts/qingdao-login-session.js yungangtong</code> 可打开浏览器辅助导出。
            </el-alert>
          </el-col>

          <template v-if="form.providerType === 'webhook_push'">
            <el-col :span="24">
              <el-form-item label="推送地址">
                <el-input
                  :model-value="`/api/depot-sync/webhook/${form.code || 'depot_webhook'}`"
                  readonly
                />
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item label="Webhook 密钥">
                <el-input
                  v-model="form.webhookSecret"
                  type="password"
                  show-password
                  :placeholder="
                    form.hasWebhookSecret
                      ? '已加密保存，留空不修改'
                      : '用于 X-Depot-Signature HMAC-SHA256 验签'
                  "
                />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="推送自动落库">
                <el-switch v-model="form.autoApplyWebhook" />
              </el-form-item>
            </el-col>
          </template>

          <el-col :span="24">
            <el-form-item label="字段映射(JSON)">
              <el-input
                v-model="fieldMappingText"
                type="textarea"
                :rows="2"
                placeholder='可选，如 {"containerNo":"cntr_no","depotName":"yard_name"}'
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
        <el-button @click="dlg = false">取消</el-button>
        <el-button
          type="primary"
          :loading="saving"
          @click="save"
        >
          保存配置
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { depotConnectorAPI } from '@/api/depotSync';

const PROVIDER_LABELS = {
  mock: '仿真演示',
  http_api: '标准 HTTP API',
  webhook_push: 'Webhook 推送',
  yungangtong_session: '云港通人工会话',
  luhaitong_session: '陆海通人工会话',
};

const list = ref([]);
const presets = ref([]);
const loading = ref(false);
const saving = ref(false);
const dlg = ref(false);
const form = ref({});
const fieldMappingText = ref('{}');

const isSessionType = computed(
  () =>
    form.value.providerType === 'yungangtong_session' ||
    form.value.providerType === 'luhaitong_session'
);

async function load() {
  loading.value = true;
  try {
    const data = await depotConnectorAPI.list();
    list.value = data?.list || [];
    presets.value = data?.presets || [];
  } finally {
    loading.value = false;
  }
}

function openDlg(row) {
  if (row) {
    form.value = { ...row, apiKey: undefined, cookie: undefined, webhookSecret: undefined };
    fieldMappingText.value = JSON.stringify(row.fieldMapping || {});
  } else {
    form.value = {
      code: '',
      name: '',
      providerType: 'http_api',
      endpointTemplate: '',
      authType: 'bearer',
      parserPreset: 'auto',
      allowPrivateNetwork: false,
      autoApplyWebhook: false,
      autoAdvanceNodes: false,
      enabled: true,
      remark: '',
    };
    fieldMappingText.value = '{}';
  }
  dlg.value = true;
}

async function save() {
  let fieldMapping = {};
  if (fieldMappingText.value.trim()) {
    try {
      fieldMapping = JSON.parse(fieldMappingText.value);
    } catch {
      return ElMessage.warning('字段映射 JSON 格式不合法');
    }
  }
  const payload = { ...form.value, fieldMapping };
  if (payload.apiKey === '') delete payload.apiKey;
  if (payload.cookie === '') delete payload.cookie;
  if (payload.webhookSecret === '') delete payload.webhookSecret;

  saving.value = true;
  try {
    if (payload.id) await depotConnectorAPI.update(payload.id, payload);
    else await depotConnectorAPI.create(payload);
    ElMessage.success('连接器配置已保存');
    dlg.value = false;
    load();
  } finally {
    saving.value = false;
  }
}

async function doTest(row) {
  const res = await depotConnectorAPI.test(row.id, { blNo: 'COSU630001TEST' });
  if (res.ok) ElMessage.success(`试拉成功：${res.message}`);
  else ElMessage.warning(`试拉未通过：${res.message}`);
  load();
}

async function doRemove(row) {
  await ElMessageBox.confirm(`确认删除连接器「${row.name}」？`, '提示', { type: 'warning' });
  await depotConnectorAPI.remove(row.id);
  ElMessage.success('已删除');
  load();
}

onMounted(load);
</script>

<style scoped>
.section-head {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.head-tip {
  font-size: 12px;
  color: var(--text-muted);
}
.mb-12 {
  margin-bottom: 12px;
}
.muted {
  color: var(--text-muted);
  font-size: 12px;
}
</style>
