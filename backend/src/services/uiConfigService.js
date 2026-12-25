'use strict';

// 模块化装配中心与岗位工作台配置服务（v1.2）
// 职责：
//  1. 维护全局 8 大业务/AI 模块启停（持久化于 CompanyProfiles.moduleConfig）
//  2. 维护各岗位工作台配置（持久化于 Roles.workbenchConfig：homeRoute/hideProfit/menus/widgets/orderTabs）
//  3. 解析请求生效的激活角色（X-Active-Role 校验归属，防止普通用户越权切到未授权岗位）
//  4. 维护单调递增的 uiConfigVersion，支持响应头 X-UI-Config-Version 驱动全站无感热同步

const { CompanyProfile, Role, UserRole, ReleaseRecord } = require('../models');
const { TtlCache } = require('../core/ttlCache');
const auditService = require('../core/auditService');
const events = require('./eventBus');
const clusterSync = require('./clusterSync');

const GLOBAL_MODULES = [
  {
    id: 'orders_core',
    name: '海运整箱订单底座',
    locked: true,
    enabled: true,
    tag: '核心底座',
    roles: '全岗位',
    desc: 'FCL 订单建档、订舱配载、ISO6346 箱封号与船期节点主干',
  },
  {
    id: 'crm_suppliers',
    name: '客户与供应商档案',
    locked: true,
    enabled: true,
    tag: '核心底座',
    roles: '销售/操作/财务',
    desc: '货主授信额度、账期管控及船司/车队/报关行名录',
  },
  {
    id: 'quotations',
    name: '商务报价与运价库',
    locked: false,
    enabled: true,
    tag: '业务扩展',
    roles: '销售/经理',
    desc: '20GP/40GP/40HQ 阶梯运价试算、客户报价单与一键转订单',
  },
  {
    id: 'bl_customs',
    name: '提单单证与报关协同',
    locked: false,
    enabled: true,
    tag: '操作扩展',
    roles: '操作/财务',
    desc: 'SI 补料对单、MBL/HBL 签发方式管控及海关报关放行跟踪',
  },
  {
    id: 'release_lock',
    name: '放单风控与财务锁',
    locked: false,
    enabled: true,
    tag: '风控锁控',
    roles: '操作/财务/经理',
    desc: '未核销严禁电放/正本放单、超授信经理特批及大额 2FA 验证',
  },
  {
    id: 'advanced_finance',
    name: '高级财务（对账/发票/扎帐）',
    locked: false,
    enabled: true,
    tag: '财务扩展',
    roles: '财务/经理',
    desc: '多币种客户月结对账单 SOA、发票号段管理与会计期关账锁',
  },
  {
    id: 'ai_copilot',
    name: 'AI 智能识单替身套件',
    locked: false,
    enabled: true,
    tag: 'AI 替身',
    roles: '全岗位',
    desc: 'AI 投递箱、识托书建单、识 S/O 与 SI 补料、交叉审单与识水单核销',
  },
  {
    id: 'alerts_webhook',
    name: '48h 四截预警与企微协同',
    locked: false,
    enabled: true,
    tag: '自动化',
    roles: '操作/经理',
    desc: '截 SI/截 VGM/截港/免箱期红黄灯倒计时与企微/钉钉群推送',
  },
];

const DEFAULT_MODULE_CONFIG = Object.fromEntries(GLOBAL_MODULES.map((m) => [m.id, true]));
const LOCKED_MODULE_IDS = new Set(GLOBAL_MODULES.filter((m) => m.locked).map((m) => m.id));
const MODULE_IDS = new Set(GLOBAL_MODULES.map((m) => m.id));

const ORDER_TAB_KEYS = ['overview', 'booking', 'bl', 'finance', 'release'];

const NAV_ITEM_KEYS = [
  'role_home',
  'quotations',
  'orders',
  'customers',
  'suppliers',
  'finance',
  'finance_statement',
  'finance_invoices',
  'finance_profit',
  'import',
  'system',
  'admin_modules',
];

const WIDGET_REGISTRY = [
  {
    id: 'sales_quick_quote',
    title: 'FCL 快捷查价试算器',
    module: 'quotations',
    ownerRole: 'sales',
    summary: '港口航线快查底价与对客毛利测算',
  },
  {
    id: 'sales_funnel',
    title: '待跟进询价与转化表',
    module: 'quotations',
    ownerRole: 'sales',
    summary: '报价有效期倒计时与一键转正式订单',
  },
  {
    id: 'sales_credit_watch',
    title: '客户授信额度水位',
    module: 'crm_suppliers',
    ownerRole: 'sales',
    summary: '重点货主授信使用率与超期风险提示',
  },
  {
    id: 'sales_route_rates',
    title: '本周主力航线底价动态',
    module: 'quotations',
    ownerRole: 'sales',
    summary: '美西/欧基/红海/东南亚舱位紧张度',
  },
  {
    id: 'ops_cutoff_radar',
    title: '48h 四截 & 免箱期红黄灯',
    module: 'alerts_webhook',
    ownerRole: 'operator',
    summary: '截 SI/VGM/截港倒计时与 AI 双语催单',
  },
  {
    id: 'ops_stage_pipeline',
    title: '整箱单票分步执行队列',
    module: 'orders_core',
    ownerRole: 'operator',
    summary: '待订舱/待录箱封/待签提单/待放单流转',
  },
  {
    id: 'ops_ai_inbox',
    title: 'AI 投递箱待认领单据',
    module: 'ai_copilot',
    ownerRole: 'operator',
    summary: '托书 PDF/S/O/装箱单识别与一键回填',
  },
  {
    id: 'ops_container_watch',
    title: '集装箱动态与 ISO6346 校验',
    module: 'orders_core',
    ownerRole: 'operator',
    summary: '提空箱、进港、装船及箱号校验状态',
  },
  {
    id: 'fin_aging_buckets',
    title: '应收账龄 5 桶与超期催收',
    module: 'orders_core',
    ownerRole: 'finance',
    summary: '未到期至 90 天+ 分桶敞口及重点催收',
  },
  {
    id: 'fin_ai_bank_slips',
    title: 'AI 银行水单智能认领池',
    module: 'ai_copilot',
    ownerRole: 'finance',
    summary: '多币种回单自动匹配订单号推荐核销',
  },
  {
    id: 'fin_release_audit',
    title: '放单财务锁核验队列',
    module: 'release_lock',
    ownerRole: 'finance',
    summary: '核查未收敞口与授信期，放行或转特批',
  },
  {
    id: 'fin_period_lock',
    title: 'SOA 对账单与会计期锁账',
    module: 'advanced_finance',
    ownerRole: 'finance',
    summary: '月结对账、电子发票开具与关账控制',
  },
  {
    id: 'mgr_special_approvals',
    title: '经理特批决策工作台',
    module: 'release_lock',
    ownerRole: 'manager',
    summary: '未收款电放/超授信/亏舱单/冲红解锁',
  },
  {
    id: 'mgr_route_profit',
    title: '主力航线箱量与毛利分析',
    module: 'orders_core',
    ownerRole: 'manager',
    summary: '美西/欧基/东南亚/红海双维条形对比',
  },
  {
    id: 'mgr_team_workload',
    title: '团队工作负载与准点率',
    module: 'orders_core',
    ownerRole: 'manager',
    summary: '操作人均在手票数与销售转化排行',
  },
  {
    id: 'mgr_risk_radar',
    title: '全司异常卡点风控雷达',
    module: 'alerts_webhook',
    ownerRole: 'manager',
    summary: '海关查验滞留/超免箱期/逾期账款',
  },
];

const WIDGET_IDS = new Set(WIDGET_REGISTRY.map((w) => w.id));

const DEFAULT_ROLE_WORKBENCH_CONFIGS = {
  sales: {
    homeRoute: '/workbench/sales',
    hideProfit: false,
    menus: ['role_home', 'quotations', 'orders', 'customers'],
    widgets: ['sales_quick_quote', 'sales_funnel', 'sales_credit_watch', 'sales_route_rates'],
    orderTabs: ['overview', 'booking', 'finance', 'release'],
  },
  operator: {
    homeRoute: '/workbench/operator',
    hideProfit: true,
    menus: ['role_home', 'orders', 'customers', 'suppliers', 'import'],
    widgets: ['ops_cutoff_radar', 'ops_stage_pipeline', 'ops_ai_inbox', 'ops_container_watch'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
  finance: {
    homeRoute: '/workbench/finance',
    hideProfit: false,
    menus: [
      'role_home',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'orders',
      'customers',
      'suppliers',
    ],
    widgets: ['fin_aging_buckets', 'fin_ai_bank_slips', 'fin_release_audit', 'fin_period_lock'],
    orderTabs: ['overview', 'finance', 'release', 'bl'],
  },
  manager: {
    homeRoute: '/workbench/manager',
    hideProfit: false,
    menus: [
      'role_home',
      'quotations',
      'orders',
      'customers',
      'suppliers',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'import',
    ],
    widgets: ['mgr_special_approvals', 'mgr_route_profit', 'mgr_team_workload', 'mgr_risk_radar'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
  admin: {
    homeRoute: '/system/modules',
    hideProfit: false,
    menus: [
      'admin_modules',
      'role_home',
      'quotations',
      'orders',
      'customers',
      'suppliers',
      'finance',
      'finance_statement',
      'finance_invoices',
      'finance_profit',
      'import',
      'system',
    ],
    widgets: ['mgr_special_approvals', 'ops_cutoff_radar', 'fin_aging_buckets'],
    orderTabs: ['overview', 'booking', 'bl', 'finance', 'release'],
  },
  viewer: {
    homeRoute: '/orders',
    hideProfit: true,
    menus: ['orders', 'customers'],
    widgets: [],
    orderTabs: ['overview', 'booking'],
  },
};

const PREVIEWABLE_ROLES = ['admin', 'manager', 'sales', 'operator', 'finance'];
const ROLE_LABELS = {
  admin: '系统管理员',
  manager: '经理审批/经营岗',
  sales: '业务销售岗',
  operator: '海运操作单证岗',
  finance: '财务结算岗',
  viewer: '只读访客',
};

const cache = new TtlCache({ defaultTtlMs: 30000 });
let uiConfigVersion = Date.now();

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function getUiConfigVersion() {
  return uiConfigVersion;
}

function invalidateUiConfigCache() {
  cache.clear();
}

function syncRemoteVersion(version) {
  const numeric = Number(version);
  if (Number.isFinite(numeric) && numeric > 0) {
    uiConfigVersion = Math.max(uiConfigVersion, numeric);
  }
  invalidateUiConfigCache();
}

function bumpUiConfigVersion(meta = {}) {
  uiConfigVersion = Math.max(uiConfigVersion + 1, Date.now());
  invalidateUiConfigCache();
  events.emit('system.ui_config_updated', { version: uiConfigVersion, ...meta });
  clusterSync.publish('ui.config', { version: uiConfigVersion }).catch(() => {});
  return uiConfigVersion;
}

clusterSync.subscribe('ui.config', (payload) => {
  syncRemoteVersion(payload?.version);
});

function normalizeModuleConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...DEFAULT_MODULE_CONFIG };
  for (const key of MODULE_IDS) {
    if (LOCKED_MODULE_IDS.has(key)) {
      out[key] = true;
    } else if (typeof src[key] === 'boolean') {
      out[key] = src[key];
    }
  }
  return out;
}

function filterAllowedKeys(arr, allowedSet, fallback) {
  if (!Array.isArray(arr)) return clone(fallback);
  const seen = new Set();
  const res = [];
  for (const item of arr) {
    const k = String(item || '').trim();
    if (allowedSet.has(k) && !seen.has(k)) {
      seen.add(k);
      res.push(k);
    }
  }
  return res;
}

function normalizeRoleWorkbenchConfig(roleCode, raw) {
  const base = DEFAULT_ROLE_WORKBENCH_CONFIGS[roleCode] || DEFAULT_ROLE_WORKBENCH_CONFIGS.operator;
  const src = raw && typeof raw === 'object' ? raw : {};
  const allowedHomeRoutes = new Set([
    '/workbench/sales',
    '/workbench/operator',
    '/workbench/finance',
    '/workbench/manager',
    '/system/modules',
    '/orders',
    '/finance',
    '/customers',
    '/dashboard',
  ]);
  const homeRoute = allowedHomeRoutes.has(src.homeRoute) ? src.homeRoute : base.homeRoute;
  return {
    homeRoute,
    hideProfit: typeof src.hideProfit === 'boolean' ? src.hideProfit : base.hideProfit,
    menus: filterAllowedKeys(src.menus, new Set(NAV_ITEM_KEYS), base.menus),
    widgets: filterAllowedKeys(src.widgets, WIDGET_IDS, base.widgets),
    orderTabs: filterAllowedKeys(src.orderTabs, new Set(ORDER_TAB_KEYS), base.orderTabs),
  };
}

async function getModuleConfig() {
  const cached = cache.get('modules');
  if (cached) return cached;
  try {
    const profile = await CompanyProfile.findOne({ attributes: ['id', 'moduleConfig'] });
    const normalized = normalizeModuleConfig(profile?.moduleConfig);
    cache.set('modules', normalized);
    return normalized;
  } catch {
    return { ...DEFAULT_MODULE_CONFIG };
  }
}

async function isModuleEnabled(moduleKey) {
  if (!moduleKey || LOCKED_MODULE_IDS.has(moduleKey)) return true;
  const modules = await getModuleConfig();
  return modules[moduleKey] !== false;
}

async function getAllRoleWorkbenchConfigs() {
  const cached = cache.get('roles');
  if (cached) return cached;
  const out = {};
  for (const code of Object.keys(DEFAULT_ROLE_WORKBENCH_CONFIGS)) {
    out[code] = clone(DEFAULT_ROLE_WORKBENCH_CONFIGS[code]);
  }
  try {
    const rows = await Role.findAll({
      attributes: ['id', 'code', 'name', 'workbenchConfig', 'dataScope'],
      raw: true,
    });
    for (const r of rows) {
      out[r.code] = normalizeRoleWorkbenchConfig(r.code, r.workbenchConfig);
    }
    cache.set('roles', out);
  } catch {
    // 迁移未执行时优雅回退默认预设
  }
  return out;
}

async function getUserAssignedRoleCodes(user) {
  const set = new Set();
  if (user?.role) set.add(user.role);
  if (!user?.id) return [...set];
  try {
    const links = await UserRole.findAll({
      where: { userId: user.id },
      attributes: ['roleId'],
      raw: true,
    });
    if (links.length) {
      const roles = await Role.findAll({
        where: { id: links.map((l) => l.roleId) },
        attributes: ['code'],
        raw: true,
      });
      for (const r of roles) {
        if (r.code) set.add(r.code);
      }
    }
  } catch {
    // 兼容无数据库测试场景
  }
  return [...set];
}

async function resolveEffectiveUiContext(req) {
  if (req?._uiCtx) return req._uiCtx;
  const user = req?.user || {};
  const modules = await getModuleConfig();
  const roleConfigs = await getAllRoleWorkbenchConfigs();
  const assigned = await getUserAssignedRoleCodes(user);
  const isAdmin = user.role === 'admin' || assigned.includes('admin');
  const availableRoleCodes = isAdmin
    ? [...new Set([...PREVIEWABLE_ROLES, ...assigned])]
    : assigned.length
      ? assigned
      : ['viewer'];

  const headerRole = String(req?.headers?.['x-active-role'] || '').trim();
  let activeRole = user.role || availableRoleCodes[0] || 'viewer';
  if (headerRole && availableRoleCodes.includes(headerRole)) {
    activeRole = headerRole;
  } else if (!availableRoleCodes.includes(activeRole)) {
    activeRole = availableRoleCodes[0] || 'viewer';
  }

  const ctx = {
    version: uiConfigVersion,
    modules,
    activeRole,
    availableRoles: availableRoleCodes.map((code) => ({
      code,
      label: ROLE_LABELS[code] || code,
    })),
    roleConfig: roleConfigs[activeRole] || normalizeRoleWorkbenchConfig(activeRole, null),
    roleConfigs,
  };
  if (req) req._uiCtx = ctx;
  return ctx;
}

async function getClientUiConfig(req) {
  const ctx = await resolveEffectiveUiContext(req);
  const isAdmin = ctx.availableRoles.some((r) => r.code === 'admin');
  return {
    version: ctx.version,
    modules: ctx.modules,
    moduleCatalog: GLOBAL_MODULES,
    widgetCatalog: WIDGET_REGISTRY,
    orderTabKeys: ORDER_TAB_KEYS,
    navItemKeys: NAV_ITEM_KEYS,
    activeRole: ctx.activeRole,
    availableRoles: ctx.availableRoles,
    roleConfig: ctx.roleConfig,
    roles: isAdmin ? ctx.roleConfigs : { [ctx.activeRole]: ctx.roleConfig },
  };
}

async function updateModuleConfig(req, body = {}) {
  const current = await getModuleConfig();
  const next = { ...current };
  for (const key of MODULE_IDS) {
    if (LOCKED_MODULE_IDS.has(key)) {
      next[key] = true;
    } else if (typeof body[key] === 'boolean') {
      next[key] = body[key];
    }
  }

  if (current.release_lock && next.release_lock === false && !body.forceDisableReleaseLock) {
    const pendingCount = await ReleaseRecord.count({ where: { approvalStatus: 'pending' } });
    if (pendingCount > 0) {
      const err = new Error(`当前仍有 ${pendingCount} 票待审批放单申请，请先处理或二次确认停用`);
      err.status = 409;
      err.pendingReleaseCount = pendingCount;
      throw err;
    }
  }

  let profile = await CompanyProfile.findOne();
  if (!profile) {
    profile = await CompanyProfile.create({ companyName: '', moduleConfig: next });
  } else {
    await profile.update({ moduleConfig: next });
  }

  const version = bumpUiConfigVersion({ scope: 'modules', by: req.user?.username });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'system',
    action: 'update_ui_modules',
    targetId: profile.id,
    summary: `更新全局模块开关: ${
      Object.entries(next)
        .filter(([, v]) => !v)
        .map(([k]) => k)
        .join(',') || '全部启用'
    }`,
  });
  return { version, modules: next };
}

async function updateRoleWorkbenchConfig(req, roleCode, body = {}) {
  if (!ROLE_LABELS[roleCode] && !DEFAULT_ROLE_WORKBENCH_CONFIGS[roleCode]) {
    const existing = await Role.findOne({ where: { code: roleCode } });
    if (!existing) {
      const err = new Error(`角色不存在：${roleCode}`);
      err.status = 404;
      throw err;
    }
  }
  const normalized = normalizeRoleWorkbenchConfig(roleCode, body);
  const role = await Role.findOne({ where: { code: roleCode } });
  if (!role) {
    const err = new Error(`角色 ${roleCode} 尚未初始化`);
    err.status = 404;
    throw err;
  }
  await role.update({ workbenchConfig: normalized });
  const version = bumpUiConfigVersion({ scope: 'role', roleCode, by: req.user?.username });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'system',
    action: 'update_role_workbench',
    targetId: role.id,
    summary: `更新岗位 ${roleCode} 装配配置 (hideProfit=${normalized.hideProfit}, widgets=${normalized.widgets.length})`,
  });
  return { version, roleCode, roleConfig: normalized };
}

async function resetUiConfig(req) {
  const profile = await CompanyProfile.findOne();
  if (profile) {
    await profile.update({ moduleConfig: { ...DEFAULT_MODULE_CONFIG } });
  }
  const roles = await Role.findAll();
  for (const role of roles) {
    const preset = DEFAULT_ROLE_WORKBENCH_CONFIGS[role.code];
    if (preset) {
      await role.update({ workbenchConfig: clone(preset) });
    }
  }
  const version = bumpUiConfigVersion({ scope: 'reset', by: req.user?.username });
  await auditService.record({
    userId: req.user?.id,
    username: req.user?.username,
    module: 'system',
    action: 'reset_ui_config',
    summary: '恢复系统默认 8 大模块与 5 大岗位装配预设',
  });
  return {
    version,
    modules: { ...DEFAULT_MODULE_CONFIG },
    roles: clone(DEFAULT_ROLE_WORKBENCH_CONFIGS),
  };
}

module.exports = {
  GLOBAL_MODULES,
  DEFAULT_MODULE_CONFIG,
  LOCKED_MODULE_IDS,
  WIDGET_REGISTRY,
  ORDER_TAB_KEYS,
  NAV_ITEM_KEYS,
  DEFAULT_ROLE_WORKBENCH_CONFIGS,
  ROLE_LABELS,
  getUiConfigVersion,
  invalidateUiConfigCache,
  syncRemoteVersion,
  bumpUiConfigVersion,
  normalizeModuleConfig,
  normalizeRoleWorkbenchConfig,
  getModuleConfig,
  isModuleEnabled,
  getAllRoleWorkbenchConfigs,
  resolveEffectiveUiContext,
  getClientUiConfig,
  updateModuleConfig,
  updateRoleWorkbenchConfig,
  resetUiConfig,
};
