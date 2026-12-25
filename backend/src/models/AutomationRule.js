'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 自动化规则配置表（定时巡检 / 事件连锁作业 / 渠道全局配置 __channels__）
const AutomationRule = sequelize.define(
  'AutomationRule',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ruleCode: { type: DataTypes.STRING(64), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    category: {
      type: DataTypes.ENUM('scheduled', 'event'),
      allowNull: false,
      defaultValue: 'scheduled',
    },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    cronExpr: { type: DataTypes.STRING(64), allowNull: true },
    eventName: { type: DataTypes.STRING(80), allowNull: true },
    configJson: { type: DataTypes.JSONB, allowNull: true },
    lastRunAt: { type: DataTypes.DATE, allowNull: true },
    lastStatus: { type: DataTypes.STRING(24), allowNull: true },
    lastSummary: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    tableName: 'AutomationRules',
    timestamps: true,
    indexes: [{ fields: ['ruleCode'], unique: true }, { fields: ['enabled'] }],
  }
);

module.exports = AutomationRule;
