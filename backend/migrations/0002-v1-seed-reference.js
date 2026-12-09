'use strict';

const {
  buildPermissions,
  buildRoles,
  buildRolePermissionMap,
} = require('../src/seedData/rbac');

const DEFAULT_FLOW_NODES = [
  // 出口 FCL 节点
  { bizType: 'export', nodeCode: 'booked', nodeName: '订舱', sort: 10, required: true, enabled: true },
  { bizType: 'export', nodeCode: 'gate_in', nodeName: '进港', sort: 20, required: true, enabled: true },
  { bizType: 'export', nodeCode: 'customs', nodeName: '报关', sort: 30, required: true, enabled: true },
  { bizType: 'export', nodeCode: 'loaded', nodeName: '装船', sort: 40, required: true, enabled: true },
  { bizType: 'export', nodeCode: 'arrived', nodeName: '到港', sort: 50, required: false, enabled: true },
  { bizType: 'export', nodeCode: 'cleared', nodeName: '清关', sort: 60, required: false, enabled: true },
  { bizType: 'export', nodeCode: 'delivered', nodeName: '送达', sort: 70, required: false, enabled: true },
  // 进口 FCL 节点
  { bizType: 'import', nodeCode: 'booked', nodeName: '订舱', sort: 10, required: true, enabled: true },
  { bizType: 'import', nodeCode: 'arrived', nodeName: '到港', sort: 20, required: true, enabled: true },
  { bizType: 'import', nodeCode: 'customs', nodeName: '报关', sort: 30, required: true, enabled: true },
  { bizType: 'import', nodeCode: 'cleared', nodeName: '清关', sort: 40, required: true, enabled: true },
  { bizType: 'import', nodeCode: 'delivered', nodeName: '送达', sort: 50, required: false, enabled: true },
];

const DEFAULT_PORTS = [
  { code: 'CNTAO', name: '青岛港', country: 'CN', enabled: true, sort: 10, remark: 'Qingdao' },
  { code: 'CNSHA', name: '上海港', country: 'CN', enabled: true, sort: 20, remark: 'Shanghai' },
  { code: 'CNNGB', name: '宁波港', country: 'CN', enabled: true, sort: 30, remark: 'Ningbo' },
  { code: 'CNSZX', name: '深圳港', country: 'CN', enabled: true, sort: 40, remark: 'Shenzhen' },
  { code: 'CNXMN', name: '厦门港', country: 'CN', enabled: true, sort: 50, remark: 'Xiamen' },
  { code: 'CNTXG', name: '天津新港', country: 'CN', enabled: true, sort: 60, remark: 'Tianjin Xingang' },
  { code: 'USLAX', name: '洛杉矶', country: 'US', enabled: true, sort: 70, remark: 'Los Angeles' },
  { code: 'USLGB', name: '长滩', country: 'US', enabled: true, sort: 80, remark: 'Long Beach' },
  { code: 'NLRTM', name: '鹿特丹', country: 'NL', enabled: true, sort: 90, remark: 'Rotterdam' },
  { code: 'DEHAM', name: '汉堡', country: 'DE', enabled: true, sort: 100, remark: 'Hamburg' },
  { code: 'SGSIN', name: '新加坡', country: 'SG', enabled: true, sort: 110, remark: 'Singapore' },
  { code: 'JPTYO', name: '东京', country: 'JP', enabled: true, sort: 120, remark: 'Tokyo' },
];

const BASE_EXCHANGE_RATES = [
  { baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.2 },
  { baseCurrency: 'EUR', targetCurrency: 'CNY', rate: 7.8 },
  { baseCurrency: 'HKD', targetCurrency: 'CNY', rate: 0.92 },
  { baseCurrency: 'JPY', targetCurrency: 'CNY', rate: 0.048 },
  { baseCurrency: 'GBP', targetCurrency: 'CNY', rate: 9.1 },
];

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
    const newNodes = DEFAULT_FLOW_NODES
      .filter((n) => !nodeSet.has(`${n.bizType}:${n.nodeCode}`))
      .map((n) => ({ ...n, createdAt: now, updatedAt: now }));
    if (newNodes.length) await qi.bulkInsert('FlowNodes', newNodes);

    // 3. 幂等预置常见海运港口主数据
    const existingPorts = await qi.sequelize.query('SELECT code, name FROM "PortMasters"', {
      type: QueryTypes.SELECT,
    });
    const portCodes = new Set(existingPorts.map((p) => p.code));
    const portNames = new Set(existingPorts.map((p) => p.name));
    const newPorts = DEFAULT_PORTS
      .filter((p) => !portCodes.has(p.code) && !portNames.has(p.name))
      .map((p) => ({ ...p, createdAt: now, updatedAt: now }));
    if (newPorts.length) await qi.bulkInsert('PortMasters', newPorts);

    // 4. 幂等预置当期基础汇率
    const existingRates = await qi.sequelize.query(
      'SELECT "baseCurrency", "targetCurrency", "rateDate" FROM "ExchangeRates"',
      { type: QueryTypes.SELECT }
    );
    const rateSet = new Set(
      existingRates.map((r) => `${r.baseCurrency}:${r.targetCurrency}:${r.rateDate}`)
    );
    const newRates = BASE_EXCHANGE_RATES
      .filter((r) => !rateSet.has(`${r.baseCurrency}:${r.targetCurrency}:${monthStart}`))
      .map((r) => ({ ...r, rateDate: monthStart, createdAt: now, updatedAt: now }));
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
