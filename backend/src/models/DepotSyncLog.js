const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 场站动态同步与 Webhook 入站审计日志
const DepotSyncLog = sequelize.define(
  'DepotSyncLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    connectorCode: { type: DataTypes.STRING(50) },
    sourceType: {
      type: DataTypes.ENUM('paste', 'excel', 'csv', 'connector_pull', 'webhook'),
      allowNull: false,
    },
    parserPreset: { type: DataTypes.STRING(40) },
    orderId: { type: DataTypes.INTEGER },
    queryRef: { type: DataTypes.STRING(120) },
    status: {
      type: DataTypes.ENUM('preview', 'pending', 'applied', 'partial', 'failed'),
      allowNull: false,
      defaultValue: 'applied',
    },
    matchedOrders: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    appliedContainers: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    advancedNodes: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    summary: { type: DataTypes.STRING(255) },
    normalizedItems: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    errors: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] },
    operatorId: { type: DataTypes.INTEGER },
    operatorName: { type: DataTypes.STRING(60) },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['createdAt'] }, { fields: ['status'] }, { fields: ['orderId'] }],
  }
);

module.exports = DepotSyncLog;
