'use strict';

// F1 邮件自动建单：收件解析任务表（EmailTasks）
module.exports = {
  async up(queryInterface, Sequelize) {
    const exists = await queryInterface.sequelize.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename='EmailTasks'",
      { type: Sequelize.QueryTypes.SELECT }
    );
    if (exists.length) return;

    await queryInterface.createTable('EmailTasks', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      messageId: { type: Sequelize.STRING(120), allowNull: false },
      fromEmail: { type: Sequelize.STRING(100), allowNull: false },
      fromName: { type: Sequelize.STRING(100), allowNull: true },
      subject: { type: Sequelize.STRING(200), allowNull: true },
      bodyText: { type: Sequelize.TEXT, allowNull: true },
      receivedAt: { type: Sequelize.DATE, allowNull: true },
      intent: {
        type: Sequelize.ENUM(
          'booking_confirmation',
          'arrival_notice',
          'shipping_instruction',
          'quotation_request',
          'other'
        ),
        allowNull: false,
        defaultValue: 'other',
      },
      confidence: { type: Sequelize.DECIMAL(4, 3), allowNull: false, defaultValue: 0 },
      extractResult: { type: Sequelize.TEXT, allowNull: true },
      status: {
        type: Sequelize.ENUM('pending', 'auto_created', 'converted', 'ignored'),
        allowNull: false,
        defaultValue: 'pending',
      },
      customerId: { type: Sequelize.INTEGER, allowNull: true },
      orderId: { type: Sequelize.INTEGER, allowNull: true },
      attachments: { type: Sequelize.TEXT, allowNull: true },
      processedAt: { type: Sequelize.DATE, allowNull: true },
      processedBy: { type: Sequelize.INTEGER, allowNull: true },
      processedByName: { type: Sequelize.STRING(50), allowNull: true },
      groupId: { type: Sequelize.INTEGER, allowNull: true },
      ownerId: { type: Sequelize.INTEGER, allowNull: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('EmailTasks', ['messageId'], { unique: true });
    await queryInterface.addIndex('EmailTasks', ['status', 'receivedAt']);
    await queryInterface.addIndex('EmailTasks', ['fromEmail']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('EmailTasks');
    // 回滚后清理枚举类型，防止重新迁移时 CREATE TYPE 冲突
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_EmailTasks_intent";');
    await queryInterface.sequelize.query('DROP TYPE IF EXISTS "enum_EmailTasks_status";');
  },
};
