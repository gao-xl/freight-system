const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 场站动态对接连接器配置（API / Webhook / 云港通或陆海通人工登录会话 / Mock 演示）
// 敏感凭据（API Key、会话 Cookie、Webhook 密钥）一律经 utils/crypto.js AES-256-GCM 加密存储。
const DepotConnector = sequelize.define(
  'DepotConnector',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.STRING(50), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    providerType: {
      type: DataTypes.ENUM(
        'mock',
        'http_api',
        'webhook_push',
        'yungangtong_session',
        'luhaitong_session'
      ),
      allowNull: false,
      defaultValue: 'http_api',
    },
    facilityCode: { type: DataTypes.STRING(40) },
    baseUrl: { type: DataTypes.STRING(255) },
    endpointTemplate: { type: DataTypes.STRING(255) },
    httpMethod: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'GET' },
    authType: {
      type: DataTypes.ENUM('none', 'bearer', 'api_key_header', 'cookie_session', 'hmac_webhook'),
      allowNull: false,
      defaultValue: 'none',
    },
    authHeaderName: { type: DataTypes.STRING(60) },
    apiKeyEnc: { type: DataTypes.TEXT },
    cookieEnc: { type: DataTypes.TEXT },
    webhookSecretEnc: { type: DataTypes.TEXT },
    fieldMapping: { type: DataTypes.JSONB, allowNull: false, defaultValue: {} },
    parserPreset: { type: DataTypes.STRING(40), allowNull: false, defaultValue: 'auto' },
    allowPrivateNetwork: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    autoApplyWebhook: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    autoAdvanceNodes: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    lastTestAt: { type: DataTypes.DATE },
    lastTestStatus: { type: DataTypes.STRING(30) },
    lastTestMessage: { type: DataTypes.STRING(255) },
    remark: { type: DataTypes.STRING(255) },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['enabled', 'providerType'] }],
  }
);

module.exports = DepotConnector;
