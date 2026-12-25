'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 自动化规则执行历史台账
const AutomationRunLog = sequelize.define(
  'AutomationRunLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ruleCode: { type: DataTypes.STRING(64), allowNull: false },
    triggerType: {
      type: DataTypes.ENUM('cron', 'event', 'manual'),
      allowNull: false,
      defaultValue: 'cron',
    },
    status: {
      type: DataTypes.ENUM('success', 'skipped', 'failed'),
      allowNull: false,
      defaultValue: 'success',
    },
    affectedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    summary: { type: DataTypes.TEXT, allowNull: true },
    detailsJson: { type: DataTypes.JSONB, allowNull: true },
    durationMs: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    triggeredBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: 'AutomationRunLogs',
    timestamps: true,
    updatedAt: false,
    indexes: [{ fields: ['ruleCode'] }, { fields: ['status'] }, { fields: ['createdAt'] }],
  }
);

module.exports = AutomationRunLog;
