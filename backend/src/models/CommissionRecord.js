const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 佣金记录：由规则按订单生成（source=rule）或手工登记（source=manual），
// 经财务确认后进入财务总账（financeRecordId）；销售提成仅确认记账，不生成财务费用。
const CommissionRecord = sequelize.define(
  'CommissionRecord',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    commissionNo: { type: DataTypes.STRING(40), allowNull: false },
    direction: {
      type: DataTypes.ENUM('rebate', 'payable', 'bonus'),
      allowNull: false,
    },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    ruleId: { type: DataTypes.INTEGER, allowNull: true }, // 为空表示手工登记
    customerId: { type: DataTypes.INTEGER, allowNull: true }, // 订单客户快照
    counterpartyId: { type: DataTypes.INTEGER, allowNull: true }, // 返佣方 / 受佣方供应商
    salesUserId: { type: DataTypes.INTEGER, allowNull: true }, // 销售提成归属业务员
    source: { type: DataTypes.ENUM('rule', 'manual'), allowNull: false, defaultValue: 'manual' },
    baseType: { type: DataTypes.ENUM('cost', 'revenue', 'profit'), allowNull: true },
    baseAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.STRING(10), allowNull: false },
    calcType: {
      type: DataTypes.ENUM('percent', 'fixed'),
      allowNull: false,
      defaultValue: 'percent',
    },
    rate: { type: DataTypes.DECIMAL(8, 4), allowNull: true },
    amount: { type: DataTypes.DECIMAL(15, 2), allowNull: false },
    adjustedReason: { type: DataTypes.STRING(255), allowNull: true }, // 调整规则计算结果时必填
    status: {
      type: DataTypes.ENUM('pending', 'confirmed', 'cancelled'),
      allowNull: false,
      defaultValue: 'pending',
    },
    financeRecordId: { type: DataTypes.INTEGER, allowNull: true }, // 确认后生成的财务费用
    confirmedBy: { type: DataTypes.INTEGER, allowNull: true },
    confirmedAt: { type: DataTypes.DATE, allowNull: true },
    cancelledReason: { type: DataTypes.STRING(255), allowNull: true },
    remark: { type: DataTypes.STRING(255) },
    dedupeKey: { type: DataTypes.STRING(120), allowNull: true }, // 规则生成去重键：ruleId:orderId:counterpartyId:currency
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属人
    version: { type: DataTypes.INTEGER, defaultValue: 0 },
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    timestamps: true,
    indexes: [
      // PostgreSQL 下 NULL 互不相等：手工登记的记录 dedupeKey 为空，不受唯一约束影响
      { unique: true, fields: ['dedupeKey'] },
      { fields: ['orderId'] },
      { fields: ['financeRecordId'] },
    ],
  }
);

module.exports = CommissionRecord;
