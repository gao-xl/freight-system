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
Order.hasMany(Invoice, { foreignKey: 'orderId' });

PaymentReceipt.belongsTo(Customer, { as: 'customer', foreignKey: 'customerId' });
Customer.hasMany(PaymentReceipt, { as: 'paymentReceipts', foreignKey: 'customerId' });
PaymentReceipt.belongsTo(CompanyAccount, { as: 'companyAccount', foreignKey: 'companyAccountId' });
PaymentReceipt.hasMany(PaymentRecord, { as: 'allocations', foreignKey: 'receiptId' });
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
  FeeTemplate,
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
};
