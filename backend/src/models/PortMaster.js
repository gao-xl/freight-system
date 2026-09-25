const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 业务单据使用的港口主数据，与港口平台对接配置（portService）分离。
const PortMaster = sequelize.define(
  'PortMaster',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(100), allowNull: false, unique: true },
    code: { type: DataTypes.STRING(20), unique: true }, // UN/LOCODE 等可选编码
    country: { type: DataTypes.STRING(50) },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    remark: { type: DataTypes.STRING(255) },
  },
  { timestamps: true, indexes: [{ fields: ['enabled', 'sort'] }] }
);

module.exports = PortMaster;
