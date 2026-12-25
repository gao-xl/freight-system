'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 应付请款明细行
const PaymentRequestItem = sequelize.define(
  'PaymentRequestItem',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    requestId: { type: DataTypes.INTEGER, allowNull: false },
    financeRecordId: { type: DataTypes.INTEGER, allowNull: false },
    orderId: { type: DataTypes.INTEGER, allowNull: true },
    amount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    remark: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['requestId'] }, { fields: ['financeRecordId'] }],
  }
);

module.exports = PaymentRequestItem;
