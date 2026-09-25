// A4 可插拔认证框架：User 表新增 provider/providerId/source 字段，
// 支持 LDAP / OIDC 外部身份映射与自动建号。幂等：字段已存在则跳过（空库/升级均可执行）。
'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    const cols = await queryInterface.describeTable('Users');
    const adds = [
      ['provider', { type: Sequelize.STRING(20), allowNull: true }],
      ['providerId', { type: Sequelize.STRING(100), allowNull: true }],
      ['source', { type: Sequelize.STRING(20), allowNull: true }],
    ];
    for (const [name, def] of adds) {
      if (!cols[name]) await queryInterface.addColumn('Users', name, def);
    }
  },

  async down(queryInterface) {
    const cols = await queryInterface.describeTable('Users');
    for (const name of ['source', 'providerId', 'provider']) {
      if (cols[name]) await queryInterface.removeColumn('Users', name);
    }
  },
};
