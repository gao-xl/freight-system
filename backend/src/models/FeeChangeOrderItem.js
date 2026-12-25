'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 财务费用更改单明细行
const FeeChangeOrderItem = sequelize.define(
  'FeeChangeOrderItem',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    changeOrderId: { type: DataTypes.INTEGER, allowNull: false },
    action: {
      type: DataTypes.ENUM('add', 'increase', 'decrease', 'void'),
      allowNull: false,
    },
    originalFinanceRecordId: { type: DataTypes.INTEGER, allowNull: true },
    direction: { type: SequelizeEnumSafe(), allowNull: false },
    category: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'other' },
    transportScope: { type: DataTypes.STRING(20), allowNull: true },
    description: { type: DataTypes.STRING(255), allowNull: true },
    counterpartyId: { type: DataTypes.INTEGER, allowNull: true },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'CNY' },
    originalAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    targetAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    deltaAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    exchangeRate: { type: DataTypes.DECIMAL(12, 6), allowNull: true },
    deltaLocalAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    invoiceAdjustRequired: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    generatedFinanceRecordId: { type: DataTypes.INTEGER, allowNull: true },
    remark: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['changeOrderId'] }, { fields: ['originalFinanceRecordId'] }],
  }
);

function SequelizeEnumSafe() {
  return DataTypes.ENUM('receivable', 'payable');
}

module.exports = FeeChangeOrderItem;
