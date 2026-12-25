'use strict';

const { Op } = require('sequelize');

const config = require('../config');
const { getPermissions } = require('../services/permissionService');
const { getCachedScope, setCachedScope } = require('../services/authContextCache');
const { User, UserGroup, Group } = require('../models');

// 获取用户数据权限范围 + 可访问的 groupId 集合（带 30s 进程内缓存 + 单团队 TEAM_MODE=single 简化支持）
// 返回 { scope: 'all'|'group'|'self', groupIds: number[]|null, defaultGroupId: number|null }
async function resolveDataScope(userId) {
  const cached = getCachedScope(userId);
  if (cached) return cached;

  const user = await User.findByPk(userId, {
    include: [{ model: require('../models').Role, as: 'roles' }],
  });
  if (!user) return { scope: 'self', groupIds: [NaN], defaultGroupId: null };
  const roles = user.roles || [];
  const defaultGroupId = user.groupId ?? null;

  // 客户自助门户强隔离：在 TEAM_MODE=single 与角色遍历之前拦截，禁止越权提升为 all
  if (user.role === 'customer') {
    const out = {
      scope: 'customer',
      customerId: user.customerId || -1,
      groupIds: [],
      defaultGroupId: null,
    };
    return setCachedScope(userId, out);
  }

  // 管理员角色 code=admin 或含 * 权限 → all
  const perms = await getPermissions(userId);
  if (perms.includes('*')) {
    const out = { scope: 'all', groupIds: null, defaultGroupId };
    return setCachedScope(userId, out);
  }

  let scope = 'self';
  for (const r of roles) {
    if (r.dataScope === 'all') scope = 'all';
    else if (r.dataScope === 'group' && scope !== 'all') scope = 'group';
  }

  // 单团队简化模式（TEAM_MODE=single）：无需折腾建小组与绑组，“本组数据(group)”自动提升为全团队透明协同(all)，
  // 仅显式设为“仅本人数据(self)”的角色（如独立私海销售）保留本人隔离；底层 groupId 完整保留无损兼容未来切回 multi。
  if (config.teamMode === 'single') {
    const singleScope = roles.length === 0 ? 'all' : scope === 'group' ? 'all' : scope;
    const out = {
      scope: singleScope,
      groupIds: singleScope === 'all' ? null : defaultGroupId ? [defaultGroupId] : [],
      defaultGroupId,
    };
    return setCachedScope(userId, out);
  }

  // 计算用户所属组（含主组 + UserGroup 关联 + 作为组长的组）
  const groupIds = new Set();
  if (user.groupId) groupIds.add(user.groupId);
  const ugs = await UserGroup.findAll({ where: { userId } });
  for (const ug of ugs) groupIds.add(ug.groupId);
  const ownedGroups = await Group.findAll({ where: { ownerId: userId } });
  for (const g of ownedGroups) groupIds.add(g.id);

  const out = { scope, groupIds: [...groupIds], defaultGroupId };
  return setCachedScope(userId, out);
}

// 用接口密钥声明的归属把数据范围继续收窄（只能收紧，不能放宽）
// - 密钥填了 groupId：范围降到该小组；若绑定用户本身就只能看部分小组，还要落在其可见集合内
// - 密钥填了 ownerId：范围降到本人数据（创建密钥时已校验 ownerId 必须等于绑定用户）
// 两者都没填时保持用户原有范围，密钥等价于该用户的一个非交互式会话
function narrowScopeByApiKey(scope, apiKey) {
  if (!apiKey) return scope;
  let result = scope;
  if (apiKey.groupId != null) {
    const allowed =
      result.scope === 'all' || !result.groupIds || result.groupIds.includes(apiKey.groupId);
    // 密钥指定的小组不在用户可见范围内时，给出空集合而不是放行
    result = { scope: 'group', groupIds: allowed ? [apiKey.groupId] : [] };
  }
  if (apiKey.ownerId != null) {
    result = { scope: 'self', groupIds: result.groupIds || [] };
  }
  return result;
}

// B2 数据权限中间件：注入 req.dataScope，供查询层过滤
// usage: guard('order','read') 之后，或与 guard 组合
async function dataScope(req, res, next) {
  try {
    const resolved = await resolveDataScope(req.user.id);
    req.dataScope = narrowScopeByApiKey(resolved, req.apiKey);
    next();
  } catch (e) {
    next(e);
  }
}

// 获取（并缓存）当前请求的数据范围：路由中间件已注入则直接复用，否则解析一次
async function getScope(req) {
  if (req.dataScope) return req.dataScope;
  req.dataScope = await resolveDataScope(req.user.id);
  return req.dataScope;
}

// 通用数据范围 where 生成器：适用于任意具备 groupId/ownerId 字段的业务模型
// 入参为 req（含 req.user.id / req.dataScope），opts: { groupCol, ownerCol } 默认 groupId / ownerId
// 仅当用户非 all 范围时生效
async function scopedWhere(req, baseWhere = {}, opts = {}) {
  const userId = req.user.id;
  const groupCol = opts.groupCol || 'groupId';
  const ownerCol = opts.ownerCol || 'ownerId';
  const { scope, groupIds, customerId } = await getScope(req);
  if (scope === 'all') return baseWhere;
  const cond = { ...baseWhere };
  if (scope === 'customer') {
    // 客户门户 fail-closed 隔离：仅放行显式绑定本人 customerId 的查询，否则返回不可能命中的条件
    const targetCustomerId = Number(customerId) > 0 ? Number(customerId) : -1;
    const customerCol = opts.customerCol || 'customerId';
    if (opts.allowCustomerFilter !== false && opts.customerCol) {
      cond[customerCol] = targetCustomerId;
    } else {
      cond.id = -1;
    }
    return cond;
  }
  if (scope === 'group') {
    const includeUngrouped =
      opts.includeUngrouped === true || process.env.DATA_SCOPE_INCLUDE_UNGROUPED === 'true';
    const groupFilter = Array.isArray(groupIds) && groupIds.length ? { [Op.in]: groupIds } : -1;
    if (includeUngrouped) {
      cond[Op.and] = [
        ...(cond[Op.and] ? (Array.isArray(cond[Op.and]) ? cond[Op.and] : [cond[Op.and]]) : []),
        { [Op.or]: [{ [groupCol]: groupFilter }, { [groupCol]: null }] },
      ];
    } else {
      cond[Op.and] = [
        ...(cond[Op.and] ? (Array.isArray(cond[Op.and]) ? cond[Op.and] : [cond[Op.and]]) : []),
        { [groupCol]: groupFilter },
      ];
    }
  } else if (scope === 'self') {
    cond[ownerCol] = userId;
  }
  return cond;
}

// 通用单条可见性查询：在已有 where（如 { id }）上叠加范围约束
async function scopedFindOne(req, model, where, include) {
  const scoped = await scopedWhere(req, where);
  return model.findOne({ where: scoped, include });
}

// 通用创建归属：为 body 自动补 groupId/ownerId（未指定时）
// L4 修复：归属的小组以服务端解析的用户所属组为准，不信任客户端传入的 groupId——
// 避免把新建记录归属到非本组/越权小组，造成数据隔离被绕过或数据归属混乱。
async function attachOwnership(req, body) {
  const scopeInfo = await getScope(req);
  const { scope, groupIds } = scopeInfo;
  let groupId = scopeInfo.defaultGroupId ?? null;
  if (groupId === undefined) {
    const me = await User.findByPk(req.user.id, { attributes: ['id', 'groupId'] });
    groupId = me?.groupId ?? null;
  }
  if (body.groupId != null) {
    const requested = Number(body.groupId);
    // all 范围可指定任意小组；否则必须落在用户可见小组集合内，越界则回退到默认组
    if (scope === 'all' || (groupIds && groupIds.includes(requested))) {
      groupId = requested;
    }
  }
  body.groupId = groupId;
  if (!body.ownerId) body.ownerId = req.user.id;
  return body;
}

// 判断模型是否具备数据隔离字段（groupId 或 ownerId）
function hasScopeColumns(model) {
  return !!(model.rawAttributes && (model.rawAttributes.groupId || model.rawAttributes.ownerId));
}

// 生成订单列表查询的 where 约束（在已有 where 上扩展）
// 入参为 req（含 req.user.id / req.dataScope）
async function buildOrderScopeWhere(req, baseWhere = {}) {
  return scopedWhere(req, baseWhere);
}

// 便捷组合：鉴权 + 数据权限
const scoped = (module, action) => [dataScope];
// 注意：dataScope 需在 query 前运行，且 authRequired 在前

module.exports = {
  resolveDataScope,
  narrowScopeByApiKey,
  dataScope,
  getScope,
  scopedWhere,
  scopedFindOne,
  attachOwnership,
  hasScopeColumns,
  buildOrderScopeWhere,
  scoped,
};
