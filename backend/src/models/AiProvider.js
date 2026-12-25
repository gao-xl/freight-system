'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 标准 OpenAI 兼容端点模型池
const AiProvider = sequelize.define(
  'AiProvider',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    baseUrl: { type: DataTypes.STRING(500), allowNull: false },
    apiKey: { type: DataTypes.TEXT, allowNull: true }, // AES-256-GCM 密文 (enc:v1:...)
    defaultModel: { type: DataTypes.STRING(120), allowNull: false },
    supportsVision: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    allowPrivateNetwork: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    isDefaultText: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    isDefaultVision: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    timeoutMs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 45000 },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    priority: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 100 },
  },
  {
    tableName: 'AiProviders',
    timestamps: true,
    indexes: [
      { fields: ['enabled'] },
      { fields: ['isDefaultText'] },
      { fields: ['isDefaultVision'] },
    ],
  }
);

module.exports = AiProvider;
