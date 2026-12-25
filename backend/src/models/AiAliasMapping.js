'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 客商 / 港口 / 费用科目 / Excel 表头别名字典（人工确认自动沉淀，越用越准）
const AiAliasMapping = sequelize.define(
  'AiAliasMapping',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    scope: {
      type: DataTypes.ENUM('customer', 'supplier', 'port', 'fee_category', 'excel_header'),
      allowNull: false,
    },
    aliasNormalized: { type: DataTypes.STRING(200), allowNull: false },
    aliasRaw: { type: DataTypes.STRING(255), allowNull: false },
    targetId: { type: DataTypes.INTEGER, allowNull: true },
    targetCode: { type: DataTypes.STRING(100), allowNull: true },
    targetLabel: { type: DataTypes.STRING(255), allowNull: true },
    hitCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: 'AiAliasMappings',
    timestamps: true,
    indexes: [{ fields: ['scope', 'aliasNormalized'], unique: true }],
  }
);

module.exports = AiAliasMapping;
