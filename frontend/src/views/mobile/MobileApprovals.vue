<template>
  <div class="m-page">
    <div class="m-title-row">
      <h3>待审批放单 ({{ pendingList.length }})</h3>
      <el-button
        size="small"
        @click="load"
        >刷新</el-button
      >
    </div>

    <div
      v-loading="loading"
      class="m-list"
    >
      <div
        v-for="item in pendingList"
        :key="item.id"
        class="m-card"
        :class="{ highlight: Number(route.query.recordId) === item.id }"
      >
        <div class="m-card-head">
          <span class="m-no font-mono">单号 #{{ item.orderId }}</span>
          <el-tag
            size="small"
            type="warning"
            >{{ item.releaseType }}</el-tag
          >
        </div>
        <div class="m-card-info">
          <div>申请人：{{ item.operatorName || '-' }}</div>
          <div>
            应收余额：<b class="text-danger">{{ money(item.receivableBalance) }}</b>
          </div>
          <div v-if="item.applyRemark">备注：{{ item.applyRemark }}</div>
        </div>
        <div class="m-card-actions">
          <el-button
            type="danger"
            plain
            size="small"
            @click="openDecision(item, false)"
            >驳回</el-button
          >
          <el-button
            type="primary"
            size="small"
            @click="openDecision(item, true)"
            >批准放单</el-button
          >
        </div>
      </div>
      <el-empty
        v-if="!loading && !pendingList.length"
        description="当前无待审批放单"
        :image-size="64"
      />
    </div>

    <el-dialog
      v-model="dlgVisible"
      :title="decisionApprove ? '批准放单' : '驳回放单'"
      width="92%"
    >
      <el-form label-position="top">
        <el-form-item label="审批意见（必填）">
          <el-input
            v-model="decisionRemark"
            type="textarea"
            :rows="3"
            placeholder="请输入 1-255 字审批意见"
          />
        </el-form-item>
        <el-form-item
          v-if="needsTotp"
          label="大额放单动态口令（TOTP / 备份码）"
        >
          <el-input
            v-model="totpCode"
            placeholder="请输入 6 位动态验证码"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dlgVisible = false">取消</el-button>
        <el-button
          :type="decisionApprove ? 'primary' : 'danger'"
          :loading="submitting"
          @click="submitDecision"
        >
          确认{{ decisionApprove ? '批准' : '驳回' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import request from '@/api/request';
import { reauthVerifyAPI } from '@/api/auth';
import { money } from '@/utils/dicts';

const route = useRoute();
const loading = ref(false);
const rows = ref([]);
const dlgVisible = ref(false);
const activeItem = ref(null);
const decisionApprove = ref(true);
const decisionRemark = ref('');
const totpCode = ref('');
const submitting = ref(false);
const LARGE_THRESHOLD = 50000;

const pendingList = computed(() =>
  (rows.value || []).filter((r) => r.approvalStatus === 'pending')
);
const needsTotp = computed(
  () =>
    decisionApprove.value &&
    activeItem.value &&
    Number(activeItem.value.receivableBalance || 0) >= LARGE_THRESHOLD
);

async function load() {
  loading.value = true;
  try {
    const data = await request.get('/release');
    rows.value = Array.isArray(data) ? data : data?.list || [];
  } finally {
    loading.value = false;
  }
}

function openDecision(item, approve) {
  activeItem.value = item;
  decisionApprove.value = approve;
  decisionRemark.value = approve ? '移动端复核同意放单' : '';
  totpCode.value = '';
  dlgVisible.value = true;
}

async function submitDecision() {
  if (!decisionRemark.value.trim()) return ElMessage.warning('请填写审批意见');
  submitting.value = true;
  try {
    const headers = {};
    if (needsTotp.value) {
      if (!totpCode.value.trim()) return ElMessage.warning('请输入大额放单动态口令');
      const v = await reauthVerifyAPI(totpCode.value.trim());
      if (v?.reauthToken) headers['X-Reauth-Token'] = v.reauthToken;
    }
    await request.post(
      `/release/${activeItem.value.id}/approve`,
      { approve: decisionApprove.value, remark: decisionRemark.value.trim() },
      { headers }
    );
    ElMessage.success(decisionApprove.value ? '已批准放单' : '已驳回放单');
    dlgVisible.value = false;
    await load();
  } finally {
    submitting.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.m-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}
.m-title-row h3 {
  margin: 0;
  font-size: 16px;
}
.m-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.m-card {
  background: var(--bg-surface);
  border-radius: 10px;
  padding: 12px 14px;
  border: 1px solid var(--border-subtle);
}
.m-card.highlight {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.m-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.m-no {
  font-weight: 600;
  color: var(--text-primary);
}
.m-card-info {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.7;
}
.m-card-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 10px;
}
.text-danger {
  color: var(--danger);
}
</style>
