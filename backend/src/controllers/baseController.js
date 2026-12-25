const { Op } = require('sequelize');
const { ok, fail, getPagination, asyncHandler } = require('../utils/response');
const {
  scopedWhere,
  scopedFindOne,
  attachOwnership,
  hasScopeColumns,
} = require('../middleware/dataScope');
const events = require('../services/eventBus');

// 通用 CRUD 控制器工厂
// opts: { model, name, searchFields, includes, order, codePrefix, codeField, protectedFields, scoped }
// name：模块名（如 'customer'），用于自动发射 {name}.created/updated/deleted 事件
// scoped：启用数据隔离（要求模型具备 groupId/ownerId 字段）。list/get 按范围过滤，单条写操作校验可见性，create 自动归属。
// protectedFields：不允许用户通过 create/update/batch-update 写入的系统字段（防越权篡改存储路径等）
function crudController(opts) {
  const {
    model,
    name,
    searchFields = [],
    includes = [],
    order = [['id', 'DESC']],
    codePrefix,
    codeField,
    protectedFields = [],
    scoped = false,
    beforeWrite,
  } = opts;

  // 剔除受保护字段，防止用户通过请求体篡改存储路径/审计字段等
  function stripProtected(body) {
    const cleaned = { ...body };
    for (const k of protectedFields) delete cleaned[k];
    return cleaned;
  }

  // 反序列化 customFields：对象 → JSON 字符串（所有支持自定义字段的模型统一处理）
  function serializeCustomFields(body) {
    const cleaned = stripProtected(body);
    if (cleaned.customFields !== undefined && typeof cleaned.customFields === 'object') {
      cleaned.customFields = JSON.stringify(cleaned.customFields);
    }
    return cleaned;
  }

  const list = asyncHandler(async (req, res) => {
    const { page, pageSize, offset, limit } = getPagination(req.query);
    const where = {};
    // 精确字段过滤（跳过空值筛选）
    for (const key of Object.keys(req.query)) {
      if (['page', 'pageSize', 'keyword'].includes(key)) continue;
      const val = req.query[key];
      if (val === '' || val === undefined || val === null) continue;
      if (model.rawAttributes[key]) {
        where[key] = val;
      }
    }
    // 关键字模糊搜索
    if (req.query.keyword && searchFields.length) {
      where[Op.or] = searchFields.map((f) => ({ [f]: { [Op.like]: `%${req.query.keyword}%` } }));
    }
    // U5 修复：软删除模块支持 deleted=1 查看回收站（仅已删除记录）；默认仍只查未删除
    const isParanoid = !!model.rawAttributes.deletedAt;
    const trashView = isParanoid && req.query.deleted === '1';
    if (trashView) where.deletedAt = { [Op.ne]: null };
    // 数据隔离：列表仅返回用户可见范围
    const finalWhere = scoped ? await scopedWhere(req, where) : where;
    const { rows, count } = await model.findAndCountAll({
      where: finalWhere,
      include: includes,
      order,
      offset,
      limit,
      distinct: true,
      paranoid: trashView ? false : undefined,
    });
    ok(res, { list: rows, total: count, page, pageSize });
  });

  const get = asyncHandler(async (req, res) => {
    const item = scoped
      ? await scopedFindOne(req, model, { id: req.params.id }, includes)
      : await model.findByPk(req.params.id, { include: includes });
    if (!item) return fail(res, '记录不存在', 1, 404);
    ok(res, item);
  });

  const create = asyncHandler(async (req, res) => {
    const body = serializeCustomFields({ ...req.body });
    delete body.id;
    if (codePrefix && codeField && !body[codeField]) {
      const { genCode } = require('../utils/response');
      body[codeField] = genCode(codePrefix);
    }
    // 数据隔离：创建时自动归属（未指定则取用户默认组/本人）
    if (scoped && hasScopeColumns(model)) await attachOwnership(req, body);
    if (beforeWrite) await beforeWrite(req, null, body);
    const item = await model.create(body);
    if (name) events.emit(`${name}.created`, { id: item.id, data: item.toJSON(), user: req.user });
    ok(res, item, '创建成功');
  });

  const update = asyncHandler(async (req, res) => {
    const item = scoped
      ? await scopedFindOne(req, model, { id: req.params.id }, includes)
      : await model.findByPk(req.params.id, { include: includes });
    if (!item) return fail(res, '记录不存在', 1, 404);
    const body = serializeCustomFields({ ...req.body });
    delete body.id;
    // P3.7 乐观锁：模型有 version 字段且请求携带 version 时校验；不带则保持兼容（跳过校验）
    if (model.rawAttributes.version && body.version !== undefined) {
      const clientVersion = Number(body.version);
      const currentVersion = Number(item.version || 0);
      if (clientVersion !== currentVersion) {
        return fail(res, '数据已被他人修改，请刷新后重试', 409, 409);
      }
      body.version = currentVersion + 1; // 更新后版本自增
    }
    if (beforeWrite) await beforeWrite(req, item, body);
    await item.update(body);
    if (name) events.emit(`${name}.updated`, { id: item.id, data: item.toJSON(), user: req.user });
    ok(res, item, '更新成功');
  });

  const remove = asyncHandler(async (req, res) => {
    const item = scoped
      ? await scopedFindOne(req, model, { id: req.params.id }, includes)
      : await model.findByPk(req.params.id, { include: includes });
    if (!item) return fail(res, '记录不存在', 1, 404);
    const itemId = item.id;
    const itemData = item.toJSON();
    if (beforeWrite) await beforeWrite(req, item);
    await item.destroy();
    if (name) events.emit(`${name}.deleted`, { id: itemId, data: itemData, user: req.user });
    ok(res, null, '删除成功');
  });

  // 批量删除：POST /:resource/batch-delete { ids: [] }
  const batchRemove = asyncHandler(async (req, res) => {
    const ids = parseIds(req.body.ids);
    if (!ids.length) return fail(res, '请先选择要删除的记录', 1, 400);
    const where = scoped
      ? await scopedWhere(req, { id: { [Op.in]: ids } })
      : { id: { [Op.in]: ids } };
    if (beforeWrite) {
      const items = await model.findAll({ where });
      await beforeWrite(req, items);
    }
    const count = await model.destroy({ where });
    ok(res, { deleted: count }, `已删除 ${count} 条记录`);
  });

  // 批量更新：POST /:resource/batch-update { ids: [], data: {} }
  // 常用于批量启用/停用、批量改状态等
  const batchUpdate = asyncHandler(async (req, res) => {
    const ids = parseIds(req.body.ids);
    if (!ids.length) return fail(res, '请先选择要更新的记录', 1, 400);
    const data = stripProtected({ ...req.body.data });
    delete data.id;
    const where = scoped
      ? await scopedWhere(req, { id: { [Op.in]: ids } })
      : { id: { [Op.in]: ids } };
    if (beforeWrite) {
      const items = await model.findAll({ where });
      await beforeWrite(req, items, data);
    }
    const result = await model.update(data, { where });
    const updated = Array.isArray(result) ? result[0] : result;
    ok(res, { updated }, `已更新 ${updated} 条记录`);
  });

  // 恢复软删除记录：POST /:resource/:id/restore（U5 修复：软删除有 UI 恢复入口）
  const restore = asyncHandler(async (req, res) => {
    if (!model.rawAttributes.deletedAt) return fail(res, '该模块不支持恢复', 1, 400);
    // L1 修复：恢复前叠加数据范围约束，防止跨组恢复软删除记录（列表/详情均有范围限制，恢复此前缺失）
    const where = scoped ? await scopedWhere(req, { id: req.params.id }) : { id: req.params.id };
    const item = await model.findOne({ where, paranoid: false });
    if (!item) return fail(res, '记录不存在', 1, 404);
    if (!item.deletedAt) return fail(res, '记录未删除，无需恢复', 1, 400);
    if (opts.beforeRestore) await opts.beforeRestore(req, item);
    await model.restore({ where: { id: item.id } });
    if (name) events.emit(`${name}.restored`, { id: item.id, data: item.toJSON(), user: req.user });
    ok(res, null, '已恢复');
  });

  return { list, get, create, update, remove, batchRemove, batchUpdate, restore };
}

// 解析请求中的 id 数组（兼容字符串/数组/逗号分隔）
function parseIds(input) {
  if (Array.isArray(input))
    return input.map((i) => Number(i)).filter((n) => Number.isInteger(n) && n > 0);
  if (typeof input === 'string')
    return input
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  return [];
}

module.exports = { crudController };
