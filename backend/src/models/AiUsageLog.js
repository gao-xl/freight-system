'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// AI 调用 Token 计量、延迟与预算熔断台账
const AiUsageLog = sequelize.define(
  'AiUsageLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    taskId: { type: DataTypes.INTEGER, allowNull: true },
    moduleCode: { type: DataTypes.STRING(64), allowNull: false },
    providerId: { type: DataTypes.INTEGER, allowNull: true },
    model: { type: DataTypes.STRING(120), allowNull: true },
    role: {
      type: DataTypes.ENUM('primary', 'secondary', 'header_sample', 'test'),
      allowNull: false,
      defaultValue: 'primary',
    },
    promptTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    completionTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    totalTokens: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    latencyMs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    success: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    errorCode: { type: DataTypes.STRING(80), allowNull: true },
    userId: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: 'AiUsageLogs',
    timestamps: true,
    updatedAt: false,
    indexes: [{ fields: ['createdAt'] }, { fields: ['moduleCode'] }, { fields: ['taskId'] }],
  }
);

module.exports = AiUsageLog;
