<template>
  <div class="ai-settings-panel">
    <el-tabs v-model="subTab">
      <!-- 1. 多端点模型池 -->
      <el-tab-pane
        label="OpenAI 多端点模型池"
        name="providers"
      >
        <div class="toolbar-row">
          <span class="hint"
            >统一使用标准 OpenAI /v1/chat/completions 协议，支持配置公网 API 与局域网免费模型（如
            Ollama/vLLM/NewAPI）</span
          >
          <el-button
            type="primary"
            @click="openProviderDialog()"
            >新增模型端点</el-button
          >
        </div>
        <el-table
          :data="providers"
          v-loading="loading"
          stripe
          size="small"
        >
          <el-table-column
            prop="name"
            label="端点名称"
            min-width="140"
          />
          <el-table-column
            prop="baseUrl"
            label="Base URL"
            min-width="220"
            show-overflow-tooltip
          />
          <el-table-column
            prop="defaultModel"
            label="默认模型"
            min-width="140"
          />
          <el-table-column
            label="能力与槽位"
            min-width="190"
          >
            <template #default="{ row }">
              <el-tag
                v-if="row.supportsVision"
                size="small"
                type="success"
                style="margin-right: 4px"
                >视觉 Vision</el-tag
              >
              <el-tag
                v-if="row.isDefaultText"
                size="small"
                type="primary"
                style="margin-right: 4px"
                >默认文本</el-tag
              >
              <el-tag
                v-if="row.isDefaultVision"
                size="small"
                type="warning"
                style="margin-right: 4px"
                >默认视觉</el-tag
              >
              <el-tag
                v-if="row.allowPrivateNetwork"
                size="small"
                type="info"
                >内网允许</el-tag
              >
            </template>
          </el-table-column>
          <el-table-column
            label="API Key"
            width="110"
          >
            <template #default="{ row }">
              <span v-if="row.apiKeySet">****{{ row.apiKeyTail }}</span>
              <span
                v-else
                class="muted"
                >未填(免密)</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="启用"
            width="75"
          >
            <template #default="{ row }">
              <el-switch
                :model-value="row.enabled"
                @change="(v) => toggleProvider(row, v)"
              />
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="190"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="success"
                @click="testExistingProvider(row)"
                >测连通</el-button
              >
              <el-button
                link
                type="primary"
                @click="openProviderDialog(row)"
                >编辑</el-button
              >
              <el-button
                link
                type="danger"
                @click="removeProvider(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 2. 9 大模块独立开关与双模型复核 -->
      <el-tab-pane
        label="模块独立开关与双模型验证"
        name="modules"
      >
        <div class="toolbar-row">
          <span class="hint"
            >关闭任意模块开关后，前端对应页面的 AI
            入口自动隐藏、后端接口拒绝调用；高敏模块建议开启“双模型并行盲审”</span
          >
        </div>
        <el-table
          :data="modules"
          v-loading="loading"
          stripe
          size="small"
        >
          <el-table-column
            label="业务模块"
            min-width="210"
          >
            <template #default="{ row }">
              <div>
                <strong>{{ row.name }}</strong>
              </div>
              <div class="muted small-desc">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column
            label="独立开关"
            width="85"
          >
            <template #default="{ row }">
              <el-switch
                v-model="row.enabled"
                @change="saveModuleQuick(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            label="主模型绑定"
            min-width="190"
          >
            <template #default="{ row }">
              <el-select
                v-model="row.primaryProviderId"
                clearable
                placeholder="走全局默认槽位"
                size="small"
                style="width: 100%; margin-bottom: 4px"
                @change="saveModuleQuick(row)"
              >
                <el-option
                  v-for="p in providers"
                  :key="p.id"
                  :label="`${p.name} (${p.defaultModel})`"
                  :value="p.id"
                />
              </el-select>
              <el-input
                v-model="row.primaryModel"
                placeholder="覆盖模型名(可选)"
                size="small"
                @blur="saveModuleQuick(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            label="双模型复核"
            min-width="200"
          >
            <template #default="{ row }">
              <template v-if="row.supportsDualVerify">
                <el-switch
                  v-model="row.dualVerifyEnabled"
                  active-text="盲审比对"
                  size="small"
                  @change="saveModuleQuick(row)"
                />
                <el-select
                  v-if="row.dualVerifyEnabled"
                  v-model="row.secondaryProviderId"
                  clearable
                  placeholder="复核模型端点"
                  size="small"
                  style="width: 100%; margin-top: 4px"
                  @change="saveModuleQuick(row)"
                >
                  <el-option
                    v-for="p in providers"
                    :key="p.id"
                    :label="`${p.name} (${p.defaultModel})`"
                    :value="p.id"
                  />
                </el-select>
              </template>
              <span
                v-else
                class="muted"
                >-</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="高级配置"
            width="130"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                @click="openModuleAdvanced(row)"
                >补充规则/限额</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 3. 预算熔断与省 Token 效能看板 -->
      <el-tab-pane
        label="预算熔断与省 Token 看板"
        name="analytics"
      >
        <div
          class="kpi-grid"
          v-if="analytics"
        >
          <div class="kpi-card">
            <div class="kpi-label">本地 0 Token 拦截率</div>
            <div class="kpi-val">{{ analytics.efficiency.localZeroTokenRate }}%</div>
            <div class="kpi-sub">
              命中 {{ analytics.efficiency.localZeroTokenCount }} /
              {{ analytics.efficiency.totalTasks }} 单
            </div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">预估节省人工工时</div>
            <div class="kpi-val">{{ analytics.efficiency.estimatedHoursSaved }} h</div>
            <div class="kpi-sub">已确认入库 {{ analytics.efficiency.confirmedCount }} 票</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">今日 Token 消耗</div>
            <div class="kpi-val">{{ analytics.budget.dailyTokens.toLocaleString() }}</div>
            <div class="kpi-sub">上限 {{ analytics.budget.dailyTokenLimit.toLocaleString() }}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">双模型复核分歧率</div>
            <div class="kpi-val">{{ analytics.efficiency.dualConflictRate }}%</div>
            <div class="kpi-sub">累计盲审 {{ analytics.efficiency.dualVerifyCount }} 次</div>
          </div>
        </div>

        <el-form
          :model="globalPolicy"
          label-width="160px"
          style="max-width: 620px; margin-top: 16px"
        >
          <el-form-item label="每日 Token 熔断上限">
            <el-input-number
              v-model="globalPolicy.dailyTokenLimit"
              :min="0"
              :step="50000"
              style="width: 220px"
            />
          </el-form-item>
          <el-form-item label="每月 Token 熔断上限">
            <el-input-number
              v-model="globalPolicy.monthlyTokenLimit"
              :min="0"
              :step="500000"
              style="width: 220px"
            />
          </el-form-item>
          <el-form-item label="每日外发调用上限">
            <el-input-number
              v-model="globalPolicy.dailyRequestLimit"
              :min="0"
              :step="50"
              style="width: 220px"
            />
          </el-form-item>
          <el-form-item label="单 PDF 最大解析页数">
            <el-input-number
              v-model="globalPolicy.maxPdfPages"
              :min="1"
              :max="50"
              style="width: 220px"
            />
          </el-form-item>
          <el-form-item label="缓存保留天数">
            <el-input-number
              v-model="globalPolicy.cacheTtlDays"
              :min="1"
              :max="90"
              style="width: 220px"
            />
          </el-form-item>
          <el-form-item>
            <el-button
              type="primary"
              @click="saveGlobalPolicy"
              >保存风控与预算策略</el-button
            >
          </el-form-item>
        </el-form>
      </el-tab-pane>

      <!-- 4. 别名字典 -->
      <el-tab-pane
        label="客商/费用别名字典"
        name="aliases"
      >
        <div class="toolbar-row">
          <span class="hint"
            >员工确认草稿时勾选“记住简称”会自动沉淀到此表，下次同客户单据与固定车队 Excel 账单直接 0
            Token 精准命中</span
          >
          <el-button @click="loadAliases">刷新</el-button>
        </div>
        <el-table
          :data="aliases"
          stripe
          size="small"
        >
          <el-table-column
            prop="scope"
            label="作用域"
            width="120"
          />
          <el-table-column
            prop="aliasRaw"
            label="单据原文简称"
            min-width="180"
          />
          <el-table-column
            prop="targetLabel"
            label="映射系统目标"
            min-width="180"
          />
          <el-table-column
            prop="targetCode"
            label="目标编码"
            width="130"
          />
          <el-table-column
            prop="hitCount"
            label="命中次数"
            width="90"
          />
          <el-table-column
            label="操作"
            width="90"
          >
            <template #default="{ row }">
              <el-button
                link
                type="danger"
                @click="removeAlias(row)"
                >删除</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <!-- 新增/编辑模型端点弹窗 -->
    <el-dialog
      v-model="providerDlg.visible"
      :title="providerDlg.form.id ? '编辑 OpenAI 端点' : '新增 OpenAI 端点'"
      width="540px"
    >
      <el-form
        :model="providerDlg.form"
        label-width="120px"
      >
        <el-form-item
          label="端点名称"
          required
        >
          <el-input
            v-model="providerDlg.form.name"
            placeholder="如：DeepSeek 纯文本 / Qwen-VL 视觉 / 内网 Ollama"
          />
        </el-form-item>
        <el-form-item
          label="Base URL"
          required
        >
          <el-input
            v-model="providerDlg.form.baseUrl"
            placeholder="https://api.openai.com/v1"
          />
        </el-form-item>
        <el-form-item label="API Key">
          <el-input
            v-model="providerDlg.form.apiKey"
            type="password"
            show-password
            placeholder="编辑时留空保持原密钥不变"
          />
        </el-form-item>
        <el-form-item
          label="默认模型名"
          required
        >
          <el-input
            v-model="providerDlg.form.defaultModel"
            placeholder="如：deepseek-chat / gpt-4o-mini / qwen-vl-max"
          />
        </el-form-item>
        <el-form-item label="能力选项">
          <el-checkbox v-model="providerDlg.form.supportsVision">支持视觉识图 (Vision)</el-checkbox>
          <el-checkbox v-model="providerDlg.form.isDefaultText">设为默认文本槽位</el-checkbox>
          <el-checkbox v-model="providerDlg.form.isDefaultVision">设为默认视觉槽位</el-checkbox>
          <el-checkbox v-model="providerDlg.form.allowPrivateNetwork"
            >允许局域网自建地址</el-checkbox
          >
        </el-form-item>
        <el-form-item label="超时(毫秒)">
          <el-input-number
            v-model="providerDlg.form.timeoutMs"
            :min="5000"
            :max="180000"
            :step="5000"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button
          @click="testDraftProvider"
          :loading="testing"
          >测试连通性</el-button
        >
        <el-button @click="providerDlg.visible = false">取消</el-button>
        <el-button
          type="primary"
          @click="submitProvider"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 模块高级设置弹窗（补充 Prompt / Webhook 密钥轮换） -->
    <el-dialog
      v-model="modDlg.visible"
      :title="`模块配置：${modDlg.form.name}`"
      width="560px"
    >
      <el-form
        :model="modDlg.form"
        label-width="130px"
      >
        <el-form-item label="日调用上限">
          <el-input-number
            v-model="modDlg.form.dailyLimit"
            :min="0"
            :step="50"
          />
        </el-form-item>
        <el-form-item label="公司补充业务规则">
          <el-input
            v-model="modDlg.form.customPrompt"
            type="textarea"
            :rows="4"
            placeholder="如：未注明起运港默认青岛港 CNQIN；海运费默认 USD"
          />
        </el-form-item>
        <el-form-item
          v-if="modDlg.form.code === 'inbound_webhook'"
          label="Webhook 密钥"
        >
          <div style="width: 100%">
            <el-button
              type="warning"
              plain
              size="small"
              @click="rotateWebhookSecret"
              >生成 / 轮换入站密钥</el-button
            >
            <div
              v-if="newWebhookSecret"
              class="secret-box"
            >
              新密钥（仅显示一次）：<code>{{ newWebhookSecret }}</code>
            </div>
            <div class="muted small-desc">
              推送地址：<code>POST /api/ai/webhooks/inbound</code>（Header:
              <code>x-ai-webhook-secret</code>）
            </div>
          </div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="modDlg.visible = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveModuleAdvanced"
          >保存</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { aiAPI } from '@/api/ai';
import { useAiConfigStore } from '@/stores/aiConfig';

const aiStore = useAiConfigStore();
const subTab = ref('providers');
const loading = ref(false);
const testing = ref(false);
const providers = ref([]);
const modules = ref([]);
const aliases = ref([]);
const analytics = ref(null);
const globalPolicy = reactive({
  dailyTokenLimit: 500000,
  monthlyTokenLimit: 10000000,
  dailyRequestLimit: 500,
  maxPdfPages: 10,
  cacheTtlDays: 7,
});

const providerDlg = reactive({
  visible: false,
  form: {},
});
const modDlg = reactive({
  visible: false,
  form: {},
});
const newWebhookSecret = ref('');

async function loadAll() {
  loading.value = true;
  try {
    const [pList, mRes, aRes] = await Promise.all([
      aiAPI.listProviders(),
      aiAPI.listModules(),
      aiAPI.analytics().catch(() => null),
    ]);
    providers.value = Array.isArray(pList) ? pList : [];
    modules.value = mRes?.modules || [];
    Object.assign(globalPolicy, mRes?.globalPolicy || {});
    analytics.value = aRes;
  } finally {
    loading.value = false;
  }
}

async function loadAliases() {
  aliases.value = (await aiAPI.listAliases()) || [];
}

function openProviderDialog(row) {
  providerDlg.form = row
    ? { ...row, apiKey: '' }
    : {
        name: '',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        defaultModel: 'gpt-4o-mini',
        supportsVision: true,
        allowPrivateNetwork: false,
        isDefaultText: false,
        isDefaultVision: false,
        timeoutMs: 45000,
        enabled: true,
      };
  providerDlg.visible = true;
}

async function submitProvider() {
  const f = providerDlg.form;
  if (f.id) await aiAPI.updateProvider(f.id, f);
  else await aiAPI.createProvider(f);
  ElMessage.success('模型端点已保存');
  providerDlg.visible = false;
  await loadAll();
}

async function toggleProvider(row, enabled) {
  await aiAPI.updateProvider(row.id, { enabled });
  row.enabled = enabled;
}

async function removeProvider(row) {
  await ElMessageBox.confirm(`确认删除端点「${row.name}」？`, '提示', { type: 'warning' });
  await aiAPI.deleteProvider(row.id);
  ElMessage.success('已删除');
  await loadAll();
}

async function testExistingProvider(row) {
  try {
    const r = await aiAPI.testProvider({ providerId: row.id });
    ElMessage.success(`连接成功 (${r.model}, ${r.latencyMs}ms)`);
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '连接失败');
  }
}

async function testDraftProvider() {
  testing.value = true;
  try {
    const f = providerDlg.form;
    const r = await aiAPI.testProvider({
      providerId: f.id,
      baseUrl: f.baseUrl,
      apiKey: f.apiKey,
      defaultModel: f.defaultModel,
      allowPrivateNetwork: f.allowPrivateNetwork,
      timeoutMs: f.timeoutMs,
    });
    ElMessage.success(`测试成功 (${r.model}, ${r.latencyMs}ms)`);
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '测试失败');
  } finally {
    testing.value = false;
  }
}

async function saveModuleQuick(row) {
  await aiAPI.updateModule(row.code, {
    enabled: row.enabled,
    primaryProviderId: row.primaryProviderId,
    primaryModel: row.primaryModel,
    dualVerifyEnabled: row.dualVerifyEnabled,
    secondaryProviderId: row.secondaryProviderId,
    secondaryModel: row.secondaryModel,
  });
  ElMessage.success(`模块「${row.name}」配置已更新`);
  await aiStore.refresh();
}

function openModuleAdvanced(row) {
  modDlg.form = { ...row };
  newWebhookSecret.value = '';
  modDlg.visible = true;
}

async function saveModuleAdvanced() {
  await aiAPI.updateModule(modDlg.form.code, {
    dailyLimit: modDlg.form.dailyLimit,
    customPrompt: modDlg.form.customPrompt,
  });
  ElMessage.success('已保存模块高级规则');
  modDlg.visible = false;
  await loadAll();
}

async function rotateWebhookSecret() {
  const res = await aiAPI.updateModule('inbound_webhook', { rotateWebhookSecret: true });
  newWebhookSecret.value = res?.generatedWebhookSecret || '';
  ElMessage.success('已生成新 Webhook 密钥，请立即妥善复制');
}

async function saveGlobalPolicy() {
  await aiAPI.updateModule('__global__', { configJson: { ...globalPolicy } });
  ElMessage.success('全局预算与风控策略已更新');
  await loadAll();
}

async function removeAlias(row) {
  await aiAPI.deleteAlias(row.id);
  ElMessage.success('已删除别名');
  await loadAliases();
}

onMounted(() => {
  loadAll();
  loadAliases();
});
</script>

<style scoped>
.toolbar-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
  gap: 12px;
}
.hint {
  font-size: 13px;
  color: var(--el-text-color-secondary);
}
.muted {
  color: var(--el-text-color-secondary);
}
.small-desc {
  font-size: 12px;
  margin-top: 2px;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
}
.kpi-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 8px;
  padding: 14px;
  background: var(--el-bg-color-page);
}
.kpi-label {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.kpi-val {
  font-size: 24px;
  font-weight: 700;
  margin: 6px 0 4px;
}
.kpi-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.secret-box {
  margin-top: 8px;
  padding: 8px;
  border-radius: 6px;
  background: var(--el-color-warning-light-9);
  font-size: 12px;
  word-break: break-all;
}
</style>
