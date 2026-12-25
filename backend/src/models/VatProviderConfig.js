'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 中国增值税数电票出站通道配置表
const VatProviderConfig = sequelize.define(
  'VatProviderConfig',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    providerCode: { type: DataTypes.STRING(30), allowNull: false, unique: true }, // mock / nuonuo / baiwang
    displayName: { type: DataTypes.STRING(80), allowNull: false },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    environment: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'sandbox' }, // sandbox / prod
    apiBaseUrl: { type: DataTypes.STRING(300), allowNull: true },
    appKey: { type: DataTypes.STRING(120), allowNull: true },
    appSecretEnc: { type: DataTypes.TEXT, allowNull: true }, // AES-256-GCM 密文
    taxNo: { type: DataTypes.STRING(50), allowNull: true }, // 默认销方税号
    authTokenEnc: { type: DataTypes.TEXT, allowNull: true }, // OAuth token 密文
    tokenExpiresAt: { type: DataTypes.DATE, allowNull: true },
    extraConfig: { type: DataTypes.JSONB, allowNull: true }, // 扩展配置（分机号/部门/回调秘钥等）
    singleInvoiceLimit: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 99999.99,
    }, // 单张限额自动拆票上限
    autoIssueMaxAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 50000 }, // 自动开票风控上限
    autoSendEmail: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // 开具成功自动推送购方邮箱
    allowPrivateWebhook: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // 允许内网地址回调调试
    drawer: { type: DataTypes.STRING(50), allowNull: true }, // 开票人
    checker: { type: DataTypes.STRING(50), allowNull: true }, // 复核人
    payee: { type: DataTypes.STRING(50), allowNull: true }, // 收款人
  },
  {
    timestamps: true,
  }
);

module.exports = VatProviderConfig;
