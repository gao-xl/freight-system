'use strict';

// 业务自动化中心增量迁移：AutomationRules 与 AutomationRunLogs 表及索引

module.exports = {
  async up(queryInterface, Sequelize) {
    const existingTables = new Set(
      (await queryInterface.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName))
    );

    if (!existingTables.has('AutomationRules')) {
      await queryInterface.createTable('AutomationRules', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        ruleCode: { type: Sequelize.STRING(64), allowNull: false, unique: true },
        name: { type: Sequelize.STRING(120), allowNull: false },
        category: {
          type: Sequelize.ENUM('scheduled', 'event'),
          allowNull: false,
          defaultValue: 'scheduled',
        },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        cronExpr: { type: Sequelize.STRING(64), allowNull: true },
        eventName: { type: Sequelize.STRING(80), allowNull: true },
        configJson: { type: Sequelize.JSONB, allowNull: true },
        lastRunAt: { type: Sequelize.DATE, allowNull: true },
        lastStatus: { type: Sequelize.STRING(24), allowNull: true },
        lastSummary: { type: Sequelize.TEXT, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AutomationRules', ['ruleCode'], { unique: true });
      await queryInterface.addIndex('AutomationRules', ['enabled']);
    }

    if (!existingTables.has('AutomationRunLogs')) {
      await queryInterface.createTable('AutomationRunLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        ruleCode: { type: Sequelize.STRING(64), allowNull: false },
        triggerType: {
          type: Sequelize.ENUM('cron', 'event', 'manual'),
          allowNull: false,
          defaultValue: 'cron',
        },
        status: {
          type: Sequelize.ENUM('success', 'skipped', 'failed'),
          allowNull: false,
          defaultValue: 'success',
        },
        affectedCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        summary: { type: Sequelize.TEXT, allowNull: true },
        detailsJson: { type: Sequelize.JSONB, allowNull: true },
        durationMs: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        triggeredBy: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AutomationRunLogs', ['ruleCode']);
      await queryInterface.addIndex('AutomationRunLogs', ['status']);
      await queryInterface.addIndex('AutomationRunLogs', ['createdAt']);
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable('AutomationRunLogs');
    await queryInterface.dropTable('AutomationRules');
  },
};
