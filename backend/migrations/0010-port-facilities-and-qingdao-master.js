'use strict';

/**
 * 港口设施主数据（集装箱码头 / 常用场站堆场 / 海关关区代码）增量迁移（0010，幂等可重入）
 *
 * 包含：
 *  1. 新建 PortFacilities 表与索引
 *  2. 扩展 Orders 表（terminal 放宽至 VARCHAR(100)，新增 depot、customsDistrict）
 *  3. 扩展 Bookings 表（新增 terminal、depot）
 *  4. 扩展 CustomsDeclarations 表（新增 customsDistrict）
 */

async function tableExists(qi, tableName) {
  const tables = await qi.showAllTables();
  const names = tables.map((t) => (typeof t === 'string' ? t : t.tableName));
  return names.includes(tableName);
}

async function ensureColumn(qi, tableName, columnName, spec) {
  const desc = await qi.describeTable(tableName);
  if (!desc[columnName]) {
    await qi.addColumn(tableName, columnName, spec);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const qi = queryInterface;

    if (!(await tableExists(qi, 'PortFacilities'))) {
      await qi.createTable('PortFacilities', {
        id: {
          type: Sequelize.INTEGER,
          primaryKey: true,
          autoIncrement: true,
          allowNull: false,
        },
        code: {
          type: Sequelize.STRING(40),
          allowNull: false,
          unique: true,
        },
        name: {
          type: Sequelize.STRING(120),
          allowNull: false,
        },
        shortName: {
          type: Sequelize.STRING(60),
          allowNull: true,
        },
        facilityType: {
          type: Sequelize.ENUM('terminal', 'depot', 'customs_district'),
          allowNull: false,
          defaultValue: 'depot',
        },
        portCode: {
          type: Sequelize.STRING(20),
          allowNull: true,
          defaultValue: 'CNTAO',
        },
        platform: {
          type: Sequelize.STRING(50),
          allowNull: true,
        },
        serviceScope: {
          type: Sequelize.STRING(120),
          allowNull: true,
        },
        carriers: {
          type: Sequelize.STRING(255),
          allowNull: true,
        },
        area: {
          type: Sequelize.STRING(80),
          allowNull: true,
        },
        address: {
          type: Sequelize.STRING(255),
          allowNull: true,
        },
        customsCode: {
          type: Sequelize.STRING(30),
          allowNull: true,
        },
        contact: {
          type: Sequelize.STRING(60),
          allowNull: true,
        },
        phone: {
          type: Sequelize.STRING(40),
          allowNull: true,
        },
        enabled: {
          type: Sequelize.BOOLEAN,
          allowNull: false,
          defaultValue: true,
        },
        sort: {
          type: Sequelize.INTEGER,
          allowNull: false,
          defaultValue: 0,
        },
        remark: {
          type: Sequelize.STRING(255),
          allowNull: true,
        },
        createdAt: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.fn('NOW'),
        },
        updatedAt: {
          type: Sequelize.DATE,
          allowNull: false,
          defaultValue: Sequelize.fn('NOW'),
        },
      });
      await qi.addIndex('PortFacilities', ['facilityType', 'enabled', 'sort']);
      await qi.addIndex('PortFacilities', ['portCode']);
    }

    if (await tableExists(qi, 'Orders')) {
      const orderDesc = await qi.describeTable('Orders');
      if (orderDesc.terminal) {
        await qi.changeColumn('Orders', 'terminal', {
          type: Sequelize.STRING(100),
          allowNull: true,
        });
      }
      await ensureColumn(qi, 'Orders', 'depot', {
        type: Sequelize.STRING(100),
        allowNull: true,
      });
      await ensureColumn(qi, 'Orders', 'customsDistrict', {
        type: Sequelize.STRING(60),
        allowNull: true,
      });
    }

    if (await tableExists(qi, 'Bookings')) {
      await ensureColumn(qi, 'Bookings', 'terminal', {
        type: Sequelize.STRING(100),
        allowNull: true,
      });
      await ensureColumn(qi, 'Bookings', 'depot', {
        type: Sequelize.STRING(100),
        allowNull: true,
      });
    }

    if (await tableExists(qi, 'CustomsDeclarations')) {
      await ensureColumn(qi, 'CustomsDeclarations', 'customsDistrict', {
        type: Sequelize.STRING(60),
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const qi = queryInterface;

    if (await tableExists(qi, 'CustomsDeclarations')) {
      const d = await qi.describeTable('CustomsDeclarations');
      if (d.customsDistrict) await qi.removeColumn('CustomsDeclarations', 'customsDistrict');
    }
    if (await tableExists(qi, 'Bookings')) {
      const d = await qi.describeTable('Bookings');
      if (d.depot) await qi.removeColumn('Bookings', 'depot');
      if (d.terminal) await qi.removeColumn('Bookings', 'terminal');
    }
    if (await tableExists(qi, 'Orders')) {
      const d = await qi.describeTable('Orders');
      if (d.customsDistrict) await qi.removeColumn('Orders', 'customsDistrict');
      if (d.depot) await qi.removeColumn('Orders', 'depot');
    }
    if (await tableExists(qi, 'PortFacilities')) {
      await qi.dropTable('PortFacilities');
    }
  },
};
