// 入参校验 schema 集中定义（joi）
// 约定：createSchema 校验必填；updateSchema 全部可选但校验类型/枚举
// 均 .unknown(true) 允许额外字段，避免误伤扩展字段
const Joi = require('joi');
const { joiPassword } = require('../utils/passwordPolicy');
const { MAX_AMOUNT } = require('../utils/money');

const id = Joi.number().integer().positive();
const str = (max) => Joi.string().trim().max(max).allow('', null);
const text = Joi.string().allow('', null);
const dec = Joi.number().min(-MAX_AMOUNT).max(MAX_AMOUNT).allow(null);
const date = Joi.date().allow(null);
const dateOnly = Joi.alternatives().try(Joi.date(), Joi.date().iso()).allow(null, '');
const enumVal = (vals) =>
  Joi.string()
    .valid(...vals)
    .allow('', null);

// 认证
const login = Joi.object({
  username: Joi.string().trim().max(50).required(),
  password: Joi.string().max(255).required(),
}).unknown(true);

const changePassword = Joi.object({
  oldPassword: Joi.string().max(255).required(),
  newPassword: joiPassword(true),
}).unknown(true);

// M3 刷新会话：refresh token 优先由 HttpOnly Cookie 承载；
// 保留 body 字段仅用于非浏览器客户端兼容，不能标记为必填。
const refresh = Joi.object({
  refreshToken: Joi.string().max(512).optional(),
}).unknown(true);

// S4 二次认证：暂态凭证 + 验证码
const twoFactorSend = Joi.object({
  pendingToken: Joi.string().max(2048).required(),
}).unknown(true);

const twoFactorVerify = Joi.object({
  pendingToken: Joi.string().max(2048).allow('').optional(), // 登录态复核不需要 pendingToken
  code: Joi.string().max(16).required(),
}).unknown(true);

// 客户
const customerBase = Joi.object({
  code: str(30),
  name: str(100),
  shortName: str(50),
  type: enumVal(['shipper', 'consignee', 'forwarder', 'importer', 'exporter', 'other']),
  level: enumVal(['A', 'B', 'C', 'D']),
  contact: str(50),
  phone: str(30),
  email: Joi.string().email().max(100).allow('', null),
  address: str(255),
  creditLimit: dec,
  creditCurrency: str(10),
  paymentTermDays: Joi.number().integer().min(0).max(3650).allow(null),
  paymentTerms: str(100),
  settlementType: enumVal(['cash', 'monthly', 'credit', 'prepaid']),
  // 与模型枚举（warn_only / block_over_limit / blacklist）对齐；none / warn 为历史取值，继续兼容
  creditControlMode: enumVal(['warn_only', 'block_over_limit', 'blacklist', 'none', 'warn']),
  linkedSupplierId: id.allow(null),
  businessScope: str(255),
  taxNo: str(50),
  bankName: str(120),
  bankAccount: str(60),
  invoiceAddress: str(255),
  invoicePhone: str(50),
  invoiceEmail: Joi.string().email().max(120).allow('', null),
  defaultVatType: enumVal(['vat_special', 'vat_normal']),
  remark: text,
  status: enumVal(['active', 'inactive']),
  lastFollowAt: date,
  nextFollowAt: date,
}).unknown(true);
const customerCreate = customerBase.keys({ name: Joi.string().trim().max(100).required() });
const customerUpdate = customerBase;

// 供应商
const supplierBase = Joi.object({
  code: str(30),
  name: str(100),
  category: enumVal([
    'carrier',
    'airline',
    'customs_broker',
    'truck',
    'warehouse',
    'co_loader',
    'overseas_agent',
    'other',
  ]),
  contact: str(50),
  phone: str(30),
  email: Joi.string().email().max(100).allow('', null),
  address: str(255),
  ports: str(255),
  contractNo: str(50),
  contractExpireAt: dateOnly,
  rating: Joi.number().integer().min(1).max(5).allow(null),
  bankAccounts: Joi.array().items(Joi.object().unknown(true)).allow(null),
  linkedCustomerId: id.allow(null),
  paymentTerms: str(100),
  remark: text,
  status: enumVal(['active', 'inactive']),
}).unknown(true);
const supplierCreate = supplierBase.keys({ name: Joi.string().trim().max(100).required() });
const supplierUpdate = supplierBase;

// 订单
const orderBase = Joi.object({
  orderNo: str(40),
  customerId: id,
  type: enumVal(['import', 'export', 'transit']),
  mode: enumVal(['sea', 'air', 'land', 'rail']),
  serviceType: enumVal(['fcl', 'lcl', 'charter', 'express']),
  status: enumVal(['draft', 'confirmed', 'in_progress', 'completed', 'cancelled']),
  originPort: str(50),
  destPort: str(50),
  originPlace: str(100),
  destPlace: str(100),
  cargoDesc: str(255),
  cargoWeight: Joi.number().min(0).allow(null),
  cargoVolume: Joi.number().min(0).allow(null),
  packageCount: Joi.number().integer().min(0).allow(null),
  containerNo: text,
  carrier: str(100),
  vessel: str(100),
  voyage: str(50),
  bookingNo: str(50),
  mblNo: str(50),
  incoterms: str(20),
  originPortCode: str(20),
  destPortCode: str(20),
  etd: dateOnly,
  eta: dateOnly,
  atd: dateOnly,
  ata: dateOnly,
  siCutoff: date,
  vgmCutoff: date,
  customsCutoff: date,
  portCutoff: date,
  freeTimeDays: Joi.number().integer().min(0).max(365).allow(null),
  freeTimeExpireAt: dateOnly,
  loadingFactory: str(150),
  loadingTime: date,
  truckCompany: str(100),
  truckPlate: str(30),
  driverPhone: str(30),
  terminal: str(100),
  depot: str(100),
  customsDistrict: str(60),
  openTime: date,
  cutoffTime: date,
  currency: str(10),
  totalAmount: dec,
  quotationId: id,
  salesId: id,
  releaseStatus: enumVal(['none', 'pending', 'approved', 'delivered']),
  remark: text,
  version: Joi.number().integer().min(0).optional(), // P3.7 乐观锁：携带则服务端校验版本
}).unknown(true);
const orderCreate = orderBase.keys({ customerId: id.required() });
const orderUpdate = orderBase;

// 港口主数据（名称作为业务单据保存值，编码可选）
const portMasterBase = Joi.object({
  name: str(100),
  code: str(20),
  country: str(50),
  enabled: Joi.boolean(),
  sort: Joi.number().integer().min(0).max(999999),
  remark: str(255),
}).unknown(true);
const portMasterCreate = portMasterBase.keys({ name: Joi.string().trim().max(100).required() });
const portMasterUpdate = portMasterBase;

// 港口设施主数据（码头 / 场站堆场 / 关区代码）
const portFacilityBase = Joi.object({
  code: str(40),
  name: str(120),
  shortName: str(60),
  facilityType: enumVal(['terminal', 'depot', 'customs_district']),
  portCode: str(20),
  platform: str(50),
  serviceScope: str(120),
  carriers: str(255),
  area: str(80),
  address: str(255),
  customsCode: str(30),
  contact: str(60),
  phone: str(40),
  enabled: Joi.boolean(),
  sort: Joi.number().integer().min(0).max(999999),
  remark: str(255),
}).unknown(true);
const portFacilityCreate = portFacilityBase.keys({
  code: Joi.string().trim().max(40).required(),
  name: Joi.string().trim().max(120).required(),
  facilityType: Joi.string().valid('terminal', 'depot', 'customs_district').required(),
});
const portFacilityUpdate = portFacilityBase;

// 场站动态对接连接器 & 引入参数
const depotConnectorBase = Joi.object({
  code: str(50),
  name: str(100),
  providerType: enumVal([
    'mock',
    'http_api',
    'webhook_push',
    'yungangtong_session',
    'luhaitong_session',
  ]),
  facilityCode: str(40),
  baseUrl: str(255),
  endpointTemplate: str(255),
  httpMethod: enumVal(['GET', 'POST']),
  authType: enumVal(['none', 'bearer', 'api_key_header', 'cookie_session', 'hmac_webhook']),
  authHeaderName: str(60),
  apiKey: Joi.string().allow('', null).max(4000),
  cookie: Joi.string().allow('', null).max(16000),
  webhookSecret: Joi.string().allow('', null).max(2000),
  fieldMapping: Joi.object().unknown(true).allow(null),
  parserPreset: str(40),
  allowPrivateNetwork: Joi.boolean(),
  autoApplyWebhook: Joi.boolean(),
  autoAdvanceNodes: Joi.boolean(),
  enabled: Joi.boolean(),
  remark: str(255),
}).unknown(true);
const depotConnectorCreate = depotConnectorBase.keys({
  code: Joi.string().trim().max(50).required(),
  name: Joi.string().trim().max(100).required(),
  providerType: Joi.string()
    .valid('mock', 'http_api', 'webhook_push', 'yungangtong_session', 'luhaitong_session')
    .required(),
});
const depotConnectorUpdate = depotConnectorBase;

const depotPullQuery = Joi.object({
  connectorCode: Joi.string().trim().max(50).required(),
  orderId: id,
  blNo: str(80),
  bookingNo: str(80),
  containerNo: str(80),
  autoApply: Joi.boolean(),
  autoAdvanceNodes: Joi.boolean(),
}).unknown(true);

const depotPreviewText = Joi.object({
  rawText: Joi.string().min(1).max(200000).required(),
  parserPreset: str(40),
  orderId: id,
}).unknown(true);

const depotApplyPayload = Joi.object({
  items: Joi.array().items(Joi.object().unknown(true)).min(1).max(500).required(),
  autoAdvanceNodes: Joi.boolean(),
  allowNonStandardContainer: Joi.boolean(),
  sourceType: enumVal(['paste', 'excel', 'csv', 'connector_pull', 'webhook']),
  connectorCode: str(50),
  parserPreset: str(40),
  queryRef: str(120),
}).unknown(true);

// 订舱
const bookingBase = Joi.object({
  bookingNo: str(40),
  orderId: id,
  supplierId: id,
  vesselName: str(80),
  voyageNo: str(40),
  flightNo: str(40),
  terminal: str(100),
  depot: str(100),
  containerType: str(20),
  containerQty: Joi.number().integer().min(0).allow(null),
  teu: dec,
  status: enumVal(['new', 'confirmed', 'loading', 'shipped', 'cancelled']),
  bookingDate: dateOnly,
  etd: dateOnly,
  eta: dateOnly,
  freightCharge: dec,
  remark: text,
}).unknown(true);
const bookingCreate = bookingBase.keys({ orderId: id.required() });
const bookingUpdate = bookingBase;

// 本地运价小库（P2.7）
const freightRateBase = Joi.object({
  route: str(100),
  originPort: str(50),
  destPort: str(50),
  carrier: str(50),
  containerType: enumVal(['20GP', '40GP', '40HQ']),
  rate: Joi.number().min(0).allow(null),
  currency: str(10),
  validFrom: date,
  validTo: date,
  remark: str(255),
}).unknown(true);
const freightRateCreate = freightRateBase.keys({
  originPort: Joi.string().trim().max(50).required(),
  destPort: Joi.string().trim().max(50).required(),
  containerType: Joi.string().valid('20GP', '40GP', '40HQ').required(),
  rate: Joi.number().min(0).required(),
});
const freightRateUpdate = freightRateBase;

// 报关
const customsBase = Joi.object({
  declNo: str(40),
  orderId: id,
  supplierId: id,
  type: enumVal(['export_clearance', 'import_clearance', 'inspection']),
  status: enumVal(['prepared', 'submitted', 'inspecting', 'released', 'rejected', 'closed']),
  customsNo: str(50),
  customsDistrict: str(60),
  hsCode: str(20),
  customsValue: dec,
  taxAmount: dec,
  inspectionResult: str(255),
  submitDate: dateOnly,
  releaseDate: dateOnly,
  remark: text,
}).unknown(true);
const customsCreate = customsBase.keys({ orderId: id.required() });
const customsUpdate = customsBase;

// 单证
const documentBase = Joi.object({
  docType: enumVal([
    'bl',
    'packing_list',
    'invoice',
    'certificate_of_origin',
    'insurance',
    'other',
  ]),
  docNo: str(50),
  orderId: id,
  title: str(100),
  status: enumVal(['draft', 'issued', 'sent', 'received', 'archived']),
  issuedBy: str(50),
  issueDate: dateOnly,
  remark: text,
}).unknown(true);
const documentCreate = documentBase;
const documentUpdate = documentBase;

// F7 应用单证识别结果到订单：fields 为操作员修正后的键值子集（控制器按白名单过滤）
const documentApply = Joi.object({
  orderId: id,
  fields: Joi.object().min(1).required(),
}).unknown(true);

// 财务流水
const financeBase = Joi.object({
  orderId: id,
  direction: enumVal(['receivable', 'payable']),
  category: enumVal([
    'ocean_freight',
    'air_freight',
    'local_charge',
    'customs_fee',
    'document_fee',
    'warehouse_fee',
    'transport_fee',
    'port_fee',
    'other',
    'commission',
  ]),
  transportScope: enumVal(['domestic', 'international']),
  description: str(255),
  amount: dec,
  unitPrice: Joi.number().min(0).max(MAX_AMOUNT).precision(4).allow(null),
  quantity: Joi.number().min(0).max(MAX_AMOUNT).precision(3).allow(null),
  unitType: str(20),
  feeStatus: enumVal(['draft', 'confirmed', 'locked']),
  currency: str(10),
  rate: dec,
  exchangeRate: dec, // P2.4 本币折算汇率（可空；不传时由服务端按币种查询）
  settlementRate: Joi.number().positive().max(1000000).allow(null),
  status: enumVal(['unpaid', 'partial', 'paid', 'waived']),
  counterpartyId: id,
  invoiceNo: str(50),
  paidAmount: dec,
  dueDate: dateOnly,
  remark: text,
  settleMonth: dateOnly, // 账期：结算归属月份（可空，为空则按 createdAt 归属）
}).unknown(true);
const financeCreate = financeBase.keys({
  direction: Joi.string().valid('receivable', 'payable').required(),
});
const financeUpdate = financeBase;

// 客户跟进
const followBase = Joi.object({
  type: enumVal(['call', 'visit', 'email', 'wechat', 'quotation', 'order', 'meeting', 'other']),
  content: text,
  nextFollowAt: date,
  status: enumVal(['open', 'done']),
}).unknown(true);
const followCreate = followBase.keys({ content: Joi.string().trim().min(1).max(2000).required() });
const followUpdate = followBase;

// 用户
const userCreate = Joi.object({
  username: Joi.string().trim().min(2).max(50).required(),
  name: Joi.string().trim().max(50).required(),
  password: joiPassword(true),
  role: enumVal(['admin', 'manager', 'sales', 'operator', 'finance', 'viewer', 'customer']),
  email: Joi.string().email().max(100).allow('', null),
  phone: str(30),
  roleIds: Joi.array().items(id),
}).unknown(true);
const userUpdate = Joi.object({
  name: str(50),
  role: enumVal(['admin', 'manager', 'sales', 'operator', 'finance', 'viewer', 'customer']),
  email: Joi.string().email().max(100).allow('', null),
  phone: str(30),
  status: enumVal(['active', 'disabled']),
  password: joiPassword(false),
  roleIds: Joi.array().items(id),
}).unknown(true);

// 角色
const roleCreate = Joi.object({
  name: Joi.string().trim().max(50).required(),
  code: Joi.string().trim().max(50).required(),
  description: str(200),
  permissionIds: Joi.array().items(id),
}).unknown(true);
const assignPermissions = Joi.object({
  permissionIds: Joi.array().items(id).required(),
}).unknown(true);
const assignRoles = Joi.object({
  roleIds: Joi.array().items(id).required(),
}).unknown(true);

// V 类加固：批量操作参数校验（限制数量上限 + 元素正整数，兼容旧版逗号串入参）
const batchIdList = (max) =>
  Joi.alternatives().try(
    Joi.array().items(id).min(1).max(max),
    Joi.string()
      .trim()
      .min(1)
      .max(max * 5)
      .pattern(/^[0-9,\s]+$/)
  );
// V1 批量核销：ids 必填（1..1000），amount 可选且必须为正数（≤0 由 schema 拒绝）
const batchWriteoff = Joi.object({
  ids: batchIdList(1000),
  amount: Joi.number().precision(2).positive().optional(),
  remark: str(255),
}).unknown(true);
// V2 放单批量审批：ids 必填（1..500），approve 可选布尔
const batchReleaseApprove = Joi.object({
  ids: batchIdList(500),
  approve: Joi.boolean().optional(),
  remark: str(255),
}).unknown(true);

// 集装箱（C6 一单多箱）
const containerItem = Joi.object({
  id: id,
  containerNo: Joi.string().trim().max(20).required(),
  sealNo: str(20),
  sizeType: enumVal(['20GP', '40GP', '40HQ', '45HQ', '20RF', '40RF', '20', '40', '45']),
  cargoDesc: str(255),
  weight: Joi.number().min(0).allow(null),
  tareWeight: Joi.number().min(0).allow(null),
  vgmWeight: Joi.number().min(0).allow(null),
  volume: Joi.number().min(0).allow(null),
  packageCount: Joi.number().integer().min(0).allow(null),
  status: enumVal(['planned', 'gate_in', 'loaded', 'arrived', 'delivered']),
  remark: str(255),
}).unknown(true);
const containerSave = Joi.object({
  items: Joi.array().items(containerItem).required(),
}).unknown(true);

// 客户门户在线补料（SI）（E3）
// 白名单校验：仅允许提单相关字段，拒绝未知键，防止越权改写订单其它字段
// 契约字段（门户前端按此对接）：shipper/consignee/notifyParty/marksNumbers/cargoDesc/remark；
// 同时兼容细分字段（shipperName/shipperAddress/consigneeName/...）供精确补料
const portalSi = Joi.object({
  shipper: str(500),
  consignee: str(500),
  shipperName: str(200),
  shipperAddress: str(500),
  consigneeName: str(200),
  consigneeAddress: str(500),
  notifyParty: str(500),
  marksNumbers: text,
  placeOfReceipt: str(100),
  placeOfDelivery: str(100),
  freightCharges: str(255),
  originalBLCount: Joi.number().integer().min(1).max(20).allow(null),
  telexRelease: Joi.boolean().allow(null),
  cargoDesc: str(255),
  packageCount: Joi.number().integer().min(0).allow(null),
  cargoWeight: Joi.number().min(0).allow(null),
  cargoVolume: Joi.number().min(0).allow(null),
  containerNo: text,
  remark: text,
}).or(
  'shipper',
  'consignee',
  'shipperName',
  'shipperAddress',
  'consigneeName',
  'consigneeAddress',
  'notifyParty',
  'marksNumbers',
  'placeOfReceipt',
  'placeOfDelivery',
  'cargoDesc',
  'containerNo'
);

// P0 借记通知单
const debitNoteBase = Joi.object({
  supplierId: id,
  orderId: id,
  blId: id,
  amount: dec,
  currency: str(10),
  taxRate: dec,
  taxAmount: dec,
  totalAmount: dec,
  items: text,
  status: enumVal(['draft', 'issued', 'paid', 'cancelled']),
  issuedAt: date,
  remark: text,
}).unknown(true);
const debitNoteCreate = debitNoteBase.keys({ amount: Joi.number().required() });
const debitNoteUpdate = debitNoteBase;

// P0 提单
const blBase = Joi.object({
  blNo: str(50),
  blType: enumVal(['master', 'house']),
  orderId: id,
  carrierId: id,
  masterBlId: id,
  vessel: str(100),
  voyage: str(50),
  containerNo: str(200),
  packageCount: Joi.number().integer().min(0).allow(null),
  grossWeight: Joi.number().min(0).allow(null),
  volume: Joi.number().min(0).allow(null),
  shipperName: str(200),
  shipperAddress: str(500),
  consigneeName: str(200),
  consigneeAddress: str(500),
  notifyParty: str(500),
  placeOfReceipt: str(100),
  portOfLoading: str(100),
  portOfDischarge: str(100),
  placeOfDelivery: str(100),
  freightClause: str(50),
  originalCount: Joi.number().integer().min(1).max(20).allow(null),
  telexRelease: Joi.boolean().allow(null),
  issueDate: dateOnly,
  status: enumVal(['draft', 'issued', 'surrendered', 'voided']),
  remark: text,
}).unknown(true);
const blCreate = blBase.keys({
  blNo: Joi.string().trim().max(50).required(),
  blType: Joi.string().valid('master', 'house').required(),
});
const blUpdate = blBase;

// F1 邮件自动建单：人工确认建单（customerId 必填，订单字段可选）
const emailTaskConfirm = Joi.object({
  customerId: id.required(),
  type: enumVal(['import', 'export', 'transit']),
  mode: enumVal(['sea', 'air', 'land', 'rail']),
  serviceType: enumVal(['fcl', 'lcl', 'charter', 'express']),
  originPort: str(50),
  destPort: str(50),
  originPlace: str(100),
  destPlace: str(100),
  shipperName: str(200),
  consigneeName: str(200),
  notifyParty: str(500),
  cargoDesc: str(255),
  cargoWeight: Joi.number().min(0).allow(null),
  cargoVolume: Joi.number().min(0).allow(null),
  packageCount: Joi.number().integer().min(0).allow(null),
  containerNo: text,
  carrier: str(100),
  vessel: str(100),
  voyage: str(50),
  bookingNo: str(50),
  mblNo: str(50),
  incoterms: str(20),
  originPortCode: str(20),
  destPortCode: str(20),
  etd: dateOnly,
  eta: dateOnly,
  atd: dateOnly,
  ata: dateOnly,
  siCutoff: date,
  vgmCutoff: date,
  customsCutoff: date,
  portCutoff: date,
  freeTimeDays: Joi.number().integer().min(0).max(365).allow(null),
  freeTimeExpireAt: dateOnly,
  loadingFactory: str(150),
  loadingTime: date,
  truckCompany: str(100),
  truckPlate: str(30),
  driverPhone: str(30),
  terminal: str(100),
  depot: str(100),
  customsDistrict: str(60),
  remark: text,
}).unknown(true);

// v1.0 Phase 2 新增校验：水单登记 / 跨单拆分核销 / 放单撤销 / 放单交付
// 严格校验最多两位小数（禁止 Joi.precision() 默认静默四舍五入篡改财务金额）
const strictMoneyPositive = Joi.number()
  .positive()
  .max(1e12)
  .custom((val, helpers) => {
    const scaled = val * 100;
    if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
      return helpers.message('金额最多支持 2 位小数');
    }
    return val;
  });

const receiptCreate = Joi.object({
  receiptNo: str(40),
  customerId: id.required(),
  companyAccountId: id.allow(null),
  currency: Joi.string().trim().uppercase().length(3).required(),
  totalAmount: strictMoneyPositive.required(),
  receivedDate: dateOnly.required(),
  bankRef: str(100),
  remark: text,
}).unknown(true);

const receiptAllocateItem = Joi.object({
  financeRecordId: id.required(),
  amount: strictMoneyPositive.required(),
  settlementRate: Joi.number().positive().max(1000000).allow(null),
});

const receiptAllocate = Joi.object({
  allocations: Joi.array().items(receiptAllocateItem).min(1).max(200).required(),
  remark: str(255),
}).unknown(true);

const releaseRevoke = Joi.object({
  reason: Joi.string().trim().min(1).max(255).required(),
}).unknown(true);

const releaseDeliver = Joi.object({
  deliveryMethod: enumVal(['original', 'telex', 'seaway']),
  deliveryRef: str(100),
  deliveryRemark: str(255),
}).unknown(true);

// 报价：明细金额上限与精度（防止溢出/负价/无限大入参）
const quotationItemSchema = Joi.object({
  name: str(100),
  direction: enumVal(['revenue', 'cost']),
  category: enumVal([
    'ocean_freight',
    'air_freight',
    'local_charge',
    'customs_fee',
    'document_fee',
    'warehouse_fee',
    'transport_fee',
    'port_fee',
    'other',
    'commission',
  ]),
  unitPrice: Joi.number().min(0).max(MAX_AMOUNT).precision(4).allow(null),
  quantity: Joi.number().min(0).max(MAX_AMOUNT).precision(3).allow(null),
  amount: Joi.number().min(0).max(MAX_AMOUNT).precision(2).allow(null),
  currency: Joi.string().trim().uppercase().max(10).allow('', null),
  supplierId: id.allow(null),
  sortOrder: Joi.number().integer().min(0).max(99999),
  remark: str(255),
}).unknown(true);
const quotationBase = Joi.object({
  customerId: id,
  type: enumVal(['export', 'import', 'transit']),
  mode: enumVal(['sea', 'air', 'land', 'rail']),
  serviceType: enumVal(['fcl', 'lcl', 'charter', 'express']),
  currency: Joi.string().trim().uppercase().max(10).allow('', null),
  items: Joi.array().items(quotationItemSchema).max(500).allow(null),
  totalAmount: dec,
  costAmount: dec,
  profitAmount: dec,
  profitRate: dec,
  quoteNo: str(40),
}).unknown(true);
const quotationCreate = quotationBase.keys({ customerId: id.required() });
const quotationUpdate = quotationBase;

// 佣金/返佣模块
const commissionDirections = ['rebate', 'payable', 'bonus']; // 应收返佣 / 应付佣金 / 销售提成
const feeCategories = [
  'ocean_freight',
  'air_freight',
  'local_charge',
  'customs_fee',
  'document_fee',
  'warehouse_fee',
  'transport_fee',
  'port_fee',
  'other',
];
const commissionRuleBase = Joi.object({
  name: Joi.string().trim().max(100).required(),
  direction: Joi.string()
    .valid(...commissionDirections)
    .required(),
  supplierId: id.allow(null),
  salesUserId: id.allow(null),
  baseType: enumVal(['cost', 'revenue', 'profit']),
  baseCategory: enumVal(feeCategories),
  calcType: enumVal(['percent', 'fixed']),
  rate: Joi.number().min(0).max(100).precision(4).allow(null),
  fixedAmount: Joi.number().positive().max(MAX_AMOUNT).precision(2).allow(null),
  currency: Joi.string().trim().uppercase().max(10).allow('', null),
  effectiveFrom: dateOnly,
  effectiveTo: dateOnly,
  priority: Joi.number().integer().min(0).max(9999),
  status: enumVal(['active', 'inactive']),
  remark: str(255),
}).unknown(true);
const commissionRuleCreate = commissionRuleBase;
const commissionRuleUpdate = commissionRuleBase.keys({
  name: str(100),
  direction: enumVal(commissionDirections),
});

const commissionGenerate = Joi.object({ orderId: id.required() }).unknown(true);
const commissionCreate = Joi.object({
  direction: Joi.string()
    .valid(...commissionDirections)
    .required(),
  orderId: id.required(),
  ruleId: id.allow(null),
  counterpartyId: id.allow(null),
  salesUserId: id.allow(null),
  baseType: enumVal(['cost', 'revenue', 'profit']),
  baseAmount: Joi.number().min(0).max(MAX_AMOUNT).precision(2),
  currency: Joi.string().trim().uppercase().min(3).max(10).required(),
  calcType: enumVal(['percent', 'fixed']),
  rate: Joi.number().min(0).max(100).precision(4).allow(null),
  amount: Joi.number().positive().max(MAX_AMOUNT).precision(2).required(),
  remark: str(255),
}).unknown(true);
const commissionUpdate = Joi.object({
  counterpartyId: id.allow(null),
  salesUserId: id.allow(null),
  baseAmount: Joi.number().min(0).max(MAX_AMOUNT).precision(2),
  currency: Joi.string().trim().uppercase().min(3).max(10),
  rate: Joi.number().min(0).max(100).precision(4).allow(null),
  amount: Joi.number().positive().max(MAX_AMOUNT).precision(2),
  adjustedReason: Joi.string().trim().max(255).allow('', null),
  remark: str(255),
  version: Joi.number().integer(),
}).unknown(true);
const commissionReason = Joi.object({
  reason: Joi.string().trim().max(255).required(),
}).unknown(true);
const commissionReceive = Joi.object({
  paidAt: dateOnly,
  remark: str(255),
}).unknown(true);

const feeChangeOrderItem = Joi.object({
  action: Joi.string().valid('add', 'increase', 'decrease', 'void').required(),
  originalFinanceRecordId: id.allow(null),
  direction: enumVal(['receivable', 'payable']),
  category: str(30),
  transportScope: enumVal(['domestic', 'international']),
  description: str(255),
  counterpartyId: id.allow(null),
  currency: str(10),
  targetAmount: Joi.number().min(0).allow(null),
  deltaAmount: Joi.number().allow(null),
  exchangeRate: Joi.number().positive().allow(null),
  remark: text,
}).unknown(true);

const feeChangeOrderCreate = Joi.object({
  orderId: id.required(),
  targetPeriodCode: Joi.string()
    .pattern(/^\d{4}-(0[1-9]|1[0-2])$/)
    .allow('', null),
  reason: Joi.string().trim().min(1).max(1000).required(),
  items: Joi.array().items(feeChangeOrderItem).min(1).max(50).required(),
}).unknown(true);

module.exports = {
  login,
  changePassword,
  refresh,
  twoFactorSend,
  twoFactorVerify,
  customerCreate,
  customerUpdate,
  supplierCreate,
  supplierUpdate,
  orderCreate,
  orderUpdate,
  portMasterCreate,
  portMasterUpdate,
  portFacilityCreate,
  portFacilityUpdate,
  depotConnectorCreate,
  depotConnectorUpdate,
  depotPullQuery,
  depotPreviewText,
  depotApplyPayload,
  bookingCreate,
  bookingUpdate,
  freightRateCreate,
  freightRateUpdate,
  customsCreate,
  customsUpdate,
  documentCreate,
  documentUpdate,
  financeCreate,
  financeUpdate,
  followCreate,
  followUpdate,
  userCreate,
  userUpdate,
  roleCreate,
  assignPermissions,
  assignRoles,
  portalSi,
  containerSave,
  debitNoteCreate,
  debitNoteUpdate,
  blCreate,
  blUpdate,
  batchWriteoff,
  batchReleaseApprove,
  emailTaskConfirm,
  documentApply,
  receiptCreate,
  receiptAllocate,
  releaseRevoke,
  releaseDeliver,
  commissionGenerate,
  commissionCreate,
  commissionUpdate,
  commissionReason,
  commissionReceive,
  commissionRuleCreate,
  commissionRuleUpdate,
  feeChangeOrderCreate,
  quotationCreate,
  quotationUpdate,
};
