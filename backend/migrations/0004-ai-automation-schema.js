'use strict';

// AI 替代人工全链路增量迁移：6 张核心表 + ai:use / ai:manage 权限种子 + 9 模块默认开关

module.exports = {
  async up(queryInterface, Sequelize) {
    const existingTables = new Set(
      (await queryInterface.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName))
    );

    if (!existingTables.has('AiProviders')) {
      await queryInterface.createTable('AiProviders', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        name: { type: Sequelize.STRING(100), allowNull: false },
        baseUrl: { type: Sequelize.STRING(500), allowNull: false },
        apiKey: { type: Sequelize.TEXT, allowNull: true },
        defaultModel: { type: Sequelize.STRING(120), allowNull: false },
        supportsVision: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        allowPrivateNetwork: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        isDefaultText: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        isDefaultVision: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        timeoutMs: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 45000 },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        priority: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 100 },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    if (!existingTables.has('AiModuleConfigs')) {
      await queryInterface.createTable('AiModuleConfigs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        moduleCode: { type: Sequelize.STRING(64), allowNull: false, unique: true },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        primaryProviderId: { type: Sequelize.INTEGER, allowNull: true },
        primaryModel: { type: Sequelize.STRING(120), allowNull: true },
        dualVerifyEnabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        secondaryProviderId: { type: Sequelize.INTEGER, allowNull: true },
        secondaryModel: { type: Sequelize.STRING(120), allowNull: true },
        customPrompt: { type: Sequelize.TEXT, allowNull: true },
        dailyLimit: { type: Sequelize.INTEGER, allowNull: true },
        configJson: { type: Sequelize.JSONB, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    if (!existingTables.has('AiTasks')) {
      await queryInterface.createTable('AiTasks', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        taskNo: { type: Sequelize.STRING(48), allowNull: false, unique: true },
        moduleCode: { type: Sequelize.STRING(64), allowNull: false },
        source: {
          type: Sequelize.ENUM('web_inline', 'web_inbox', 'webhook'),
          allowNull: false,
          defaultValue: 'web_inline',
        },
        status: {
          type: Sequelize.ENUM(
            'pending',
            'processing',
            'awaiting_confirm',
            'confirmed',
            'rejected',
            'failed'
          ),
          allowNull: false,
          defaultValue: 'pending',
        },
        resolutionMode: {
          type: Sequelize.ENUM('local_rule', 'cache_hit', 'single_ai', 'dual_ai', 'dual_degraded'),
          allowNull: true,
        },
        originalFileName: { type: Sequelize.STRING(255), allowNull: true },
        storedFilePath: { type: Sequelize.STRING(500), allowNull: true },
        fileSha256: { type: Sequelize.STRING(64), allowNull: true },
        mimeType: { type: Sequelize.STRING(120), allowNull: true },
        inputTextPreview: { type: Sequelize.TEXT, allowNull: true },
        matchedOrderId: { type: Sequelize.INTEGER, allowNull: true },
        matchedCustomerId: { type: Sequelize.INTEGER, allowNull: true },
        primaryOutput: { type: Sequelize.JSONB, allowNull: true },
        secondaryOutput: { type: Sequelize.JSONB, allowNull: true },
        mergedDraft: { type: Sequelize.JSONB, allowNull: true },
        conflicts: { type: Sequelize.JSONB, allowNull: true },
        humanFinalOutput: { type: Sequelize.JSONB, allowNull: true },
        modifiedFields: { type: Sequelize.JSONB, allowNull: true },
        archivedDocumentId: { type: Sequelize.INTEGER, allowNull: true },
        errorMsg: { type: Sequelize.TEXT, allowNull: true },
        groupId: { type: Sequelize.INTEGER, allowNull: true },
        ownerId: { type: Sequelize.INTEGER, allowNull: true },
        confirmedBy: { type: Sequelize.INTEGER, allowNull: true },
        confirmedAt: { type: Sequelize.DATE, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AiTasks', ['status']);
      await queryInterface.addIndex('AiTasks', ['moduleCode']);
      await queryInterface.addIndex('AiTasks', ['ownerId']);
      await queryInterface.addIndex('AiTasks', ['groupId']);
      await queryInterface.addIndex('AiTasks', ['matchedOrderId']);
      await queryInterface.addIndex('AiTasks', ['fileSha256']);
    }

    if (!existingTables.has('AiAliasMappings')) {
      await queryInterface.createTable('AiAliasMappings', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        scope: {
          type: Sequelize.ENUM('customer', 'supplier', 'port', 'fee_category', 'excel_header'),
          allowNull: false,
        },
        aliasNormalized: { type: Sequelize.STRING(200), allowNull: false },
        aliasRaw: { type: Sequelize.STRING(255), allowNull: false },
        targetId: { type: Sequelize.INTEGER, allowNull: true },
        targetCode: { type: Sequelize.STRING(100), allowNull: true },
        targetLabel: { type: Sequelize.STRING(255), allowNull: true },
        hitCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 1 },
        createdBy: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AiAliasMappings', ['scope', 'aliasNormalized'], {
        unique: true,
      });
    }

    if (!existingTables.has('AiUsageLogs')) {
      await queryInterface.createTable('AiUsageLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        taskId: { type: Sequelize.INTEGER, allowNull: true },
        moduleCode: { type: Sequelize.STRING(64), allowNull: false },
        providerId: { type: Sequelize.INTEGER, allowNull: true },
        model: { type: Sequelize.STRING(120), allowNull: true },
        role: {
          type: Sequelize.ENUM('primary', 'secondary', 'header_sample', 'test'),
          allowNull: false,
          defaultValue: 'primary',
        },
        promptTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        completionTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        totalTokens: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        latencyMs: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        success: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        errorCode: { type: Sequelize.STRING(80), allowNull: true },
        userId: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AiUsageLogs', ['createdAt']);
      await queryInterface.addIndex('AiUsageLogs', ['moduleCode']);
    }

    if (!existingTables.has('AiResultCaches')) {
      await queryInterface.createTable('AiResultCaches', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        cacheKey: { type: Sequelize.STRING(160), allowNull: false, unique: true },
        moduleCode: { type: Sequelize.STRING(64), allowNull: false },
        resultJson: { type: Sequelize.JSONB, allowNull: false },
        hitCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        expiresAt: { type: Sequelize.DATE, allowNull: false },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await queryInterface.addIndex('AiResultCaches', ['expiresAt']);
    }
  },

  async down(queryInterface) {
    for (const table of [
      'AiResultCaches',
      'AiUsageLogs',
      'AiAliasMappings',
      'AiTasks',
      'AiModuleConfigs',
      'AiProviders',
    ]) {
      await queryInterface.dropTable(table);
    }
  },
};
