'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 会计科目映射表（金蝶 / 用友标准凭证导出）
const AccountingMapping = sequelize.define(
  'AccountingMapping',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    ourTitleId: { type: DataTypes.INTEGER, allowNull: true },
    mappingType: { type: DataTypes.STRING(40), allowNull: false }, // ar / ap / revenue / cost / vat / bank / fx_gain_loss
    feeCategory: { type: DataTypes.STRING(40), allowNull: true },
    currency: { type: DataTypes.STRING(10), allowNull: true },
    companyAccountId: { type: DataTypes.INTEGER, allowNull: true },
    accountCode: { type: DataTypes.STRING(40), allowNull: false },
    accountName: { type: DataTypes.STRING(120), allowNull: false },
    auxType: { type: DataTypes.STRING(40), allowNull: true }, // customer / supplier / bank
    remark: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['ourTitleId'] }, { fields: ['mappingType'] }],
  }
);

module.exports = AccountingMapping;
