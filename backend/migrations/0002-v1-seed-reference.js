'use strict';

const { buildPermissions, buildRoles, buildRolePermissionMap } = require('../src/seedData/rbac');
const {
  DEFAULT_FLOW_NODES,
  DEFAULT_PORTS,
  BASE_EXCHANGE_RATES,
} = require('../src/seedData/referenceData');

module.exports = {
  async up(queryInterface, Sequelize) {
    const now = new Date();
    const monthStart = `${now.toISOString().slice(0, 7)}-01`;
    const qi = queryInterface;
    const { QueryTypes } = Sequelize;

    // 1. 幂等预置权限点与角色
    const perms = buildPermissions();
    const existingPerms = await qi.sequelize.query('SELECT id, code FROM "Permissions"', {
      type: QueryTypes.SELECT,
    });
    const permByCode = new Map(existingPerms.map((p) => [p.code, p.id]));
    const newPerms = perms
      .filter((p) => !permByCode.has(p.code))
      .map((p) => ({ ...p, createdAt: now, updatedAt: now }));
    if (newPerms.length) {
      await qi.bulkInsert('Permissions', newPerms);
      const refreshed = await qi.sequelize.query('SELECT id, code FROM "Permissions"', {
        type: QueryTypes.SELECT,
      });
      refreshed.forEach((p) => permByCode.set(p.code, p.id));
    }

    const roles = buildRoles();
    const existingRoles = await qi.sequelize.query('SELECT id, code FROM "Roles"', {
      type: QueryTypes.SELECT,
    });
    const roleByCode = new Map(existingRoles.map((r) => [r.code, r.id]));
    const newRoles = roles
      .filter((r) => !roleByCode.has(r.code))
      .map((r) => ({ ...r, createdAt: now, updatedAt: now }));
    if (newRoles.length) {
      await qi.bulkInsert('Roles', newRoles);
      const refreshedRoles = await qi.sequelize.query('SELECT id, code FROM "Roles"', {
        type: QueryTypes.SELECT,
      });
      refreshedRoles.forEach((r) => roleByCode.set(r.code, r.id));
    }

    const existingRP = await qi.sequelize.query(
      'SELECT "roleId", "permissionId" FROM "RolePermissions"',
      { type: QueryTypes.SELECT }
    );
    const rpSet = new Set(existingRP.map((r) => `${r.roleId}:${r.permissionId}`));
    const rpMap = buildRolePermissionMap(perms);
    const newRP = [];
    for (const [roleCode, codes] of Object.entries(rpMap)) {
      const roleId = roleByCode.get(roleCode);
      if (!roleId) continue;
      for (const code of codes) {
        const permissionId = permByCode.get(code);
        if (!permissionId || rpSet.has(`${roleId}:${permissionId}`)) continue;
        rpSet.add(`${roleId}:${permissionId}`);
        newRP.push({ roleId, permissionId, createdAt: now, updatedAt: now });
      }
    }
    if (newRP.length) await qi.bulkInsert('RolePermissions', newRP);

    // 2. 幂等预置 FCL 进出口流程节点模板
    const existingNodes = await qi.sequelize.query(
      'SELECT "bizType", "nodeCode" FROM "FlowNodes"',
      { type: QueryTypes.SELECT }
    );
    const nodeSet = new Set(existingNodes.map((n) => `${n.bizType}:${n.nodeCode}`));
    const newNodes = DEFAULT_FLOW_NODES.filter(
      (n) => !nodeSet.has(`${n.bizType}:${n.nodeCode}`)
    ).map((n) => ({ ...n, createdAt: now, updatedAt: now }));
    if (newNodes.length) await qi.bulkInsert('FlowNodes', newNodes);

    // 3. 幂等预置常见海运港口主数据
    const existingPorts = await qi.sequelize.query('SELECT code, name FROM "PortMasters"', {
      type: QueryTypes.SELECT,
    });
    const portCodes = new Set(existingPorts.map((p) => p.code));
    const portNames = new Set(existingPorts.map((p) => p.name));
    const newPorts = DEFAULT_PORTS.filter(
      (p) => !portCodes.has(p.code) && !portNames.has(p.name)
    ).map((p) => ({ ...p, createdAt: now, updatedAt: now }));
    if (newPorts.length) await qi.bulkInsert('PortMasters', newPorts);

    // 4. 幂等预置当期基础汇率
    const existingRates = await qi.sequelize.query(
      'SELECT "baseCurrency", "targetCurrency", "rateDate" FROM "ExchangeRates"',
      { type: QueryTypes.SELECT }
    );
    const rateSet = new Set(
      existingRates.map((r) => `${r.baseCurrency}:${r.targetCurrency}:${r.rateDate}`)
    );
    const newRates = BASE_EXCHANGE_RATES.filter(
      (r) => !rateSet.has(`${r.baseCurrency}:${r.targetCurrency}:${monthStart}`)
    ).map((r) => ({ ...r, rateDate: monthStart, createdAt: now, updatedAt: now }));
    if (newRates.length) await qi.bulkInsert('ExchangeRates', newRates);
  },

  async down(queryInterface, Sequelize) {
    const { Op } = Sequelize;
    await queryInterface.bulkDelete('FlowNodes', {
      nodeCode: { [Op.in]: [...new Set(DEFAULT_FLOW_NODES.map((n) => n.nodeCode))] },
    });
    await queryInterface.bulkDelete('PortMasters', {
      code: { [Op.in]: DEFAULT_PORTS.map((p) => p.code) },
    });
    await queryInterface.bulkDelete('ExchangeRates', {
      baseCurrency: { [Op.in]: BASE_EXCHANGE_RATES.map((r) => r.baseCurrency) },
      targetCurrency: 'CNY',
    });
  },
};
