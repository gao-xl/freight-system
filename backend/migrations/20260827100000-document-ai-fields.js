'use strict';

// F7 OCR 单据识别：Documents 表增加 AI 抽取结果字段
// - aiResult：aiService.extract 的 JSON（fields/confidence/notes/method）
// - aiStatus：识别状态机 none → pending → done/failed
// - aiAppliedAt：人工确认应用到订单的时间（null=待确认），待办中心据此提醒
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('Documents', 'aiResult', {
      type: Sequelize.TEXT,
      allowNull: true,
    });
    await queryInterface.addColumn('Documents', 'aiStatus', {
      type: Sequelize.ENUM('none', 'pending', 'done', 'failed'),
      allowNull: false,
      defaultValue: 'none',
    });
    await queryInterface.addColumn('Documents', 'aiAppliedAt', {
      type: Sequelize.DATE,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('Documents', 'aiAppliedAt');
    await queryInterface.removeColumn('Documents', 'aiStatus');
    await queryInterface.removeColumn('Documents', 'aiResult');
    // 项目踩过的坑：ENUM 不 DROP TYPE 会导致回滚后重新迁移失败
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_Documents_aiStatus";');
  },
};
