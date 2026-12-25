'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 同行/海外代理应收应付对冲结算单（AR/AP Netting）
const NettingSettlement = sequelize.define(
  'NettingSettlement',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    nettingNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    supplierId: { type: DataTypes.INTEGER, allowNull: false },
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true },
    arCurrency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'USD' },
    apCurrency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'USD' },
    arAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    apAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    exchangeRate: { type: DataTypes.DECIMAL(12, 6), allowNull: false, defaultValue: 1 },
    nettingDate: { type: DataTypes.DATEONLY, allowNull: false },
    realizedGainLoss: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'approved' },
    arFeeIds: { type: DataTypes.JSONB, allowNull: true },
    apFeeIds: { type: DataTypes.JSONB, allowNull: true },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
    approvedBy: { type: DataTypes.INTEGER, allowNull: true },
    approvedAt: { type: DataTypes.DATE, allowNull: true },
    remark: { type: DataTypes.TEXT, allowNull: true },
    groupId: { type: DataTypes.INTEGER, allowNull: true },
    ownerId: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['customerId'] }, { fields: ['supplierId'] }, { fields: ['nettingDate'] }],
  }
);

module.exports = NettingSettlement;
