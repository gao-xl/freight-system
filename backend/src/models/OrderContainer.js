const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// C6 一单多箱管理：逐箱记录箱号/封号/尺寸/重量/状态
const OrderContainer = sequelize.define(
  'OrderContainer',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    containerNo: { type: DataTypes.STRING(20), allowNull: false }, // 箱号
    sealNo: { type: DataTypes.STRING(20) }, // 封号
    sizeType: {
      type: DataTypes.ENUM('20GP', '40GP', '40HQ', '45HQ', '20RF', '40RF'),
      defaultValue: '40HQ',
    }, // 标准箱型
    cargoDesc: { type: DataTypes.STRING(255) }, // 本箱货描
    weight: { type: DataTypes.DECIMAL(12, 2) }, // 货重(t)
    tareWeight: { type: DataTypes.DECIMAL(12, 2) }, // 箱皮重(t)
    vgmWeight: { type: DataTypes.DECIMAL(12, 2) }, // VGM 总重(t)
    volume: { type: DataTypes.DECIMAL(12, 2) }, // 体积(m3)
    packageCount: { type: DataTypes.INTEGER }, // 件数
    status: {
      type: DataTypes.ENUM('planned', 'gate_in', 'loaded', 'arrived', 'delivered'),
      defaultValue: 'planned',
    }, // 逐箱状态
    depotName: { type: DataTypes.STRING(80) }, // 提还箱/装箱场站
    gateInAt: { type: DataTypes.DATE }, // 进港/进场时间
    customsStatus: { type: DataTypes.STRING(40) }, // 场站/口岸通关状态（运抵/放行/查验）
    lastDepotSyncAt: { type: DataTypes.DATE }, // 最近一次场站同步时间
    remark: { type: DataTypes.STRING(255) },
  },
  { timestamps: true, indexes: [{ fields: ['orderId'] }] }
);

module.exports = OrderContainer;
