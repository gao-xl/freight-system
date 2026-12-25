<template>
  <div>
    <div class="page-heading">
      <div class="title-wrap">
        <div class="title">
          <el-icon><Setting /></el-icon>增值税数电票配置中心
        </div>
        <el-button
          link
          type="primary"
          @click="$router.push('/finance/invoices')"
          >返回发票中心</el-button
        >
      </div>
      <span class="page-desc"
        >开票通道与风控阈值 · 19 位商品和服务税收分类编码 · 对外 OpenAPI 客户端与 Webhook</span
      >
    </div>

    <div class="page-card">
      <el-tabs v-model="activeTab">
        <!-- Tab 1: 开票通道配置 -->
        <el-tab-pane
          label="开票通道与风控"
          name="providers"
        >
          <div class="provider-grid">
            <el-card
              v-for="p in providers"
              :key="p.providerCode"
              shadow="never"
              :class="['provider-card', { active: p.isActive }]"
            >
              <template #header>
                <div class="pc-head">
                  <span
                    ><b>{{ p.displayName }}</b> ({{ p.providerCode }})</span
                  >
                  <div>
                    <el-tag
                      v-if="p.isActive"
                      type="success"
                      size="small"
                      >当前激活</el-tag
                    >
                    <el-button
                      v-else
                      size="small"
                      type="primary"
                      plain
                      @click="activateProvider(p.providerCode)"
                      >设为当前通道</el-button
                    >
                  </div>
                </div>
              </template>
              <el-form
                :model="p"
                label-width="115px"
                size="small"
              >
                <el-form-item label="环境">
                  <el-radio-group v-model="p.environment">
                    <el-radio value="sandbox">沙箱</el-radio>
                    <el-radio value="prod">生产</el-radio>
                  </el-radio-group>
                </el-form-item>
                <el-form-item label="接口地址">
                  <el-input
                    v-model="p.apiBaseUrl"
                    placeholder="留空使用默认官方地址"
                  />
                </el-form-item>
                <el-form-item label="AppKey">
                  <el-input v-model="p.appKey" />
                </el-form-item>
                <el-form-item label="AppSecret">
                  <el-input
                    v-model="p._newSecret"
                    type="password"
                    show-password
                    :placeholder="p.hasAppSecret ? '已加密保存（留空不修改）' : '输入 AppSecret'"
                  />
                </el-form-item>
                <el-form-item label="默认销方税号">
                  <el-input v-model="p.taxNo" />
                </el-form-item>
                <el-form-item label="开票/复核/收款">
                  <div class="triple-input">
                    <el-input
                      v-model="p.drawer"
                      placeholder="开票人"
                    />
                    <el-input
                      v-model="p.checker"
                      placeholder="复核人"
                    />
                    <el-input
                      v-model="p.payee"
                      placeholder="收款人"
                    />
                  </div>
                </el-form-item>
                <el-form-item label="单张限额(¥)">
                  <el-input-number
                    v-model="p.singleInvoiceLimit"
                    :min="100"
                    :precision="2"
                    style="width: 100%"
                  />
                </el-form-item>
                <el-form-item label="自动开票上限(¥)">
                  <el-input-number
                    v-model="p.autoIssueMaxAmount"
                    :min="0"
                    :precision="2"
                    style="width: 100%"
                  />
                </el-form-item>
                <el-form-item label="策略开关">
                  <el-checkbox v-model="p.autoSendEmail">开具后自动邮件推送</el-checkbox>
                  <el-checkbox v-model="p.allowPrivateWebhook">允许内网回调调试</el-checkbox>
                </el-form-item>
                <el-form-item>
                  <el-button
                    type="primary"
                    @click="saveProvider(p)"
                    >保存配置</el-button
                  >
                  <el-button @click="testProvider(p.providerCode)">测试连通性</el-button>
                </el-form-item>
              </el-form>
            </el-card>
          </div>
        </el-tab-pane>

        <!-- Tab 2: 19位税收分类编码 -->
        <el-tab-pane
          label="税收分类编码映射"
          name="taxCodes"
        >
          <div class="tab-toolbar">
            <el-button
              type="primary"
              @click="openTaxCodeForm()"
              >新增编码映射</el-button
            >
            <el-button @click="resetTaxCodes">补齐货代默认预设</el-button>
          </div>
          <el-table
            :data="taxCodes"
            border
            stripe
            size="small"
          >
            <el-table-column
              prop="code"
              label="19位税收分类编码"
              width="190"
            />
            <el-table-column
              prop="itemName"
              label="票面标准项目名称"
              min-width="220"
            />
            <el-table-column
              prop="feeCategory"
              label="费用类别"
              width="130"
            />
            <el-table-column
              prop="transportScope"
              label="国内外"
              width="110"
            />
            <el-table-column
              label="默认税率"
              width="95"
              align="center"
            >
              <template #default="{ row }">
                <el-tag
                  v-if="row.isExempt"
                  type="success"
                  size="small"
                  >免税</el-tag
                >
                <span v-else>{{ row.defaultTaxRate }}%</span>
              </template>
            </el-table-column>
            <el-table-column
              prop="unit"
              label="单位"
              width="65"
            />
            <el-table-column
              label="操作"
              width="130"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  @click="openTaxCodeForm(row)"
                  >编辑</el-button
                >
                <el-button
                  link
                  type="danger"
                  @click="deleteTaxCode(row)"
                  >删除</el-button
                >
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>

        <!-- Tab 3: OpenAPI 客户端 -->
        <el-tab-pane
          label="对外 OpenAPI 客户端"
          name="apiClients"
        >
          <div class="tab-toolbar">
            <el-button
              type="primary"
              @click="clientDialogVisible = true"
              >新建 API 客户端</el-button
            >
          </div>
          <el-table
            :data="apiClients"
            border
            stripe
            size="small"
          >
            <el-table-column
              prop="name"
              label="客户端名称"
              min-width="150"
            />
            <el-table-column
              prop="apiKey"
              label="API Key"
              width="230"
            />
            <el-table-column
              label="自动开票"
              width="110"
            >
              <template #default="{ row }">
                {{ row.allowAutoIssue ? `允许 (≤¥${row.maxAutoIssueAmount})` : '仅草稿' }}
              </template>
            </el-table-column>
            <el-table-column
              prop="defaultWebhookUrl"
              label="默认 Webhook"
              min-width="200"
            />
            <el-table-column
              label="状态"
              width="80"
            >
              <template #default="{ row }">
                <el-tag
                  :type="row.status === 'active' ? 'success' : 'info'"
                  size="small"
                  >{{ row.status === 'active' ? '启用' : '停用' }}</el-tag
                >
              </template>
            </el-table-column>
            <el-table-column
              label="操作"
              width="190"
            >
              <template #default="{ row }">
                <el-button
                  link
                  type="primary"
                  @click="rotateSecret(row)"
                  >轮换密钥</el-button
                >
                <el-button
                  link
                  type="warning"
                  @click="toggleClient(row)"
                  >{{ row.status === 'active' ? '停用' : '启用' }}</el-button
                >
                <el-button
                  link
                  type="danger"
                  @click="deleteClient(row)"
                  >删除</el-button
                >
              </template>
            </el-table-column>
          </el-table>

          <el-alert
            type="info"
            :closable="false"
            style="margin-top: 14px"
            title="调用说明：POST /api/v1/open/vat-invoices · 支持 X-API-Key + X-Timestamp + X-Signature（HMAC-SHA256）或 X-API-Secret 鉴权；传入 idempotencyKey 防重复开票，autoIssue=true 触发自动开具。"
          />
        </el-tab-pane>
      </el-tabs>
    </div>

    <!-- 新增/编辑税收分类编码弹窗 -->
    <el-dialog
      v-model="tcVisible"
      :title="tcForm.id ? '编辑税收分类编码' : '新增税收分类编码'"
      width="520px"
    >
      <el-form
        :model="tcForm"
        label-width="110px"
      >
        <el-form-item label="19位编码">
          <el-input
            v-model="tcForm.code"
            maxlength="19"
            placeholder="例如 3040407020000000000"
          />
        </el-form-item>
        <el-form-item label="税收分类简称">
          <el-input
            v-model="tcForm.shortName"
            placeholder="如 经纪代理服务"
          />
        </el-form-item>
        <el-form-item label="标准项目名称">
          <el-input
            v-model="tcForm.itemName"
            placeholder="*经纪代理服务*代理报关服务"
          />
        </el-form-item>
        <el-form-item label="费用类别">
          <el-input
            v-model="tcForm.feeCategory"
            placeholder="如 customs_fee / ocean_freight"
          />
        </el-form-item>
        <el-form-item label="国内外标志">
          <el-select
            v-model="tcForm.transportScope"
            clearable
            style="width: 100%"
          >
            <el-option
              label="国内 (domestic)"
              value="domestic"
            />
            <el-option
              label="国际 (international)"
              value="international"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="默认税率(%)">
          <el-input-number
            v-model="tcForm.defaultTaxRate"
            :min="0"
            :max="100"
          />
          <el-checkbox
            v-model="tcForm.isExempt"
            style="margin-left: 14px"
            >免税项目</el-checkbox
          >
        </el-form-item>
        <el-form-item label="默认单位">
          <el-input
            v-model="tcForm.unit"
            style="width: 120px"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="tcVisible = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveTaxCode"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 新建 OpenAPI 客户端 -->
    <el-dialog
      v-model="clientDialogVisible"
      title="新建 OpenAPI 客户端"
      width="500px"
    >
      <el-form
        :model="clientForm"
        label-width="115px"
      >
        <el-form-item label="客户端名称">
          <el-input
            v-model="clientForm.name"
            placeholder="如 ERP 自动开票集成"
          />
        </el-form-item>
        <el-form-item label="允许自动开票">
          <el-switch v-model="clientForm.allowAutoIssue" />
        </el-form-item>
        <el-form-item label="自动开票上限(¥)">
          <el-input-number
            v-model="clientForm.maxAutoIssueAmount"
            :min="0"
            :precision="2"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="默认 Webhook">
          <el-input
            v-model="clientForm.defaultWebhookUrl"
            placeholder="https://example.com/webhooks/vat"
          />
        </el-form-item>
        <el-form-item label="IP 白名单">
          <el-input
            v-model="clientForm.allowedIps"
            placeholder="逗号分隔，留空不限制"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="clientDialogVisible = false">取消</el-button>
        <el-button
          type="primary"
          @click="createClient"
          >创建并生成密钥</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { vatAPI } from '@/api';

const activeTab = ref('providers');
const providers = ref([]);
const taxCodes = ref([]);
const apiClients = ref([]);

const tcVisible = ref(false);
const tcForm = reactive({
  id: null,
  code: '',
  shortName: '',
  itemName: '',
  feeCategory: '',
  transportScope: null,
  defaultTaxRate: 6,
  isExempt: false,
  unit: '票',
});

const clientDialogVisible = ref(false);
const clientForm = reactive({
  name: '',
  allowAutoIssue: true,
  maxAutoIssueAmount: 50000,
  defaultWebhookUrl: '',
  allowedIps: '',
});

async function loadAll() {
  const [p, t, c] = await Promise.all([
    vatAPI.listProviders().catch(() => []),
    vatAPI.listTaxCodes().catch(() => []),
    vatAPI.listApiClients().catch(() => []),
  ]);
  providers.value = (p || []).map((x) => ({ ...x, _newSecret: '' }));
  taxCodes.value = t || [];
  apiClients.value = c || [];
}

async function saveProvider(p) {
  await vatAPI.updateProvider(p.providerCode, {
    ...p,
    appSecret: p._newSecret || undefined,
  });
  ElMessage.success('通道配置已保存');
  loadAll();
}

async function activateProvider(code) {
  await vatAPI.activateProvider(code);
  ElMessage.success('已切换激活通道');
  loadAll();
}

async function testProvider(code) {
  const res = await vatAPI.testProvider(code);
  if (res.ok) ElMessage.success(res.message);
  else ElMessage.error(res.message);
}

function openTaxCodeForm(row = null) {
  Object.assign(
    tcForm,
    row
      ? { ...row }
      : {
          id: null,
          code: '',
          shortName: '',
          itemName: '',
          feeCategory: '',
          transportScope: null,
          defaultTaxRate: 6,
          isExempt: false,
          unit: '票',
        }
  );
  tcVisible.value = true;
}

async function saveTaxCode() {
  if (tcForm.id) await vatAPI.updateTaxCode(tcForm.id, tcForm);
  else await vatAPI.createTaxCode(tcForm);
  ElMessage.success('保存成功');
  tcVisible.value = false;
  loadAll();
}

async function deleteTaxCode(row) {
  await ElMessageBox.confirm(`确认删除编码映射「${row.itemName}」？`, '删除确认', {
    type: 'warning',
  });
  await vatAPI.deleteTaxCode(row.id);
  ElMessage.success('已删除');
  loadAll();
}

async function resetTaxCodes() {
  const res = await vatAPI.resetTaxCodes();
  ElMessage.success(`已补齐 ${res.added || 0} 条默认编码`);
  loadAll();
}

async function createClient() {
  const res = await vatAPI.createApiClient(clientForm);
  clientDialogVisible.value = false;
  await ElMessageBox.alert(
    `API Key: ${res.apiKey}\nAPI Secret: ${res.apiSecret}\nWebhook Secret: ${res.webhookSecret}`,
    '请立即保存密钥（仅展示一次）',
    { confirmButtonText: '我已复制保存' }
  );
  loadAll();
}

async function rotateSecret(row) {
  const res = await vatAPI.rotateApiClientSecret(row.id);
  await ElMessageBox.alert(
    `API Key: ${res.apiKey}\n新 API Secret: ${res.apiSecret}`,
    '新密钥已生成（仅展示一次）'
  );
}

async function toggleClient(row) {
  await vatAPI.updateApiClient(row.id, { status: row.status === 'active' ? 'disabled' : 'active' });
  loadAll();
}

async function deleteClient(row) {
  await ElMessageBox.confirm(`确认删除客户端「${row.name}」？`, '删除确认', { type: 'warning' });
  await vatAPI.deleteApiClient(row.id);
  loadAll();
}

onMounted(loadAll);
</script>

<style scoped>
.page-heading {
  margin-bottom: 16px;
}
.title-wrap {
  display: flex;
  align-items: center;
  gap: 14px;
}
.title-wrap .title {
  font-size: 20px;
  font-weight: 700;
  display: flex;
  align-items: center;
  gap: 8px;
}
.page-desc {
  font-size: 13px;
  color: var(--text-muted);
}
.provider-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(380px, 1fr));
  gap: 14px;
}
.provider-card.active {
  border-color: var(--el-color-success);
}
.pc-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.triple-input {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  width: 100%;
}
.tab-toolbar {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
}
</style>
