const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 业务订单
const Order = sequelize.define(
  'Order',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    orderNo: { type: DataTypes.STRING(40), allowNull: false, unique: true },
    customerId: { type: DataTypes.INTEGER, allowNull: false },
    type: { type: DataTypes.ENUM('import', 'export', 'transit'), defaultValue: 'export' },
    mode: { type: DataTypes.ENUM('sea', 'air', 'land', 'rail'), defaultValue: 'sea' },
    serviceType: { type: DataTypes.ENUM('fcl', 'lcl', 'charter', 'express'), defaultValue: 'fcl' },
    status: {
      type: DataTypes.ENUM('draft', 'confirmed', 'in_progress', 'completed', 'cancelled'),
      defaultValue: 'draft',
    },
    originPort: { type: DataTypes.STRING(50) },
    destPort: { type: DataTypes.STRING(50) },
    originPlace: { type: DataTypes.STRING(100) },
    destPlace: { type: DataTypes.STRING(100) },
    cargoDesc: { type: DataTypes.STRING(255) },
    cargoWeight: { type: DataTypes.DECIMAL(12, 2) },
    cargoVolume: { type: DataTypes.DECIMAL(12, 2) },
    chargeableWeight: { type: DataTypes.DECIMAL(12, 2), allowNull: true }, // 空运/拼箱计费重
    flightNo: { type: DataTypes.STRING(50), allowNull: true }, // 空运航班号
    awbNo: { type: DataTypes.STRING(50), allowNull: true }, // 空运运单号
    masterOrderId: { type: DataTypes.INTEGER, allowNull: true }, // 一主多分主单关联订单 ID
    packageCount: { type: DataTypes.INTEGER },
    containerNo: { type: DataTypes.TEXT }, // 支持一票任意多柜（消除原 VARCHAR(50) >=5 柜溢出）
    // FCL 海运操作与四截/实际船期字段
    carrier: { type: DataTypes.STRING(100) },
    vessel: { type: DataTypes.STRING(100) },
    voyage: { type: DataTypes.STRING(50) },
    bookingNo: { type: DataTypes.STRING(50) },
    mblNo: { type: DataTypes.STRING(50) },
    incoterms: { type: DataTypes.STRING(20) },
    originPortCode: { type: DataTypes.STRING(20) },
    destPortCode: { type: DataTypes.STRING(20) },
    etd: { type: DataTypes.DATEONLY }, // 预计发运
    eta: { type: DataTypes.DATEONLY }, // 预计到港
    atd: { type: DataTypes.DATEONLY }, // 实际开船
    ata: { type: DataTypes.DATEONLY }, // 实际到港
    siCutoff: { type: DataTypes.DATE }, // 截提单补料
    vgmCutoff: { type: DataTypes.DATE }, // 截 VGM
    customsCutoff: { type: DataTypes.DATE }, // 截报关
    portCutoff: { type: DataTypes.DATE }, // 截港
    terminal: { type: DataTypes.STRING(100) }, // 码头
    depot: { type: DataTypes.STRING(100) }, // 提还箱/装箱场站
    customsDistrict: { type: DataTypes.STRING(60) }, // 申报关区（如 4218 前湾港）
    openTime: { type: DataTypes.DATE }, // 开港时间
    cutoffTime: { type: DataTypes.DATE }, // 截港时间(兼容字段)
    // 进口免箱期与轻量拖车装箱记录
    freeTimeDays: { type: DataTypes.INTEGER },
    freeTimeExpireAt: { type: DataTypes.DATEONLY },
    loadingFactory: { type: DataTypes.STRING(150) },
    loadingTime: { type: DataTypes.DATE },
    truckCompany: { type: DataTypes.STRING(100) },
    truckPlate: { type: DataTypes.STRING(30) },
    driverPhone: { type: DataTypes.STRING(30) },
    currency: { type: DataTypes.STRING(10), defaultValue: 'USD' },
    totalAmount: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 }, // [DEPRECATED] 非结算参考口径，实际结算走 FinanceRecord
    quotationId: { type: DataTypes.INTEGER },
    salesId: { type: DataTypes.INTEGER },
    releaseStatus: {
      type: DataTypes.ENUM('none', 'pending', 'approved', 'delivered'),
      defaultValue: 'none',
    }, // 放单状态
    groupId: { type: DataTypes.INTEGER }, // B2 归属小组
    ownerId: { type: DataTypes.INTEGER }, // B2 归属操作员（负责人）
    remark: { type: DataTypes.TEXT },
    version: { type: DataTypes.INTEGER, defaultValue: 0 }, // P3.7 乐观锁
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // Onboarding 演示数据标记（可一键清空）
  },
  { timestamps: true, paranoid: true }
);

module.exports = Order;
