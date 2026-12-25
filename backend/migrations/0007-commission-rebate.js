'use strict';

/**
 * 佣金/返佣模块迁移（幂等可重入）
 *  1. 新增 CommissionRules / CommissionRecords 两张表
 *  2. FinanceRecords.category 增加 commission（佣金/返佣）取值
 *  3. 补齐 commission 权限点及内置角色的默认权限映射
 */

const { buildPermissions, buildRolePermissionMap } = require('../src/seedData/rbac');

const COMMON = {
  groupId: { type: 'INTEGER', allowNull: true },
  ownerId: { type: 'INTEGER', allowNull: true },
  version: { type: 'INTEGER', allowNull: false, defaultValue: 0 },
  isDemo: { type: 'BOOLEAN', allowNull: false, defaultValue: false },
  createdAt: { type: 'DATE', allowNull: false },
  updatedAt: { type: 'DATE', allowNull: false },
};

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const tableNames = (await queryInterface.showAllTables()).map((t) =>
      typeof t === 'string' ? t : t.tableName
    );
    const tables = new Set(tableNames);

    if (!tables.has('CommissionRules')) {
      await queryInterface.createTable('CommissionRules', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: Sequelize.STRING(100), allowNull: false },
        direction: { type: Sequelize.ENUM('rebate', 'payable', 'bonus'), allowNull: false },
        supplierId: { type: Sequelize.INTEGER, allowNull: true },
        salesUserId: { type: Sequelize.INTEGER, allowNull: true },
        baseType: {
          type: Sequelize.ENUM('cost', 'revenue', 'profit'),
          allowNull: false,
          defaultValue: 'cost',
        },
        baseCategory: { type: Sequelize.STRING(30), allowNull: true },
        calcType: {
          type: Sequelize.ENUM('percent', 'fixed'),
          allowNull: false,
          defaultValue: 'percent',
        },
        rate: { type: Sequelize.DECIMAL(8, 4), allowNull: true },
        fixedAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
        currency: { type: Sequelize.STRING(10), allowNull: true },
        effectiveFrom: { type: Sequelize.DATEONLY, allowNull: true },
        effectiveTo: { type: Sequelize.DATEONLY, allowNull: true },
        priority: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        status: {
          type: Sequelize.ENUM('active', 'inactive'),
          allowNull: false,
          defaultValue: 'active',
        },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        ...COMMON,
      });
    }

    if (!tables.has('CommissionRecords')) {
      await queryInterface.createTable('CommissionRecords', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        commissionNo: { type: Sequelize.STRING(40), allowNull: false },
        direction: { type: Sequelize.ENUM('rebate', 'payable', 'bonus'), allowNull: false },
        orderId: { type: Sequelize.INTEGER, allowNull: false },
        ruleId: { type: Sequelize.INTEGER, allowNull: true },
        customerId: { type: Sequelize.INTEGER, allowNull: true },
        counterpartyId: { type: Sequelize.INTEGER, allowNull: true },
        salesUserId: { type: Sequelize.INTEGER, allowNull: true },
        source: {
          type: Sequelize.ENUM('rule', 'manual'),
          allowNull: false,
          defaultValue: 'manual',
        },
        baseType: { type: Sequelize.ENUM('cost', 'revenue', 'profit'), allowNull: true },
        baseAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        currency: { type: Sequelize.STRING(10), allowNull: false },
        calcType: {
          type: Sequelize.ENUM('percent', 'fixed'),
          allowNull: false,
          defaultValue: 'percent',
        },
        rate: { type: Sequelize.DECIMAL(8, 4), allowNull: true },
        amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
        adjustedReason: { type: Sequelize.STRING(255), allowNull: true },
        status: {
          type: Sequelize.ENUM('pending', 'confirmed', 'cancelled'),
          allowNull: false,
          defaultValue: 'pending',
        },
        financeRecordId: { type: Sequelize.INTEGER, allowNull: true },
        confirmedBy: { type: Sequelize.INTEGER, allowNull: true },
        confirmedAt: { type: Sequelize.DATE, allowNull: true },
        cancelledReason: { type: Sequelize.STRING(255), allowNull: true },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        dedupeKey: { type: Sequelize.STRING(120), allowNull: true },
        ...COMMON,
      });
      await queryInterface.addIndex('CommissionRecords', {
        fields: ['dedupeKey'],
        unique: true,
        name: 'commission_records_dedupe_key_unique',
      });
      await queryInterface.addIndex('CommissionRecords', {
        fields: ['orderId'],
        name: 'commission_records_order_id',
      });
      await queryInterface.addIndex('CommissionRecords', {
        fields: ['financeRecordId'],
        name: 'commission_records_finance_record_id',
      });
    }

    // 费用类别增加 commission（PostgreSQL 枚举按需扩展）
    if (sequelize.getDialect() === 'postgres' && tables.has('FinanceRecords')) {
      await sequelize.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_FinanceRecords_category') THEN
            ALTER TYPE "enum_FinanceRecords_category" ADD VALUE IF NOT EXISTS 'commission';
          END IF;
        END $$;
      `);
    }

    // 权限点与内置角色映射
    if (tables.has('Permissions') && tables.has('Roles') && tables.has('RolePermissions')) {
      const [permRows] = await sequelize.query('SELECT id, code FROM "Permissions"');
      const permByCode = Object.fromEntries(permRows.map((p) => [p.code, p.id]));
      const perms = buildPermissions().filter((p) => p.module === 'commission');
      const now = new Date();
      for (const p of perms) {
        if (!permByCode[p.code]) {
          await queryInterface.bulkInsert('Permissions', [
            {
              code: p.code,
              module: p.module,
              action: p.action,
              name: p.name,
              createdAt: now,
              updatedAt: now,
            },
          ]);
        }
      }
      const [freshRows] = await sequelize.query('SELECT id, code FROM "Permissions"');
      Object.assign(permByCode, Object.fromEntries(freshRows.map((p) => [p.code, p.id])));

      const roleMap = buildRolePermissionMap(buildPermissions());
      const [roleRows] = await sequelize.query('SELECT id, code FROM "Roles"');
      for (const role of roleRows) {
        const targetCodes = roleMap[role.code] || [];
        const [existingRps] = await sequelize.query(
          'SELECT "permissionId" FROM "RolePermissions" WHERE "roleId" = :roleId',
          { replacements: { roleId: role.id } }
        );
        const existing = new Set(existingRps.map((r) => Number(r.permissionId)));
        const toInsert = targetCodes
          .filter((c) => permByCode[c] && !existing.has(Number(permByCode[c])))
          .map((c) => ({ roleId: role.id, permissionId: permByCode[c] }));
        if (toInsert.length) await queryInterface.bulkInsert('RolePermissions', toInsert);
      }
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable('CommissionRecords', { ifExists: true });
    await queryInterface.dropTable('CommissionRules', { ifExists: true });
    // 已写入的 commission 权限点保留，避免回滚后权限表与角色映射不一致
  },
};
