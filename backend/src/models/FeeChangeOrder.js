'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 财务费用更改单主表（按订单一单多行）
// 用于已锁账期、已锁费或已放单订单的合规费用调整，审批通过后不动历史记录，在目标开放账期追加同方向正/负差额
const FeeChangeOrder = sequelize.define(
  'FeeChangeOrder',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    changeNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    targetPeriodCode: { type: DataTypes.STRING(7), allowNull: false }, // 审批后差额落账的目标开放账期 YYYY-MM
    status: {
      type: DataTypes.ENUM(
        'draft',
        'pending',
        'manager_pending',
        'approved',
        'rejected',
        'cancelled'
      ),
      allowNull: false,
      defaultValue: 'pending',
    },
    reason: { type: DataTypes.TEXT, allowNull: false },
    requiresManagerApproval: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    escalationReason: { type: DataTypes.STRING(255), allowNull: true },
    beforeProfitLocal: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    afterProfitLocal: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    requestedBy: { type: DataTypes.INTEGER, allowNull: true },
    requestedAt: { type: DataTypes.DATE, allowNull: true },
    approvedBy: { type: DataTypes.INTEGER, allowNull: true },
    approvedAt: { type: DataTypes.DATE, allowNull: true },
    approveRemark: { type: DataTypes.TEXT, allowNull: true },
    rejectedBy: { type: DataTypes.INTEGER, allowNull: true },
    rejectedAt: { type: DataTypes.DATE, allowNull: true },
    groupId: { type: DataTypes.INTEGER, allowNull: true },
    ownerId: { type: DataTypes.INTEGER, allowNull: true },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  },
  {
    timestamps: true,
    indexes: [
      { fields: ['orderId'] },
      { fields: ['targetPeriodCode', 'status'] },
      { fields: ['status'] },
    ],
  }
);

module.exports = FeeChangeOrder;
