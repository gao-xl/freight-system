const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 供应商（船公司/航空公司/报关行/车队等）
const Supplier = sequelize.define(
  'Supplier',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.STRING(30), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    category: {
      type: DataTypes.ENUM(
        'carrier',
        'co_loader',
        'overseas_agent',
        'airline',
        'customs_broker',
        'truck',
        'warehouse',
        'other'
      ),
      defaultValue: 'carrier',
    },
    contact: { type: DataTypes.STRING(50) },
    phone: { type: DataTypes.STRING(30) },
    email: { type: DataTypes.STRING(100) },
    address: { type: DataTypes.STRING(255) },
    ports: { type: DataTypes.STRING(255) }, // 主营航线/港口
    contractNo: { type: DataTypes.STRING(50) },
    contractExpireAt: { type: DataTypes.DATEONLY, allowNull: true }, // 协议/月结资质到期日
    paymentTerms: { type: DataTypes.STRING(100) },
    rating: {
      type: DataTypes.ENUM('preferred', 'normal', 'caution', 'blacklist'),
      allowNull: false,
      defaultValue: 'normal',
    }, // 供应商履约评级：优选 / 正常 / 慎用预警 / 黑名单
    bankAccounts: {
      type: DataTypes.JSONB,
      allowNull: false,
      defaultValue: [],
    }, // 本外币收款账户组：[{ currency, accountName, bankName, accountNo, swiftCode, isDefault }]
    linkedCustomerId: { type: DataTypes.INTEGER, allowNull: true }, // 客商一体关联客户 ID
    remark: { type: DataTypes.TEXT },
    status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属操作员（负责人）
    version: { type: DataTypes.INTEGER, defaultValue: 0 }, // P3.7 乐观锁
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // Onboarding 演示数据标记（可一键清空）
  },
  { timestamps: true, paranoid: true }
);

module.exports = Supplier;
