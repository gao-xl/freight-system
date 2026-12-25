const sequelize = require('../db');
const User = require('./User');
const Customer = require('./Customer');
const CustomerFollow = require('./CustomerFollow');
const Contact = require('./Contact');
const Supplier = require('./Supplier');
const Order = require('./Order');
const Booking = require('./Booking');
const CustomsDeclaration = require('./CustomsDeclaration');
const Document = require('./Document');
const FinanceRecord = require('./FinanceRecord');
const Quotation = require('./Quotation');
const QuotationItem = require('./QuotationItem');
const Role = require('./Role');
const Permission = require('./Permission');
const UserRole = require('./UserRole');
const RolePermission = require('./RolePermission');
const AuditLog = require('./AuditLog');
const ExchangeRate = require('./ExchangeRate');
const Invoice = require('./Invoice');
const ReleaseRecord = require('./ReleaseRecord');
const Group = require('./Group');
const UserGroup = require('./UserGroup');
const FlowNode = require('./FlowNode');
const OrderNode = require('./OrderNode');
const OrderContainer = require('./OrderContainer');
const CompanyProfile = require('./CompanyProfile');
const Department = require('./Department');
const CompanyAccount = require('./CompanyAccount');
const InvoiceTitle = require('./InvoiceTitle');
const AccountingPeriod = require('./AccountingPeriod');
const FeeTemplate = require('./FeeTemplate');
const CommissionRule = require('./CommissionRule');
const CommissionRecord = require('./CommissionRecord');
const PaymentReceipt = require('./PaymentReceipt');
const PaymentRecord = require('./PaymentRecord');
const DemoDataLog = require('./DemoDataLog');
const Session = require('./Session');
const NumberSegment = require('./NumberSegment');
const CustomerAttachment = require('./CustomerAttachment');
const DebitNote = require('./DebitNote');
const BillOfLading = require('./BillOfLading');
const QuotationTemplate = require('./QuotationTemplate');
const PortMaster = require('./PortMaster');
const PortFacility = require('./PortFacility');
const DepotConnector = require('./DepotConnector');
const DepotSyncLog = require('./DepotSyncLog');
const AiProvider = require('./AiProvider');
const AiModuleConfig = require('./AiModuleConfig');
const AiTask = require('./AiTask');
const AiAliasMapping = require('./AiAliasMapping');
const AiUsageLog = require('./AiUsageLog');
const AiResultCache = require('./AiResultCache');
const AutomationRule = require('./AutomationRule');
const AutomationRunLog = require('./AutomationRunLog');
const PaymentAllocation = require('./PaymentAllocation');
const CustomerBlParty = require('./CustomerBlParty');
const ImChannelConfig = require('./ImChannelConfig');
const UserImBinding = require('./UserImBinding');
const AlertDispatchLog = require('./AlertDispatchLog');
const FiscalYear = require('./FiscalYear');
const FeeChangeOrder = require('./FeeChangeOrder');
const FeeChangeOrderItem = require('./FeeChangeOrderItem');
const TaxClassificationCode = require('./TaxClassificationCode');
const VatProviderConfig = require('./VatProviderConfig');
const VatApiClient = require('./VatApiClient');
const VatOperationLog = require('./VatOperationLog');
const PaymentRequest = require('./PaymentRequest');
const PaymentRequestItem = require('./PaymentRequestItem');
const NettingSettlement = require('./NettingSettlement');
const AccountingMapping = require('./AccountingMapping');
const VoucherExportLog = require('./VoucherExportLog');
const ExternalShareLink = require('./ExternalShareLink');

// 订单与客户
Order.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(Order, { foreignKey: 'customerId' });

// 客户跟进/联系人/附件
CustomerFollow.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(CustomerFollow, { as: 'follows', foreignKey: 'customerId' });
CustomerFollow.belongsTo(User, { as: 'operator', foreignKey: 'operatorId' });
User.hasMany(CustomerFollow, { as: 'follows', foreignKey: 'operatorId' });

Contact.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(Contact, { as: 'contacts', foreignKey: 'customerId' });

CustomerAttachment.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(CustomerAttachment, { as: 'attachments', foreignKey: 'customerId' });

// 订舱/报关/单证/财务
Booking.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Booking.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
Order.hasMany(Booking, { foreignKey: 'orderId' });

CustomsDeclaration.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
CustomsDeclaration.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
Order.hasMany(CustomsDeclaration, { foreignKey: 'orderId' });

Document.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(Document, { foreignKey: 'orderId' });

FinanceRecord.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(FinanceRecord, { foreignKey: 'orderId' });

// 报价
Quotation.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(Quotation, { foreignKey: 'customerId' });
Quotation.hasMany(QuotationItem, { as: 'items', foreignKey: 'quotationId' });
QuotationItem.belongsTo(Quotation, { as: 'parent', foreignKey: 'quotationId' });
QuotationItem.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });

// RBAC
User.belongsToMany(Role, { through: UserRole, as: 'roles', foreignKey: 'userId' });
Role.belongsToMany(User, { through: UserRole, as: 'users', foreignKey: 'roleId' });
Role.belongsToMany(Permission, {
  through: RolePermission,
  as: 'permissions',
  foreignKey: 'roleId',
});
Permission.belongsToMany(Role, {
  through: RolePermission,
  as: 'roles',
  foreignKey: 'permissionId',
});

// 发票与核销
Invoice.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Invoice.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Invoice.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
Invoice.belongsTo(Invoice, { as: 'originalInvoice', foreignKey: 'originalInvoiceId' });
Invoice.hasMany(Invoice, { as: 'redInvoices', foreignKey: 'originalInvoiceId' });
Invoice.belongsTo(InvoiceTitle, { as: 'sellerTitle', foreignKey: 'sellerTitleId' });
Invoice.hasMany(VatOperationLog, { as: 'vatLogs', foreignKey: 'invoiceId' });
VatOperationLog.belongsTo(Invoice, { as: 'invoice', foreignKey: 'invoiceId' });
Order.hasMany(Invoice, { foreignKey: 'orderId' });

PaymentReceipt.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(PaymentReceipt, { as: 'paymentReceipts', foreignKey: 'customerId' });
PaymentReceipt.belongsTo(CompanyAccount, { as: 'companyAccount', foreignKey: 'companyAccountId' });
PaymentReceipt.hasMany(PaymentRecord, { as: 'allocations', foreignKey: 'receiptId' });
PaymentReceipt.hasMany(PaymentRecord, { as: 'paymentRecords', foreignKey: 'receiptId' });
PaymentRecord.belongsTo(PaymentReceipt, { as: 'receipt', foreignKey: 'receiptId' });
PaymentRecord.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
PaymentRecord.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });

// 放单
ReleaseRecord.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(ReleaseRecord, { as: 'releases', foreignKey: 'orderId' });

// 小组
Group.hasMany(User, { as: 'members', foreignKey: 'groupId' });
User.belongsTo(Group, { as: 'group', foreignKey: 'groupId' });
Group.belongsToMany(User, { through: UserGroup, as: 'userMembers', foreignKey: 'groupId' });
User.belongsToMany(Group, { through: UserGroup, as: 'extraGroups', foreignKey: 'userId' });

// 节点与箱货
OrderNode.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(OrderNode, { as: 'orderNodes', foreignKey: 'orderId' });

OrderContainer.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(OrderContainer, { as: 'containers', foreignKey: 'orderId' });

// 会话
Session.belongsTo(User, { as: 'user', foreignKey: 'userId' });
User.hasMany(Session, { as: 'sessions', foreignKey: 'userId' });

// 借记通知单与提单
DebitNote.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(DebitNote, { foreignKey: 'orderId' });
DebitNote.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
DebitNote.belongsTo(BillOfLading, { as: 'bl', foreignKey: 'blId' });

BillOfLading.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(BillOfLading, { as: 'billsOfLading', foreignKey: 'orderId' });
BillOfLading.belongsTo(Supplier, { as: 'carrier', foreignKey: 'carrierId' });
BillOfLading.belongsTo(BillOfLading, { as: 'masterBl', foreignKey: 'masterBlId' });
BillOfLading.hasMany(BillOfLading, { as: 'houseBls', foreignKey: 'masterBlId' });
BillOfLading.hasMany(DebitNote, { as: 'debitNotes', foreignKey: 'blId' });

// AI 自动化域关联
AiModuleConfig.belongsTo(AiProvider, { as: 'primaryProvider', foreignKey: 'primaryProviderId' });
AiModuleConfig.belongsTo(AiProvider, {
  as: 'secondaryProvider',
  foreignKey: 'secondaryProviderId',
});
AiTask.belongsTo(Order, { as: 'matchedOrder', foreignKey: 'matchedOrderId' });
AiTask.belongsTo(Customer, { as: 'matchedCustomer', foreignKey: 'matchedCustomerId' });
AiTask.belongsTo(Document, { as: 'archivedDocument', foreignKey: 'archivedDocumentId' });
AiUsageLog.belongsTo(AiTask, { as: 'task', foreignKey: 'taskId' });
AiUsageLog.belongsTo(AiProvider, { as: 'provider', foreignKey: 'providerId' });

// v1.1 水单核销明细穿透、提单收发通模板、客商一体、供应商费率模板与四大 IM 绑定关联
PaymentReceipt.hasMany(PaymentAllocation, { as: 'allocationItems', foreignKey: 'receiptId' });
PaymentAllocation.belongsTo(PaymentReceipt, { as: 'receipt', foreignKey: 'receiptId' });
PaymentAllocation.belongsTo(PaymentRecord, { as: 'paymentRecord', foreignKey: 'paymentRecordId' });
PaymentRecord.hasMany(PaymentAllocation, { as: 'allocationItems', foreignKey: 'paymentRecordId' });
PaymentAllocation.belongsTo(FinanceRecord, { as: 'financeRecord', foreignKey: 'financeRecordId' });
FinanceRecord.hasMany(PaymentAllocation, {
  as: 'paymentAllocations',
  foreignKey: 'financeRecordId',
});
PaymentAllocation.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });

Customer.hasMany(CustomerBlParty, { as: 'blParties', foreignKey: 'customerId' });
CustomerBlParty.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });

Customer.belongsTo(Supplier, { as: 'linkedSupplier', foreignKey: 'linkedSupplierId' });
Supplier.belongsTo(Customer, { as: 'linkedCustomer', foreignKey: 'linkedCustomerId' });

FeeTemplate.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
Supplier.hasMany(FeeTemplate, { as: 'feeTemplates', foreignKey: 'supplierId' });

// 佣金/返佣模块
CommissionRule.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
CommissionRule.belongsTo(User, { as: 'salesUser', foreignKey: 'salesUserId' });
CommissionRecord.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(CommissionRecord, { as: 'commissions', foreignKey: 'orderId' });
CommissionRecord.belongsTo(CommissionRule, { as: 'rule', foreignKey: 'ruleId' });
CommissionRule.hasMany(CommissionRecord, { as: 'commissionRecords', foreignKey: 'ruleId' });
CommissionRecord.belongsTo(Supplier, { as: 'counterparty', foreignKey: 'counterpartyId' });
CommissionRecord.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
CommissionRecord.belongsTo(User, { as: 'salesUser', foreignKey: 'salesUserId' });
CommissionRecord.belongsTo(FinanceRecord, { as: 'financeRecord', foreignKey: 'financeRecordId' });

User.hasMany(UserImBinding, { as: 'imBindings', foreignKey: 'userId' });
UserImBinding.belongsTo(User, { as: 'user', foreignKey: 'userId' });

// 财务费用更改单主子表与订单/原费用关联
FeeChangeOrder.belongsTo(Order, { as: 'order', foreignKey: 'orderId' });
Order.hasMany(FeeChangeOrder, { as: 'feeChangeOrders', foreignKey: 'orderId' });
FeeChangeOrder.hasMany(FeeChangeOrderItem, { as: 'items', foreignKey: 'changeOrderId' });
FeeChangeOrderItem.belongsTo(FeeChangeOrder, { as: 'changeOrder', foreignKey: 'changeOrderId' });
FeeChangeOrderItem.belongsTo(FinanceRecord, {
  as: 'originalFinanceRecord',
  foreignKey: 'originalFinanceRecordId',
});
FeeChangeOrderItem.belongsTo(FinanceRecord, {
  as: 'generatedFinanceRecord',
  foreignKey: 'generatedFinanceRecordId',
});
FinanceRecord.belongsTo(FeeChangeOrder, { as: 'changeOrder', foreignKey: 'changeOrderId' });

// 注册进程内鉴权/数据范围缓存自动失效钩子（User/Session/Role 变更 0ms 同步清除）
const { registerModelInvalidationHooks } = require('../services/authContextCache');
registerModelInvalidationHooks({ User, Session, Role, UserRole, UserGroup, Group });

// 商业化 Phase 2 & 3 关联
PaymentRequest.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
PaymentRequest.belongsTo(InvoiceTitle, { as: 'ourTitle', foreignKey: 'ourTitleId' });
PaymentRequest.belongsTo(CompanyAccount, { as: 'companyAccount', foreignKey: 'companyAccountId' });
PaymentRequest.hasMany(PaymentRequestItem, { as: 'items', foreignKey: 'requestId' });
PaymentRequestItem.belongsTo(PaymentRequest, { as: 'request', foreignKey: 'requestId' });
PaymentRequestItem.belongsTo(FinanceRecord, { as: 'financeRecord', foreignKey: 'financeRecordId' });
CompanyAccount.belongsTo(InvoiceTitle, { as: 'title', foreignKey: 'titleId' });
InvoiceTitle.hasMany(CompanyAccount, { as: 'accounts', foreignKey: 'titleId' });
NettingSettlement.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
NettingSettlement.belongsTo(Supplier, { as: 'supplier', foreignKey: 'supplierId' });
NettingSettlement.belongsTo(InvoiceTitle, { as: 'ourTitle', foreignKey: 'ourTitleId' });
AccountingMapping.belongsTo(InvoiceTitle, { as: 'ourTitle', foreignKey: 'ourTitleId' });
VoucherExportLog.belongsTo(InvoiceTitle, { as: 'ourTitle', foreignKey: 'ourTitleId' });

module.exports = {
  sequelize,
  User,
  Customer,
  CustomerFollow,
  Contact,
  Supplier,
  Order,
  Booking,
  CustomsDeclaration,
  Document,
  FinanceRecord,
  Quotation,
  QuotationItem,
  Role,
  Permission,
  UserRole,
  RolePermission,
  AuditLog,
  ExchangeRate,
  Invoice,
  ReleaseRecord,
  Group,
  UserGroup,
  FlowNode,
  OrderNode,
  OrderContainer,
  CompanyProfile,
  Department,
  CompanyAccount,
  InvoiceTitle,
  AccountingPeriod,
  FiscalYear,
  FeeChangeOrder,
  FeeChangeOrderItem,
  FeeTemplate,
  CommissionRule,
  CommissionRecord,
  PaymentReceipt,
  PaymentRecord,
  DemoDataLog,
  Session,
  NumberSegment,
  CustomerAttachment,
  DebitNote,
  BillOfLading,
  QuotationTemplate,
  PortMaster,
  PortFacility,
  DepotConnector,
  DepotSyncLog,
  AiProvider,
  AiModuleConfig,
  AiTask,
  AiAliasMapping,
  AiUsageLog,
  AiResultCache,
  PaymentAllocation,
  CustomerBlParty,
  ImChannelConfig,
  UserImBinding,
  AlertDispatchLog,
  AutomationRule,
  AutomationRunLog,
  TaxClassificationCode,
  VatProviderConfig,
  VatApiClient,
  VatOperationLog,
  PaymentRequest,
  PaymentRequestItem,
  NettingSettlement,
  AccountingMapping,
  VoucherExportLog,
  ExternalShareLink,
};
