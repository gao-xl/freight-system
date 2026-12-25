'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// AI 待确认草稿队列与全生命周期审计任务表
const AiTask = sequelize.define(
  'AiTask',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    taskNo: { type: DataTypes.STRING(48), allowNull: false, unique: true },
    moduleCode: { type: DataTypes.STRING(64), allowNull: false },
    source: {
      type: DataTypes.ENUM('web_inline', 'web_inbox', 'webhook'),
      allowNull: false,
      defaultValue: 'web_inline',
    },
    status: {
      type: DataTypes.ENUM(
        'pending',
        'processing',
        'awaiting_confirm',
        'confirmed',
        'rejected',
        'failed'
      ),
      allowNull: false,
      defaultValue: 'pending',
    },
    resolutionMode: {
      type: DataTypes.ENUM('local_rule', 'cache_hit', 'single_ai', 'dual_ai', 'dual_degraded'),
      allowNull: true,
    },
    originalFileName: { type: DataTypes.STRING(255), allowNull: true },
    storedFilePath: { type: DataTypes.STRING(500), allowNull: true },
    fileSha256: { type: DataTypes.STRING(64), allowNull: true },
    mimeType: { type: DataTypes.STRING(120), allowNull: true },
    inputTextPreview: { type: DataTypes.TEXT, allowNull: true },
    matchedOrderId: { type: DataTypes.INTEGER, allowNull: true },
    matchedCustomerId: { type: DataTypes.INTEGER, allowNull: true },
    primaryOutput: { type: DataTypes.JSONB, allowNull: true },
    secondaryOutput: { type: DataTypes.JSONB, allowNull: true },
    mergedDraft: { type: DataTypes.JSONB, allowNull: true },
    conflicts: { type: DataTypes.JSONB, allowNull: true },
    humanFinalOutput: { type: DataTypes.JSONB, allowNull: true },
    modifiedFields: { type: DataTypes.JSONB, allowNull: true },
    archivedDocumentId: { type: DataTypes.INTEGER, allowNull: true },
    errorMsg: { type: DataTypes.TEXT, allowNull: true },
    groupId: { type: DataTypes.INTEGER, allowNull: true },
    ownerId: { type: DataTypes.INTEGER, allowNull: true },
    confirmedBy: { type: DataTypes.INTEGER, allowNull: true },
    confirmedAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: 'AiTasks',
    timestamps: true,
    indexes: [
      { fields: ['status'] },
      { fields: ['moduleCode'] },
      { fields: ['ownerId'] },
      { fields: ['groupId'] },
      { fields: ['matchedOrderId'] },
      { fields: ['fileSha256'] },
      { fields: ['createdAt'] },
    ],
  }
);

module.exports = AiTask;
