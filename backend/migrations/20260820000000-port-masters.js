'use strict';

// 港口主数据：供订单、报价及报价模板选择；不写入或修改既有业务单据。
module.exports = {
  async up(queryInterface, Sequelize) {
    const exists = await queryInterface.sequelize.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename='PortMasters'",
      { type: Sequelize.QueryTypes.SELECT },
    );
    if (exists.length) return;

    await queryInterface.createTable('PortMasters', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      code: { type: Sequelize.STRING(20), allowNull: true },
      country: { type: Sequelize.STRING(50), allowNull: true },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      sort: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      remark: { type: Sequelize.STRING(255), allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('PortMasters', ['name'], { unique: true });
    await queryInterface.addIndex('PortMasters', ['code'], { unique: true });
    await queryInterface.addIndex('PortMasters', ['enabled', 'sort']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('PortMasters');
  },
};
