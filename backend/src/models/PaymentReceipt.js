const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 收款水单 / 银行流水主表（1 笔水单可跨多票订单拆分核销多笔应收）
const PaymentReceipt = sequelize.define(
  'PaymentReceipt',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    receiptNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true }, // 我方结算抬头
    companyAccountId: { type: DataTypes.INTEGER, allowNull: true },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'USD' },
    totalAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    allocatedAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    receivedDate: { type: DataTypes.DATEONLY, allowNull: false },
    bankRef: { type: DataTypes.STRING(100) },
    remark: { type: DataTypes.TEXT },
    groupId: { type: DataTypes.INTEGER },
    ownerId: { type: DataTypes.INTEGER },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['customerId'] }, { fields: ['receivedDate'] }],
  }
);

module.exports = PaymentReceipt;
