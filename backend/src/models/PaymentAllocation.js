'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 水单拆分核销明细表：持久化每一笔水单（PaymentReceipt）与应收台账（FinanceRecord）的逐笔分配勾稽
// 支撑双向穿透对账（水单 → 核了哪几票哪几笔费；费用 → 被哪几张水单核销）与一键反核销（reversed）
const PaymentAllocation = sequelize.define(
  'PaymentAllocation',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    receiptId: { type: DataTypes.INTEGER, allowNull: true },
    paymentRecordId: { type: DataTypes.INTEGER, allowNull: true },
    orderId: { type: DataTypes.INTEGER, allowNull: true },
    financeRecordId: { type: DataTypes.INTEGER, allowNull: false },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'USD' },
    allocatedAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    allocationType: {
      type: DataTypes.ENUM('cash', 'credit_offset', 'refund'),
      allowNull: false,
      defaultValue: 'cash',
    },
    settlementRate: { type: DataTypes.DECIMAL(10, 4), allowNull: true },
    realizedGainLoss: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    status: {
      type: DataTypes.ENUM('active', 'reversed'),
      allowNull: false,
      defaultValue: 'active',
    },
    reversedAt: { type: DataTypes.DATE, allowNull: true },
    reversedBy: { type: DataTypes.INTEGER, allowNull: true },
    reverseReason: { type: DataTypes.STRING(255), allowNull: true },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [
      { fields: ['receiptId', 'status'] },
      { fields: ['financeRecordId', 'status'] },
      { fields: ['orderId'] },
    ],
  }
);

module.exports = PaymentAllocation;
