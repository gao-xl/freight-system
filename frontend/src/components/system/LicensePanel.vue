<template>
  <div
    class="license-panel"
    v-loading="loading"
  >
    <el-alert
      v-if="license.isReadOnly"
      type="error"
      :closable="false"
      show-icon
      class="lic-alert"
      title="商业授权已过期且超出宽限期，系统当前处于只读保护模式（数据查询与导出不受影响）。请导入新授权码恢复写入。"
    />
    <el-alert
      v-else-if="license.inGrace"
      type="warning"
      :closable="false"
      show-icon
      class="lic-alert"
      :title="`商业授权已到期，当前处于宽限期（剩余 ${license.state.graceRemainingDays || 0} 天），请尽快联系发行方续期。`"
    />
    <el-alert
      v-else-if="license.state.seatExceeded"
      type="warning"
      :closable="false"
      show-icon
      class="lic-alert"
      :title="`当前启用用户数（${license.state.activeSeats}）已超过授权席位上限（${license.state.maxSeats}），请停用多余账号或升级商业授权。`"
    />
    <el-alert
      v-else-if="license.state.invalidReason"
      type="error"
      :closable="false"
      show-icon
      class="lic-alert"
      :title="`当前授权码校验失败：${license.state.invalidReason}，系统已回退至社区免费版。`"
    />

    <el-descriptions
      title="当前授权状态"
      :column="2"
      border
      class="lic-desc"
    >
      <el-descriptions-item label="授权版本">
        <el-tag :type="license.state.edition === 'commercial' ? 'success' : 'info'">
          {{ license.state.edition === 'commercial' ? '商业授权版' : '社区免费版' }}
        </el-tag>
        <el-tag
          v-if="license.isReadOnly"
          type="danger"
          size="small"
          style="margin-left: 8px"
        >
          只读保护中
        </el-tag>
      </el-descriptions-item>
      <el-descriptions-item label="启用席位占用">
        <strong :class="{ 'seat-warn': license.state.seatExceeded }">
          {{ license.state.activeSeats }} / {{ license.state.maxSeats }}
        </strong>
        <span class="lic-hint">（活跃用户数 / 授权上限）</span>
      </el-descriptions-item>
      <el-descriptions-item label="授权企业名称">
        {{ license.state.customerName || '未绑定（社区免费运行）' }}
      </el-descriptions-item>
      <el-descriptions-item label="白标去水印">
        <el-tag
          :type="license.state.whiteLabel ? 'success' : 'warning'"
          size="small"
        >
          {{ license.state.whiteLabel ? '已去除品牌水印' : `保留 ${license.brandLabel} 水印` }}
        </el-tag>
      </el-descriptions-item>
      <el-descriptions-item label="授权编号">
        <span class="font-mono">{{ license.state.licenseId || '-' }}</span>
      </el-descriptions-item>
      <el-descriptions-item label="到期时间">
        {{ license.state.expiresAt ? String(license.state.expiresAt).slice(0, 10) : '永久有效' }}
      </el-descriptions-item>
    </el-descriptions>

    <div class="lic-activate-box">
      <div class="lic-box-title">离线激活 / 续期商业授权</div>
      <p class="lic-box-desc">
        本系统采用 <strong>Ed25519 非对称离线签名授权</strong>，无需服务器联网回传。 将发行方提供的
        <code>FSL1...</code> 授权码粘贴到下方并点击激活即可立即生效。
      </p>
      <el-input
        v-model="tokenInput"
        type="textarea"
        :rows="4"
        placeholder="粘贴 FSL1.xxxxx.yyyyy 离线授权码..."
        class="font-mono"
      />
      <div class="lic-actions">
        <el-button
          type="primary"
          :loading="saving"
          :disabled="!tokenInput.trim()"
          @click="handleActivate"
        >
          激活商业授权
        </el-button>
        <el-button
          v-if="license.state.tokenConfigured"
          type="danger"
          plain
          :loading="clearing"
          @click="handleClear"
        >
          清除授权并恢复社区版
        </el-button>
        <el-button @click="refresh">刷新状态</el-button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useLicenseStore } from '@/stores/license';

const license = useLicenseStore();
const loading = ref(false);
const saving = ref(false);
const clearing = ref(false);
const tokenInput = ref('');

async function refresh() {
  loading.value = true;
  try {
    await license.fetchStatus(true);
  } finally {
    loading.value = false;
  }
}

async function handleActivate() {
  saving.value = true;
  try {
    await license.activate(tokenInput.value.trim());
    tokenInput.value = '';
    ElMessage.success('商业授权已激活并生效');
  } catch (e) {
    ElMessage.error(e?.message || '授权码激活失败');
  } finally {
    saving.value = false;
  }
}

async function handleClear() {
  await ElMessageBox.confirm(
    '清除后系统将恢复为社区免费版（限 ≤2 个活跃席位，界面与 PDF 恢复品牌水印）。是否继续？',
    '确认恢复社区版',
    { type: 'warning' }
  );
  clearing.value = true;
  try {
    await license.remove();
    ElMessage.success('已恢复为社区免费版');
  } finally {
    clearing.value = false;
  }
}

onMounted(refresh);
</script>

<style scoped>
.license-panel {
  padding: 6px 0;
}
.lic-alert {
  margin-bottom: 14px;
}
.lic-desc {
  margin-bottom: 18px;
}
.seat-warn {
  color: var(--el-color-danger);
}
.lic-hint {
  margin-left: 6px;
  font-size: 12px;
  color: var(--text-muted);
}
.lic-activate-box {
  padding: 16px;
  border-radius: 8px;
  border: 1px solid var(--border-subtle);
  background: var(--bg-subtle);
}
.lic-box-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 6px;
}
.lic-box-desc {
  font-size: 12.5px;
  color: var(--text-secondary);
  margin: 0 0 10px;
}
.lic-actions {
  margin-top: 12px;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.font-mono {
  font-family: var(--font-mono);
}
</style>
