'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 预警催办去重与 IM 交互卡片回调防重放幂等日志表（dataRetention 自动清理 >30 天历史）
const AlertDispatchLog = sequelize.define(
  'AlertDispatchLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    dedupKey: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    category: { type: DataTypes.STRING(40), allowNull: false }, // fcl_urgent | fcl_daily | im_callback | dormant_crm
    targetId: { type: DataTypes.STRING(64), allowNull: true },
    channel: { type: DataTypes.STRING(40), allowNull: true },
    payloadSummary: { type: DataTypes.STRING(255), allowNull: true },
    sentAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    timestamps: false,
    indexes: [{ fields: ['sentAt'] }, { fields: ['category', 'targetId'] }],
  }
);

module.exports = AlertDispatchLog;
