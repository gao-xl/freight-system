'use strict';

/**
 * 中国增值税（数电票）自动开票体系增量迁移（0009，幂等可重入）
 *
 * 包含：
 *  1. 扩展 Customers 表（开户行、账号、开票地址电话、收票邮箱、默认数电票种）
 *  2. 扩展 Invoices 表（保留原 status ENUM 兼容历史逻辑，新增 vatStatus 与数电票全字段）
 *  3. 新建 TaxClassificationCodes 表并预置 9 条货代行业常用 19 位税收分类编码
 *  4. 新建 VatProviderConfigs 表并预置 mock（默认启用）/ nuonuo / baiwang 三条通道配置
 *  5. 新建 VatApiClients 表（对外 OpenAPI 客户端与 Webhook 配置）
 *  6. 新建 VatOperationLogs 表（开票/导入/导出/红冲/回调/邮件审计流水）
 */

const DEFAULT_TAX_CODES = [
  {
    code: '3040407040000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*国际货物运输代理服务',
    feeCategory: 'ocean_freight',
    transportScope: 'international',
    defaultTaxRate: 0,
    isExempt: true,
    taxZeroFlag: '1',
    preferentialPolicy: '免税',
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '国际海运代理免税（仅可开具数电普票）',
  },
  {
    code: '3040407040000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*国际空运货物运输代理服务',
    feeCategory: 'air_freight',
    transportScope: 'international',
    defaultTaxRate: 0,
    isExempt: true,
    taxZeroFlag: '1',
    preferentialPolicy: '免税',
    unit: '票',
    isDefault: false,
    status: 'active',
    remark: '国际空运代理免税（仅可开具数电普票）',
  },
  {
    code: '3010101020200000000',
    shortName: '运输服务',
    itemName: '*运输服务*陆路货物运输服务',
    feeCategory: 'transport_fee',
    transportScope: 'domestic',
    defaultTaxRate: 9,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '国内公路/拖车运输服务 9%',
  },
  {
    code: '3040407020000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*代理报关服务',
    feeCategory: 'customs_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '报关代理服务 6%',
  },
  {
    code: '3040401000000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*港口码头服务',
    feeCategory: 'port_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '港杂/码头作业服务 6%',
  },
  {
    code: '3040404000000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*仓储服务',
    feeCategory: 'warehouse_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '次',
    isDefault: true,
    status: 'active',
    remark: '仓储/堆存服务 6%',
  },
  {
    code: '3040407010000000000',
    shortName: '物流辅助服务',
    itemName: '*物流辅助服务*货物运输代理服务',
    feeCategory: 'local_charge',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '票',
    isDefault: true,
    status: 'active',
    remark: '国内/本地杂费代理服务 6%',
  },
  {
    code: '3040407030000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*单证服务费',
    feeCategory: 'document_fee',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '份',
    isDefault: true,
    status: 'active',
    remark: '单证/文件服务费 6%',
  },
  {
    code: '3040407990000000000',
    shortName: '经纪代理服务',
    itemName: '*经纪代理服务*其他货运代理服务',
    feeCategory: 'other',
    transportScope: null,
    defaultTaxRate: 6,
    isExempt: false,
    taxZeroFlag: null,
    preferentialPolicy: null,
    unit: '项',
    isDefault: true,
    status: 'active',
    remark: '其他现代服务/货运代理兜底编码 6%',
  },
];

const DEFAULT_PROVIDERS = [
  {
    providerCode: 'mock',
    displayName: '沙箱模拟通道（内置）',
    isActive: true,
    environment: 'sandbox',
    apiBaseUrl: '',
    appKey: 'mock-sandbox',
    taxNo: '',
    singleInvoiceLimit: 99999.99,
    autoIssueMaxAmount: 50000,
    autoSendEmail: false,
    allowPrivateWebhook: true,
    drawer: '系统开票员',
    checker: '系统复核员',
    payee: '系统收款员',
  },
  {
    providerCode: 'nuonuo',
    displayName: '诺诺网（Nuonuo）数电票',
    isActive: false,
    environment: 'sandbox',
    apiBaseUrl: 'https://sandbox.nuonuocs.cn/open/v1/services',
    appKey: '',
    taxNo: '',
    singleInvoiceLimit: 99999.99,
    autoIssueMaxAmount: 50000,
    autoSendEmail: false,
    allowPrivateWebhook: false,
    drawer: '',
    checker: '',
    payee: '',
  },
  {
    providerCode: 'baiwang',
    displayName: '百望云（Baiwang）数电票',
    isActive: false,
    environment: 'sandbox',
    apiBaseUrl: 'https://sandbox-openapi.baiwang.com/router/rest',
    appKey: '',
    taxNo: '',
    singleInvoiceLimit: 99999.99,
    autoIssueMaxAmount: 50000,
    autoSendEmail: false,
    allowPrivateWebhook: false,
    drawer: '',
    checker: '',
    payee: '',
  },
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const isPg = sequelize.getDialect() === 'postgres';
    const jsonType = isPg ? Sequelize.JSONB : Sequelize.TEXT;
    const rawTables = await queryInterface.showAllTables();
    const existingTables = new Set(rawTables.map((t) => (typeof t === 'string' ? t : t.tableName)));

    const addColumnIfMissing = async (table, col, def) => {
      if (!existingTables.has(table)) return;
      const desc = await queryInterface.describeTable(table);
      if (!desc[col]) {
        await queryInterface.addColumn(table, col, def);
      }
    };

    const addIndexSafe = async (table, fields, options = {}) => {
      if (!existingTables.has(table)) return;
      try {
        await queryInterface.addIndex(table, fields, options);
      } catch (e) {
        const msg = String((e && e.message) || '');
        const code = e && e.original && e.original.code;
        if (code !== '42P07' && !/already exists/i.test(msg) && !/已经存在/.test(msg)) throw e;
      }
    };

    // 1. 扩展 Customers 表（开票抬头信息）
    await addColumnIfMissing('Customers', 'bankName', {
      type: Sequelize.STRING(120),
      allowNull: true,
    });
    await addColumnIfMissing('Customers', 'bankAccount', {
      type: Sequelize.STRING(60),
      allowNull: true,
    });
    await addColumnIfMissing('Customers', 'invoiceAddress', {
      type: Sequelize.STRING(255),
      allowNull: true,
    });
    await addColumnIfMissing('Customers', 'invoicePhone', {
      type: Sequelize.STRING(50),
      allowNull: true,
    });
    await addColumnIfMissing('Customers', 'invoiceEmail', {
      type: Sequelize.STRING(120),
      allowNull: true,
    });
    await addColumnIfMissing('Customers', 'defaultVatType', {
      type: Sequelize.STRING(20),
      allowNull: true,
      defaultValue: 'vat_special',
    });

    // 2. 扩展 Invoices 表（保留原 status ENUM，全部数电票状态落在 vatStatus）
    const invoiceCols = [
      [
        'vatInvoiceType',
        { type: Sequelize.STRING(20), allowNull: true, defaultValue: 'vat_special' },
      ],
      ['invoiceKind', { type: Sequelize.STRING(10), allowNull: true, defaultValue: 'blue' }],
      ['vatStatus', { type: Sequelize.STRING(30), allowNull: true, defaultValue: 'not_submitted' }],
      ['taxInvoiceNo', { type: Sequelize.STRING(30), allowNull: true }],
      ['taxSerialNo', { type: Sequelize.STRING(80), allowNull: true }],
      ['idempotencyKey', { type: Sequelize.STRING(100), allowNull: true }],
      ['source', { type: Sequelize.STRING(30), allowNull: true, defaultValue: 'manual' }],
      ['sourceBatchNo', { type: Sequelize.STRING(60), allowNull: true }],
      ['exportBatchNo', { type: Sequelize.STRING(60), allowNull: true }],
      ['sellerTitleId', { type: Sequelize.INTEGER, allowNull: true }],
      ['sellerName', { type: Sequelize.STRING(150), allowNull: true }],
      ['sellerTaxNo', { type: Sequelize.STRING(50), allowNull: true }],
      ['sellerAddressPhone', { type: Sequelize.STRING(255), allowNull: true }],
      ['sellerBankAccount', { type: Sequelize.STRING(255), allowNull: true }],
      ['buyerName', { type: Sequelize.STRING(150), allowNull: true }],
      ['buyerTaxNo', { type: Sequelize.STRING(50), allowNull: true }],
      ['buyerAddressPhone', { type: Sequelize.STRING(255), allowNull: true }],
      ['buyerBankAccount', { type: Sequelize.STRING(255), allowNull: true }],
      ['buyerEmail', { type: Sequelize.STRING(120), allowNull: true }],
      ['originalCurrency', { type: Sequelize.STRING(10), allowNull: true }],
      ['originalAmount', { type: Sequelize.DECIMAL(15, 2), allowNull: true }],
      ['exchangeRate', { type: Sequelize.DECIMAL(12, 6), allowNull: true }],
      ['orderIds', { type: jsonType, allowNull: true }],
      ['feeIds', { type: jsonType, allowNull: true }],
      ['invoiceRemark', { type: Sequelize.TEXT, allowNull: true }],
      ['providerCode', { type: Sequelize.STRING(30), allowNull: true }],
      ['providerRawResponse', { type: jsonType, allowNull: true }],
      ['issueError', { type: Sequelize.TEXT, allowNull: true }],
      ['originalInvoiceId', { type: Sequelize.INTEGER, allowNull: true }],
      ['redReasonCode', { type: Sequelize.STRING(10), allowNull: true }],
      ['redConfirmNo', { type: Sequelize.STRING(60), allowNull: true }],
      ['redFlushedAmount', { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 }],
      ['pdfUrl', { type: Sequelize.STRING(500), allowNull: true }],
      ['ofdUrl', { type: Sequelize.STRING(500), allowNull: true }],
      ['xmlUrl', { type: Sequelize.STRING(500), allowNull: true }],
      ['pdfLocalPath', { type: Sequelize.STRING(500), allowNull: true }],
      ['ofdLocalPath', { type: Sequelize.STRING(500), allowNull: true }],
      ['xmlLocalPath', { type: Sequelize.STRING(500), allowNull: true }],
      ['emailSentAt', { type: Sequelize.DATE, allowNull: true }],
      ['emailStatus', { type: Sequelize.STRING(20), allowNull: true }],
      ['emailError', { type: Sequelize.TEXT, allowNull: true }],
      ['apiClientId', { type: Sequelize.INTEGER, allowNull: true }],
      ['webhookUrl', { type: Sequelize.STRING(500), allowNull: true }],
      ['webhookStatus', { type: Sequelize.STRING(20), allowNull: true }],
      ['webhookAttempts', { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 }],
      ['webhookLastError', { type: Sequelize.TEXT, allowNull: true }],
      ['webhookNextRetryAt', { type: Sequelize.DATE, allowNull: true }],
    ];
    for (const [col, def] of invoiceCols) {
      await addColumnIfMissing('Invoices', col, def);
    }

    await addIndexSafe('Invoices', ['taxInvoiceNo'], {
      name: 'idx_invoices_tax_invoice_no_uniq',
      unique: true,
    });
    await addIndexSafe('Invoices', ['taxSerialNo'], {
      name: 'idx_invoices_tax_serial_no_uniq',
      unique: true,
    });
    await addIndexSafe('Invoices', ['idempotencyKey'], {
      name: 'idx_invoices_idempotency_key_uniq',
      unique: true,
    });
    await addIndexSafe('Invoices', ['vatStatus'], { name: 'idx_invoices_vat_status' });
    await addIndexSafe('Invoices', ['originalInvoiceId'], {
      name: 'idx_invoices_original_invoice_id',
    });
    await addIndexSafe('Invoices', ['exportBatchNo'], { name: 'idx_invoices_export_batch_no' });

    // 3. 新建 TaxClassificationCodes 表（19 位商品和服务税收分类编码映射）
    if (!existingTables.has('TaxClassificationCodes')) {
      await queryInterface.createTable('TaxClassificationCodes', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        code: { type: Sequelize.STRING(30), allowNull: false },
        shortName: { type: Sequelize.STRING(80), allowNull: false },
        itemName: { type: Sequelize.STRING(120), allowNull: false },
        feeCategory: { type: Sequelize.STRING(40), allowNull: true },
        transportScope: { type: Sequelize.STRING(20), allowNull: true },
        defaultTaxRate: { type: Sequelize.DECIMAL(5, 2), allowNull: false, defaultValue: 6 },
        isExempt: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        taxZeroFlag: { type: Sequelize.STRING(5), allowNull: true },
        preferentialPolicy: { type: Sequelize.STRING(60), allowNull: true },
        unit: { type: Sequelize.STRING(20), allowNull: true, defaultValue: '票' },
        isDefault: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('TaxClassificationCodes');
    }
    await addIndexSafe('TaxClassificationCodes', ['feeCategory', 'transportScope'], {
      name: 'idx_tax_codes_fee_cat_scope',
    });
    await addIndexSafe('TaxClassificationCodes', ['code'], { name: 'idx_tax_codes_code' });

    // 幂等预置默认货代 19 位税收分类编码（按 feeCategory + itemName 查重）
    const now = new Date();
    const existingCodes = await sequelize.query(
      'SELECT "feeCategory", "itemName" FROM "TaxClassificationCodes"',
      { type: sequelize.QueryTypes.SELECT }
    );
    const codeKeySet = new Set(
      existingCodes.map((r) => `${r.feeCategory || ''}|${r.itemName || ''}`)
    );
    const codesToInsert = DEFAULT_TAX_CODES.filter(
      (c) => !codeKeySet.has(`${c.feeCategory || ''}|${c.itemName || ''}`)
    ).map((c) => ({ ...c, createdAt: now, updatedAt: now }));
    if (codesToInsert.length) {
      await queryInterface.bulkInsert('TaxClassificationCodes', codesToInsert);
    }

    // 4. 新建 VatProviderConfigs 表（出站开票通道配置与风控）
    if (!existingTables.has('VatProviderConfigs')) {
      await queryInterface.createTable('VatProviderConfigs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        providerCode: { type: Sequelize.STRING(30), allowNull: false, unique: true },
        displayName: { type: Sequelize.STRING(80), allowNull: false },
        isActive: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        environment: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'sandbox' },
        apiBaseUrl: { type: Sequelize.STRING(300), allowNull: true },
        appKey: { type: Sequelize.STRING(120), allowNull: true },
        appSecretEnc: { type: Sequelize.TEXT, allowNull: true },
        taxNo: { type: Sequelize.STRING(50), allowNull: true },
        authTokenEnc: { type: Sequelize.TEXT, allowNull: true },
        tokenExpiresAt: { type: Sequelize.DATE, allowNull: true },
        extraConfig: { type: jsonType, allowNull: true },
        singleInvoiceLimit: {
          type: Sequelize.DECIMAL(15, 2),
          allowNull: false,
          defaultValue: 99999.99,
        },
        autoIssueMaxAmount: {
          type: Sequelize.DECIMAL(15, 2),
          allowNull: false,
          defaultValue: 50000,
        },
        autoSendEmail: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        allowPrivateWebhook: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        drawer: { type: Sequelize.STRING(50), allowNull: true },
        checker: { type: Sequelize.STRING(50), allowNull: true },
        payee: { type: Sequelize.STRING(50), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('VatProviderConfigs');
    }

    const existingProviders = await sequelize.query(
      'SELECT "providerCode" FROM "VatProviderConfigs"',
      { type: sequelize.QueryTypes.SELECT }
    );
    const providerSet = new Set(existingProviders.map((r) => r.providerCode));
    const providersToInsert = DEFAULT_PROVIDERS.filter((p) => !providerSet.has(p.providerCode)).map(
      (p) => ({
        ...p,
        isActive: existingProviders.length === 0 ? p.isActive : false,
        createdAt: now,
        updatedAt: now,
      })
    );
    if (providersToInsert.length) {
      await queryInterface.bulkInsert('VatProviderConfigs', providersToInsert);
    }

    // 5. 新建 VatApiClients 表（对外 OpenAPI 客户端与 Webhook）
    if (!existingTables.has('VatApiClients')) {
      await queryInterface.createTable('VatApiClients', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: Sequelize.STRING(100), allowNull: false },
        apiKey: { type: Sequelize.STRING(80), allowNull: false, unique: true },
        apiSecretEnc: { type: Sequelize.TEXT, allowNull: false },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' },
        allowAutoIssue: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        maxAutoIssueAmount: {
          type: Sequelize.DECIMAL(15, 2),
          allowNull: false,
          defaultValue: 50000,
        },
        defaultWebhookUrl: { type: Sequelize.STRING(500), allowNull: true },
        webhookSecretEnc: { type: Sequelize.TEXT, allowNull: true },
        allowedIps: { type: Sequelize.TEXT, allowNull: true },
        lastUsedAt: { type: Sequelize.DATE, allowNull: true },
        createdBy: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('VatApiClients');
    }

    // 6. 新建 VatOperationLogs 表（税务操作审计流水）
    if (!existingTables.has('VatOperationLogs')) {
      await queryInterface.createTable('VatOperationLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        invoiceId: { type: Sequelize.INTEGER, allowNull: true },
        action: { type: Sequelize.STRING(40), allowNull: false },
        channel: { type: Sequelize.STRING(30), allowNull: true },
        status: { type: Sequelize.STRING(20), allowNull: false },
        requestPayload: { type: jsonType, allowNull: true },
        responsePayload: { type: jsonType, allowNull: true },
        errorMessage: { type: Sequelize.TEXT, allowNull: true },
        operatorId: { type: Sequelize.INTEGER, allowNull: true },
        apiClientId: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('VatOperationLogs');
    }
    await addIndexSafe('VatOperationLogs', ['invoiceId'], { name: 'idx_vat_op_logs_invoice_id' });
    await addIndexSafe('VatOperationLogs', ['action'], { name: 'idx_vat_op_logs_action' });
  },

  async down(queryInterface) {
    const rawTables = await queryInterface.showAllTables();
    const existingTables = new Set(rawTables.map((t) => (typeof t === 'string' ? t : t.tableName)));
    for (const tbl of [
      'VatOperationLogs',
      'VatApiClients',
      'VatProviderConfigs',
      'TaxClassificationCodes',
    ]) {
      if (existingTables.has(tbl)) {
        await queryInterface.dropTable(tbl);
      }
    }
  },
};
