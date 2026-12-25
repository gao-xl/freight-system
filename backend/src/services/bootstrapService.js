'use strict';

// 启动自检（ensureBootstrap）：空表时幂等预置基础数据，绝不触碰已有数据
// 职责：
//   1. RBAC：按"缺什么补什么"幂等播种权限点 / 角色 / 角色权限映射
//   2. FlowNodes：幂等补齐 FCL 进出口流程节点模板
//   3. ExchangeRates：按当月首日口径幂等补齐 BASE_EXCHANGE_RATES
//   4. 可选向导预设（seedDefaultPorts / seedDefaultFeeTemplates）
//   5. Users 空：ADMIN_INIT_PASSWORD 创建强制改密 admin；否则等待 /onboarding Step 1 创建
const bcrypt = require('bcryptjs');
const {
  User,
  Role,
  Permission,
  RolePermission,
  ExchangeRate,
  FlowNode,
  PortMaster,
  FeeTemplate,
  AiModuleConfig,
  AutomationRule,
} = require('../models');
const {
  AI_MODULES,
  GLOBAL_CONFIG_CODE,
  DEFAULT_GLOBAL_POLICY,
} = require('../domains/ai/aiConstants');
const {
  AUTOMATION_CHANNELS_CODE,
  DEFAULT_CHANNELS_CONFIG,
  AUTOMATION_RULES,
} = require('../domains/automation/automationConstants');
const { buildPermissions, buildRoles, buildRolePermissionMap } = require('../seedData/rbac');
const {
  DEFAULT_FLOW_NODES,
  DEFAULT_PORTS,
  BASE_EXCHANGE_RATES,
  DEFAULT_FCL_FEE_TEMPLATES,
} = require('../seedData/referenceData');
const { invalidate } = require('./permissionService');
const { logger } = require('../utils/logger');
const config = require('../config');

function currentMonthStart() {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

// 预置 RBAC：按"缺什么补什么"独立幂等播种
async function seedRbac() {
  const [permCount] = await Promise.all([Permission.count()]);
  const PERMS = buildPermissions();

  // 1) 权限点
  let perms = await Permission.findAll({ raw: true });
  if (permCount === 0) {
    await Permission.bulkCreate(PERMS);
    perms = await Permission.findAll({ raw: true });
    logger.info(`[BOOTSTRAP] 预置权限点 ${perms.length} 个`);
  } else {
    const existingCodes = new Set(perms.map((p) => p.code));
    const missing = PERMS.filter((p) => !existingCodes.has(p.code));
    if (missing.length) {
      await Permission.bulkCreate(missing);
      perms = await Permission.findAll({ raw: true });
      logger.info(`[BOOTSTRAP] 补齐缺失权限点 ${missing.length} 个`);
    }
  }

  // 2) 角色（按"缺什么补什么"幂等补齐内置角色如 sales 及默认 workbenchConfig）
  const { DEFAULT_ROLE_WORKBENCH_CONFIGS } = require('./uiConfigService');
  const allBuiltinRoles = buildRoles();
  let roles = await Role.findAll({ raw: true });
  if (roles.length === 0) {
    await Role.bulkCreate(
      allBuiltinRoles.map((r) => ({
        ...r,
        workbenchConfig: DEFAULT_ROLE_WORKBENCH_CONFIGS[r.code] || null,
      }))
    );
    roles = await Role.findAll({ raw: true });
    logger.info(`[BOOTSTRAP] 预置角色 ${roles.length} 个`);
  } else {
    const existingRoleCodes = new Set(roles.map((r) => r.code));
    const missingRoles = allBuiltinRoles.filter((r) => !existingRoleCodes.has(r.code));
    if (missingRoles.length) {
      await Role.bulkCreate(
        missingRoles.map((r) => ({
          ...r,
          workbenchConfig: DEFAULT_ROLE_WORKBENCH_CONFIGS[r.code] || null,
        }))
      );
      roles = await Role.findAll({ raw: true });
      logger.info(`[BOOTSTRAP] 补齐缺失内置角色 ${missingRoles.map((r) => r.code).join(',')}`);
    }
    for (const r of roles) {
      if (!r.workbenchConfig && DEFAULT_ROLE_WORKBENCH_CONFIGS[r.code]) {
        await Role.update(
          { workbenchConfig: DEFAULT_ROLE_WORKBENCH_CONFIGS[r.code] },
          { where: { id: r.id } }
        );
      }
    }
  }

  // 3) 角色权限映射（含老库升级：新增权限点如 ai:use/ai:manage 时幂等补齐缺失映射）
  const existingRps = await RolePermission.findAll({
    attributes: ['roleId', 'permissionId'],
    raw: true,
  });
  const rpSet = new Set(existingRps.map((r) => `${r.roleId}:${r.permissionId}`));
  const permByCode = Object.fromEntries(perms.map((p) => [p.code, p.id]));
  const roleByCode = Object.fromEntries(roles.map((r) => [r.code, r.id]));
  const map = buildRolePermissionMap(PERMS);
  const missingRps = [];
  for (const [roleCode, codes] of Object.entries(map)) {
    const roleId = roleByCode[roleCode];
    if (!roleId) continue;
    for (const code of codes) {
      const permId = permByCode[code];
      if (permId && !rpSet.has(`${roleId}:${permId}`)) {
        missingRps.push({ roleId, permissionId: permId });
      }
    }
  }
  if (missingRps.length) {
    await RolePermission.bulkCreate(missingRps);
    invalidate();
    logger.info(`[BOOTSTRAP] 补齐角色权限映射 ${missingRps.length} 条`);
    return { seeded: existingRps.length === 0 };
  }

  invalidate();
  return { seeded: false };
}

// 幂等预置 AI 模块开关与全局预算策略
async function seedAiModules() {
  try {
    const existing = await AiModuleConfig.findAll({ attributes: ['moduleCode'], raw: true });
    const existingSet = new Set(existing.map((r) => r.moduleCode));
    const rows = [];
    if (!existingSet.has(GLOBAL_CONFIG_CODE)) {
      rows.push({
        moduleCode: GLOBAL_CONFIG_CODE,
        enabled: true,
        configJson: { ...DEFAULT_GLOBAL_POLICY },
      });
    }
    for (const mod of AI_MODULES) {
      if (!existingSet.has(mod.code)) {
        rows.push({
          moduleCode: mod.code,
          enabled: false,
          dualVerifyEnabled: false,
          dailyLimit: mod.defaultDailyLimit,
          configJson: {},
        });
      }
    }
    if (rows.length) {
      await AiModuleConfig.bulkCreate(rows);
      logger.info(`[BOOTSTRAP] 预置 AI 模块默认配置 ${rows.length} 条`);
    }
  } catch (e) {
    logger.warn('[BOOTSTRAP] AI 模块预置跳过（表可能尚未迁移）', { message: e.message });
  }
}

// 幂等预置业务自动化规则与推送渠道配置（默认全部关闭，由管理员审核开启）
async function seedAutomationRules() {
  try {
    const existing = await AutomationRule.findAll({ attributes: ['ruleCode'], raw: true });
    const existingSet = new Set(existing.map((r) => r.ruleCode));
    const rows = [];
    if (!existingSet.has(AUTOMATION_CHANNELS_CODE)) {
      rows.push({
        ruleCode: AUTOMATION_CHANNELS_CODE,
        name: '全局推送渠道配置',
        category: 'scheduled',
        enabled: true,
        configJson: { ...DEFAULT_CHANNELS_CONFIG },
      });
    }
    for (const rule of AUTOMATION_RULES) {
      if (!existingSet.has(rule.ruleCode)) {
        rows.push({
          ruleCode: rule.ruleCode,
          name: rule.name,
          category: rule.category,
          enabled: false,
          cronExpr: rule.defaultCron || null,
          eventName: rule.eventName || null,
          configJson: { ...(rule.defaultConfig || {}) },
        });
      }
    }
    if (rows.length) {
      await AutomationRule.bulkCreate(rows);
      logger.info(`[BOOTSTRAP] 预置自动化规则 ${rows.length} 条`);
    }
  } catch (e) {
    logger.warn('[BOOTSTRAP] 自动化规则预置跳过（表可能尚未迁移）', { message: e.message });
  }
}

// 幂等预置 FCL 进出口流程节点模板
async function seedFlowNodes() {
  const existing = await FlowNode.findAll({ attributes: ['bizType', 'nodeCode'], raw: true });
  const existingSet = new Set(existing.map((n) => `${n.bizType}:${n.nodeCode}`));
  const missing = DEFAULT_FLOW_NODES.filter((n) => !existingSet.has(`${n.bizType}:${n.nodeCode}`));
  if (!missing.length) return { added: 0, total: existing.length };
  await FlowNode.bulkCreate(missing);
  logger.info(`[BOOTSTRAP] 补齐 FCL 流程节点 ${missing.length} 条`);
  return { added: missing.length, total: existing.length + missing.length };
}

// 预置当月基准汇率（月固定汇率口径：rateDate 为当月首日 YYYY-MM-01）
async function seedBaseRates() {
  const monthStart = currentMonthStart();
  const existing = await ExchangeRate.findAll({
    where: { rateDate: monthStart },
    attributes: ['baseCurrency', 'targetCurrency'],
    raw: true,
  });
  const rateSet = new Set(existing.map((r) => `${r.baseCurrency}:${r.targetCurrency}`));
  const missing = BASE_EXCHANGE_RATES.filter(
    (r) => !rateSet.has(`${r.baseCurrency}:${r.targetCurrency}`)
  ).map((r) => ({ ...r, rateDate: monthStart }));
  if (!missing.length) return false;
  await ExchangeRate.bulkCreate(missing);
  logger.info(`[BOOTSTRAP] 预置当期基础汇率 ${missing.length} 条 (${monthStart})`);
  return true;
}

// 幂等补齐常用海运港口主数据（供开箱向导 Step 3 按需触发）
async function seedDefaultPorts() {
  const existing = await PortMaster.findAll({ attributes: ['code', 'name'], raw: true });
  const codes = new Set(existing.map((p) => p.code).filter(Boolean));
  const names = new Set(existing.map((p) => p.name).filter(Boolean));
  const missing = DEFAULT_PORTS.filter((p) => !codes.has(p.code) && !names.has(p.name));
  if (missing.length) {
    await PortMaster.bulkCreate(missing);
    logger.info(`[BOOTSTRAP] 补齐常用海运港口 ${missing.length} 个`);
  }
  const total = await PortMaster.count();
  return { added: missing.length, total };
}

// 幂等补齐 FCL 进出口标准费用模板（供开箱向导 Step 3 按需触发）
async function seedDefaultFeeTemplates() {
  const existing = await FeeTemplate.findAll({ attributes: ['name'], raw: true });
  const names = new Set(existing.map((t) => t.name));
  const missing = DEFAULT_FCL_FEE_TEMPLATES.filter((t) => !names.has(t.name)).map((t) => ({
    name: t.name,
    remark: t.remark,
    items: JSON.stringify(t.items),
    groupId: null,
    ownerId: null,
  }));
  if (missing.length) {
    await FeeTemplate.bulkCreate(missing);
    logger.info(`[BOOTSTRAP] 补齐 FCL 标准费用模板 ${missing.length} 套`);
  }
  const total = await FeeTemplate.count();
  return { added: missing.length, total };
}

// 创建默认 admin（仅 ADMIN_INIT_PASSWORD 路径；创建后 mustChangePassword=true 首登强制改密）
async function createDefaultAdmin() {
  const adminRole = await Role.findOne({ where: { code: 'admin' } });
  const user = await User.create({
    username: 'admin',
    name: '系统管理员',
    role: 'admin',
    password: bcrypt.hashSync(config.adminInitPassword, 10),
    status: 'active',
    mustChangePassword: true,
  });
  if (adminRole) {
    const UserRole = require('../models/UserRole');
    await UserRole.create({ userId: user.id, roleId: adminRole.id });
  }
  invalidate(user.id);
  logger.info('[BOOTSTRAP] 已创建默认管理员 admin（ADMIN_INIT_PASSWORD 路径，首登须改密）');
  return user;
}

// 启动自检总入口
async function ensureBootstrap() {
  const result = await seedRbac();
  await seedFlowNodes();
  await seedBaseRates();
  await seedAiModules();
  await seedAutomationRules();

  const userCount = await User.count();
  if (userCount > 0) {
    return { needsSetup: false, hasAdmin: true, rbacSeeded: result.seeded };
  }
  if (config.adminInitPassword) {
    await createDefaultAdmin();
    return { needsSetup: false, hasAdmin: true, rbacSeeded: result.seeded };
  }
  logger.info('[BOOTSTRAP] 尚无用户：等待首次访问创建管理员（/onboarding）');
  return { needsSetup: true, hasAdmin: false, rbacSeeded: result.seeded };
}

// 轻量状态查询（供 GET /api/system/init-status）
async function getInitStatus() {
  const userCount = await User.count();
  return {
    needsSetup: userCount === 0,
    hasAdmin: userCount > 0,
  };
}

module.exports = {
  ensureBootstrap,
  getInitStatus,
  seedRbac,
  seedFlowNodes,
  seedBaseRates,
  seedBaseRate: seedBaseRates,
  seedDefaultPorts,
  seedDefaultFeeTemplates,
};
