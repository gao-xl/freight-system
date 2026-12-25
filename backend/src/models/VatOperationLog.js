'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 增值税开票操作审计流水（开票/同步/导入/导出/回填/红冲/回调/邮件）
const VatOperationLog = sequelize.define(
  'VatOperationLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    invoiceId: { type: DataTypes.INTEGER, allowNull: true },
    action: { type: DataTypes.STRING(40), allowNull: false },
    channel: { type: DataTypes.STRING(30), allowNull: true },
    status: { type: DataTypes.STRING(20), allowNull: false }, // success / failed / pending / skipped
    requestPayload: { type: DataTypes.JSONB, allowNull: true },
    responsePayload: { type: DataTypes.JSONB, allowNull: true },
    errorMessage: { type: DataTypes.TEXT, allowNull: true },
    operatorId: { type: DataTypes.INTEGER, allowNull: true },
    apiClientId: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['invoiceId'] }, { fields: ['action'] }],
  }
);

module.exports = VatOperationLog;
