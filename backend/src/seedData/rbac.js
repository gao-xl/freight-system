'use strict';

// RBAC 种子数据（共享）：权限点 + 内置角色 + 角色权限映射
// 供三处复用：启动自检 bootstrap（空表时幂等预置）、init-db.js、seed.js（演示库重建）
// 与 seed.js 保持同源：任何权限点/角色变更都应改这里，避免多份定义漂移

const addPerms = (module, actions, nameFn) => {
  const PERMS = [];
  for (const a of actions)
    PERMS.push({ module, action: a, name: nameFn(a), code: `${module}:${a}` });
  return PERMS;
};

// 全量权限点（code = module:action）
function buildPermissions() {
  const PERMS = [];
  PERMS.push(...addPerms('auth', ['read'], () => '登录/认证'));
  PERMS.push(...addPerms('dashboard', ['read'], () => '查看看板'));
  PERMS.push(
    ...addPerms(
      'customer',
      ['create', 'read', 'update', 'delete'],
      (a) => `${{ create: '新建', read: '查看', update: '编辑', delete: '删除' }[a]}客户`
    )
  );
  PERMS.push(
    ...addPerms(
      'supplier',
      ['create', 'read', 'update', 'delete'],
      (a) => `${{ create: '新建', read: '查看', update: '编辑', delete: '删除' }[a]}供应商`
    )
  );
  PERMS.push(
    ...addPerms(
      'order',
      ['create', 'read', 'update', 'delete', 'approve'],
      (a) =>
        `${{ create: '新建', read: '查看', update: '编辑', delete: '删除', approve: '审批' }[a]}订单`
    )
  );
  PERMS.push(
    ...addPerms(
      'booking',
      ['create', 'read', 'update', 'delete'],
      (a) => `${{ create: '新建', read: '查看', update: '编辑', delete: '删除' }[a]}订舱`
    )
  );
  PERMS.push(
    ...addPerms(
      'customs',
      ['create', 'read', 'update', 'delete'],
      (a) => `${{ create: '新建', read: '查看', update: '编辑', delete: '删除' }[a]}报关`
    )
  );
  PERMS.push(
    ...addPerms(
      'document',
      ['create', 'read', 'update', 'delete'],
      (a) => `${{ create: '新建', read: '查看', update: '编辑', delete: '删除' }[a]}单证`
    )
  );
  PERMS.push(
    ...addPerms(
      'finance',
      ['create', 'read', 'update', 'delete', 'approve', 'close', 'lock', 'unlock'],
      (a) =>
        `${{ create: '新建', read: '查看', update: '编辑', delete: '删除', approve: '审批', close: '结账/扎帐', lock: '锁帐', unlock: '解锁' }[a]}财务`
    )
  );
  PERMS.push(
    ...addPerms(
      'quotation',
      ['create', 'read', 'update', 'delete', 'approve', 'convert'],
      (a) =>
        `${{ create: '新建', read: '查看', update: '编辑', delete: '删除', approve: '审批', convert: '转订单' }[a]}报价`
    )
  );
  PERMS.push(
    ...addPerms(
      'release',
      ['read', 'create', 'approve'],
      (a) => `${{ read: '查看', create: '申请', approve: '审批' }[a]}放单`
    )
  );
  PERMS.push(
    ...addPerms(
      'system',
      ['user', 'role', 'permission', 'audit', 'group', 'company', 'finance'],
      (a) =>
        `${{ user: '用户', role: '角色', permission: '权限', audit: '审计', group: '小组', company: '公司设置', finance: '发票号段' }[a]}管理`
    )
  );
  // 佣金/返佣模块权限（approve=财务确认进入总账）
  PERMS.push(
    ...addPerms(
      'commission',
      ['create', 'read', 'update', 'delete', 'approve'],
      (a) =>
        `${
          { create: '生成/新建', read: '查看', update: '调整', delete: '作废', approve: '确认' }[a]
        }佣金`
    )
  );
  // AI 替代人工服务权限
  PERMS.push(
    ...addPerms(
      'ai',
      ['use', 'manage'],
      (a) => ({ use: '使用 AI 辅助', manage: '管理 AI 配置与开关' })[a]
    )
  );
  // 业务自动化中心权限
  PERMS.push(
    ...addPerms(
      'automation',
      ['read', 'manage'],
      (a) => ({ read: '查看自动化规则', manage: '管理自动化规则与试跑' })[a]
    )
  );
  // 系统运维通配：备份/恢复、健康检查、自动化运行等 admin 专属接口统一走 system:*
  PERMS.push({
    module: 'system',
    action: '*',
    name: '系统运维（备份/恢复/健康检查/自动化）',
    code: 'system:*',
  });
  return PERMS;
}

// 内置角色（isSystem 不可删除；dataScope 决定数据隔离范围）
function buildRoles() {
  return [
    {
      code: 'admin',
      name: '管理员',
      description: '系统管理 + 全部业务权限',
      isSystem: true,
      dataScope: 'all',
    },
    {
      code: 'manager',
      name: '经理',
      description: '全部业务 + 审批 + 转订单',
      isSystem: true,
      dataScope: 'all',
    },
    {
      code: 'sales',
      name: '业务销售',
      description: '客户/报价/转订单 + 本人订单只读（无审批/删单）',
      isSystem: true,
      dataScope: 'self',
    },
    {
      code: 'operator',
      name: '操作员',
      description: '业务读写（无删除/审批/转订单）',
      isSystem: true,
      dataScope: 'group',
    },
    {
      code: 'finance',
      name: '财务',
      description: '财务读写 + 业务只读',
      isSystem: true,
      dataScope: 'all',
    },
    { code: 'viewer', name: '只读', description: '全部只读', isSystem: true, dataScope: 'group' },
  ];
}

// 角色权限映射（roleCode -> [permissionCode]），与 seed.js 同源
function buildRolePermissionMap(PERMS) {
  const actionGroup = (module, actions) =>
    PERMS.filter((p) => p.module === module && actions.includes(p.action)).map((p) => p.code);
  const allBusiness = ['customer', 'supplier', 'order', 'booking', 'customs', 'document'];
  const rw = ['create', 'read', 'update'];
  const crud = ['create', 'read', 'update', 'delete'];
  return {
    admin: PERMS.map((p) => p.code),
    manager: [
      ...allBusiness.flatMap((m) => actionGroup(m, crud)),
      ...actionGroup('order', ['approve']),
      ...actionGroup('finance', crud).concat(
        actionGroup('finance', ['approve', 'close', 'lock', 'unlock'])
      ),
      ...actionGroup('quotation', crud).concat(actionGroup('quotation', ['approve', 'convert'])),
      ...actionGroup('release', ['read', 'create', 'approve']),
      ...actionGroup('commission', crud).concat(actionGroup('commission', ['approve'])),
      ...actionGroup('dashboard', ['read']),
      ...actionGroup('ai', ['use']),
      ...actionGroup('automation', ['read']),
    ],
    sales: [
      ...actionGroup('customer', crud),
      ...actionGroup('quotation', crud).concat(actionGroup('quotation', ['convert'])),
      ...actionGroup('order', ['create', 'read']),
      ...actionGroup('booking', ['read']),
      ...actionGroup('commission', ['read']),
      ...actionGroup('release', ['read']),
      ...actionGroup('dashboard', ['read']),
      ...actionGroup('ai', ['use']),
    ],
    operator: [
      ...allBusiness.flatMap((m) => actionGroup(m, rw)),
      ...actionGroup('finance', ['read']),
      ...actionGroup('quotation', rw),
      ...actionGroup('commission', ['read', 'create']),
      ...actionGroup('release', ['read', 'create']), // 操作员可查看并申请放单；审批权保留给 manager
      ...actionGroup('dashboard', ['read']),
      ...actionGroup('ai', ['use']),
    ],
    finance: [
      ...allBusiness.flatMap((m) => actionGroup(m, ['read'])),
      ...actionGroup('finance', crud).concat(
        actionGroup('finance', ['approve', 'close', 'lock', 'unlock'])
      ),
      ...actionGroup('commission', crud).concat(actionGroup('commission', ['approve'])),
      ...actionGroup('quotation', ['read']),
      ...actionGroup('release', ['read']),
      ...actionGroup('dashboard', ['read']),
      ...actionGroup('ai', ['use']),
    ],
    viewer: [
      ...allBusiness.flatMap((m) => actionGroup(m, ['read'])),
      ...actionGroup('finance', ['read']),
      ...actionGroup('commission', ['read']),
      ...actionGroup('quotation', ['read']),
      ...actionGroup('release', ['read']),
      ...actionGroup('dashboard', ['read']),
    ],
  };
}

module.exports = { buildPermissions, buildRoles, buildRolePermissionMap };
