'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 9 大 AI 业务模块独立开关、模型绑定与双模型复核配置
const AiModuleConfig = sequelize.define(
  'AiModuleConfig',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    moduleCode: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    primaryProviderId: { type: DataTypes.INTEGER, allowNull: true },
    primaryModel: { type: DataTypes.STRING(120), allowNull: true },
    dualVerifyEnabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    secondaryProviderId: { type: DataTypes.INTEGER, allowNull: true },
    secondaryModel: { type: DataTypes.STRING(120), allowNull: true },
    customPrompt: { type: DataTypes.TEXT, allowNull: true },
    dailyLimit: { type: DataTypes.INTEGER, allowNull: true },
    configJson: { type: DataTypes.JSONB, allowNull: true }, // 扩展配置：预算阈值、PDF页数上限、Webhook 密文密钥等
  },
  {
    tableName: 'AiModuleConfigs',
    timestamps: true,
    indexes: [{ fields: ['moduleCode'], unique: true }],
  }
);

module.exports = AiModuleConfig;
