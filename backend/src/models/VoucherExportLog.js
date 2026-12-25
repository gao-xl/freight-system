'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 财务凭证导出批次日志（防重复导出）
const VoucherExportLog = sequelize.define(
  'VoucherExportLog',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    batchNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    erpType: { type: DataTypes.STRING(30), allowNull: false }, // kingdee_cloud / kingdee_kis / yonyou_tplus / yonyou_haokuaiji
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true },
    periodCode: { type: DataTypes.STRING(10), allowNull: false },
    recordCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    feeIds: { type: DataTypes.JSONB, allowNull: true },
    exportedBy: { type: DataTypes.INTEGER, allowNull: true },
    exportedAt: { type: DataTypes.DATE, allowNull: false },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['periodCode'] }, { fields: ['ourTitleId'] }],
  }
);

module.exports = VoucherExportLog;
