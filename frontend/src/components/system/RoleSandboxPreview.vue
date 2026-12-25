<template>
  <div class="sandbox-card">
    <div class="sandbox-head">
      <div>
        <h3 class="sandbox-title">{{ roleLabel }} · 实时预览沙箱</h3>
        <span class="sandbox-sub">同步模拟深海蓝侧栏、顶栏策略、首页组件与单票 Tab</span>
      </div>
    </div>
    <div class="mini-browser">
      <div class="mini-bar">
        <div class="dots"><i /><i /><i /></div>
        <span class="mono mini-url">{{ roleConfig.homeRoute }}</span>
      </div>
      <div class="mini-body">
        <div class="mini-side">
          <div class="mini-brand">LX Logix Lite</div>
          <div
            v-for="m in activeMenuLabels"
            :key="m"
            class="mini-nav"
          >
            {{ m }}
          </div>
        </div>
        <div class="mini-main">
          <div class="mini-top">
            <span>顶栏策略</span>
            <div class="mini-badges">
              <el-tag
                size="small"
                :type="modules.ai_copilot ? 'primary' : 'info'"
              >
                {{ modules.ai_copilot ? 'AI 开启' : 'AI 已停' }}
              </el-tag>
              <el-tag
                size="small"
                :type="roleConfig.hideProfit ? 'warning' : 'success'"
              >
                {{ roleConfig.hideProfit ? '毛利 *** 脱敏' : '毛利可见' }}
              </el-tag>
            </div>
          </div>
          <div class="mini-widgets">
            <div
              v-for="w in activeWidgets"
              :key="w.id"
              class="mini-w"
            >
              {{ w.title }}
            </div>
            <div
              v-if="!activeWidgets.length"
              class="mini-empty"
            >
              当前岗位暂无可见组件
            </div>
          </div>
          <div class="mini-tabs-wrap">
            <span class="mini-tabs-label">单票 Tab：</span>
            <el-tag
              v-for="t in activeTabLabels"
              :key="t"
              size="small"
              effect="plain"
              >{{ t }}</el-tag
            >
          </div>
        </div>
      </div>
    </div>
    <div class="sandbox-actions">
      <el-button
        type="primary"
        style="width: 100%"
        @click="$emit('open-role', roleCode)"
      >
        以「{{ roleLabel }}」视角打开真实页面 →
      </el-button>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';

const props = defineProps({
  roleCode: { type: String, required: true },
  roleLabel: { type: String, default: '' },
  roleConfig: { type: Object, required: true },
  modules: { type: Object, required: true },
  widgetCatalog: { type: Array, default: () => [] },
});
defineEmits(['open-role']);

const MENU_MAP = {
  role_home: '岗位工作台',
  quotations: '报价管理',
  orders: '海运订单',
  customers: '客户管理',
  suppliers: '供应商',
  finance: '财务总账',
  finance_statement: '对账单',
  finance_invoices: '发票管理',
  finance_profit: '毛利与账龄',
  import: '数据导入',
  system: '系统设置',
  admin_modules: '模块装配',
};

const TAB_MAP = {
  overview: '概览节点',
  booking: '订舱箱封',
  bl: '提单报关',
  finance: '应收应付',
  release: '放单交付',
};

const activeMenuLabels = computed(() =>
  (props.roleConfig.menus || [])
    .filter((k) => {
      if (k === 'quotations' && props.modules.quotations === false) return false;
      if (
        ['finance_statement', 'finance_invoices'].includes(k) &&
        props.modules.advanced_finance === false
      )
        return false;
      return true;
    })
    .map((k) => MENU_MAP[k] || k)
);

const activeWidgets = computed(() =>
  (props.roleConfig.widgets || [])
    .map((id) => props.widgetCatalog.find((w) => w.id === id))
    .filter((w) => w && props.modules[w.module] !== false)
);

const activeTabLabels = computed(() =>
  (props.roleConfig.orderTabs || [])
    .filter((t) => {
      if (t === 'bl' && props.modules.bl_customs === false) return false;
      if (t === 'release' && props.modules.release_lock === false) return false;
      return true;
    })
    .map((t) => TAB_MAP[t] || t)
);
</script>

<style scoped>
.sandbox-card {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  padding: 14px;
  position: sticky;
  top: 12px;
}
.sandbox-head {
  margin-bottom: 10px;
}
.sandbox-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
}
.sandbox-sub {
  font-size: 11.5px;
  color: var(--text-muted);
}
.mini-browser {
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  overflow: hidden;
  background: var(--bg-canvas);
}
.mini-bar {
  height: 26px;
  padding: 0 10px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dots {
  display: flex;
  gap: 4px;
}
.dots i {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--border-strong);
  display: block;
}
.mini-url {
  font-size: 10px;
  color: var(--text-muted);
}
.mini-body {
  display: flex;
  min-height: 270px;
}
.mini-side {
  width: 108px;
  flex-shrink: 0;
  background: #0b1528;
  color: #cbd5e1;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.mini-brand {
  font-size: 10px;
  font-weight: 700;
  color: #fff;
  padding: 0 4px 5px;
  border-bottom: 1px solid #1d2d4a;
}
.mini-nav {
  font-size: 10.5px;
  padding: 3px 6px;
  border-radius: 4px;
}
.mini-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.mini-top {
  padding: 6px 8px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
}
.mini-badges {
  display: flex;
  gap: 4px;
}
.mini-widgets {
  padding: 8px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  flex: 1;
  align-content: start;
}
.mini-w {
  padding: 7px 8px;
  border-radius: 5px;
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  font-size: 10.5px;
  font-weight: 600;
}
.mini-empty {
  grid-column: 1 / -1;
  text-align: center;
  font-size: 11px;
  color: var(--text-muted);
  padding: 18px 0;
}
.mini-tabs-wrap {
  padding: 7px 8px;
  border-top: 1px dashed var(--border-strong);
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  align-items: center;
}
.mini-tabs-label {
  font-size: 10px;
  color: var(--text-muted);
}
.sandbox-actions {
  margin-top: 10px;
}
</style>
