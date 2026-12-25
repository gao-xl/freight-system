<template>
  <div class="wizard-body">
    <div class="section-label">1. 选择团队协作模式</div>
    <div class="usage-grid">
      <div
        v-for="u in usages"
        :key="u.value"
        class="usage-card"
        :class="{ active: usage === u.value }"
        role="radio"
        :aria-checked="usage === u.value"
        tabindex="0"
        @click="$emit('update:usage', u.value)"
        @keyup.enter="$emit('update:usage', u.value)"
      >
        <el-icon class="usage-icon"><component :is="u.icon" /></el-icon>
        <div class="usage-title">{{ u.label }}</div>
        <div class="usage-desc">{{ u.desc }}</div>
      </div>
    </div>
    <p
      v-if="usage === 'team'"
      class="team-hint"
    >
      <el-icon><InfoFilled /></el-icon>团队模式下，工作台待办清单将展示「创建小组并分配权限」指引
    </p>

    <div class="section-label">2. 选择开箱数据起步方式</div>
    <div class="prepare-grid">
      <div
        v-for="p in prepares"
        :key="p.value"
        class="prepare-card"
        :class="{
          active: prepare === p.value,
          disabled: p.value === 'demo' && !canUseDemo,
        }"
        role="button"
        tabindex="0"
        @click="choose(p.value)"
        @keyup.enter="choose(p.value)"
      >
        <el-icon class="prepare-icon"><component :is="p.icon" /></el-icon>
        <div class="prepare-title">{{ p.label }}</div>
        <div class="prepare-desc">{{ p.desc }}</div>
      </div>
    </div>
    <p
      v-if="demoNotice"
      class="demo-note"
    >
      {{ demoNotice }}
    </p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { User, UserFilled, InfoFilled, EditPen, MagicStick, Upload } from '@element-plus/icons-vue';

const props = defineProps({
  usage: { type: String, default: 'personal' },
  prepare: { type: String, default: 'manual' },
  demoData: { type: Object, default: () => ({ enabled: true, active: false, canGenerate: true }) },
  loading: { type: Boolean, default: false },
  reconfigure: { type: Boolean, default: false },
});
const emit = defineEmits(['update:usage', 'choose']);

const canUseDemo = computed(() => !!props.demoData?.enabled && !!props.demoData?.canGenerate);

const demoNotice = computed(() => {
  if (!props.demoData?.enabled)
    return '当前环境已通过配置禁用示例数据生成（ALLOW_DEMO_DATA=false）。';
  if (props.demoData?.active)
    return '系统当前已存在 FCL 示例数据，可进入系统设置 → 示例数据随时管理或清空。';
  if (!props.demoData?.canGenerate)
    return '系统已有正式业务数据，为保护真实数据已自动锁定示例数据生成。';
  return '';
});

const usages = [
  {
    value: 'personal',
    label: '个人使用',
    desc: '单人或极简运营，全量业务数据直接可见',
    icon: User,
  },
  {
    value: 'team',
    label: '团队协作',
    desc: '多角色分小组协作，按小组隔离客户与订单',
    icon: UserFilled,
  },
];

const prepares = computed(() => [
  {
    value: 'manual',
    label: props.reconfigure ? '保存配置并返回' : '空白直接开始',
    desc: props.reconfigure
      ? '保留当前业务数据，直接完成设置'
      : '进入系统后自行录入第一条客户与订单',
    icon: EditPen,
  },
  {
    value: 'demo',
    label: props.demoData?.active ? '已生成 FCL 示例数据' : '一键生成 FCL 示例数据',
    desc: '生成出口两箱+进口免箱期 FCL 全闭环样单，可随时一键清空',
    icon: MagicStick,
  },
  {
    value: 'import',
    label: '去 Excel 批量导入',
    desc: '下载标准模板批量导入存量客户与供应商',
    icon: Upload,
  },
]);

function choose(mode) {
  if (mode === 'demo' && (!canUseDemo.value || props.loading)) return;
  emit('choose', mode);
}
</script>

<style scoped>
.wizard-body {
  padding: 4px 0;
}
.section-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  margin: 14px 0 8px;
}
.section-label:first-child {
  margin-top: 0;
}
.usage-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
}
.usage-card,
.prepare-card {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 16px 12px;
  text-align: center;
  cursor: pointer;
  background: var(--bg-card);
  transition:
    border-color var(--motion-fast) var(--ease-standard),
    background var(--motion-fast) var(--ease-standard);
}
.usage-card:hover,
.prepare-card:hover {
  border-color: var(--brand);
}
.usage-card.active,
.prepare-card.active {
  border-color: var(--brand);
  background: var(--onboard-bg);
  box-shadow: 0 0 0 1px var(--brand) inset;
}
.prepare-card.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.prepare-card.disabled:hover {
  border-color: var(--border);
}
.usage-icon,
.prepare-icon {
  font-size: 26px;
  color: var(--brand);
}
.usage-title,
.prepare-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-main);
  margin-top: 8px;
}
.usage-desc,
.prepare-desc {
  font-size: 12px;
  color: var(--text-sub);
  margin-top: 4px;
  line-height: 1.5;
}
.prepare-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.team-hint,
.demo-note {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--text-sub);
  background: var(--onboard-bg);
  border: 1px dashed var(--onboard-border);
  border-radius: var(--radius);
  padding: 8px 12px;
}
.team-hint .el-icon {
  color: var(--brand);
}
@media (max-width: 600px) {
  .usage-grid,
  .prepare-grid {
    grid-template-columns: 1fr;
  }
}
</style>
