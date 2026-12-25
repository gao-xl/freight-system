'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 四大协同平台（企业微信+微信插件 / 钉钉 / 飞书 / 微信服务号）渠道配置表
// 所有密钥（appSecret / callbackToken / encodingAesKey / webhookSecret）经 src/utils/crypto.js AES-256-GCM 加密存入 encryptedSecrets
const ImChannelConfig = sequelize.define(
  'ImChannelConfig',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    platform: {
      type: DataTypes.ENUM('wecom', 'dingtalk', 'feishu', 'wechat_mp'),
      allowNull: false,
    },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    corpId: { type: DataTypes.STRING(120), allowNull: true },
    appId: { type: DataTypes.STRING(120), allowNull: true },
    agentId: { type: DataTypes.STRING(80), allowNull: true },
    encryptedSecrets: { type: DataTypes.TEXT, allowNull: true }, // AES-256-GCM JSON 密文
    webhookUrlEnc: { type: DataTypes.TEXT, allowNull: true }, // 群机器人 Webhook（AES-256-GCM 密文）
    reportCron: { type: DataTypes.STRING(40), allowNull: true, defaultValue: '0 9 * * 1' },
    largeApprovalThresholdUsd: {
      type: DataTypes.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 5000,
    },
    extraConfig: { type: DataTypes.JSONB, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ unique: true, fields: ['platform'] }],
  }
);

module.exports = ImChannelConfig;
