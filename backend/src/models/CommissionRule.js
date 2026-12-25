const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 佣金规则：按方向（应收返佣 / 应付佣金 / 销售提成）配置计算基数与比例或固定金额，
// 同一订单同一方向下 priority 大的规则先生效，命中后不再继续匹配低优先级规则。
const CommissionRule = sequelize.define(
  'CommissionRule',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(100), allowNull: false },
    direction: {
      type: DataTypes.ENUM('rebate', 'payable', 'bonus'),
      allowNull: false,
    }, // rebate=应收返佣（供应商返给公司） payable=应付佣金（公司付给经纪人/同行） bonus=销售提成（内部）
    supplierId: { type: DataTypes.INTEGER, allowNull: true }, // 返佣方 / 受佣方；返佣规则留空表示适用于所有供应商
    salesUserId: { type: DataTypes.INTEGER, allowNull: true }, // 提成规则指定的业务员；留空表示取订单归属业务员
    baseType: {
      type: DataTypes.ENUM('cost', 'revenue', 'profit'),
      allowNull: false,
      defaultValue: 'cost',
    }, // 计算基数：cost=订单应付成本 revenue=订单应收 profit=订单毛利（应收-应付）
    baseCategory: { type: DataTypes.STRING(30), allowNull: true }, // 仅取该费用类别的金额作为基数；留空表示全部费用
    calcType: {
      type: DataTypes.ENUM('percent', 'fixed'),
      allowNull: false,
      defaultValue: 'percent',
    },
    rate: { type: DataTypes.DECIMAL(8, 4), allowNull: true }, // percent 时的百分比，如 5.0000 表示 5%
    fixedAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: true }, // fixed 时的固定金额
    currency: { type: DataTypes.STRING(10), allowNull: true }, // fixed 时的币种；percent 时沿用基数币种
    effectiveFrom: { type: DataTypes.DATEONLY, allowNull: true }, // 生效日期（按订单创建日期匹配）
    effectiveTo: { type: DataTypes.DATEONLY, allowNull: true },
    priority: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    status: {
      type: DataTypes.ENUM('active', 'inactive'),
      allowNull: false,
      defaultValue: 'active',
    },
    remark: { type: DataTypes.STRING(255) },
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属人
    version: { type: DataTypes.INTEGER, defaultValue: 0 },
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  { timestamps: true }
);

module.exports = CommissionRule;
