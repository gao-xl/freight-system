'use strict';

const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 中国增值税 19 位商品和服务税收分类编码映射表
const TaxClassificationCode = sequelize.define(
  'TaxClassificationCode',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.STRING(30), allowNull: false }, // 19 位税收分类编码
    shortName: { type: DataTypes.STRING(80), allowNull: false }, // 税收分类简称
    itemName: { type: DataTypes.STRING(120), allowNull: false }, // 标准票面项目名称 *简称*名称
    feeCategory: { type: DataTypes.STRING(40), allowNull: true }, // 关联费用类别（FinanceRecord.category）
    transportScope: { type: DataTypes.STRING(20), allowNull: true }, // domestic / international / null
    defaultTaxRate: { type: DataTypes.DECIMAL(5, 2), allowNull: false, defaultValue: 6 },
    isExempt: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    taxZeroFlag: { type: DataTypes.STRING(5), allowNull: true }, // '1'免税 / '2'不征税 / '3'零税率
    preferentialPolicy: { type: DataTypes.STRING(60), allowNull: true }, // 优惠政策标识
    unit: { type: DataTypes.STRING(20), allowNull: true, defaultValue: '票' },
    isDefault: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' },
    remark: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['feeCategory', 'transportScope'] }, { fields: ['code'] }],
  }
);

module.exports = TaxClassificationCode;
