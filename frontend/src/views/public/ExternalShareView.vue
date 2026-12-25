<template>
  <div class="share-shell">
    <div
      class="share-card"
      v-loading="loading"
    >
      <div class="share-header">
        <div class="share-title">{{ titleText }}</div>
        <div class="share-sub">安全外部核对确认单 · 免登录</div>
      </div>

      <el-alert
        v-if="errorMsg"
        type="error"
        :closable="false"
        show-icon
        :title="errorMsg"
      />

      <div
        v-else-if="data?.requiresAccessCode"
        class="code-box"
      >
        <p>发送方已启用提取码保护，请输入提取码查看单据详情：</p>
        <el-input
          v-model="accessCode"
          placeholder="输入 4~6 位提取码"
          style="margin-bottom: 12px"
        />
        <el-button
          type="primary"
          style="width: 100%"
          @click="load"
          >验证并查看</el-button
        >
      </div>

      <div v-else-if="data">
        <el-tag
          v-if="data.status === 'confirmed'"
          type="success"
          class="status-tag"
        >
          已由 {{ data.confirmedByName }} 于
          {{ String(data.confirmedAt).slice(0, 16).replace('T', ' ') }} 确认
        </el-tag>

        <div class="snapshot-box">
          <pre>{{ JSON.stringify(data.snapshot || {}, null, 2) }}</pre>
        </div>
        <div class="hash-line">快照存证 SHA-256：{{ data.snapshotSha256 || '-' }}</div>

        <div
          v-if="data.status === 'active'"
          class="confirm-form"
        >
          <el-input
            v-model="form.name"
            placeholder="确认人姓名（必填）"
            style="margin-bottom: 8px"
          />
          <el-input
            v-model="form.contact"
            placeholder="手机号 / 邮箱（选填）"
            style="margin-bottom: 8px"
          />
          <el-input
            v-model="form.remark"
            type="textarea"
            :rows="2"
            placeholder="确认意见或修改说明（选填）"
            style="margin-bottom: 12px"
          />
          <el-button
            type="primary"
            style="width: 100%"
            :loading="confirming"
            @click="doConfirm"
          >
            确认无误并提交留痕
          </el-button>
        </div>
      </div>

      <div
        v-if="data && !data.whiteLabel"
        class="share-watermark"
      >
        Powered by {{ data.brandName || 'Logix Lite' }} · 社区免费版
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { externalShareAPI } from '@/api/commercialFinance';

const route = useRoute();
const loading = ref(false);
const confirming = ref(false);
const errorMsg = ref('');
const accessCode = ref('');
const data = ref(null);
const form = reactive({ name: '', contact: '', remark: '' });

const titleText = computed(() => {
  const t = data.value?.shareType;
  if (t === 'statement') return '客户对账单在线确认';
  if (t === 'debit_note') return '费用通知单在线核对';
  return '海运提单草件在线核对';
});

async function load() {
  loading.value = true;
  errorMsg.value = '';
  try {
    data.value = await externalShareAPI.publicView(route.params.token, accessCode.value.trim());
  } catch (e) {
    errorMsg.value = e?.message || '分享链接已失效或不存在';
  } finally {
    loading.value = false;
  }
}

async function doConfirm() {
  if (!form.name.trim()) return ElMessage.warning('请填写确认人姓名');
  confirming.value = true;
  try {
    await externalShareAPI.publicConfirm(route.params.token, {
      ...form,
      accessCode: accessCode.value.trim(),
    });
    ElMessage.success('确认成功，系统已记录存证');
    await load();
  } catch (e) {
    ElMessage.error(e?.message || '确认提交失败');
  } finally {
    confirming.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.share-shell {
  min-height: 100vh;
  padding: 16px;
  background: #f1f5f9;
  display: flex;
  justify-content: center;
  align-items: flex-start;
}
.share-card {
  width: 100%;
  max-width: 560px;
  background: #fff;
  border-radius: 12px;
  padding: 20px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.08);
}
.share-header {
  border-bottom: 1px solid #e2e8f0;
  padding-bottom: 12px;
  margin-bottom: 14px;
}
.share-title {
  font-size: 18px;
  font-weight: 700;
  color: #0f172a;
}
.share-sub {
  font-size: 12px;
  color: #64748b;
  margin-top: 2px;
}
.snapshot-box {
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 12px;
  max-height: 300px;
  overflow: auto;
  font-size: 12px;
  margin-bottom: 8px;
}
.snapshot-box pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-all;
}
.hash-line {
  font-size: 11px;
  color: #94a3b8;
  word-break: break-all;
  margin-bottom: 14px;
}
.status-tag {
  margin-bottom: 10px;
}
.share-watermark {
  margin-top: 16px;
  padding-top: 10px;
  border-top: 1px dashed #e2e8f0;
  text-align: center;
  font-size: 11px;
  color: #94a3b8;
}
</style>
