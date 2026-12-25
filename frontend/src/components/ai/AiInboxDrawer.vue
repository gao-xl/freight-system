<template>
  <el-drawer
    :model-value="modelValue"
    title="AI 智能投递箱与待确认草稿队列"
    size="640px"
    @open="loadTasks"
    @close="$emit('update:modelValue', false)"
  >
    <div class="inbox-drop">
      <el-upload
        drag
        multiple
        :auto-upload="false"
        :file-list="fileList"
        :on-change="(_, list) => (fileList = list)"
        :on-remove="(_, list) => (fileList = list)"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.txt"
      >
        <div class="drop-text">
          一次性拖入多份混杂单据（托书 / S/O / SI 补料 / 银行水单 / 车队账单）
        </div>
        <div class="drop-sub">自动分类并按单号/箱号匹配订单，进入下方待确认队列</div>
      </el-upload>
      <div class="inbox-bar">
        <el-input
          v-model="pasteText"
          placeholder="或直接粘贴微信/邮件文本..."
          clearable
        />
        <el-button
          type="primary"
          :loading="uploading"
          @click="submitInbox"
          >智能分拣入队</el-button
        >
      </div>
    </div>

    <div class="queue-header">
      <span>待确认队列（{{ tasks.length }}）</span>
      <el-button
        link
        type="primary"
        @click="loadTasks"
        >刷新</el-button
      >
    </div>

    <el-table
      :data="tasks"
      v-loading="loading"
      size="small"
      stripe
    >
      <el-table-column
        prop="taskNo"
        label="任务号"
        width="145"
      />
      <el-table-column
        prop="originalFileName"
        label="原件/摘要"
        min-width="150"
        show-overflow-tooltip
      >
        <template #default="{ row }">{{
          row.originalFileName || row.inputTextPreview || '-'
        }}</template>
      </el-table-column>
      <el-table-column
        label="匹配订单"
        width="110"
      >
        <template #default="{ row }">{{ row.matchedOrder?.orderNo || '待关联' }}</template>
      </el-table-column>
      <el-table-column
        label="状态"
        width="90"
      >
        <template #default="{ row }">
          <el-tag
            :type="
              row.status === 'awaiting_confirm'
                ? 'warning'
                : row.status === 'confirmed'
                  ? 'success'
                  : 'info'
            "
            size="small"
          >
            {{ row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column
        label="操作"
        width="90"
        fixed="right"
      >
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            @click="openReview(row)"
            >审阅确认</el-button
          >
        </template>
      </el-table-column>
    </el-table>

    <AiExtractDrawer
      v-model="reviewVisible"
      :module-code="
        activeTask?.mergedDraft?.detectedModule || activeTask?.moduleCode || 'order_booking_extract'
      "
      :order-id="activeTask?.matchedOrderId"
      :initial-task="activeTask"
      title="审阅并确认 AI 草稿"
      @confirmed="onConfirmed"
    />
  </el-drawer>
</template>

<script setup>
import { ref } from 'vue';
import { ElMessage } from 'element-plus';
import { aiAPI } from '@/api/ai';
import { useAiConfigStore } from '@/stores/aiConfig';
import AiExtractDrawer from './AiExtractDrawer.vue';

defineProps({ modelValue: Boolean });
defineEmits(['update:modelValue']);

const aiStore = useAiConfigStore();
const fileList = ref([]);
const pasteText = ref('');
const uploading = ref(false);
const loading = ref(false);
const tasks = ref([]);
const reviewVisible = ref(false);
const activeTask = ref(null);

async function loadTasks() {
  loading.value = true;
  try {
    const res = await aiAPI.listTasks({ status: 'awaiting_confirm', pageSize: 30 });
    tasks.value = res?.list || [];
  } finally {
    loading.value = false;
  }
}

async function submitInbox() {
  if (!fileList.value.length && !pasteText.value.trim()) {
    return ElMessage.warning('请拖入文件或输入文本');
  }
  uploading.value = true;
  try {
    const fd = new FormData();
    for (const f of fileList.value) {
      if (f.raw) fd.append('files', f.raw);
    }
    if (pasteText.value.trim()) fd.append('text', pasteText.value.trim());
    const res = await aiAPI.inboxUpload(fd);
    ElMessage.success(`已智能分拣 ${res.count} 条进入待确认队列`);
    fileList.value = [];
    pasteText.value = '';
    await loadTasks();
    await aiStore.refresh();
  } catch (e) {
    ElMessage.error(e?.response?.data?.message || e.message || '投递失败');
  } finally {
    uploading.value = false;
  }
}

function openReview(row) {
  activeTask.value = row;
  reviewVisible.value = true;
}

async function onConfirmed() {
  await loadTasks();
  await aiStore.refresh();
}
</script>

<style scoped>
.drop-text {
  font-size: 13px;
  font-weight: 500;
}
.drop-sub {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}
.inbox-bar {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}
.queue-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin: 16px 0 8px;
  font-weight: 600;
  font-size: 13px;
}
</style>
