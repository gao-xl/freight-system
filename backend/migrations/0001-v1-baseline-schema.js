'use strict';

// v1.0 基线表结构迁移：海运整箱 7 大域 41 张核心表（含 Phase 2 FCL SSOT / 单价锁费 / 水单 / 放单闭环字段与外键索引）
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('Roles', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(30), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(50), allowNull: false },
      description: { type: Sequelize.STRING(255) },
      isSystem: { type: Sequelize.BOOLEAN, defaultValue: false },
      dataScope: { type: Sequelize.ENUM('all', 'group', 'self'), defaultValue: 'all' },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('Permissions', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      module: { type: Sequelize.STRING(30), allowNull: false },
      action: { type: Sequelize.STRING(30), allowNull: false },
      name: { type: Sequelize.STRING(50), allowNull: false },
      code: { type: Sequelize.STRING(60), allowNull: false, unique: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('Groups', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(50), allowNull: false },
      code: { type: Sequelize.STRING(30), unique: true },
      description: { type: Sequelize.STRING(255) },
      ownerId: { type: Sequelize.INTEGER },
      status: { type: Sequelize.ENUM('active', 'disabled'), defaultValue: 'active' },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('PortMasters', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(100), allowNull: false, unique: true },
      code: { type: Sequelize.STRING(20), unique: true },
      country: { type: Sequelize.STRING(50) },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      sort: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      remark: { type: Sequelize.STRING(255) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('PortMasters', ['enabled', 'sort']);
    await queryInterface.createTable('FlowNodes', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      bizType: { type: Sequelize.ENUM('import', 'export'), allowNull: false },
      nodeCode: { type: Sequelize.STRING(40), allowNull: false },
      nodeName: { type: Sequelize.STRING(50), allowNull: false },
      sort: { type: Sequelize.INTEGER, defaultValue: 0 },
      required: { type: Sequelize.BOOLEAN, defaultValue: false },
      enabled: { type: Sequelize.BOOLEAN, defaultValue: true },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('CompanyProfiles', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      companyName: { type: Sequelize.STRING(120), allowNull: false, defaultValue: '' },
      shortName: { type: Sequelize.STRING(60), defaultValue: '' },
      enName: { type: Sequelize.STRING(200), defaultValue: '' },
      legalPerson: { type: Sequelize.STRING(50), defaultValue: '' },
      taxNo: { type: Sequelize.STRING(50), defaultValue: '' },
      address: { type: Sequelize.STRING(255), defaultValue: '' },
      phone: { type: Sequelize.STRING(50), defaultValue: '' },
      fax: { type: Sequelize.STRING(50), defaultValue: '' },
      email: { type: Sequelize.STRING(100), defaultValue: '' },
      website: { type: Sequelize.STRING(100), defaultValue: '' },
      description: { type: Sequelize.TEXT },
      defaultCurrency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'CNY' },
      security2faEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      securityEmailEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      securityTotpEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      smtpHost: { type: Sequelize.STRING(100) },
      smtpPort: { type: Sequelize.INTEGER },
      smtpUser: { type: Sequelize.STRING(100) },
      smtpPassEnc: { type: Sequelize.STRING(255) },
      smtpFrom: { type: Sequelize.STRING(120) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('CompanyAccounts', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      accountName: { type: Sequelize.STRING(120), allowNull: false },
      accountNo: { type: Sequelize.STRING(50), allowNull: false },
      bankName: { type: Sequelize.STRING(120) },
      bankBranch: { type: Sequelize.STRING(200) },
      currency: {
        type: Sequelize.ENUM('CNY', 'USD', 'EUR', 'HKD', 'JPY', 'OTHER'),
        defaultValue: 'CNY',
      },
      accountType: { type: Sequelize.ENUM('receive', 'pay', 'both'), defaultValue: 'receive' },
      isDefault: { type: Sequelize.BOOLEAN, defaultValue: false },
      status: { type: Sequelize.ENUM('active', 'disabled'), defaultValue: 'active' },
      remark: { type: Sequelize.STRING(255) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('InvoiceTitles', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      titleName: { type: Sequelize.STRING(120), allowNull: false },
      taxNo: { type: Sequelize.STRING(50) },
      address: { type: Sequelize.STRING(255) },
      phone: { type: Sequelize.STRING(50) },
      bankName: { type: Sequelize.STRING(120) },
      accountNo: { type: Sequelize.STRING(50) },
      isDefault: { type: Sequelize.BOOLEAN, defaultValue: false },
      status: { type: Sequelize.ENUM('active', 'disabled'), defaultValue: 'active' },
      remark: { type: Sequelize.STRING(255) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('ExchangeRates', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      baseCurrency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      targetCurrency: { type: Sequelize.STRING(10) },
      rate: { type: Sequelize.DECIMAL(20, 6) },
      rateDate: { type: Sequelize.DATEONLY },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('ExchangeRates', ['baseCurrency', 'targetCurrency', 'rateDate'], {
      unique: true,
    });
    await queryInterface.createTable('AccountingPeriods', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      periodCode: { type: Sequelize.STRING(7), allowNull: false, unique: true },
      year: { type: Sequelize.INTEGER, allowNull: false },
      month: { type: Sequelize.INTEGER, allowNull: false },
      startDate: { type: Sequelize.DATEONLY },
      endDate: { type: Sequelize.DATEONLY },
      status: { type: Sequelize.ENUM('open', 'closed', 'locked'), defaultValue: 'open' },
      receivable: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      payable: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      received: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      paid: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      balance: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      profit: { type: Sequelize.DECIMAL(11, 2), defaultValue: 0 },
      closedBy: { type: Sequelize.INTEGER },
      closedAt: { type: Sequelize.DATE },
      closeNote: { type: Sequelize.TEXT },
      lockedBy: { type: Sequelize.INTEGER },
      lockedAt: { type: Sequelize.DATE },
      lockNote: { type: Sequelize.TEXT },
      unlockedBy: { type: Sequelize.INTEGER },
      unlockedAt: { type: Sequelize.DATE },
      unlockReason: { type: Sequelize.TEXT },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('AccountingPeriods', ['periodCode']);
    await queryInterface.addIndex('AccountingPeriods', ['year', 'month']);
    await queryInterface.createTable('NumberSegments', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      bizType: { type: Sequelize.STRING(30), allowNull: false },
      prefix: { type: Sequelize.STRING(30), allowNull: false },
      currentSeq: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      startSeq: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 1 },
      endSeq: { type: Sequelize.BIGINT, allowNull: false, defaultValue: 0 },
      digit: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 8 },
      enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
      remark: { type: Sequelize.STRING(255) },
      groupId: { type: Sequelize.INTEGER },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('NumberSegments', ['bizType']);
    await queryInterface.addIndex('NumberSegments', ['bizType', 'prefix'], { unique: true });
    await queryInterface.createTable('DemoDataLogs', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      batchId: { type: Sequelize.STRING(64), allowNull: false, unique: true },
      isCleared: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('AuditLogs', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      userId: { type: Sequelize.INTEGER },
      username: { type: Sequelize.STRING(50) },
      module: { type: Sequelize.STRING(30) },
      action: { type: Sequelize.STRING(30) },
      method: { type: Sequelize.STRING(10) },
      path: { type: Sequelize.STRING(120) },
      targetId: { type: Sequelize.STRING(30) },
      summary: { type: Sequelize.STRING(255) },
      ip: { type: Sequelize.STRING(45) },
      userAgent: { type: Sequelize.STRING(255) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('AuditLogs', ['module']);
    await queryInterface.addIndex('AuditLogs', ['username']);
    await queryInterface.addIndex('AuditLogs', ['createdAt']);
    await queryInterface.createTable('FeeTemplates', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      items: { type: Sequelize.TEXT, allowNull: false, defaultValue: '[]' },
      remark: { type: Sequelize.STRING(255) },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('QuotationTemplates', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      type: { type: Sequelize.ENUM('import', 'export', 'transit'), defaultValue: 'export' },
      mode: { type: Sequelize.ENUM('sea', 'air', 'land', 'rail'), defaultValue: 'sea' },
      serviceType: {
        type: Sequelize.ENUM('fcl', 'lcl', 'charter', 'express'),
        defaultValue: 'fcl',
      },
      originPort: { type: Sequelize.STRING(50) },
      destPort: { type: Sequelize.STRING(50) },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      items: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('Users', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      username: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      password: { type: Sequelize.STRING(255), allowNull: false },
      name: { type: Sequelize.STRING(50), allowNull: false },
      role: {
        type: Sequelize.ENUM('admin', 'manager', 'operator', 'finance', 'viewer', 'customer'),
        defaultValue: 'operator',
      },
      email: { type: Sequelize.STRING(100) },
      phone: { type: Sequelize.STRING(30) },
      status: { type: Sequelize.ENUM('active', 'disabled'), defaultValue: 'active' },
      lastLoginAt: { type: Sequelize.DATE },
      groupId: {
        type: Sequelize.INTEGER,
        references: { model: 'Groups', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      customerId: { type: Sequelize.INTEGER },
      tokenVersion: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      mustChangePassword: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      loginFails: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      lockedUntil: { type: Sequelize.DATE },
      twoFactorEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      twoFactorType: { type: Sequelize.ENUM('totp', 'email') },
      totpSecretEnc: { type: Sequelize.STRING(255) },
      totpVerifiedAt: { type: Sequelize.DATE },
      backupCodesEnc: { type: Sequelize.TEXT },
      provider: { type: Sequelize.STRING(20) },
      providerId: { type: Sequelize.STRING(100) },
      source: { type: Sequelize.STRING(20) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('Customers', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(30), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      shortName: { type: Sequelize.STRING(50) },
      type: {
        type: Sequelize.ENUM('shipper', 'consignee', 'forwarder', 'importer', 'exporter', 'other'),
        defaultValue: 'shipper',
      },
      level: { type: Sequelize.ENUM('A', 'B', 'C', 'D'), defaultValue: 'B' },
      contact: { type: Sequelize.STRING(50) },
      phone: { type: Sequelize.STRING(30) },
      email: { type: Sequelize.STRING(100) },
      address: { type: Sequelize.STRING(255) },
      creditLimit: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      creditCurrency: { type: Sequelize.STRING(10), defaultValue: 'CNY' },
      paymentTermDays: { type: Sequelize.INTEGER, defaultValue: 30 },
      paymentTerms: { type: Sequelize.INTEGER, defaultValue: 30 },
      businessScope: { type: Sequelize.STRING(255) },
      taxNo: { type: Sequelize.STRING(50) },
      remark: { type: Sequelize.TEXT },
      status: { type: Sequelize.ENUM('active', 'inactive'), defaultValue: 'active' },
      lastFollowAt: { type: Sequelize.DATE },
      nextFollowAt: { type: Sequelize.DATE },
      customFields: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Customers', ['status']);
    await queryInterface.addIndex('Customers', ['groupId']);
    await queryInterface.createTable('Suppliers', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(30), allowNull: false, unique: true },
      name: { type: Sequelize.STRING(100), allowNull: false },
      category: {
        type: Sequelize.ENUM('carrier', 'airline', 'customs_broker', 'truck', 'warehouse', 'other'),
        defaultValue: 'carrier',
      },
      contact: { type: Sequelize.STRING(50) },
      phone: { type: Sequelize.STRING(30) },
      email: { type: Sequelize.STRING(100) },
      address: { type: Sequelize.STRING(255) },
      ports: { type: Sequelize.STRING(255) },
      contractNo: { type: Sequelize.STRING(50) },
      paymentTerms: { type: Sequelize.STRING(100) },
      remark: { type: Sequelize.TEXT },
      status: { type: Sequelize.ENUM('active', 'inactive'), defaultValue: 'active' },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.createTable('Departments', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      name: { type: Sequelize.STRING(50), allowNull: false },
      code: { type: Sequelize.STRING(30), unique: true },
      parentId: {
        type: Sequelize.INTEGER,
        defaultValue: 0,
        references: { model: 'Departments', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      leaderId: {
        type: Sequelize.INTEGER,
        references: { model: 'Users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      sort: { type: Sequelize.INTEGER, defaultValue: 0 },
      status: { type: Sequelize.ENUM('active', 'disabled'), defaultValue: 'active' },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('UserRoles', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      roleId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Roles', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('UserRoles', ['userId', 'roleId'], { unique: true });
    await queryInterface.createTable('RolePermissions', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      roleId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Roles', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      permissionId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Permissions', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('RolePermissions', ['roleId', 'permissionId'], { unique: true });
    await queryInterface.createTable('UserGroups', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      groupId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Groups', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('UserGroups', ['userId', 'groupId'], { unique: true });
    await queryInterface.createTable('Sessions', {
      id: { type: Sequelize.UUID, primaryKey: true, defaultValue: Sequelize.UUIDV4 },
      userId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      tokenHash: { type: Sequelize.STRING(64), allowNull: false },
      ver: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
      deviceLabel: { type: Sequelize.STRING(100) },
      ip: { type: Sequelize.STRING(64) },
      userAgent: { type: Sequelize.STRING(512) },
      expiresAt: { type: Sequelize.DATE, allowNull: false },
      revokedAt: { type: Sequelize.DATE },
      lastUsedAt: { type: Sequelize.DATE },
      createdAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('CustomerFollows', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      operatorId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Users', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      type: {
        type: Sequelize.ENUM(
          'call',
          'visit',
          'email',
          'wechat',
          'quotation',
          'order',
          'meeting',
          'other'
        ),
        defaultValue: 'call',
      },
      content: { type: Sequelize.TEXT, allowNull: false },
      nextFollowAt: { type: Sequelize.DATE },
      status: { type: Sequelize.ENUM('open', 'done'), defaultValue: 'done' },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('CustomerFollows', ['customerId']);
    await queryInterface.addIndex('CustomerFollows', ['operatorId']);
    await queryInterface.addIndex('CustomerFollows', ['nextFollowAt']);
    await queryInterface.createTable('Contacts', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      name: { type: Sequelize.STRING(50), allowNull: false },
      position: { type: Sequelize.STRING(50) },
      department: { type: Sequelize.STRING(50) },
      phone: { type: Sequelize.STRING(30) },
      mobile: { type: Sequelize.STRING(30) },
      email: { type: Sequelize.STRING(100) },
      wechat: { type: Sequelize.STRING(50) },
      isPrimary: { type: Sequelize.BOOLEAN, defaultValue: false },
      language: { type: Sequelize.STRING(20), defaultValue: 'cn' },
      remark: { type: Sequelize.STRING(255) },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Contacts', ['customerId']);
    await queryInterface.createTable('CustomerAttachments', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      category: { type: Sequelize.STRING(30), defaultValue: 'other' },
      title: { type: Sequelize.STRING(100) },
      filePath: { type: Sequelize.STRING(255), allowNull: false },
      originalName: { type: Sequelize.STRING(200) },
      mimeType: { type: Sequelize.STRING(100) },
      size: { type: Sequelize.INTEGER, defaultValue: 0 },
      remark: { type: Sequelize.STRING(255) },
      uploadedBy: { type: Sequelize.INTEGER },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('CustomerAttachments', ['customerId']);
    await queryInterface.createTable('Quotations', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      quoteNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      type: { type: Sequelize.ENUM('import', 'export', 'transit'), defaultValue: 'export' },
      mode: { type: Sequelize.ENUM('sea', 'air', 'land', 'rail'), defaultValue: 'sea' },
      serviceType: {
        type: Sequelize.ENUM('fcl', 'lcl', 'charter', 'express'),
        defaultValue: 'fcl',
      },
      originPort: { type: Sequelize.STRING(50) },
      destPort: { type: Sequelize.STRING(50) },
      originPlace: { type: Sequelize.STRING(100) },
      destPlace: { type: Sequelize.STRING(100) },
      cargoDesc: { type: Sequelize.STRING(255) },
      cargoWeight: { type: Sequelize.DECIMAL(12, 2) },
      cargoVolume: { type: Sequelize.DECIMAL(12, 2) },
      packageCount: { type: Sequelize.INTEGER },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      totalAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      costAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      profitAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      profitRate: { type: Sequelize.DECIMAL(6, 2), defaultValue: 0 },
      status: {
        type: Sequelize.ENUM('draft', 'sent', 'confirmed', 'converted', 'expired', 'cancelled'),
        defaultValue: 'draft',
      },
      validUntil: { type: Sequelize.DATEONLY },
      salesId: { type: Sequelize.INTEGER },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Quotations', ['customerId']);
    await queryInterface.addIndex('Quotations', ['status']);
    await queryInterface.createTable('QuotationItems', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      quotationId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Quotations', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      name: { type: Sequelize.STRING(100), allowNull: false },
      category: {
        type: Sequelize.ENUM(
          'ocean_freight',
          'air_freight',
          'local_charge',
          'customs_fee',
          'document_fee',
          'warehouse_fee',
          'transport_fee',
          'other'
        ),
        defaultValue: 'other',
      },
      direction: { type: Sequelize.ENUM('revenue', 'cost'), defaultValue: 'revenue' },
      unit: { type: Sequelize.STRING(20) },
      quantity: { type: Sequelize.DECIMAL(12, 2), defaultValue: 1 },
      unitPrice: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      amount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      costPrice: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      sortOrder: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.createTable('Orders', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      orderNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      type: { type: Sequelize.ENUM('import', 'export', 'transit'), defaultValue: 'export' },
      mode: { type: Sequelize.ENUM('sea', 'air', 'land', 'rail'), defaultValue: 'sea' },
      serviceType: {
        type: Sequelize.ENUM('fcl', 'lcl', 'charter', 'express'),
        defaultValue: 'fcl',
      },
      status: {
        type: Sequelize.ENUM('draft', 'confirmed', 'in_progress', 'completed', 'cancelled'),
        defaultValue: 'draft',
      },
      originPort: { type: Sequelize.STRING(50) },
      destPort: { type: Sequelize.STRING(50) },
      originPlace: { type: Sequelize.STRING(100) },
      destPlace: { type: Sequelize.STRING(100) },
      cargoDesc: { type: Sequelize.STRING(255) },
      cargoWeight: { type: Sequelize.DECIMAL(12, 2) },
      cargoVolume: { type: Sequelize.DECIMAL(12, 2) },
      packageCount: { type: Sequelize.INTEGER },
      containerNo: { type: Sequelize.STRING(50) },
      carrier: { type: Sequelize.STRING(100) },
      vessel: { type: Sequelize.STRING(100) },
      voyage: { type: Sequelize.STRING(50) },
      bookingNo: { type: Sequelize.STRING(50) },
      mblNo: { type: Sequelize.STRING(50) },
      incoterms: { type: Sequelize.STRING(20) },
      originPortCode: { type: Sequelize.STRING(20) },
      destPortCode: { type: Sequelize.STRING(20) },
      etd: { type: Sequelize.DATEONLY },
      eta: { type: Sequelize.DATEONLY },
      atd: { type: Sequelize.DATEONLY },
      ata: { type: Sequelize.DATEONLY },
      siCutoff: { type: Sequelize.DATE },
      vgmCutoff: { type: Sequelize.DATE },
      customsCutoff: { type: Sequelize.DATE },
      portCutoff: { type: Sequelize.DATE },
      terminal: { type: Sequelize.STRING(20) },
      openTime: { type: Sequelize.DATE },
      cutoffTime: { type: Sequelize.DATE },
      freeTimeDays: { type: Sequelize.INTEGER },
      freeTimeExpireAt: { type: Sequelize.DATEONLY },
      loadingFactory: { type: Sequelize.STRING(150) },
      loadingTime: { type: Sequelize.DATE },
      truckCompany: { type: Sequelize.STRING(100) },
      truckPlate: { type: Sequelize.STRING(30) },
      driverPhone: { type: Sequelize.STRING(30) },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      totalAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      quotationId: {
        type: Sequelize.INTEGER,
        references: { model: 'Quotations', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      salesId: { type: Sequelize.INTEGER },
      releaseStatus: {
        type: Sequelize.ENUM('none', 'pending', 'approved', 'delivered'),
        defaultValue: 'none',
      },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      remark: { type: Sequelize.TEXT },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Orders', ['customerId']);
    await queryInterface.addIndex('Orders', ['status']);
    await queryInterface.addIndex('Orders', ['createdAt']);
    await queryInterface.addIndex('Orders', ['groupId']);
    await queryInterface.createTable('OrderNodes', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      nodeCode: { type: Sequelize.STRING(40), allowNull: false },
      status: { type: Sequelize.ENUM('pending', 'done', 'blocked'), defaultValue: 'pending' },
      doneAt: { type: Sequelize.DATE },
      remark: { type: Sequelize.TEXT },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('OrderNodes', ['orderId', 'nodeCode'], { unique: true });
    await queryInterface.createTable('OrderContainers', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      containerNo: { type: Sequelize.STRING(20), allowNull: false },
      sealNo: { type: Sequelize.STRING(20) },
      sizeType: {
        type: Sequelize.ENUM('20GP', '40GP', '40HQ', '45HQ', '20RF', '40RF'),
        defaultValue: '40HQ',
      },
      cargoDesc: { type: Sequelize.STRING(255) },
      weight: { type: Sequelize.DECIMAL(12, 2) },
      tareWeight: { type: Sequelize.DECIMAL(12, 2) },
      vgmWeight: { type: Sequelize.DECIMAL(12, 2) },
      volume: { type: Sequelize.DECIMAL(12, 2) },
      packageCount: { type: Sequelize.INTEGER },
      status: {
        type: Sequelize.ENUM('planned', 'gate_in', 'loaded', 'arrived', 'delivered'),
        defaultValue: 'planned',
      },
      remark: { type: Sequelize.STRING(255) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('OrderContainers', ['orderId']);
    await queryInterface.createTable('Bookings', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      bookingNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      vesselName: { type: Sequelize.STRING(80) },
      voyageNo: { type: Sequelize.STRING(40) },
      flightNo: { type: Sequelize.STRING(40) },
      containerType: { type: Sequelize.STRING(20) },
      containerQty: { type: Sequelize.INTEGER, defaultValue: 0 },
      teu: { type: Sequelize.DECIMAL(6, 2), defaultValue: 0 },
      status: {
        type: Sequelize.ENUM('new', 'confirmed', 'loading', 'shipped', 'cancelled'),
        defaultValue: 'new',
      },
      bookingDate: { type: Sequelize.DATEONLY },
      etd: { type: Sequelize.DATEONLY },
      eta: { type: Sequelize.DATEONLY },
      freightCharge: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      customFields: { type: Sequelize.TEXT },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Bookings', ['orderId']);
    await queryInterface.addIndex('Bookings', ['status']);
    await queryInterface.createTable('CustomsDeclarations', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      declNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      type: {
        type: Sequelize.ENUM('export_clearance', 'import_clearance', 'inspection'),
        defaultValue: 'export_clearance',
      },
      status: {
        type: Sequelize.ENUM(
          'prepared',
          'submitted',
          'inspecting',
          'released',
          'rejected',
          'closed'
        ),
        defaultValue: 'prepared',
      },
      customsNo: { type: Sequelize.STRING(50) },
      hsCode: { type: Sequelize.STRING(20) },
      customsValue: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      taxAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      inspectionResult: { type: Sequelize.STRING(255) },
      submitDate: { type: Sequelize.DATEONLY },
      releaseDate: { type: Sequelize.DATEONLY },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('CustomsDeclarations', ['orderId']);
    await queryInterface.addIndex('CustomsDeclarations', ['status']);
    await queryInterface.createTable('Documents', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      docType: {
        type: Sequelize.ENUM(
          'bl',
          'packing_list',
          'invoice',
          'certificate_of_origin',
          'insurance',
          'other'
        ),
        defaultValue: 'bl',
      },
      docNo: { type: Sequelize.STRING(50) },
      orderId: {
        type: Sequelize.INTEGER,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      title: { type: Sequelize.STRING(100) },
      status: {
        type: Sequelize.ENUM('draft', 'issued', 'sent', 'received', 'archived'),
        defaultValue: 'draft',
      },
      filePath: { type: Sequelize.STRING(255) },
      originalName: { type: Sequelize.STRING(200) },
      mimeType: { type: Sequelize.STRING(100) },
      extractedText: { type: Sequelize.TEXT },
      extractionStatus: {
        type: Sequelize.ENUM('none', 'pending', 'done', 'failed'),
        defaultValue: 'none',
      },
      aiResult: { type: Sequelize.TEXT },
      aiStatus: { type: Sequelize.ENUM('none', 'pending', 'done', 'failed'), defaultValue: 'none' },
      aiAppliedAt: { type: Sequelize.DATE },
      issuedBy: { type: Sequelize.STRING(50) },
      issueDate: { type: Sequelize.DATEONLY },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Documents', ['orderId']);
    await queryInterface.createTable('ReleaseRecords', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      releaseType: {
        type: Sequelize.ENUM('original', 'telex', 'seaway'),
        defaultValue: 'original',
      },
      releaseNo: { type: Sequelize.STRING(50) },
      operatorId: { type: Sequelize.INTEGER },
      operatorName: { type: Sequelize.STRING(50) },
      applyRemark: { type: Sequelize.TEXT },
      approvalStatus: {
        type: Sequelize.ENUM('pending', 'approved', 'rejected', 'revoked'),
        defaultValue: 'pending',
      },
      approverId: { type: Sequelize.INTEGER },
      approverName: { type: Sequelize.STRING(50) },
      approvedAt: { type: Sequelize.DATE },
      reviewedBy: { type: Sequelize.INTEGER },
      reviewedAt: { type: Sequelize.DATE },
      reviewRemark: { type: Sequelize.STRING(255) },
      revokedBy: { type: Sequelize.INTEGER },
      revokedAt: { type: Sequelize.DATE },
      revokeReason: { type: Sequelize.STRING(255) },
      deliveredBy: { type: Sequelize.INTEGER },
      deliveredAt: { type: Sequelize.DATE },
      deliveryMethod: { type: Sequelize.ENUM('original', 'telex', 'seaway') },
      deliveryRef: { type: Sequelize.STRING(100) },
      deliveryRemark: { type: Sequelize.STRING(255) },
      receivableBalance: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      snapshotByCurrency: { type: Sequelize.TEXT },
      remark: { type: Sequelize.TEXT },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('ReleaseRecords', ['orderId']);
    await queryInterface.createTable('BillOfLadings', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      blNo: { type: Sequelize.STRING(50), allowNull: false },
      blType: { type: Sequelize.ENUM('master', 'house'), allowNull: false, defaultValue: 'house' },
      orderId: {
        type: Sequelize.INTEGER,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      carrierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      masterBlId: {
        type: Sequelize.INTEGER,
        references: { model: 'BillOfLadings', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      vessel: { type: Sequelize.STRING(100) },
      voyage: { type: Sequelize.STRING(50) },
      containerNo: { type: Sequelize.STRING(200) },
      packageCount: { type: Sequelize.INTEGER },
      grossWeight: { type: Sequelize.DECIMAL(12, 2) },
      volume: { type: Sequelize.DECIMAL(12, 2) },
      shipperName: { type: Sequelize.STRING(200) },
      shipperAddress: { type: Sequelize.STRING(500) },
      consigneeName: { type: Sequelize.STRING(200) },
      consigneeAddress: { type: Sequelize.STRING(500) },
      notifyParty: { type: Sequelize.STRING(500) },
      marksNumbers: { type: Sequelize.TEXT },
      cargoDesc: { type: Sequelize.TEXT },
      incoterms: { type: Sequelize.STRING(20) },
      placeOfReceipt: { type: Sequelize.STRING(100) },
      portOfLoading: { type: Sequelize.STRING(100) },
      portOfDischarge: { type: Sequelize.STRING(100) },
      placeOfDelivery: { type: Sequelize.STRING(100) },
      freightClause: { type: Sequelize.STRING(50) },
      originalCount: { type: Sequelize.INTEGER, defaultValue: 3 },
      telexRelease: { type: Sequelize.BOOLEAN, defaultValue: false },
      issueDate: { type: Sequelize.DATEONLY },
      status: {
        type: Sequelize.ENUM('draft', 'issued', 'surrendered', 'voided'),
        defaultValue: 'draft',
      },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('BillOfLadings', ['orderId']);
    await queryInterface.addIndex('BillOfLadings', ['blNo']);
    await queryInterface.addIndex('BillOfLadings', ['blType']);
    await queryInterface.addIndex('BillOfLadings', ['masterBlId']);
    await queryInterface.createTable('FinanceRecords', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      orderId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE',
      },
      direction: { type: Sequelize.ENUM('receivable', 'payable'), allowNull: false },
      category: {
        type: Sequelize.ENUM(
          'ocean_freight',
          'air_freight',
          'local_charge',
          'customs_fee',
          'document_fee',
          'warehouse_fee',
          'transport_fee',
          'port_fee',
          'other'
        ),
        defaultValue: 'other',
      },
      transportScope: { type: Sequelize.ENUM('domestic', 'international') },
      description: { type: Sequelize.STRING(255) },
      unitPrice: { type: Sequelize.DECIMAL(15, 4) },
      quantity: { type: Sequelize.DECIMAL(12, 3), defaultValue: 1 },
      unitType: { type: Sequelize.STRING(20) },
      amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      currency: { type: Sequelize.STRING(10), defaultValue: null },
      exchangeRate: { type: Sequelize.DECIMAL(12, 6) },
      localAmount: { type: Sequelize.DECIMAL(15, 2) },
      feeStatus: {
        type: Sequelize.ENUM('draft', 'confirmed', 'locked'),
        allowNull: false,
        defaultValue: 'draft',
      },
      confirmedBy: { type: Sequelize.INTEGER },
      confirmedAt: { type: Sequelize.DATE },
      status: {
        type: Sequelize.ENUM('unpaid', 'partial', 'paid', 'waived'),
        defaultValue: 'unpaid',
      },
      counterpartyId: { type: Sequelize.INTEGER },
      invoiceNo: { type: Sequelize.STRING(50) },
      paidAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      dueDate: { type: Sequelize.DATEONLY },
      paidAt: { type: Sequelize.DATE },
      settleMonth: { type: Sequelize.DATEONLY },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      isDemo: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
      reverseRef: { type: Sequelize.INTEGER },
      reverseType: { type: Sequelize.ENUM('full', 'partial') },
      reversedAt: { type: Sequelize.DATE },
      reversedBy: { type: Sequelize.INTEGER },
      reversedReason: { type: Sequelize.STRING(255) },
      exchangeRateMode: {
        type: Sequelize.ENUM('departure', 'invoice', 'locked'),
        defaultValue: 'locked',
      },
      settlementRate: { type: Sequelize.DECIMAL(10, 4) },
      realizedGainLoss: { type: Sequelize.DECIMAL(15, 2) },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('FinanceRecords', ['settleMonth']);
    await queryInterface.addIndex('FinanceRecords', ['reverseRef']);
    await queryInterface.addIndex('FinanceRecords', ['orderId']);
    await queryInterface.addIndex('FinanceRecords', ['direction', 'status']);
    await queryInterface.addIndex('FinanceRecords', ['counterpartyId']);
    await queryInterface.addIndex('FinanceRecords', ['feeStatus']);
    await queryInterface.createTable('Invoices', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      invoiceNo: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      invoiceType: { type: Sequelize.ENUM('payable', 'receivable'), allowNull: false },
      orderId: {
        type: Sequelize.INTEGER,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      customerId: {
        type: Sequelize.INTEGER,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      taxRate: { type: Sequelize.DECIMAL(5, 2), defaultValue: 0 },
      taxAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      totalAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      items: { type: Sequelize.TEXT },
      status: {
        type: Sequelize.ENUM('draft', 'issued', 'paid', 'cancelled'),
        defaultValue: 'draft',
      },
      issuedAt: { type: Sequelize.DATE },
      remark: { type: Sequelize.TEXT },
      createdBy: { type: Sequelize.INTEGER },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('Invoices', ['orderId']);
    await queryInterface.addIndex('Invoices', ['invoiceNo']);
    await queryInterface.addIndex('Invoices', ['status']);
    await queryInterface.createTable('DebitNotes', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      debitNoteNo: { type: Sequelize.STRING(50), allowNull: false, unique: true },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      orderId: {
        type: Sequelize.INTEGER,
        references: { model: 'Orders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      blId: {
        type: Sequelize.INTEGER,
        references: { model: 'BillOfLadings', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      currency: { type: Sequelize.STRING(10), defaultValue: 'USD' },
      taxRate: { type: Sequelize.DECIMAL(5, 2), defaultValue: 0 },
      taxAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      totalAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      items: { type: Sequelize.TEXT },
      status: {
        type: Sequelize.ENUM('draft', 'issued', 'paid', 'cancelled'),
        defaultValue: 'draft',
      },
      issuedAt: { type: Sequelize.DATE },
      remark: { type: Sequelize.TEXT },
      createdBy: { type: Sequelize.INTEGER },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      deletedAt: { type: Sequelize.DATE },
    });
    await queryInterface.addIndex('DebitNotes', ['orderId']);
    await queryInterface.addIndex('DebitNotes', ['supplierId']);
    await queryInterface.addIndex('DebitNotes', ['blId']);
    await queryInterface.addIndex('DebitNotes', ['debitNoteNo']);
    await queryInterface.createTable('PaymentReceipts', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      receiptNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      customerId: {
        type: Sequelize.INTEGER,
        allowNull: false,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'RESTRICT',
      },
      companyAccountId: {
        type: Sequelize.INTEGER,
        references: { model: 'CompanyAccounts', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'USD' },
      totalAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      allocatedAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
      receivedDate: { type: Sequelize.DATEONLY, allowNull: false },
      bankRef: { type: Sequelize.STRING(100) },
      remark: { type: Sequelize.TEXT },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
    });
    await queryInterface.addIndex('PaymentReceipts', ['customerId']);
    await queryInterface.addIndex('PaymentReceipts', ['receivedDate']);
    await queryInterface.createTable('PaymentRecords', {
      id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
      code: { type: Sequelize.STRING(40), allowNull: false, unique: true },
      direction: { type: Sequelize.ENUM('received', 'paid'), allowNull: false },
      customerId: {
        type: Sequelize.INTEGER,
        references: { model: 'Customers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      supplierId: {
        type: Sequelize.INTEGER,
        references: { model: 'Suppliers', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
      amount: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
      currency: { type: Sequelize.STRING(10), defaultValue: 'CNY' },
      paidAt: { type: Sequelize.DATEONLY },
      appliedCount: { type: Sequelize.INTEGER, defaultValue: 0 },
      appliedAmount: { type: Sequelize.DECIMAL(15, 2), defaultValue: 0 },
      remark: { type: Sequelize.STRING(500) },
      groupId: { type: Sequelize.INTEGER },
      ownerId: { type: Sequelize.INTEGER },
      version: { type: Sequelize.INTEGER, defaultValue: 0 },
      createdAt: { type: Sequelize.DATE, allowNull: false },
      updatedAt: { type: Sequelize.DATE, allowNull: false },
      receiptId: {
        type: Sequelize.INTEGER,
        references: { model: 'PaymentReceipts', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      },
    });
    await queryInterface.addIndex('PaymentRecords', ['receiptId']);
  },

  async down(queryInterface) {
    await queryInterface.dropTable('PaymentRecords');
    await queryInterface.dropTable('PaymentReceipts');
    await queryInterface.dropTable('DebitNotes');
    await queryInterface.dropTable('Invoices');
    await queryInterface.dropTable('FinanceRecords');
    await queryInterface.dropTable('BillOfLadings');
    await queryInterface.dropTable('ReleaseRecords');
    await queryInterface.dropTable('Documents');
    await queryInterface.dropTable('CustomsDeclarations');
    await queryInterface.dropTable('Bookings');
    await queryInterface.dropTable('OrderContainers');
    await queryInterface.dropTable('OrderNodes');
    await queryInterface.dropTable('Orders');
    await queryInterface.dropTable('QuotationItems');
    await queryInterface.dropTable('Quotations');
    await queryInterface.dropTable('CustomerAttachments');
    await queryInterface.dropTable('Contacts');
    await queryInterface.dropTable('CustomerFollows');
    await queryInterface.dropTable('Sessions');
    await queryInterface.dropTable('UserGroups');
    await queryInterface.dropTable('RolePermissions');
    await queryInterface.dropTable('UserRoles');
    await queryInterface.dropTable('Departments');
    await queryInterface.dropTable('Suppliers');
    await queryInterface.dropTable('Customers');
    await queryInterface.dropTable('Users');
    await queryInterface.dropTable('QuotationTemplates');
    await queryInterface.dropTable('FeeTemplates');
    await queryInterface.dropTable('AuditLogs');
    await queryInterface.dropTable('DemoDataLogs');
    await queryInterface.dropTable('NumberSegments');
    await queryInterface.dropTable('AccountingPeriods');
    await queryInterface.dropTable('ExchangeRates');
    await queryInterface.dropTable('InvoiceTitles');
    await queryInterface.dropTable('CompanyAccounts');
    await queryInterface.dropTable('CompanyProfiles');
    await queryInterface.dropTable('FlowNodes');
    await queryInterface.dropTable('PortMasters');
    await queryInterface.dropTable('Groups');
    await queryInterface.dropTable('Permissions');
    await queryInterface.dropTable('Roles');
  },
};
