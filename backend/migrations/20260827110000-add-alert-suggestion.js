'use strict';

// Track 2 主动预警处置建议：AlertRecords 表新增 AI 处置建议字段
// - suggestion：AI 生成的处置建议文本（TEXT，可空），人工确认后执行
// 幂等：字段已存在则跳过（空库/升级均可执行）。
module.exports = {
  async up(queryInterface, Sequelize) {
    const cols = await queryInterface.describeTable('AlertRecords');
    if (!cols.suggestion) {
      await queryInterface.addColumn('AlertRecords', 'suggestion', {
        type: Sequelize.TEXT,
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const cols = await queryInterface.describeTable('AlertRecords');
    if (cols.suggestion) await queryInterface.removeColumn('AlertRecords', 'suggestion');
  },
};
