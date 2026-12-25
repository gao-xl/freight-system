<template>
  <div class="automation-center">
    <el-tabs
      v-model="subTab"
      @tab-change="onSubTabChange"
    >
      <!-- 1. 自动化规则总览 -->
      <el-tab-pane
        label="自动化规则总览"
        name="rules"
      >
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">规则总数</div>
            <div class="kpi-val">{{ stats.totalRules }}</div>
            <div class="kpi-sub">定时巡检 + 事件连锁</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">已启用规则</div>
            <div class="kpi-val accent">{{ stats.enabledCount }}</div>
            <div class="kpi-sub">默认 0 Token 本地运行</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">近 24h 执行次数</div>
            <div class="kpi-val">{{ stats.runs24h }}</div>
            <div class="kpi-sub">含定时 / 事件 / 试跑</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">近 24h 异常</div>
            <div
              class="kpi-val"
              :class="{ danger: stats.failed24h > 0 }"
            >
              {{ stats.failed24h }}
            </div>
            <div class="kpi-sub">可在执行历史排查</div>
          </div>
        </div>

        <div class="section-bar">
          <span class="hint"
            >每条规则独立开关、幂等防重发；开启前可先点击「试跑预览」查看命中结果，不真正推送或写库</span
          >
          <el-button
            size="small"
            @click="loadRules"
            >刷新</el-button
          >
        </div>

        <el-table
          :data="rules"
          v-loading="loading"
          stripe
          size="small"
        >
          <el-table-column
            label="规则名称"
            min-width="230"
          >
            <template #default="{ row }">
              <div class="rule-title">
                <strong>{{ row.name }}</strong>
                <el-tag
                  size="small"
                  :type="row.category === 'scheduled' ? 'primary' : 'success'"
                  effect="plain"
                >
                  {{ row.category === 'scheduled' ? '定时巡检' : '事件连锁' }}
                </el-tag>
              </div>
              <div class="muted small-desc">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column
            label="触发方式"
            min-width="150"
          >
            <template #default="{ row }">
              <code
                v-if="row.category === 'scheduled'"
                class="trigger-code"
                >{{ row.cronExpr }}</code
              >
              <code
                v-else
                class="trigger-code"
                >{{ row.eventName }}</code
              >
            </template>
          </el-table-column>
          <el-table-column
            label="最近状态"
            min-width="170"
          >
            <template #default="{ row }">
              <template v-if="row.lastRunAt">
                <el-tag
                  size="small"
                  :type="statusTag(row.lastStatus)"
                  >{{ statusText(row.lastStatus) }}</el-tag
                >
                <div class="muted small-desc">{{ row.lastSummary || '-' }}</div>
              </template>
              <span
                v-else
                class="muted"
                >尚未执行</span
              >
            </template>
          </el-table-column>
          <el-table-column
            label="开关"
            width="75"
          >
            <template #default="{ row }">
              <el-switch
                v-model="row.enabled"
                @change="toggleRule(row)"
              />
            </template>
          </el-table-column>
          <el-table-column
            label="操作"
            width="210"
            fixed="right"
          >
            <template #default="{ row }">
              <el-button
                v-if="row.category === 'scheduled'"
                link
                type="primary"
                :loading="runningCode === row.ruleCode"
                @click="runRule(row, true)"
                >试跑预览</el-button
              >
              <el-button
                v-if="row.category === 'scheduled'"
                link
                type="success"
                :loading="runningCode === row.ruleCode"
                @click="runRule(row, false)"
                >立即执行</el-button
              >
              <el-button
                link
                type="warning"
                @click="openConfig(row)"
                >配置</el-button
              >
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <!-- 2. 推送渠道配置 -->
      <el-tab-pane
        label="推送渠道配置"
        name="channels"
      >
        <el-form
          :model="channelForm"
          label-width="160px"
          style="max-width: 680px; margin-top: 8px"
        >
          <el-form-item label="复用协同平台 IM">
            <el-switch
              v-model="channelForm.useImManager"
              active-text="同步推送已启用的企微/钉钉/飞书/服务号"
            />
          </el-form-item>

          <el-divider content-position="left">自定义群机器人 Webhook</el-divider>
          <el-form-item label="启用自定义 Webhook">
            <el-switch v-model="channelForm.webhookEnabled" />
          </el-form-item>
          <el-form-item
            v-if="channelForm.webhookEnabled"
            label="消息格式"
          >
            <el-select
              v-model="channelForm.webhookType"
              style="width: 220px"
            >
              <el-option
                label="企业微信机器人"
                value="wecom"
              />
              <el-option
                label="钉钉机器人"
                value="dingtalk"
              />
              <el-option
                label="飞书机器人"
                value="feishu"
              />
              <el-option
                label="通用 JSON"
                value="generic"
              />
            </el-select>
          </el-form-item>
          <el-form-item
            v-if="channelForm.webhookEnabled"
            label="Webhook URL"
          >
            <el-input
              v-model="channelForm.webhookUrl"
              type="password"
              show-password
              :placeholder="
                channelForm.webhookUrlSet
                  ? '已保存，留空保持不变'
                  : 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?...'
              "
            />
          </el-form-item>
          <el-form-item
            v-if="channelForm.webhookEnabled"
            label="允许内网地址"
          >
            <el-checkbox v-model="channelForm.allowPrivateNetwork"
              >允许推送局域网网关（仍封禁云元数据地址）</el-checkbox
            >
          </el-form-item>

          <el-divider content-position="left">SMTP 邮件通知</el-divider>
          <el-form-item label="启用邮件推送">
            <el-switch v-model="channelForm.emailEnabled" />
          </el-form-item>
          <template v-if="channelForm.emailEnabled">
            <el-form-item label="SMTP 服务器">
              <el-input
                v-model="channelForm.smtpHost"
                placeholder="smtp.exmail.qq.com"
              />
            </el-form-item>
            <el-form-item label="端口 / TLS">
              <el-input-number
                v-model="channelForm.smtpPort"
                :min="1"
                :max="65535"
                style="width: 140px; margin-right: 12px"
              />
              <el-checkbox v-model="channelForm.smtpSecure">启用 SSL/TLS</el-checkbox>
            </el-form-item>
            <el-form-item label="发件账号">
              <el-input
                v-model="channelForm.smtpUser"
                placeholder="bot@company.com"
              />
            </el-form-item>
            <el-form-item label="SMTP 授权码/密码">
              <el-input
                v-model="channelForm.smtpPass"
                type="password"
                show-password
                :placeholder="channelForm.smtpPassSet ? '已保存，留空保持不变' : '输入邮箱授权码'"
              />
            </el-form-item>
            <el-form-item label="默认收件人">
              <el-input
                v-model="channelForm.mailTo"
                placeholder="多个邮箱用逗号分隔"
              />
            </el-form-item>
          </template>

          <el-form-item>
            <el-button
              type="primary"
              :loading="savingChannels"
              @click="saveChannelCfg"
              >保存渠道配置</el-button
            >
            <el-button
              :loading="testingChannels"
              @click="testChannelCfg"
              >发送测试消息</el-button
            >
          </el-form-item>
        </el-form>
      </el-tab-pane>

      <!-- 3. 执行历史台账 -->
      <el-tab-pane
        label="执行历史台账"
        name="logs"
      >
        <div class="section-bar">
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <el-select
              v-model="logQuery.ruleCode"
              clearable
              placeholder="按规则筛选"
              size="small"
              style="width: 200px"
              @change="loadLogs(1)"
            >
              <el-option
                v-for="r in rules"
                :key="r.ruleCode"
                :label="r.name"
                :value="r.ruleCode"
              />
            </el-select>
            <el-select
              v-model="logQuery.status"
              clearable
              placeholder="执行状态"
              size="small"
              style="width: 130px"
              @change="loadLogs(1)"
            >
              <el-option
                label="成功"
                value="success"
              />
              <el-option
                label="跳过"
                value="skipped"
              />
              <el-option
                label="失败"
                value="failed"
              />
            </el-select>
          </div>
          <el-button
            size="small"
            @click="loadLogs(logQuery.page)"
            >刷新</el-button
          >
        </div>
        <el-table
          :data="logs"
          v-loading="loadingLogs"
          stripe
          size="small"
        >
          <el-table-column
            prop="createdAt"
            label="时间"
            width="165"
          >
            <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
          </el-table-column>
          <el-table-column
            prop="ruleCode"
            label="规则编码"
            width="190"
          />
          <el-table-column
            prop="triggerType"
            label="触发"
            width="80"
          />
          <el-table-column
            label="状态"
            width="80"
          >
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="statusTag(row.status)"
                >{{ statusText(row.status) }}</el-tag
              >
            </template>
          </el-table-column>
          <el-table-column
            prop="affectedCount"
            label="命中"
            width="70"
          />
          <el-table-column
            prop="durationMs"
            label="耗时(ms)"
            width="90"
          />
          <el-table-column
            prop="summary"
            label="摘要"
            min-width="220"
            show-overflow-tooltip
          />
          <el-table-column
            label="详情"
            width="70"
          >
            <template #default="{ row }">
              <el-button
                v-if="row.detailsJson"
                link
                type="primary"
                @click="openLogDetail(row)"
                >查看</el-button
              >
            </template>
          </el-table-column>
        </el-table>
        <div class="pager-row">
          <el-pagination
            v-model:current-page="logQuery.page"
            :page-size="logQuery.pageSize"
            :total="logTotal"
            layout="total, prev, pager, next"
            @current-change="loadLogs"
          />
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 规则参数配置弹窗 -->
    <el-dialog
      v-model="cfgDlg.visible"
      :title="`配置规则：${cfgDlg.form.name}`"
      width="520px"
    >
      <el-form
        :model="cfgDlg.form"
        label-width="140px"
        size="small"
      >
        <el-form-item
          v-if="cfgDlg.form.category === 'scheduled'"
          label="Cron 表达式"
        >
          <el-input
            v-model="cfgDlg.form.cronExpr"
            placeholder="如 0 * * * *"
          />
        </el-form-item>
        <el-form-item
          v-if="cfgDlg.form.ruleCode === 'cutoff_alert_push'"
          label="预警窗口(小时)"
        >
          <el-input-number
            v-model="cfgDlg.form.configJson.windowHours"
            :min="6"
            :max="168"
          />
        </el-form-item>
        <el-form-item
          v-if="cfgDlg.form.ruleCode === 'exchange_rate_guard'"
          label="月底提前提醒天数"
        >
          <el-input-number
            v-model="cfgDlg.form.configJson.leadDays"
            :min="1"
            :max="15"
          />
        </el-form-item>
        <el-form-item
          v-if="cfgDlg.form.ruleCode === 'mgmt_daily_digest'"
          label="AI 风险简评"
        >
          <el-checkbox v-model="cfgDlg.form.configJson.useAiSummary"
            >开启可选 AI 简评（失败自动降级 0 Token）</el-checkbox
          >
        </el-form-item>
        <el-form-item
          v-if="cfgDlg.form.ruleCode === 'event_booking_customs_advance'"
          label="自动建提单草稿"
        >
          <el-checkbox v-model="cfgDlg.form.configJson.autoInitBlDraft"
            >订舱确认时若无提单则自动初始化草稿</el-checkbox
          >
        </el-form-item>
        <el-form-item
          v-if="cfgDlg.form.ruleCode === 'event_receipt_settled_release'"
          label="自动申请放单"
        >
          <el-checkbox v-model="cfgDlg.form.configJson.autoApplyRelease"
            >款齐后自动发起标准放单申请（不跳过审批）</el-checkbox
          >
        </el-form-item>
        <el-form-item
          v-if="['cutoff_alert_push', 'overdue_ar_push'].includes(cfgDlg.form.ruleCode)"
          label="附带双语催单模板"
        >
          <el-checkbox v-model="cfgDlg.form.configJson.includeBilingualDraft"
            >附带 0 Token 中文/英文催单参考</el-checkbox
          >
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="cfgDlg.visible = false">取消</el-button>
        <el-button
          type="primary"
          @click="saveRuleConfig"
          >保存</el-button
        >
      </template>
    </el-dialog>

    <!-- 试跑预览 / 日志详情抽屉 -->
    <el-drawer
      v-model="detailDlg.visible"
      :title="detailDlg.title"
      size="520px"
    >
      <pre class="detail-pre">{{ detailDlg.content }}</pre>
    </el-drawer>
  </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue';
import { ElMessage } from 'element-plus';
import { automationAPI } from '@/api/automation';

const subTab = ref('rules');
const loading = ref(false);
const loadingLogs = ref(false);
const savingChannels = ref(false);
const testingChannels = ref(false);
const runningCode = ref('');

const rules = ref([]);
const stats = reactive({ totalRules: 0, enabledCount: 0, runs24h: 0, failed24h: 0 });
const logs = ref([]);
const logTotal = ref(0);
const logQuery = reactive({ ruleCode: '', status: '', page: 1, pageSize: 20 });

const channelForm = reactive({
  useImManager: true,
  webhookEnabled: false,
  webhookType: 'wecom',
  webhookUrl: '',
  webhookUrlSet: false,
  allowPrivateNetwork: false,
  emailEnabled: false,
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true,
  smtpUser: '',
  smtpPass: '',
  smtpPassSet: false,
  mailFrom: '',
  mailTo: '',
});

const cfgDlg = reactive({ visible: false, form: { configJson: {} } });
const detailDlg = reactive({ visible: false, title: '', content: '' });

const statusTag = (s) => (s === 'success' ? 'success' : s === 'failed' ? 'danger' : 'info');
const statusText = (s) => ({ success: '成功', skipped: '跳过', failed: '失败' })[s] || s || '-';
const formatTime = (t) => (t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '-');

async function loadRules() {
  loading.value = true;
  try {
    const res = await automationAPI.listRules();
    rules.value = res?.rules || [];
    Object.assign(stats, res?.stats || {});
  } finally {
    loading.value = false;
  }
}

async function loadChannels() {
  const res = await automationAPI.getChannels();
  Object.assign(channelForm, res || {}, { webhookUrl: '', smtpPass: '' });
}

async function loadLogs(page = 1) {
  logQuery.page = page;
  loadingLogs.value = true;
  try {
    const res = await automationAPI.listLogs({
      ruleCode: logQuery.ruleCode || undefined,
      status: logQuery.status || undefined,
      page: logQuery.page,
      pageSize: logQuery.pageSize,
    });
    logs.value = res?.list || [];
    logTotal.value = res?.total || 0;
  } finally {
    loadingLogs.value = false;
  }
}

function onSubTabChange(name) {
  if (name === 'channels') loadChannels();
  else if (name === 'logs') loadLogs(1);
}

async function toggleRule(row) {
  try {
    await automationAPI.updateRule(row.ruleCode, { enabled: row.enabled });
    ElMessage.success(`规则「${row.name}」已${row.enabled ? '开启' : '关闭'}`);
    await loadRules();
  } catch (e) {
    row.enabled = !row.enabled;
    ElMessage.error(e?.response?.data?.message || e.message || '更新失败');
  }
}

async function runRule(row, dryRun) {
  runningCode.value = row.ruleCode;
  try {
    const res = await automationAPI.runRule(row.ruleCode, { dryRun });
    ElMessage.success(`${dryRun ? '试跑完成' : '执行完成'}：${res?.summary || ''}`);
    detailDlg.title = `${dryRun ? '试跑预览' : '执行结果'} - ${row.name}`;
    detailDlg.content = JSON.stringify(res, null, 2);
    detailDlg.visible = true;
    await loadRules();
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '执行失败');
  } finally {
    runningCode.value = '';
  }
}

function openConfig(row) {
  cfgDlg.form = {
    ruleCode: row.ruleCode,
    name: row.name,
    category: row.category,
    cronExpr: row.cronExpr || '',
    configJson: { ...(row.configJson || {}) },
  };
  cfgDlg.visible = true;
}

async function saveRuleConfig() {
  try {
    await automationAPI.updateRule(cfgDlg.form.ruleCode, {
      cronExpr: cfgDlg.form.category === 'scheduled' ? cfgDlg.form.cronExpr : undefined,
      configJson: cfgDlg.form.configJson,
    });
    ElMessage.success('规则参数已保存');
    cfgDlg.visible = false;
    await loadRules();
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '保存失败');
  }
}

async function saveChannelCfg() {
  savingChannels.value = true;
  try {
    await automationAPI.saveChannels({ ...channelForm });
    ElMessage.success('推送渠道配置已保存');
    await loadChannels();
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '保存失败');
  } finally {
    savingChannels.value = false;
  }
}

async function testChannelCfg() {
  testingChannels.value = true;
  try {
    const res = await automationAPI.testChannels({ ...channelForm });
    if (res?.sent?.length) ElMessage.success(`测试已发送：${res.sent.join(', ')}`);
    else ElMessage.warning('无可用测试渠道或发送失败，请检查配置');
    if (res?.errors?.length) {
      detailDlg.title = '渠道测试结果';
      detailDlg.content = JSON.stringify(res, null, 2);
      detailDlg.visible = true;
    }
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '测试失败');
  } finally {
    testingChannels.value = false;
  }
}

function openLogDetail(row) {
  detailDlg.title = `执行详情 - ${row.ruleCode}`;
  detailDlg.content = JSON.stringify(row.detailsJson, null, 2);
  detailDlg.visible = true;
}

onMounted(loadRules);
</script>

<style scoped>
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 14px;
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
.kpi-val.accent {
  color: var(--el-color-primary);
}
.kpi-val.danger {
  color: var(--el-color-danger);
}
.kpi-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.section-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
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
.rule-title {
  display: flex;
  align-items: center;
  gap: 6px;
}
.trigger-code {
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--el-fill-color-light);
}
.pager-row {
  display: flex;
  justify-content: flex-end;
  margin-top: 12px;
}
.detail-pre {
  background: var(--el-fill-color-light);
  padding: 12px;
  border-radius: 6px;
  font-size: 12px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>
