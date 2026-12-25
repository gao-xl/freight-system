'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 应付请款审批单（操作/单证申请 -> 经理/老板/财务审批 -> 出纳批量打款核销）
const PaymentRequest = sequelize.define(
  'PaymentRequest',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    requestNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    supplierId: { type: DataTypes.INTEGER, allowNull: false },
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true },
    companyAccountId: { type: DataTypes.INTEGER, allowNull: true },
    currency: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'CNY' },
    totalAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    status: {
      type: DataTypes.STRING(30),
      allowNull: false,
      defaultValue: 'pending_approval',
    }, // draft / pending_approval / approved / rejected / paid
    applicantId: { type: DataTypes.INTEGER, allowNull: true },
    approverId: { type: DataTypes.INTEGER, allowNull: true },
    approvedAt: { type: DataTypes.DATE, allowNull: true },
    approveRemark: { type: DataTypes.STRING(255), allowNull: true },
    payerId: { type: DataTypes.INTEGER, allowNull: true },
    paidAt: { type: DataTypes.DATEONLY, allowNull: true },
    bankRef: { type: DataTypes.STRING(100), allowNull: true },
    hasInputInvoice: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    remark: { type: DataTypes.TEXT, allowNull: true },
    groupId: { type: DataTypes.INTEGER, allowNull: true },
    ownerId: { type: DataTypes.INTEGER, allowNull: true },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['supplierId'] }, { fields: ['status'] }, { fields: ['ourTitleId'] }],
  }
);

module.exports = PaymentRequest;
