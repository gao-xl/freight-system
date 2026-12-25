// 演示数据初始化脚本: node src/seed.js
const bcrypt = require('bcryptjs');
const {
  sequelize,
  User,
  Customer,
  Supplier,
  Order,
  Booking,
  CustomsDeclaration,
  Document,
  OrderNode,
  FinanceRecord,
  OrderContainer,
  BillOfLading,
  PaymentReceipt,
  ReleaseRecord,
  Quotation,
  QuotationItem,
  Role,
  Permission,
  UserRole,
  RolePermission,
  FlowNode,
  PortMaster,
  ExchangeRate,
} = require('./models');
const { buildPermissions, buildRoles, buildRolePermissionMap } = require('./seedData/rbac');
const { buildV1FclSampleBundle } = require('./seedData/fclSamples');
const {
  DEFAULT_FLOW_NODES,
  DEFAULT_PORTS,
  BASE_EXCHANGE_RATES,
} = require('./seedData/referenceData');

async function seed() {
  await sequelize.sync({ force: true });
  console.log('数据库已重建');

  // 用户
  // 安全加固：预置账号统一首登强制改密，消除 admin/123456 等弱口令裸奔。
  // 集成测试可显式关闭，仅用于覆盖旧业务链路；生产/开发默认始终开启。
  const mustChangePassword = !(
    process.env.NODE_ENV === 'test' && process.env.TEST_SEED_MUST_CHANGE_PASSWORD === 'false'
  );
  const pwd = await bcrypt.hash('123456', 10);
  const users = [
    { username: 'admin', name: '系统管理员', role: 'admin', password: pwd, mustChangePassword },
    { username: 'manager', name: '张经理', role: 'manager', password: pwd, mustChangePassword },
    { username: 'operator', name: '李操作', role: 'operator', password: pwd, mustChangePassword },
    { username: 'finance', name: '王财务', role: 'finance', password: pwd, mustChangePassword },
  ];
  await User.bulkCreate(users);

  // 客户
  const customers = [
    {
      code: 'CUS20260801001',
      name: '上海华茂国际贸易有限公司',
      shortName: '华茂国际',
      type: 'exporter',
      level: 'A',
      contact: '陈磊',
      phone: '13800000001',
      email: 'chenlei@huamao.com',
      address: '上海市浦东新区世纪大道100号',
      creditLimit: 500000,
      businessScope: '纺织服装出口',
      taxNo: '91310000MA1XXXXX01',
    },
    {
      code: 'CUS20260801002',
      name: '深圳前海顺达物流有限公司',
      shortName: '顺达物流',
      type: 'forwarder',
      level: 'B',
      contact: '刘芳',
      phone: '13800000002',
      email: 'liufang@shunda.com',
      address: '深圳市南山区前海深港合作区',
      creditLimit: 300000,
      businessScope: '综合物流代理',
      taxNo: '91440300MA2XXXXX02',
    },
    {
      code: 'CUS20260801003',
      name: '广州恒丰电子科技有限公司',
      shortName: '恒丰电子',
      type: 'importer',
      level: 'A',
      contact: '周强',
      phone: '13800000003',
      email: 'zhouqiang@hengfeng.com',
      address: '广州市黄埔区科学城',
      creditLimit: 800000,
      businessScope: '电子元器件进口',
      taxNo: '91440100MA1XXXXX03',
    },
    {
      code: 'CUS20260801004',
      name: '宁波海纳进出口有限公司',
      shortName: '海纳进出口',
      type: 'exporter',
      level: 'C',
      contact: '吴敏',
      phone: '13800000004',
      email: 'wumin@haina.com',
      address: '宁波市鄞州区南部商务区',
      creditLimit: 200000,
      businessScope: '五金工具出口',
      taxNo: '91330200MA1XXXXX04',
    },
    {
      code: 'CUS20260801005',
      name: '青岛蓝海供应链股份公司',
      shortName: '蓝海供应链',
      type: 'shipper',
      level: 'B',
      contact: '郑涛',
      phone: '13800000005',
      email: 'zhengtao@blueocean.com',
      address: '青岛市市南区香港中路',
      creditLimit: 400000,
      businessScope: '大宗散货运输',
      taxNo: '91370200MA1XXXXX05',
    },
  ];
  await Customer.bulkCreate(customers);

  // 供应商
  const suppliers = [
    {
      code: 'SUP20260801001',
      name: '中远海运集装箱运输有限公司',
      category: 'carrier',
      contact: '接口专线',
      phone: '95583',
      email: 'service@cosco.com',
      ports: '上海-欧洲 | 上海-美洲',
      contractNo: 'SA-2026-001',
      paymentTerms: '月结30天',
    },
    {
      code: 'SUP20260801002',
      name: '马士基航运（中国）有限公司',
      category: 'carrier',
      contact: '华东大客户部',
      phone: '95580',
      email: 'cn.service@maersk.com',
      ports: '宁波-东南亚 | 深圳-中东',
      contractNo: 'MA-2026-002',
      paymentTerms: '月结45天',
    },
    {
      code: 'SUP20260801003',
      name: '中国南方航空货运部',
      category: 'airline',
      contact: '货运销售部',
      phone: '95539',
      email: 'cargo@csair.com',
      ports: '广州-北美 | 广州-欧洲',
      contractNo: 'CZ-2026-003',
      paymentTerms: '月结30天',
    },
    {
      code: 'SUP20260801004',
      name: '深圳大鹏报关行',
      category: 'customs_broker',
      contact: '报关联络人',
      phone: '0755-88886666',
      email: 'service@dapeng.com',
      ports: '深圳口岸',
      contractNo: 'CB-2026-004',
      paymentTerms: '单票结算',
    },
    {
      code: 'SUP20260801005',
      name: '上海东方国际物流车队',
      category: 'truck',
      contact: '调度中心',
      phone: '021-55556666',
      email: 'dispatch@east.com',
      ports: '长三角区域',
      contractNo: 'TK-2026-005',
      paymentTerms: '月结30天',
    },
  ];
  await Supplier.bulkCreate(suppliers);

  // 订单
  const orders = [
    {
      orderNo: 'SO20260801001',
      customerId: 1,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      status: 'in_progress',
      originPort: '上海港',
      destPort: '鹿特丹',
      originPlace: '南通',
      destPlace: '鹿特丹港',
      cargoDesc: '纺织服装',
      cargoWeight: 12500,
      cargoVolume: 58,
      packageCount: 420,
      containerNo: 'COSU1234567',
      etd: '2026-08-10',
      eta: '2026-09-02',
      currency: 'USD',
      totalAmount: 18500,
      remark: '直达欧洲基本港',
    },
    {
      orderNo: 'SO20260801002',
      customerId: 2,
      type: 'export',
      mode: 'sea',
      serviceType: 'lcl',
      status: 'confirmed',
      originPort: '上海港',
      destPort: '新加坡港',
      originPlace: '苏州',
      destPlace: '新加坡',
      cargoDesc: '电子配件拼箱',
      cargoWeight: 3200,
      cargoVolume: 20,
      packageCount: 150,
      etd: '2026-08-15',
      eta: '2026-08-25',
      currency: 'USD',
      totalAmount: 6800,
      remark: '拼箱货',
    },
    {
      orderNo: 'SO20260801003',
      customerId: 3,
      type: 'import',
      mode: 'air',
      serviceType: 'express',
      status: 'in_progress',
      originPort: '首尔仁川机场',
      destPort: '广州白云机场',
      originPlace: '首尔',
      destPlace: '广州',
      cargoDesc: '电子元器件',
      cargoWeight: 850,
      cargoVolume: 3,
      packageCount: 60,
      flightNo: 'CZ338',
      etd: '2026-08-08',
      eta: '2026-08-09',
      currency: 'USD',
      totalAmount: 4200,
      remark: '空运快件',
    },
    {
      orderNo: 'SO20260801004',
      customerId: 4,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      status: 'draft',
      originPort: '宁波舟山港',
      destPort: '汉堡港',
      originPlace: '义乌',
      destPlace: '汉堡',
      cargoDesc: '五金工具',
      cargoWeight: 9800,
      cargoVolume: 42,
      packageCount: 300,
      etd: '2026-08-20',
      eta: '2026-09-15',
      currency: 'USD',
      totalAmount: 13200,
      remark: '',
    },
    {
      orderNo: 'SO20260801005',
      customerId: 5,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      status: 'completed',
      originPort: '青岛港',
      destPort: '鹿特丹',
      originPlace: '济南',
      destPlace: '鹿特丹',
      cargoDesc: '大宗散货',
      cargoWeight: 22000,
      cargoVolume: 90,
      packageCount: 800,
      containerNo: 'MSKU8765432',
      etd: '2026-07-20',
      eta: '2026-08-12',
      currency: 'USD',
      totalAmount: 26800,
      remark: '已结案',
    },
  ];
  await Order.bulkCreate(orders);

  // 订舱
  const bookings = [
    {
      bookingNo: 'BK20260801001',
      orderId: 1,
      supplierId: 1,
      vesselName: 'COSCO SHIPPING ARIES',
      voyageNo: '082W',
      containerType: '40HQ',
      containerQty: 2,
      teu: 4,
      status: 'confirmed',
      bookingDate: '2026-08-05',
      etd: '2026-08-10',
      eta: '2026-09-02',
      freightCharge: 14800,
    },
    {
      bookingNo: 'BK20260801002',
      orderId: 2,
      supplierId: 2,
      vesselName: 'MAERSK HAMBURG',
      voyageNo: '521E',
      containerType: 'LCL',
      containerQty: 1,
      teu: 1,
      status: 'new',
      bookingDate: '2026-08-07',
      etd: '2026-08-15',
      eta: '2026-08-25',
      freightCharge: 5200,
    },
    {
      bookingNo: 'BK20260801003',
      orderId: 3,
      supplierId: 3,
      flightNo: 'CZ338',
      containerType: 'AIR',
      containerQty: 0,
      teu: 0,
      status: 'shipped',
      bookingDate: '2026-08-06',
      etd: '2026-08-08',
      eta: '2026-08-09',
      freightCharge: 3600,
    },
    {
      bookingNo: 'BK20260801004',
      orderId: 5,
      supplierId: 1,
      vesselName: 'COSCO SHIPPING VIRGO',
      voyageNo: '056W',
      containerType: '40GP',
      containerQty: 3,
      teu: 6,
      status: 'shipped',
      bookingDate: '2026-07-18',
      etd: '2026-07-20',
      eta: '2026-08-12',
      freightCharge: 21000,
    },
  ];
  await Booking.bulkCreate(bookings);

  // 报关
  const customs = [
    {
      declNo: 'DC20260801001',
      orderId: 1,
      supplierId: 4,
      type: 'export_clearance',
      status: 'submitted',
      hsCode: '6204.4300',
      customsValue: 18500,
      taxAmount: 0,
      submitDate: '2026-08-06',
    },
    {
      declNo: 'DC20260801002',
      orderId: 2,
      supplierId: 4,
      type: 'export_clearance',
      status: 'prepared',
      hsCode: '8542.3100',
      customsValue: 6800,
      taxAmount: 0,
    },
    {
      declNo: 'DC20260801003',
      orderId: 3,
      supplierId: 4,
      type: 'import_clearance',
      status: 'inspecting',
      hsCode: '8541.1000',
      customsValue: 4200,
      taxAmount: 546,
      submitDate: '2026-08-07',
    },
    {
      declNo: 'DC20260801004',
      orderId: 5,
      supplierId: 4,
      type: 'export_clearance',
      status: 'released',
      hsCode: '7307.9900',
      customsValue: 26800,
      taxAmount: 0,
      submitDate: '2026-07-19',
      releaseDate: '2026-07-20',
    },
  ];
  await CustomsDeclaration.bulkCreate(customs);

  // 单证
  const docs = [
    {
      docType: 'bl',
      docNo: 'COSU2008W001',
      orderId: 1,
      title: '海运提单 - 华茂纺织',
      status: 'issued',
      issuedBy: '中远海运',
      issueDate: '2026-08-08',
    },
    {
      docType: 'packing_list',
      docNo: 'PL-001-01',
      orderId: 1,
      title: '装箱单 - 华茂纺织',
      status: 'sent',
    },
    {
      docType: 'invoice',
      docNo: 'INV-001-01',
      orderId: 1,
      title: '商业发票 - 华茂纺织',
      status: 'sent',
    },
    {
      docType: 'certificate_of_origin',
      docNo: 'CO-2026-0088',
      orderId: 1,
      title: '原产地证书',
      status: 'draft',
    },
    {
      docType: 'invoice',
      docNo: 'INV-003-01',
      orderId: 3,
      title: '商业发票 - 恒丰电子',
      status: 'issued',
      issuedBy: '恒丰电子',
      issueDate: '2026-08-07',
    },
  ];
  await Document.bulkCreate(docs);

  // 报价单（头 + 明细）
  const quotations = [
    {
      quoteNo: 'QT20260801001',
      customerId: 1,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      originPort: '上海港',
      destPort: '鹿特丹',
      cargoDesc: '纺织服装',
      cargoWeight: 12500,
      cargoVolume: 58,
      packageCount: 420,
      currency: 'USD',
      totalAmount: 15100,
      costAmount: 11600,
      profitAmount: 3500,
      profitRate: 23.18,
      status: 'confirmed',
      validUntil: '2026-09-30',
      salesId: 3,
      remark: '欧洲基本港直达',
    },
    {
      quoteNo: 'QT20260801002',
      customerId: 2,
      type: 'export',
      mode: 'sea',
      serviceType: 'lcl',
      originPort: '上海港',
      destPort: '新加坡港',
      cargoDesc: '电子配件拼箱',
      cargoWeight: 3200,
      cargoVolume: 20,
      packageCount: 150,
      currency: 'USD',
      totalAmount: 6800,
      costAmount: 5200,
      profitAmount: 1600,
      profitRate: 23.53,
      status: 'sent',
      validUntil: '2026-08-31',
      salesId: 3,
      remark: '拼箱',
    },
    {
      quoteNo: 'QT20260801003',
      customerId: 4,
      type: 'export',
      mode: 'sea',
      serviceType: 'fcl',
      originPort: '宁波舟山港',
      destPort: '汉堡港',
      cargoDesc: '五金工具',
      cargoWeight: 9800,
      cargoVolume: 42,
      packageCount: 300,
      currency: 'USD',
      totalAmount: 13200,
      costAmount: 10800,
      profitAmount: 2400,
      profitRate: 18.18,
      status: 'draft',
      validUntil: '2026-09-15',
      salesId: 3,
      remark: '',
    },
  ];
  await Quotation.bulkCreate(quotations);

  const quotationItems = [
    {
      quotationId: 1,
      name: '海运运费',
      category: 'ocean_freight',
      direction: 'revenue',
      unit: '箱',
      quantity: 2,
      unitPrice: 7400,
      amount: 14800,
      costPrice: 5800,
      supplierId: 1,
    },
    {
      quotationId: 1,
      name: '报关费',
      category: 'customs_fee',
      direction: 'revenue',
      quantity: 1,
      unitPrice: 300,
      amount: 300,
      costPrice: 0,
      supplierId: 4,
    },
    {
      quotationId: 1,
      name: '船公司运费（成本）',
      category: 'ocean_freight',
      direction: 'cost',
      quantity: 2,
      unitPrice: 5800,
      amount: 11600,
      costPrice: 5800,
      supplierId: 1,
    },
    {
      quotationId: 2,
      name: '拼箱操作费',
      category: 'local_charge',
      direction: 'revenue',
      quantity: 1,
      unitPrice: 6800,
      amount: 6800,
      costPrice: 5200,
      supplierId: 2,
    },
    {
      quotationId: 2,
      name: '拼箱成本',
      category: 'other',
      direction: 'cost',
      quantity: 1,
      unitPrice: 5200,
      amount: 5200,
      costPrice: 5200,
      supplierId: 2,
    },
    {
      quotationId: 3,
      name: '海运运费',
      category: 'ocean_freight',
      direction: 'revenue',
      quantity: 1,
      unitPrice: 13200,
      amount: 13200,
      costPrice: 10800,
      supplierId: 1,
    },
    {
      quotationId: 3,
      name: '运费成本',
      category: 'ocean_freight',
      direction: 'cost',
      quantity: 1,
      unitPrice: 10800,
      amount: 10800,
      costPrice: 10800,
      supplierId: 1,
    },
  ];
  await QuotationItem.bulkCreate(quotationItems);

  // 订单履约节点（OrderNode）
  const orderNodes = [
    {
      orderId: 1,
      nodeCode: 'booked',
      status: 'done',
      doneAt: new Date('2026-08-05 09:00'),
      remark: '已完成订舱确认',
    },
    {
      orderId: 1,
      nodeCode: 'gate_in',
      status: 'done',
      doneAt: new Date('2026-08-07 14:30'),
      remark: '货物已进港',
    },
    {
      orderId: 3,
      nodeCode: 'loaded',
      status: 'done',
      doneAt: new Date('2026-08-08 08:00'),
      remark: '已装船发运',
    },
    {
      orderId: 5,
      nodeCode: 'arrived',
      status: 'done',
      doneAt: new Date('2026-08-12 06:00'),
      remark: '船舶已到港',
    },
  ];
  await OrderNode.bulkCreate(orderNodes);

  // 财务
  const finance = [
    {
      orderId: 1,
      direction: 'receivable',
      category: 'ocean_freight',
      description: '海运运费（应收）',
      amount: 14800,
      currency: 'USD',
      status: 'unpaid',
      counterpartyId: 1,
    },
    {
      orderId: 1,
      direction: 'payable',
      category: 'ocean_freight',
      description: '船公司运费（应付）',
      amount: 11800,
      currency: 'USD',
      status: 'unpaid',
      counterpartyId: 1,
    },
    {
      orderId: 2,
      direction: 'receivable',
      category: 'local_charge',
      description: '拼箱操作费（应收）',
      amount: 6800,
      currency: 'USD',
      status: 'partial',
      paidAmount: 3400,
      counterpartyId: 2,
    },
    {
      orderId: 3,
      direction: 'receivable',
      category: 'air_freight',
      description: '空运运费（应收）',
      amount: 4200,
      currency: 'USD',
      status: 'paid',
      paidAmount: 4200,
      paidAt: new Date('2026-08-08'),
      counterpartyId: 3,
    },
    {
      orderId: 3,
      direction: 'payable',
      category: 'customs_fee',
      description: '进口关税垫付（应付）',
      amount: 546,
      currency: 'CNY',
      status: 'paid',
      paidAmount: 546,
      paidAt: new Date('2026-08-08'),
    },
    {
      orderId: 5,
      direction: 'receivable',
      category: 'ocean_freight',
      description: '海运运费（应收）',
      amount: 26800,
      currency: 'USD',
      status: 'paid',
      paidAmount: 26800,
      paidAt: new Date('2026-08-13'),
      counterpartyId: 5,
    },
    {
      orderId: 5,
      direction: 'payable',
      category: 'ocean_freight',
      description: '船公司运费（应付）',
      amount: 21000,
      currency: 'USD',
      status: 'paid',
      paidAmount: 21000,
      paidAt: new Date('2026-08-13'),
    },
  ];
  await FinanceRecord.bulkCreate(finance);

  // v1.0 海运 FCL 标准样单（一票多箱出口 + 带免箱期与待放单进口）
  const sampleBundle = buildV1FclSampleBundle({ ownerId: 3 });
  const expOrd = await Order.create(sampleBundle.exportOrder);
  const expRel = sampleBundle.buildExportRelated(expOrd.id);
  await OrderContainer.bulkCreate(expRel.containers);
  await BillOfLading.create(expRel.billOfLading);
  await FinanceRecord.bulkCreate(expRel.finances);
  await PaymentReceipt.create(expRel.receipt);

  const impOrd = await Order.create(sampleBundle.importOrder);
  const impRel = sampleBundle.buildImportRelated(impOrd.id);
  await OrderContainer.bulkCreate(impRel.containers);
  await CustomsDeclaration.create(impRel.customs);
  await FinanceRecord.bulkCreate(impRel.finances);
  await ReleaseRecord.create(impRel.release);

  // RBAC：复用 seedData/rbac.js 单一数据源
  const PERMS = buildPermissions();
  const permissionRecords = await Permission.bulkCreate(PERMS);
  const roleRecords = await Role.bulkCreate(buildRoles());
  const rolePermMap = buildRolePermissionMap(PERMS);
  const permByCode = Object.fromEntries(permissionRecords.map((p) => [p.code, p.id]));
  const roleByCode = Object.fromEntries(roleRecords.map((r) => [r.code, r.id]));
  const rolePermissions = [];
  for (const [roleCode, codes] of Object.entries(rolePermMap)) {
    for (const code of codes) {
      rolePermissions.push({ roleId: roleByCode[roleCode], permissionId: permByCode[code] });
    }
  }
  await RolePermission.bulkCreate(rolePermissions);

  // RBAC：用户-角色关联（按现有用户的 role 映射）
  const seededUsers = await User.findAll();
  const userRoleMap = {
    admin: 'admin',
    manager: 'manager',
    operator: 'operator',
    finance: 'finance',
  };
  const userRoles = [];
  for (const u of seededUsers) {
    const rc = userRoleMap[u.role] || 'operator';
    userRoles.push({ userId: u.id, roleId: roleByCode[rc] });
  }
  await UserRole.bulkCreate(userRoles);

  // 基础字典数据：复用 seedData/referenceData.js 单一数据源（节点/港口/当月汇率）
  const monthStart = `${new Date().toISOString().slice(0, 7)}-01`;
  await FlowNode.bulkCreate(DEFAULT_FLOW_NODES);
  await PortMaster.bulkCreate(DEFAULT_PORTS);
  await ExchangeRate.bulkCreate(BASE_EXCHANGE_RATES.map((r) => ({ ...r, rateDate: monthStart })));

  console.log('演示数据初始化完成');
  console.log(
    `预置账号: admin / manager / operator / finance，初始密码 123456，${mustChangePassword ? '首次登录须改密' : '测试模式已关闭首次改密'}`
  );
  process.exit(0);
}

seed().catch((e) => {
  console.error('初始化失败:', e);
  process.exit(1);
});
