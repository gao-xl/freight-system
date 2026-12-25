const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 港口相关设施主数据（集装箱码头 / 常用场站堆场 / 海关关区代码）
// 与业务单据中保存的简称/代码解耦，支持按类型下拉选择、自由输入兼容与 Excel 批量导入。
const PortFacility = sequelize.define(
  'PortFacility',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(120), allowNull: false },
    shortName: { type: DataTypes.STRING(60) },
    facilityType: {
      type: DataTypes.ENUM('terminal', 'depot', 'customs_district'),
      allowNull: false,
      defaultValue: 'depot',
    },
    portCode: { type: DataTypes.STRING(20), defaultValue: 'CNTAO' },
    platform: { type: DataTypes.STRING(50) }, // 云港通 / 陆海通 / 场站系统 / 单一窗口
    serviceScope: { type: DataTypes.STRING(120) },
    carriers: { type: DataTypes.STRING(255) },
    area: { type: DataTypes.STRING(80) },
    address: { type: DataTypes.STRING(255) },
    customsCode: { type: DataTypes.STRING(30) },
    contact: { type: DataTypes.STRING(60) },
    phone: { type: DataTypes.STRING(40) },
    enabled: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    sort: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    remark: { type: DataTypes.STRING(255) },
  },
  {
    timestamps: true,
    indexes: [{ fields: ['facilityType', 'enabled', 'sort'] }, { fields: ['portCode'] }],
  }
);

module.exports = PortFacility;
