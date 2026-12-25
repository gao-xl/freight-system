const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 客户档案
const Customer = sequelize.define(
  'Customer',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    code: { type: DataTypes.STRING(30), allowNull: false, unique: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    shortName: { type: DataTypes.STRING(50) },
    type: {
      type: DataTypes.ENUM('shipper', 'consignee', 'forwarder', 'importer', 'exporter', 'other'),
      defaultValue: 'shipper',
    },
    level: { type: DataTypes.ENUM('A', 'B', 'C', 'D'), defaultValue: 'B' },
    contact: { type: DataTypes.STRING(50) },
    phone: { type: DataTypes.STRING(30) },
    email: { type: DataTypes.STRING(100) },
    address: { type: DataTypes.STRING(255) },
    creditLimit: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    creditLimitAdjust: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 }, // 过渡期授信占用手工修正
    creditCurrency: { type: DataTypes.STRING(10), defaultValue: 'CNY' },
    paymentTermDays: { type: DataTypes.INTEGER, defaultValue: 30 }, // 账期天数（v1 规范字段）
    paymentTerms: { type: DataTypes.INTEGER, defaultValue: 30 }, // 兼容旧账期天数字段
    settlementType: {
      type: DataTypes.ENUM('cod_before_release', 'copy_bl', 'monthly'),
      allowNull: false,
      defaultValue: 'monthly',
    }, // 结算方式：票结款到放单 / 见提单复印件付款 / 月结
    creditControlMode: {
      type: DataTypes.ENUM('warn_only', 'block_over_limit', 'blacklist'),
      allowNull: false,
      defaultValue: 'warn_only',
    }, // 三级信控模式：仅预警 / 超限硬拦截转特批 / 失信黑名单
    linkedSupplierId: { type: DataTypes.INTEGER, allowNull: true }, // 客商一体（同行/海外代理）关联供应商 ID
    businessScope: { type: DataTypes.STRING(255) },
    taxNo: { type: DataTypes.STRING(50) },
    bankName: { type: DataTypes.STRING(120) }, // 开票开户行
    bankAccount: { type: DataTypes.STRING(60) }, // 开票银行账号
    invoiceAddress: { type: DataTypes.STRING(255) }, // 开票注册地址
    invoicePhone: { type: DataTypes.STRING(50) }, // 开票联系电话
    invoiceEmail: { type: DataTypes.STRING(120) }, // 收票邮箱（数电票交付）
    defaultVatType: { type: DataTypes.STRING(20), defaultValue: 'vat_special' }, // 默认数电票种：vat_special / vat_normal
    remark: { type: DataTypes.TEXT },
    status: { type: DataTypes.ENUM('active', 'inactive'), defaultValue: 'active' },
    lastFollowAt: { type: DataTypes.DATE }, // 最近跟进时间
    nextFollowAt: { type: DataTypes.DATE }, // 下次跟进时间
    customFields: { type: DataTypes.TEXT }, // B4 自定义字段扩展（JSON 字符串）
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属操作员（负责人）
    version: { type: DataTypes.INTEGER, defaultValue: 0 }, // P3.7 乐观锁
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // Onboarding 演示数据标记（可一键清空）
  },
  { timestamps: true, paranoid: true }
);

module.exports = Customer;
