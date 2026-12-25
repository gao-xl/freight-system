'use strict';

// Onboarding 示例数据与开箱状态服务
// 职责：
//   - generateDemoData()：复用 seedData/fclSamples.js 事务生成完整 FCL 演示闭环
//   - clearDemoData()：事务内按外键依赖逆序级联物理删除演示数据
//   - getOnboardingStatus()：返回业务计数、公司配置状态、服务端初始化态与示例数据状态

const { Op } = require('sequelize');
const {
  sequelize,
  Customer,
  Supplier,
  Quotation,
  QuotationItem,
  Order,
  OrderContainer,
  OrderNode,
  Document,
  BillOfLading,
  Booking,
  CustomsDeclaration,
  FinanceRecord,
  PaymentReceipt,
  PaymentRecord,
  ReleaseRecord,
  CompanyProfile,
  DemoDataLog,
  PortMaster,
  FeeTemplate,
  ExchangeRate,
} = require('../models');
const config = require('../config');
const { logger } = require('../utils/logger');
const { countRecords } = require('../domains/finance/financeService');
const { buildV1FclSampleBundle } = require('../seedData/fclSamples');

const DEMO_PREFIX = '演示';

// 表空预检清单：任一表存在非演示数据即拒绝生成（409，绝不覆盖正式数据）
const EMPTY_CHECK_TABLES = [
  Customer,
  Supplier,
  Quotation,
  Order,
  Booking,
  CustomsDeclaration,
  FinanceRecord,
];

function makeBatchId() {
  const now = new Date();
  const pad = (v, len = 2) => String(v).padStart(len, '0');
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('');
  const rand = String(Math.floor(Math.random() * 900) + 100);
  return `demo-${stamp}-${rand}`;
}

async function hasNonDemoBusinessData() {
  for (const Model of EMPTY_CHECK_TABLES) {
    const count = await Model.count({ where: { isDemo: { [Op.ne]: true } } });
    if (count > 0) return true;
  }
  return false;
}

// 预检：核心业务表（排除 isDemo 后）必须全部为空，否则 409
async function assertTablesEmpty() {
  if (await hasNonDemoBusinessData()) {
    const err = new Error(
      '系统已有业务数据，为保护真实数据拒绝生成示例数据（可先清空示例数据或自行录入）'
    );
    err.status = 409;
    throw err;
  }
}

// 生成示例数据（幂等：先清存量 isDemo，再建新批次）
async function generateDemoData() {
  if (!config.allowDemoData) {
    const err = new Error('当前环境已禁用示例数据生成（ALLOW_DEMO_DATA=false）');
    err.status = 403;
    throw err;
  }
  await assertTablesEmpty();
  await clearDemoData();

  const now = new Date();
  const batchId = makeBatchId();
  const ts = Date.now();
  const monthStart = `${now.toISOString().slice(0, 7)}-01`;
  const day = (n) => {
    const d = new Date(now.getTime() + n * 24 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  };

  const result = await sequelize.transaction(async (t) => {
    await DemoDataLog.create({ batchId, isCleared: false }, { transaction: t });

    // ---- 客户 ×3 ----
    const customers = await Customer.bulkCreate(
      [
        {
          code: `DEMO-C-${ts}01`,
          name: `${DEMO_PREFIX}客户：上海华茂国际贸易`,
          shortName: '华茂国际',
          type: 'exporter',
          level: 'A',
          contact: '陈磊',
          phone: '021-68886666',
          email: 'demo@huamao.com',
          address: '上海市浦东新区世纪大道100号',
          creditLimit: 500000,
          businessScope: '针织成衣与家纺整箱出口',
          status: 'active',
          isDemo: true,
        },
        {
          code: `DEMO-C-${ts}02`,
          name: `${DEMO_PREFIX}客户：青岛海诚国际物流`,
          shortName: '海诚物流',
          type: 'forwarder',
          level: 'B',
          contact: '孙海洋',
          phone: '0532-88886666',
          email: 'demo@haicheng.com',
          address: '青岛市市南区香港中路61号',
          creditLimit: 300000,
          businessScope: '海运整箱货代同行合作',
          status: 'active',
          isDemo: true,
        },
        {
          code: `DEMO-C-${ts}03`,
          name: `${DEMO_PREFIX}客户：广州恒丰电子科技`,
          shortName: '恒丰电子',
          type: 'importer',
          level: 'A',
          contact: '周强',
          phone: '020-87775555',
          email: 'demo@hengfeng.com',
          address: '广州市黄埔区科学城',
          creditLimit: 800000,
          businessScope: '工业传感器进口整箱',
          status: 'active',
          isDemo: true,
        },
      ],
      { transaction: t, returning: true }
    );

    // ---- 供应商 ×2（承运人 + 报关行） ----
    const suppliers = await Supplier.bulkCreate(
      [
        {
          code: `DEMO-S-${ts}01`,
          name: `${DEMO_PREFIX}承运：中远海运`,
          category: 'carrier',
          contact: '船司专线',
          phone: '95583',
          email: 'demo@cosco.com',
          ports: '上海-汉堡 | 青岛-欧洲 | 釜山-南沙',
          paymentTerms: '月结30天',
          status: 'active',
          isDemo: true,
        },
        {
          code: `DEMO-S-${ts}02`,
          name: `${DEMO_PREFIX}报关：大鹏报关行`,
          category: 'customs_broker',
          contact: '报关联络人',
          phone: '0755-88886666',
          email: 'demo@dapeng.com',
          ports: '上海洋山 | 广州南沙',
          paymentTerms: '单票结算',
          status: 'active',
          isDemo: true,
        },
      ],
      { transaction: t, returning: true }
    );

    // ---- FCL 报价 ×2（含明细） ----
    const q1 = await Quotation.create(
      {
        quoteNo: `DEMO-Q-${ts}01`,
        customerId: customers[0].id,
        type: 'export',
        mode: 'sea',
        serviceType: 'fcl',
        originPort: '上海港',
        destPort: '汉堡港',
        originPlace: '南通',
        destPlace: '汉堡',
        cargoDesc: '针织成衣及家纺面料（2×40HQ）',
        cargoWeight: 23.6,
        cargoVolume: 112.5,
        packageCount: 640,
        currency: 'USD',
        totalAmount: 5700,
        costAmount: 4400,
        profitAmount: 1300,
        profitRate: 22.81,
        status: 'converted',
        validUntil: day(30),
        isDemo: true,
      },
      { transaction: t }
    );
    await QuotationItem.bulkCreate(
      [
        {
          quotationId: q1.id,
          name: '海运费 40HQ（应收）',
          category: 'ocean_freight',
          direction: 'revenue',
          unit: '箱',
          quantity: 2,
          unitPrice: 2850,
          currency: 'USD',
          amount: 5700,
          isDemo: true,
        },
        {
          quotationId: q1.id,
          name: '船司海运费成本（应付）',
          category: 'ocean_freight',
          direction: 'cost',
          unit: '箱',
          quantity: 2,
          unitPrice: 2200,
          currency: 'USD',
          amount: 4400,
          supplierId: suppliers[0].id,
          isDemo: true,
        },
      ],
      { transaction: t }
    );

    const q2 = await Quotation.create(
      {
        quoteNo: `DEMO-Q-${ts}02`,
        customerId: customers[2].id,
        type: 'import',
        mode: 'sea',
        serviceType: 'fcl',
        originPort: '釜山港',
        destPort: '广州南沙港',
        originPlace: '釜山',
        destPlace: '广州黄埔',
        cargoDesc: '精密工业传感器配件（1×40GP）',
        cargoWeight: 18.2,
        cargoVolume: 48.0,
        packageCount: 210,
        currency: 'USD',
        totalAmount: 1950,
        costAmount: 1450,
        profitAmount: 500,
        profitRate: 25.64,
        status: 'sent',
        validUntil: day(30),
        isDemo: true,
      },
      { transaction: t }
    );
    await QuotationItem.bulkCreate(
      [
        {
          quotationId: q2.id,
          name: '进口海运费及换单费（应收）',
          category: 'ocean_freight',
          direction: 'revenue',
          unit: '箱',
          quantity: 1,
          unitPrice: 1950,
          currency: 'USD',
          amount: 1950,
          isDemo: true,
        },
      ],
      { transaction: t }
    );

    // ---- 复用 fclSamples.js 构建 v1.0 海运整箱标准样单（一出口两箱 + 一进口免箱期） ----
    const sampleBundle = buildV1FclSampleBundle({ now, ownerId: null, groupId: null });

    const expOrd = await Order.create(
      {
        ...sampleBundle.exportOrder,
        orderNo: `DEMO-SO-${ts}01`,
        customerId: customers[0].id,
        quotationId: q1.id,
        bookingNo: `DEMO-COSU-${ts}`,
        mblNo: `DEMO-MBL-${ts}01`,
        isDemo: true,
      },
      { transaction: t }
    );
    const expRel = sampleBundle.buildExportRelated(expOrd.id);
    await OrderContainer.bulkCreate(expRel.containers, { transaction: t });
    await BillOfLading.create(
      {
        ...expRel.billOfLading,
        blNo: `DEMO-BL-${ts}01`,
        carrierId: suppliers[0].id,
      },
      { transaction: t }
    );
    await Booking.create(
      {
        bookingNo: `DEMO-BK-${ts}01`,
        orderId: expOrd.id,
        supplierId: suppliers[0].id,
        vesselName: expOrd.vessel,
        voyageNo: expOrd.voyage,
        containerType: '40HQ',
        containerQty: 2,
        teu: 4,
        status: 'confirmed',
        bookingDate: day(-2),
        etd: expOrd.etd,
        eta: expOrd.eta,
        freightCharge: 4400,
        isDemo: true,
      },
      { transaction: t }
    );
    await FinanceRecord.bulkCreate(
      expRel.finances.map((f) => ({
        ...f,
        settleMonth: monthStart,
        counterpartyId: f.direction === 'receivable' ? customers[0].id : suppliers[0].id,
        isDemo: true,
      })),
      { transaction: t, individualHooks: true }
    );
    await PaymentReceipt.create(
      {
        ...expRel.receipt,
        receiptNo: `DEMO-REC-${ts}01`,
        customerId: customers[0].id,
      },
      { transaction: t }
    );

    const impOrd = await Order.create(
      {
        ...sampleBundle.importOrder,
        orderNo: `DEMO-SO-${ts}02`,
        customerId: customers[2].id,
        quotationId: q2.id,
        bookingNo: `DEMO-MAEU-${ts}`,
        mblNo: `DEMO-MBL-${ts}02`,
        isDemo: true,
      },
      { transaction: t }
    );
    const impRel = sampleBundle.buildImportRelated(impOrd.id);
    await OrderContainer.bulkCreate(impRel.containers, { transaction: t });
    await CustomsDeclaration.create(
      {
        ...impRel.customs,
        declNo: `DEMO-DECL-${ts}01`,
        supplierId: suppliers[1].id,
        isDemo: true,
      },
      { transaction: t }
    );
    await FinanceRecord.bulkCreate(
      impRel.finances.map((f) => ({
        ...f,
        settleMonth: monthStart,
        counterpartyId: customers[2].id,
        isDemo: true,
      })),
      { transaction: t, individualHooks: true }
    );
    await ReleaseRecord.create(
      {
        ...impRel.release,
        releaseNo: `DEMO-REL-${ts}01`,
      },
      { transaction: t }
    );

    const counts = {
      customers: customers.length,
      suppliers: suppliers.length,
      quotations: 2,
      orders: 2,
      containers: expRel.containers.length + impRel.containers.length,
      bookings: 1,
      declarations: 1,
      billsOfLading: 1,
      financeRecords: expRel.finances.length + impRel.finances.length,
      paymentReceipts: 1,
      releaseRecords: 1,
    };
    return { batchId, counts };
  });

  logger.info(`[DEMO] 已生成 FCL 示例数据：批次 ${batchId} ${JSON.stringify(result.counts)}`);
  return result;
}

// 一键清空示例数据（事务内按外键依赖逆序物理清理全部演示记录及其关联子表）
async function clearDemoData() {
  let deleted = 0;
  await sequelize.transaction(async (t) => {
    const demoOrderIds = (
      await Order.findAll({
        where: { isDemo: true },
        attributes: ['id'],
        paranoid: false,
        transaction: t,
      })
    ).map((r) => r.id);
    const demoQuoteIds = (
      await Quotation.findAll({
        where: { isDemo: true },
        attributes: ['id'],
        paranoid: false,
        transaction: t,
      })
    ).map((r) => r.id);
    const demoCustomerIds = (
      await Customer.findAll({
        where: { isDemo: true },
        attributes: ['id'],
        paranoid: false,
        transaction: t,
      })
    ).map((r) => r.id);
    const demoReceiptIds = demoCustomerIds.length
      ? (
          await PaymentReceipt.findAll({
            where: { customerId: demoCustomerIds },
            attributes: ['id'],
            transaction: t,
          })
        ).map((r) => r.id)
      : [];

    if (demoCustomerIds.length || demoReceiptIds.length) {
      const prConds = [];
      if (demoCustomerIds.length) prConds.push({ customerId: demoCustomerIds });
      if (demoReceiptIds.length) prConds.push({ receiptId: demoReceiptIds });
      deleted += await PaymentRecord.destroy({
        where: { [Op.or]: prConds },
        force: true,
        transaction: t,
      });
    }
    if (demoCustomerIds.length) {
      deleted += await PaymentReceipt.destroy({
        where: { customerId: demoCustomerIds },
        force: true,
        transaction: t,
      });
    }
    if (demoOrderIds.length) {
      deleted += await ReleaseRecord.destroy({
        where: { orderId: demoOrderIds },
        force: true,
        transaction: t,
      });
      deleted += await BillOfLading.destroy({
        where: { orderId: demoOrderIds },
        force: true,
        transaction: t,
      });
      deleted += await OrderContainer.destroy({
        where: { orderId: demoOrderIds },
        force: true,
        transaction: t,
      });
      deleted += await OrderNode.destroy({
        where: { orderId: demoOrderIds },
        force: true,
        transaction: t,
      });
      deleted += await Document.destroy({
        where: { orderId: demoOrderIds },
        force: true,
        transaction: t,
      });
    }

    const finWhere = demoOrderIds.length
      ? { [Op.or]: [{ isDemo: true }, { orderId: demoOrderIds }] }
      : { isDemo: true };
    deleted += await FinanceRecord.destroy({ where: finWhere, force: true, transaction: t });

    const declWhere = demoOrderIds.length
      ? { [Op.or]: [{ isDemo: true }, { orderId: demoOrderIds }] }
      : { isDemo: true };
    deleted += await CustomsDeclaration.destroy({ where: declWhere, force: true, transaction: t });

    const bookWhere = demoOrderIds.length
      ? { [Op.or]: [{ isDemo: true }, { orderId: demoOrderIds }] }
      : { isDemo: true };
    deleted += await Booking.destroy({ where: bookWhere, force: true, transaction: t });

    if (demoQuoteIds.length) {
      deleted += await QuotationItem.destroy({
        where: { quotationId: demoQuoteIds },
        force: true,
        transaction: t,
      });
    }
    deleted += await Quotation.destroy({ where: { isDemo: true }, force: true, transaction: t });
    if (demoOrderIds.length) {
      deleted += await Order.destroy({ where: { id: demoOrderIds }, force: true, transaction: t });
    }
    deleted += await Supplier.destroy({ where: { isDemo: true }, force: true, transaction: t });
    deleted += await Customer.destroy({ where: { isDemo: true }, force: true, transaction: t });

    await DemoDataLog.update({ isCleared: true }, { where: { isCleared: false }, transaction: t });
  });
  logger.info(`[DEMO] 示例数据已清空，删除 ${deleted} 条`);
  return deleted;
}

async function getDemoDataSummary() {
  const [activeLog, demoOrders, demoCustomers, nonDemoExists] = await Promise.all([
    DemoDataLog.findOne({ where: { isCleared: false }, order: [['createdAt', 'DESC']] }),
    Order.count({ where: { isDemo: true } }),
    Customer.count({ where: { isDemo: true } }),
    hasNonDemoBusinessData(),
  ]);
  const active = !!(activeLog || demoOrders > 0 || demoCustomers > 0);
  return {
    enabled: config.allowDemoData,
    active,
    batchId: activeLog?.batchId || null,
    createdAt: activeLog?.createdAt || null,
    canGenerate: config.allowDemoData && !nonDemoExists,
  };
}

// 空态与开箱状态权威源（向下兼容 Checklist/EmptyGuide 的 7 个基础字段，并补充服务端开箱状态与示例数据摘要）
async function getOnboardingStatus() {
  const [
    customers,
    quotations,
    orders,
    bookings,
    declarations,
    financeRecords,
    companyProfile,
    demoData,
    portsCount,
    feeTemplatesCount,
    ratesCount,
  ] = await Promise.all([
    Customer.count(),
    Quotation.count(),
    Order.count(),
    Booking.count(),
    CustomsDeclaration.count(),
    countRecords(),
    CompanyProfile.findOne({ order: [['id', 'ASC']] }),
    getDemoDataSummary(),
    PortMaster.count(),
    FeeTemplate.count(),
    ExchangeRate.count(),
  ]);
  return {
    customers,
    quotations,
    orders,
    bookings,
    declarations,
    financeRecords,
    companyConfigured: !!(
      companyProfile &&
      companyProfile.companyName &&
      String(companyProfile.companyName).trim()
    ),
    onboardingStatus: companyProfile?.onboardingStatus || 'pending',
    onboardingCompletedAt: companyProfile?.onboardingCompletedAt || null,
    usageMode: companyProfile?.usageMode || 'personal',
    defaultCurrency: companyProfile?.defaultCurrency || 'CNY',
    demoData,
    presets: {
      portsCount,
      feeTemplatesCount,
      ratesCount,
    },
  };
}

module.exports = {
  generateDemoData,
  clearDemoData,
  getOnboardingStatus,
  getDemoDataSummary,
};
