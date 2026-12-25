'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 会计年度（提前开启新年度 / 正式年结封账 / 年末往来结转基准）
const FiscalYear = sequelize.define(
  'FiscalYear',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    year: { type: DataTypes.INTEGER, allowNull: false, unique: true },
    status: {
      type: DataTypes.ENUM('open', 'closed', 'locked'),
      allowNull: false,
      defaultValue: 'open',
    },
    baseCurrency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'CNY' },
    summarySnapshot: { type: DataTypes.JSONB, allowNull: true }, // 年度本币+分币种损益快照
    openingArApSnapshot: { type: DataTypes.JSONB, allowNull: true }, // 年初客户应收/供应商应付期初基准
    closingArApSnapshot: { type: DataTypes.JSONB, allowNull: true }, // 年末未结清往来结转快照
    openedBy: { type: DataTypes.INTEGER, allowNull: true },
    openedAt: { type: DataTypes.DATE, allowNull: true },
    closedBy: { type: DataTypes.INTEGER, allowNull: true },
    closedAt: { type: DataTypes.DATE, allowNull: true },
    closeNote: { type: DataTypes.TEXT, allowNull: true },
    lockedBy: { type: DataTypes.INTEGER, allowNull: true },
    lockedAt: { type: DataTypes.DATE, allowNull: true },
    lockNote: { type: DataTypes.TEXT, allowNull: true },
    reopenedBy: { type: DataTypes.INTEGER, allowNull: true },
    reopenedAt: { type: DataTypes.DATE, allowNull: true },
    reopenReason: { type: DataTypes.TEXT, allowNull: true },
    reopenCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['year'], unique: true }],
  }
);

module.exports = FiscalYear;
