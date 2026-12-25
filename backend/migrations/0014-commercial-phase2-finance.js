'use strict';

// 0014: 商用 Phase 2 —— 境内外多我方抬头、SWIFT 离岸账户、应付请款单、客商对冲单、金蝶/用友科目映射与凭证导出日志
async function addColumnIfMissing(queryInterface, tableName, colName, spec) {
  const desc = await queryInterface.describeTable(tableName);
  if (!desc[colName]) {
    await queryInterface.addColumn(tableName, colName, spec);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    // 1. InvoiceTitles 扩展为我方经营主体（境内人民币 + 香港离岸美金）
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'enName', {
      type: Sequelize.STRING(200),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'enAddress', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'regionType', {
      type: Sequelize.STRING(20),
      allowNull: false,
      defaultValue: 'mainland',
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'logoPath', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'bizSealPath', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'finSealPath', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'InvoiceTitles', 'defaultCurrency', {
      type: Sequelize.STRING(10),
      allowNull: false,
      defaultValue: 'CNY',
    });

    // 2. CompanyAccounts 扩展 SWIFT / 英文银行信息 / 归属我方抬头
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'titleId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'swiftCode', {
      type: Sequelize.STRING(30),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'bankEnName', {
      type: Sequelize.STRING(200),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'bankEnAddress', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'beneficiaryEnName', {
      type: Sequelize.STRING(200),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'CompanyAccounts', 'intermediaryBank', {
      type: Sequelize.STRING(300),
      allowNull: true,
    });

    // 3. 费用流水 / 收款水单 / DebitNote 关联我方抬头
    await addColumnIfMissing(queryInterface, 'FinanceRecords', 'ourTitleId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'PaymentReceipts', 'ourTitleId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'DebitNotes', 'ourTitleId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });

    // 4. 客户档案支持过渡期授信占用手工修正
    await addColumnIfMissing(queryInterface, 'Customers', 'creditLimitAdjust', {
      type: Sequelize.DECIMAL(15, 2),
      allowNull: false,
      defaultValue: 0,
    });

    const tables = (await queryInterface.showAllTables()).map((t) =>
      typeof t === 'string' ? t : t.tableName
    );
    const hasTable = (name) => tables.includes(name);

    if (!hasTable('PaymentRequests')) {
      await queryInterface.createTable('PaymentRequests', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        requestNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
        supplierId: { type: Sequelize.INTEGER, allowNull: false },
        ourTitleId: { type: Sequelize.INTEGER, allowNull: true },
        companyAccountId: { type: Sequelize.INTEGER, allowNull: true },
        currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'CNY' },
        totalAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        status: { type: Sequelize.STRING(30), allowNull: false, defaultValue: 'pending_approval' },
        applicantId: { type: Sequelize.INTEGER, allowNull: true },
        approverId: { type: Sequelize.INTEGER, allowNull: true },
        approvedAt: { type: Sequelize.DATE, allowNull: true },
        approveRemark: { type: Sequelize.STRING(255), allowNull: true },
        payerId: { type: Sequelize.INTEGER, allowNull: true },
        paidAt: { type: Sequelize.DATEONLY, allowNull: true },
        bankRef: { type: Sequelize.STRING(100), allowNull: true },
        hasInputInvoice: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        remark: { type: Sequelize.TEXT, allowNull: true },
        groupId: { type: Sequelize.INTEGER, allowNull: true },
        ownerId: { type: Sequelize.INTEGER, allowNull: true },
        version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }

    if (!hasTable('PaymentRequestItems')) {
      await queryInterface.createTable('PaymentRequestItems', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        requestId: { type: Sequelize.INTEGER, allowNull: false },
        financeRecordId: { type: Sequelize.INTEGER, allowNull: false },
        orderId: { type: Sequelize.INTEGER, allowNull: true },
        amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }

    if (!hasTable('NettingSettlements')) {
      await queryInterface.createTable('NettingSettlements', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        nettingNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
        customerId: { type: Sequelize.INTEGER, allowNull: false },
        supplierId: { type: Sequelize.INTEGER, allowNull: false },
        ourTitleId: { type: Sequelize.INTEGER, allowNull: true },
        arCurrency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'USD' },
        apCurrency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'USD' },
        arAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        apAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        exchangeRate: { type: Sequelize.DECIMAL(12, 6), allowNull: false, defaultValue: 1 },
        nettingDate: { type: Sequelize.DATEONLY, allowNull: false },
        realizedGainLoss: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'approved' },
        arFeeIds: { type: Sequelize.JSONB, allowNull: true },
        apFeeIds: { type: Sequelize.JSONB, allowNull: true },
        createdBy: { type: Sequelize.INTEGER, allowNull: true },
        approvedBy: { type: Sequelize.INTEGER, allowNull: true },
        approvedAt: { type: Sequelize.DATE, allowNull: true },
        remark: { type: Sequelize.TEXT, allowNull: true },
        groupId: { type: Sequelize.INTEGER, allowNull: true },
        ownerId: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }

    if (!hasTable('AccountingMappings')) {
      await queryInterface.createTable('AccountingMappings', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        ourTitleId: { type: Sequelize.INTEGER, allowNull: true },
        mappingType: { type: Sequelize.STRING(40), allowNull: false },
        feeCategory: { type: Sequelize.STRING(40), allowNull: true },
        currency: { type: Sequelize.STRING(10), allowNull: true },
        companyAccountId: { type: Sequelize.INTEGER, allowNull: true },
        accountCode: { type: Sequelize.STRING(40), allowNull: false },
        accountName: { type: Sequelize.STRING(120), allowNull: false },
        auxType: { type: Sequelize.STRING(40), allowNull: true },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }

    if (!hasTable('VoucherExportLogs')) {
      await queryInterface.createTable('VoucherExportLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        batchNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
        erpType: { type: Sequelize.STRING(30), allowNull: false },
        ourTitleId: { type: Sequelize.INTEGER, allowNull: true },
        periodCode: { type: Sequelize.STRING(10), allowNull: false },
        recordCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        feeIds: { type: Sequelize.JSONB, allowNull: true },
        exportedBy: { type: Sequelize.INTEGER, allowNull: true },
        exportedAt: { type: Sequelize.DATE, allowNull: false },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }
  },

  async down(queryInterface) {
    for (const t of [
      'VoucherExportLogs',
      'AccountingMappings',
      'NettingSettlements',
      'PaymentRequestItems',
      'PaymentRequests',
    ]) {
      await queryInterface.dropTable(t).catch(() => {});
    }
  },
};
