'use strict';

// 0013: 商业授权离线 License 字段（幂等新增至 CompanyProfiles）
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('CompanyProfiles');
    if (!table.licenseToken) {
      await queryInterface.addColumn('CompanyProfiles', 'licenseToken', {
        type: Sequelize.TEXT,
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('CompanyProfiles');
    if (table.licenseToken) {
      await queryInterface.removeColumn('CompanyProfiles', 'licenseToken');
    }
  },
};
