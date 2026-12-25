<template>
  <div
    v-loading="loadingStatus"
    class="demo-card page-card"
  >
    <div class="demo-head">
      <div class="demo-title">
        <el-icon class="demo-title-icon"><MagicStick /></el-icon>
        FCL 示例数据管理
      </div>
      <div class="demo-sub">
        一键生成海运整箱（FCL）全闭环示例数据，涵盖客户、FCL
        报价、出口两箱四截预警、进口免箱期、提单、水单核销与待审批放单（带演示标记，可随时一键清空）。
      </div>
    </div>

    <el-alert
      v-if="!demoState.enabled"
      type="info"
      :closable="false"
      show-icon
      title="当前环境已通过配置禁用示例数据生成（ALLOW_DEMO_DATA=false）。"
    />

    <template v-else>
      <div class="demo-actions">
        <el-button
          type="primary"
          :disabled="!demoState.canGenerate"
          :loading="generating"
          @click="confirmGenerate"
        >
          <el-icon class="demo-btn-icon"><MagicStick /></el-icon>一键生成 FCL 示例数据
        </el-button>
        <el-button
          type="danger"
          plain
          :disabled="!demoState.active"
          :loading="clearing"
          @click="confirmClear"
        >
          <el-icon class="demo-btn-icon"><Delete /></el-icon>清空示例数据
        </el-button>
      </div>

      <div
        v-if="!demoState.canGenerate && !demoState.active"
        class="demo-status"
      >
        系统已有正式业务数据，为保护真实数据已自动锁定示例数据生成。
      </div>
      <div
        v-else-if="demoState.active"
        class="demo-status"
      >
        当前存在活跃演示批次：{{ demoState.batchId || 'FCL 示例批次' }}
        <span v-if="formattedTime">（生成时间：{{ formattedTime }}）</span>
      </div>
    </template>

    <!-- 生成确认 -->
    <el-dialog
      v-model="genVisible"
      title="生成 FCL 示例数据？"
      width="500px"
      align-center
    >
      <p class="demo-confirm-text">
        将创建 3 个客户、2 家供应商、2 份 FCL 报价、2 票 FCL 进出口订单（含 3 个集装箱、1 份提单、1
        个订舱、1 份报关、4 条财务锁费与 1 笔预付水单、1
        条待审批放单）。正式数据不受影响，可随时一键清空。
      </p>
      <template #footer>
        <el-button @click="genVisible = false">取消</el-button>
        <el-button
          type="primary"
          :loading="generating"
          @click="doGenerate"
          >生成</el-button
        >
      </template>
    </el-dialog>

    <!-- 清空确认 -->
    <el-dialog
      v-model="clearVisible"
      title="清空示例数据？"
      width="480px"
      align-center
    >
      <p class="demo-confirm-text">
        将级联删除全部带演示标记的 FCL 示例记录及其关联子表数据，真实业务数据不受任何影响。
      </p>
      <template #footer>
        <el-button @click="clearVisible = false">取消</el-button>
        <el-button
          type="danger"
          :loading="clearing"
          @click="doClear"
          >清空</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { MagicStick, Delete } from '@element-plus/icons-vue';
import { generateDemoData, clearDemoData } from '@/api/onboarding';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import { track } from '@/utils/track';

const auth = useAuthStore();
const onboarding = useOnboardingStore();

const loadingStatus = ref(false);
const genVisible = ref(false);
const clearVisible = ref(false);
const generating = ref(false);
const clearing = ref(false);

const demoState = computed(
  () =>
    onboarding.status?.demoData || {
      enabled: true,
      active: false,
      batchId: null,
      createdAt: null,
      canGenerate: true,
    }
);

const formattedTime = computed(() => {
  if (!demoState.value.createdAt) return '';
  const d = new Date(demoState.value.createdAt);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false });
});

async function refreshStatus() {
  loadingStatus.value = true;
  try {
    await onboarding.fetchStatus(auth.user?.id || null);
  } finally {
    loadingStatus.value = false;
  }
}

onMounted(refreshStatus);

function confirmGenerate() {
  genVisible.value = true;
}

async function doGenerate() {
  generating.value = true;
  try {
    await generateDemoData();
    track('demo_generated');
    await refreshStatus();
    ElMessage.success('FCL 示例数据已生成，可到订单管理查看系统全貌。');
    genVisible.value = false;
  } catch (e) {
    ElMessage.error(e?.message || '示例数据生成失败，请稍后重试。');
  } finally {
    generating.value = false;
  }
}

function confirmClear() {
  clearVisible.value = true;
}

async function doClear() {
  clearing.value = true;
  try {
    await clearDemoData();
    track('demo_cleared');
    await refreshStatus();
    ElMessage.success('示例数据已清空。');
    clearVisible.value = false;
  } catch (e) {
    ElMessage.error(e?.message || '清空失败，请稍后重试。');
  } finally {
    clearing.value = false;
  }
}
</script>

<style scoped>
.demo-card {
  margin-bottom: 16px;
}
.demo-head {
  margin-bottom: 14px;
}
.demo-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text-main);
}
.demo-title-icon {
  color: var(--brand);
}
.demo-sub {
  font-size: 13px;
  color: var(--text-sub);
  margin-top: 6px;
  line-height: 1.7;
}
.demo-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.demo-btn-icon {
  margin-right: 4px;
}
.demo-status {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 10px;
  font-family: var(--font-num);
}
.demo-confirm-text {
  font-size: 14px;
  color: var(--text-main);
  line-height: 1.8;
  margin: 4px 0 8px;
}
@media (max-width: 768px) {
  .demo-actions {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
