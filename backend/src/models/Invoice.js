const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 开票记录（财务 B4）
const Invoice = sequelize.define(
  'Invoice',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    invoiceNo: { type: DataTypes.STRING(50), unique: true, allowNull: false }, // 发票号
    invoiceType: { type: DataTypes.ENUM('payable', 'receivable'), allowNull: false }, // 应付/应收发票
    orderId: { type: DataTypes.INTEGER },
    customerId: { type: DataTypes.INTEGER }, // 应收开票对象
    supplierId: { type: DataTypes.INTEGER }, // 应付开票对象
    amount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.STRING(10), defaultValue: 'USD' },
    taxRate: { type: DataTypes.DECIMAL(5, 2), defaultValue: 0 }, // 税率 %
    taxAmount: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    totalAmount: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 }, // 含税总额 = amount + taxAmount
    items: {
      type: DataTypes.JSONB,
      get() {
        const raw = this.getDataValue('items');
        if (raw == null) return raw;
        return typeof raw === 'string' ? raw : JSON.stringify(raw);
      },
      set(val) {
        if (typeof val === 'string') {
          try {
            this.setDataValue('items', JSON.parse(val));
          } catch {
            this.setDataValue('items', []);
          }
        } else {
          this.setDataValue('items', val);
        }
      },
    }, // N2 开票明细行 JSONB（兼容旧版 JSON 字符串读写）
    status: { type: DataTypes.ENUM('draft', 'issued', 'paid', 'cancelled'), defaultValue: 'draft' },
    issuedAt: { type: DataTypes.DATE },
    // 中国增值税（数电票）扩展字段
    vatInvoiceType: { type: DataTypes.STRING(20), defaultValue: 'vat_special' }, // vat_special / vat_normal
    invoiceKind: { type: DataTypes.STRING(10), defaultValue: 'blue' }, // blue / red
    vatStatus: { type: DataTypes.STRING(30), defaultValue: 'not_submitted' }, // not_submitted/exported/issuing/issued/issue_failed/partial_red/red_reversed
    taxInvoiceNo: { type: DataTypes.STRING(30), unique: true, allowNull: true }, // 20 位全电发票号码
    taxSerialNo: { type: DataTypes.STRING(80), unique: true, allowNull: true }, // 通道请求流水号
    idempotencyKey: { type: DataTypes.STRING(100), unique: true, allowNull: true }, // 幂等键
    source: { type: DataTypes.STRING(30), defaultValue: 'manual' }, // manual/from_fees/excel_import/openapi/red_flush
    sourceBatchNo: { type: DataTypes.STRING(60) },
    exportBatchNo: { type: DataTypes.STRING(60) },
    sellerTitleId: { type: DataTypes.INTEGER },
    sellerName: { type: DataTypes.STRING(150) },
    sellerTaxNo: { type: DataTypes.STRING(50) },
    sellerAddressPhone: { type: DataTypes.STRING(255) },
    sellerBankAccount: { type: DataTypes.STRING(255) },
    buyerName: { type: DataTypes.STRING(150) },
    buyerTaxNo: { type: DataTypes.STRING(50) },
    buyerAddressPhone: { type: DataTypes.STRING(255) },
    buyerBankAccount: { type: DataTypes.STRING(255) },
    buyerEmail: { type: DataTypes.STRING(120) },
    originalCurrency: { type: DataTypes.STRING(10) },
    originalAmount: { type: DataTypes.DECIMAL(15, 2) },
    exchangeRate: { type: DataTypes.DECIMAL(12, 6) },
    orderIds: { type: DataTypes.JSONB }, // 跨订单合票关联订单 ID 数组
    feeIds: { type: DataTypes.JSONB }, // 关联 FinanceRecord ID 数组
    invoiceRemark: { type: DataTypes.TEXT }, // 票面备注栏（订单号/提单号/航次/原币汇率）
    providerCode: { type: DataTypes.STRING(30) }, // mock / nuonuo / baiwang / etax_excel
    providerRawResponse: { type: DataTypes.JSONB },
    issueError: { type: DataTypes.TEXT },
    originalInvoiceId: { type: DataTypes.INTEGER }, // 红字发票指向的原蓝字发票
    redReasonCode: { type: DataTypes.STRING(10) }, // 01/02/03/04
    redConfirmNo: { type: DataTypes.STRING(60) }, // 红字信息确认单号
    redFlushedAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    pdfUrl: { type: DataTypes.STRING(500) },
    ofdUrl: { type: DataTypes.STRING(500) },
    xmlUrl: { type: DataTypes.STRING(500) },
    pdfLocalPath: { type: DataTypes.STRING(500) },
    ofdLocalPath: { type: DataTypes.STRING(500) },
    xmlLocalPath: { type: DataTypes.STRING(500) },
    emailSentAt: { type: DataTypes.DATE },
    emailStatus: { type: DataTypes.STRING(20) }, // sent / failed / skipped
    emailError: { type: DataTypes.TEXT },
    apiClientId: { type: DataTypes.INTEGER },
    webhookUrl: { type: DataTypes.STRING(500) },
    webhookStatus: { type: DataTypes.STRING(20) }, // sent / retrying / failed / skipped
    webhookAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    webhookLastError: { type: DataTypes.TEXT },
    webhookNextRetryAt: { type: DataTypes.DATE },
    remark: { type: DataTypes.TEXT },
    createdBy: { type: DataTypes.INTEGER },
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属操作员（负责人）
    version: { type: DataTypes.INTEGER, defaultValue: 0 }, // P3.7 乐观锁
  },
  {
    timestamps: true,
    paranoid: true,
    indexes: [
      { fields: ['orderId'] },
      { fields: ['invoiceNo'] },
      { fields: ['taxInvoiceNo'] },
      { fields: ['taxSerialNo'] },
      { fields: ['idempotencyKey'] },
      { fields: ['vatStatus'] },
      { fields: ['originalInvoiceId'] },
      { fields: ['exportBatchNo'] },
    ],
  }
);

module.exports = Invoice;
