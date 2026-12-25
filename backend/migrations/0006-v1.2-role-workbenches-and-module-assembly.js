'use strict';

/**
 * Freight System v1.2 多岗位工作台与模块化装配中心迁移（幂等可重入）
 * 包含：
 *  1. CompanyProfiles 新增 moduleConfig JSONB（全局 8 大模块启停）
 *  2. Roles 新增 workbenchConfig JSONB（岗位专属首页/脱敏/菜单/组件/单票 Tab）
 *  3. 幂等补齐内置 sales（业务销售岗）角色及其默认权限映射
 *  4. 为现有内置角色回填默认 workbenchConfig（operator 默认 hideProfit: true）
 */

const {
  DEFAULT_MODULE_CONFIG,
  DEFAULT_ROLE_WORKBENCH_CONFIGS,
} = require('../src/services/uiConfigService');
const { buildPermissions, buildRoles, buildRolePermissionMap } = require('../src/seedData/rbac');

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const existingTables = new Set(
      (await queryInterface.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName))
    );

    const addColumnIfMissing = async (table, col, def) => {
      if (!existingTables.has(table)) return;
      const desc = await queryInterface.describeTable(table);
      if (!desc[col]) {
        await queryInterface.addColumn(table, col, def);
      }
    };

    await addColumnIfMissing('CompanyProfiles', 'moduleConfig', {
      type: Sequelize.JSONB,
      allowNull: true,
    });

    await addColumnIfMissing('Roles', 'workbenchConfig', {
      type: Sequelize.JSONB,
      allowNull: true,
    });

    // 确保 PostgreSQL enum_Users_role 包含 v1.2 新增的 sales 角色（幂等安全）
    if (sequelize.getDialect() === 'postgres' && existingTables.has('Users')) {
      await sequelize.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_Users_role') THEN
            ALTER TYPE "enum_Users_role" ADD VALUE IF NOT EXISTS 'sales';
          END IF;
        END $$;
      `);
    }

    if (existingTables.has('CompanyProfiles')) {
      await sequelize.query(
        'UPDATE "CompanyProfiles" SET "moduleConfig" = :cfg::jsonb WHERE "moduleConfig" IS NULL',
        { replacements: { cfg: JSON.stringify(DEFAULT_MODULE_CONFIG) } }
      );
    }

    if (existingTables.has('Roles')) {
      const [existingRoles] = await sequelize.query('SELECT id, code FROM "Roles"');
      const roleCodes = new Set(existingRoles.map((r) => r.code));
      const allBuiltinRoles = buildRoles();
      const salesDef = allBuiltinRoles.find((r) => r.code === 'sales');
      if (salesDef && !roleCodes.has('sales')) {
        await queryInterface.bulkInsert('Roles', [
          {
            code: salesDef.code,
            name: salesDef.name,
            description: salesDef.description,
            isSystem: true,
            dataScope: salesDef.dataScope || 'self',
            workbenchConfig: JSON.stringify(DEFAULT_ROLE_WORKBENCH_CONFIGS.sales),
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ]);
      }

      for (const [code, preset] of Object.entries(DEFAULT_ROLE_WORKBENCH_CONFIGS)) {
        await sequelize.query(
          'UPDATE "Roles" SET "workbenchConfig" = :cfg::jsonb WHERE code = :code AND "workbenchConfig" IS NULL',
          { replacements: { code, cfg: JSON.stringify(preset) } }
        );
      }

      // 为新增的 sales 角色补齐默认权限映射
      if (existingTables.has('Permissions') && existingTables.has('RolePermissions')) {
        const [roleRows] = await sequelize.query(
          'SELECT id, code FROM "Roles" WHERE code = \'sales\''
        );
        const salesRole = roleRows[0];
        if (salesRole) {
          const [permRows] = await sequelize.query('SELECT id, code FROM "Permissions"');
          const permByCode = Object.fromEntries(permRows.map((p) => [p.code, p.id]));
          const [existingRps] = await sequelize.query(
            'SELECT "permissionId" FROM "RolePermissions" WHERE "roleId" = :roleId',
            { replacements: { roleId: salesRole.id } }
          );
          const rpSet = new Set(existingRps.map((r) => Number(r.permissionId)));
          const permMap = buildRolePermissionMap(buildPermissions());
          const targetCodes = permMap.sales || [];
          const toInsert = [];
          for (const c of targetCodes) {
            const pid = permByCode[c];
            if (pid && !rpSet.has(Number(pid))) {
              toInsert.push({ roleId: salesRole.id, permissionId: pid });
            }
          }
          if (toInsert.length) {
            await queryInterface.bulkInsert('RolePermissions', toInsert);
          }
        }
      }
    }
  },

  async down(queryInterface) {
    const existingTables = new Set(
      (await queryInterface.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName))
    );
    if (existingTables.has('CompanyProfiles')) {
      const desc = await queryInterface.describeTable('CompanyProfiles');
      if (desc.moduleConfig) await queryInterface.removeColumn('CompanyProfiles', 'moduleConfig');
    }
    if (existingTables.has('Roles')) {
      const desc = await queryInterface.describeTable('Roles');
      if (desc.workbenchConfig) await queryInterface.removeColumn('Roles', 'workbenchConfig');
    }
  },
};
