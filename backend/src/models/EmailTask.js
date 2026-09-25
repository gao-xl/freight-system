const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// F1 邮件自动建单：收件解析任务（确认队列）
// 每封进入系统的业务邮件落一条记录；高置信度自动建草稿订单，其余待人工确认
const EmailTask = sequelize.define(
  'EmailTask',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    messageId: { type: DataTypes.STRING(120), allowNull: false, unique: true }, // `${uidValidity}-${uid}`，去重键
    fromEmail: { type: DataTypes.STRING(100), allowNull: false },
    fromName: { type: DataTypes.STRING(100) },
    subject: { type: DataTypes.STRING(200) },
    bodyText: { type: DataTypes.TEXT }, // 正文快照（人工确认时看原文）
    receivedAt: { type: DataTypes.DATE },
    intent: {
      type: DataTypes.ENUM(
        'booking_confirmation',
        'arrival_notice',
        'shipping_instruction',
        'quotation_request',
        'other'
      ),
      defaultValue: 'other',
    },
    confidence: { type: DataTypes.DECIMAL(4, 3), defaultValue: 0 }, // AI 置信度 0-1
    extractResult: { type: DataTypes.TEXT }, // AI 抽取 JSON（含 order 字段组）
    status: {
      type: DataTypes.ENUM('pending', 'auto_created', 'converted', 'ignored'),
      defaultValue: 'pending',
    },
    customerId: { type: DataTypes.INTEGER }, // 发件人匹配到的客户
    orderId: { type: DataTypes.INTEGER }, // 已建/关联订单
    attachments: { type: DataTypes.TEXT }, // JSON: [{filename, size, path}]
    processedAt: { type: DataTypes.DATE },
    processedBy: { type: DataTypes.INTEGER },
    processedByName: { type: DataTypes.STRING(50) },
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属操作员
  },
  { timestamps: true }
);

module.exports = EmailTask;
