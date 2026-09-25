'use strict';

module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('FinanceRecords', 'exchangeRateMode', {
      type: Sequelize.ENUM('departure', 'invoice', 'locked'),
      allowNull: false,
      defaultValue: 'locked',
    });
    await queryInterface.addColumn('FinanceRecords', 'settlementRate', {
      type: Sequelize.DECIMAL(10, 4),
      allowNull: true,
    });
    await queryInterface.addColumn('FinanceRecords', 'realizedGainLoss', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: true,
    });
  },

  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('FinanceRecords', 'exchangeRateMode');
    await queryInterface.removeColumn('FinanceRecords', 'settlementRate');
    await queryInterface.removeColumn('FinanceRecords', 'realizedGainLoss');
  },
};
