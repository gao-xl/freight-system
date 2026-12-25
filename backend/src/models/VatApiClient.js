'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 对外 OpenAPI 客户端授权与 Webhook 回调配置表
const VatApiClient = sequelize.define(
  'VatApiClient',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    apiKey: { type: DataTypes.STRING(80), allowNull: false, unique: true },
    apiSecretEnc: { type: DataTypes.TEXT, allowNull: false }, // AES-256-GCM 密文
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' }, // active / disabled
    allowAutoIssue: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    maxAutoIssueAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 50000 },
    defaultWebhookUrl: { type: DataTypes.STRING(500), allowNull: true },
    webhookSecretEnc: { type: DataTypes.TEXT, allowNull: true }, // Webhook HMAC-SHA256 签名密钥密文
    allowedIps: { type: DataTypes.TEXT, allowNull: true }, // 逗号分隔 IP 白名单
    lastUsedAt: { type: DataTypes.DATE, allowNull: true },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
  }
);

module.exports = VatApiClient;
