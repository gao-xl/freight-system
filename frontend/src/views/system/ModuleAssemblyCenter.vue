<template>
  <div class="assembly-page">
    <div class="page-head">
      <div>
        <h1 class="page-title">模块功能与岗位工作台装配中心</h1>
        <p class="page-sub">
          全局 8 模块启停 + 5 大岗位菜单 / 组件 / 单票 Tab / 毛利脱敏双层装配（保存后通过
          X-UI-Config-Version 全站热同步）
        </p>
      </div>
      <div class="head-actions">
        <el-button
          :loading="saving"
          @click="onReset"
          >恢复默认预设</el-button
        >
        <el-button
          type="primary"
          :loading="saving"
          @click="saveRole"
          >保存当前岗位装配</el-button
        >
      </div>
    </div>

    <!-- Step 1: Global 8 modules -->
    <section class="mod-section">
      <div class="section-label">
        第一步：全局功能模块启停库（停用后全站菜单/Tab/写接口联动关闭，历史数据零丢失）
      </div>
      <div class="mod-grid">
        <div
          v-for="mod in uiConfig.moduleCatalog"
          :key="mod.id"
          class="mod-card"
          :class="{ disabled: !localModules[mod.id] }"
        >
          <div class="mod-top">
            <div>
              <div class="mod-name">{{ mod.name }}</div>
              <el-tag
                size="small"
                :type="mod.locked ? 'info' : 'primary'"
              >
                {{ mod.locked ? '核心必选' : mod.tag }}
              </el-tag>
            </div>
            <el-switch
              v-model="localModules[mod.id]"
              :disabled="mod.locked"
              @change="(val) => onToggleModule(mod, val)"
            />
          </div>
          <div class="mod-desc">{{ mod.desc }}</div>
        </div>
      </div>
    </section>

    <!-- Step 2: Left Assembler + Right Live Sandbox -->
    <div class="split-grid">
      <section class="assembler-card">
        <div class="card-head">
          <h3 class="card-title">第二步：岗位视图精细装配器</h3>
          <el-radio-group
            v-model="selectedRole"
            size="small"
          >
            <el-radio-button
              v-for="r in ROLE_OPTIONS"
              :key="r.code"
              :value="r.code"
            >
              {{ r.label }}
            </el-radio-button>
          </el-radio-group>
        </div>

        <div
          v-if="editingRole"
          class="card-body"
        >
          <div class="mask-row">
            <div>
              <strong>隐藏单票毛利、利润率与对客应收卖价（操作脱敏模式）</strong>
              <div class="sub">开启后后端 JSON 直接脱敏 AR 卖价与毛利，前端显示 *** 岗位已脱敏</div>
            </div>
            <el-switch v-model="editingRole.hideProfit" />
          </div>

          <div class="cfg-block">
            <div class="cfg-title">1. 左侧导航菜单可见项</div>
            <el-checkbox-group v-model="editingRole.menus">
              <el-checkbox
                v-for="m in MENU_OPTIONS"
                :key="m.key"
                :value="m.key"
                >{{ m.label }}</el-checkbox
              >
            </el-checkbox-group>
          </div>

          <div class="cfg-block">
            <div class="cfg-title">2. 单票 5-Tab 整箱工作台可见性</div>
            <el-checkbox-group v-model="editingRole.orderTabs">
              <el-checkbox
                v-for="t in TAB_OPTIONS"
                :key="t.key"
                :value="t.key"
                >{{ t.label }}</el-checkbox
              >
            </el-checkbox-group>
          </div>

          <div class="cfg-block">
            <div class="cfg-title">3. 已装配首页组件（{{ editingRole.widgets.length }} 个）</div>
            <div class="widget-list">
              <div
                v-for="(wid, idx) in editingRole.widgets"
                :key="wid"
                class="w-row"
              >
                <span
                  ><b class="mono">0{{ idx + 1 }}</b> {{ widgetTitle(wid) }}</span
                >
                <el-button
                  link
                  type="danger"
                  size="small"
                  @click="removeWidget(wid)"
                  >移除</el-button
                >
              </div>
            </div>
          </div>

          <div class="cfg-block">
            <div class="cfg-title">4. 可添加组件库（跨岗位灵活装配）</div>
            <div class="pool-grid">
              <div
                v-for="w in availableWidgets"
                :key="w.id"
                class="pool-item"
              >
                <div class="pool-name">{{ w.title }}</div>
                <el-button
                  size="small"
                  @click="addWidget(w.id)"
                  >+ 添加</el-button
                >
              </div>
            </div>
          </div>
        </div>
      </section>

      <RoleSandboxPreview
        v-if="editingRole"
        :role-code="selectedRole"
        :role-label="roleLabel(selectedRole)"
        :role-config="editingRole"
        :modules="localModules"
        :widget-catalog="uiConfig.widgetCatalog"
        @open-role="openRolePage"
      />
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, watch, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { uiConfigAPI } from '@/api/uiConfig';
import { useUiConfigStore } from '@/stores/uiConfig';
import RoleSandboxPreview from '@/components/system/RoleSandboxPreview.vue';

const ROLE_OPTIONS = [
  { code: 'sales', label: '业务销售' },
  { code: 'operator', label: '操作单证' },
  { code: 'finance', label: '财务结算' },
  { code: 'manager', label: '经理特批' },
  { code: 'admin', label: '管理员' },
];

const MENU_OPTIONS = [
  { key: 'role_home', label: '岗位工作台' },
  { key: 'quotations', label: '报价管理' },
  { key: 'orders', label: '海运订单' },
  { key: 'customers', label: '客户管理' },
  { key: 'suppliers', label: '供应商' },
  { key: 'finance', label: '财务总账' },
  { key: 'finance_statement', label: '对账单' },
  { key: 'finance_invoices', label: '发票管理' },
  { key: 'finance_profit', label: '毛利与账龄' },
  { key: 'import', label: '数据导入' },
  { key: 'system', label: '系统设置' },
  { key: 'admin_modules', label: '模块装配' },
];

const TAB_OPTIONS = [
  { key: 'overview', label: '概览与节点' },
  { key: 'booking', label: '订舱/配载/箱封号' },
  { key: 'bl', label: '提单/报关/单证' },
  { key: 'finance', label: '应收应付费用' },
  { key: 'release', label: '放单与交付' },
];

const router = useRouter();
const uiConfig = useUiConfigStore();
const saving = ref(false);
const selectedRole = ref('operator');
const localModules = reactive({});
const editingRole = ref(null);

const roleLabel = (code) => ROLE_OPTIONS.find((r) => r.code === code)?.label || code;
const widgetTitle = (id) => uiConfig.widgetCatalog.find((w) => w.id === id)?.title || id;

const availableWidgets = computed(() =>
  uiConfig.widgetCatalog.filter((w) => !(editingRole.value?.widgets || []).includes(w.id))
);

function syncLocalModules() {
  Object.keys(uiConfig.modules).forEach((k) => {
    localModules[k] = uiConfig.modules[k];
  });
}

function loadEditingRole() {
  const src = uiConfig.roles[selectedRole.value] || {};
  editingRole.value = {
    homeRoute: src.homeRoute || '/orders',
    hideProfit: Boolean(src.hideProfit),
    menus: [...(src.menus || [])],
    widgets: [...(src.widgets || [])],
    orderTabs: [...(src.orderTabs || [])],
  };
}

watch(selectedRole, loadEditingRole);

function addWidget(id) {
  if (editingRole.value && !editingRole.value.widgets.includes(id)) {
    editingRole.value.widgets.push(id);
  }
}

function removeWidget(id) {
  if (editingRole.value) {
    editingRole.value.widgets = editingRole.value.widgets.filter((x) => x !== id);
  }
}

async function onToggleModule(mod, val) {
  try {
    await uiConfigAPI.saveModules({ ...localModules, [mod.id]: val });
    await uiConfig.refresh();
    syncLocalModules();
    ElMessage.success(`${mod.name} 已${val ? '启用' : '停用'}（全站热同步生效）`);
  } catch (e) {
    if (e.message?.includes('待审批放单')) {
      try {
        await ElMessageBox.confirm(e.message, '停用放单风控锁确认', { type: 'warning' });
        await uiConfigAPI.saveModules({
          ...localModules,
          [mod.id]: val,
          forceDisableReleaseLock: true,
        });
        await uiConfig.refresh();
        syncLocalModules();
        ElMessage.success('已强制停用放单风控锁模块');
        return;
      } catch {
        // cancelled
      }
    }
    localModules[mod.id] = !val;
  }
}

async function saveRole() {
  if (!editingRole.value) return;
  saving.value = true;
  try {
    await uiConfigAPI.saveRole(selectedRole.value, editingRole.value);
    await uiConfig.refresh();
    ElMessage.success(`已保存「${roleLabel(selectedRole.value)}」岗位装配并广播`);
  } finally {
    saving.value = false;
  }
}

async function onReset() {
  await ElMessageBox.confirm('确认恢复全部 8 大模块开关与 5 大岗位默认预设吗？', '恢复默认', {
    type: 'warning',
  });
  saving.value = true;
  try {
    await uiConfigAPI.reset();
    await uiConfig.refresh();
    syncLocalModules();
    loadEditingRole();
    ElMessage.success('已恢复系统默认预设');
  } finally {
    saving.value = false;
  }
}

async function openRolePage(code) {
  await uiConfig.setActiveRole(code);
  router.push(uiConfig.homeRoute || '/dashboard');
}

onMounted(async () => {
  await uiConfig.refresh();
  syncLocalModules();
  loadEditingRole();
});
</script>

<style scoped>
.assembly-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.page-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}
.page-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-muted);
}
.head-actions {
  display: flex;
  gap: 8px;
}
.section-label {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 8px;
}
.mod-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}
.mod-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 12px 14px;
  min-width: 0;
}
.mod-card.disabled {
  opacity: 0.7;
}
.mod-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 6px;
}
.mod-name {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 4px;
}
.mod-desc {
  font-size: 11.5px;
  color: var(--text-muted);
  line-height: 1.45;
}
.split-grid {
  display: grid;
  grid-template-columns: 7fr 5fr;
  gap: 14px;
  align-items: start;
}
@media (max-width: 1100px) {
  .split-grid {
    grid-template-columns: 1fr;
  }
}
.assembler-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
}
.card-head {
  padding: 12px 16px;
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.card-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}
.card-body {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.mask-row {
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--warning-soft);
  border: 1px solid var(--warning);
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
}
.mask-row .sub {
  font-size: 11.5px;
  color: var(--text-secondary);
  margin-top: 2px;
}
.cfg-title {
  font-size: 12.5px;
  font-weight: 600;
  margin-bottom: 6px;
}
.widget-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.w-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 10px;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  font-size: 12.5px;
}
.pool-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.pool-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
  font-size: 12px;
}
.pool-name {
  font-weight: 500;
}
</style>
