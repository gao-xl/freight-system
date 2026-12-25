'use strict';

/**
 * 场站动态直连引入体系增量迁移（0011，幂等可重入）
 *
 * 包含：
 *  1. 新建 DepotConnectors 表并预置 4 条默认连接器（mock 演示启用，云港通/陆海通/Webhook 默认停用待配置）
 *  2. 新建 DepotSyncLogs 表与索引
 *  3. 扩展 OrderContainers 表（新增 depotName, gateInAt, customsStatus, lastDepotSyncAt）
 */

const DEFAULT_DEPOT_CONNECTORS = [
  {
    code: 'qingdao_mock',
    name: '青岛港场站仿真演示连接器',
    providerType: 'mock',
    facilityCode: 'QQCT',
    baseUrl: null,
    endpointTemplate: null,
    httpMethod: 'GET',
    authType: 'none',
    authHeaderName: null,
    apiKeyEnc: null,
    cookieEnc: null,
    webhookSecretEnc: null,
    fieldMapping: '{}',
    parserPreset: 'yungangtong',
    allowPrivateNetwork: false,
    autoApplyWebhook: false,
    autoAdvanceNodes: false,
    enabled: true,
    remark:
      '内置演示连接器：按提单号/订舱号/箱号生成合法 ISO 6346 校验位的青岛港仿真箱货与场站动态',
  },
  {
    code: 'yungangtong',
    name: '云港通场站与通关会话连接器',
    providerType: 'yungangtong_session',
    facilityCode: 'QQCT',
    baseUrl: 'https://www.qingdao-port.net',
    endpointTemplate: null,
    httpMethod: 'GET',
    authType: 'cookie_session',
    authHeaderName: null,
    apiKeyEnc: null,
    cookieEnc: null,
    webhookSecretEnc: null,
    fieldMapping: '{}',
    parserPreset: 'yungangtong',
    allowPrivateNetwork: false,
    autoApplyWebhook: false,
    autoAdvanceNodes: false,
    enabled: false,
    remark:
      '需管理员在本地可见浏览器人工登录云港通后填入自身会话 Cookie；遇到登录失效或验证码立即停止并提示重登',
  },
  {
    code: 'luhaitong',
    name: '陆海通集装箱动态会话连接器',
    providerType: 'luhaitong_session',
    facilityCode: 'QD-GANGLIANJIE',
    baseUrl: 'https://www.sdland-sea.com',
    endpointTemplate: null,
    httpMethod: 'GET',
    authType: 'cookie_session',
    authHeaderName: null,
    apiKeyEnc: null,
    cookieEnc: null,
    webhookSecretEnc: null,
    fieldMapping: '{}',
    parserPreset: 'luhaitong',
    allowPrivateNetwork: false,
    autoApplyWebhook: false,
    autoAdvanceNodes: false,
    enabled: false,
    remark:
      '需管理员在本地可见浏览器人工登录陆海通后填入自身会话 Cookie；遇到登录失效或验证码立即停止并提示重登',
  },
  {
    code: 'depot_webhook',
    name: '场站 / 第三方平台 Webhook 推送入口',
    providerType: 'webhook_push',
    facilityCode: null,
    baseUrl: null,
    endpointTemplate: null,
    httpMethod: 'POST',
    authType: 'hmac_webhook',
    authHeaderName: 'X-Depot-Signature',
    apiKeyEnc: null,
    cookieEnc: null,
    webhookSecretEnc: null,
    fieldMapping: '{}',
    parserPreset: 'auto',
    allowPrivateNetwork: false,
    autoApplyWebhook: false,
    autoAdvanceNodes: false,
    enabled: false,
    remark:
      '配置 Webhook 密钥并启用后，外部系统可向 POST /api/depot-sync/webhook/depot_webhook 推送场站动态',
  },
];

async function tableExists(qi, tableName) {
  const tables = await qi.showAllTables();
  const names = tables.map((t) => (typeof t === 'string' ? t : t.tableName));
  return names.includes(tableName);
}

async function ensureColumn(qi, tableName, columnName, spec) {
  const desc = await qi.describeTable(tableName);
  if (!desc[columnName]) {
    await qi.addColumn(tableName, columnName, spec);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    const qi = queryInterface;
    const { QueryTypes } = Sequelize;
    const now = new Date();

    if (!(await tableExists(qi, 'DepotConnectors'))) {
      await qi.createTable('DepotConnectors', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        code: { type: Sequelize.STRING(50), allowNull: false, unique: true },
        name: { type: Sequelize.STRING(100), allowNull: false },
        providerType: {
          type: Sequelize.ENUM(
            'mock',
            'http_api',
            'webhook_push',
            'yungangtong_session',
            'luhaitong_session'
          ),
          allowNull: false,
          defaultValue: 'http_api',
        },
        facilityCode: { type: Sequelize.STRING(40), allowNull: true },
        baseUrl: { type: Sequelize.STRING(255), allowNull: true },
        endpointTemplate: { type: Sequelize.STRING(255), allowNull: true },
        httpMethod: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'GET' },
        authType: {
          type: Sequelize.ENUM(
            'none',
            'bearer',
            'api_key_header',
            'cookie_session',
            'hmac_webhook'
          ),
          allowNull: false,
          defaultValue: 'none',
        },
        authHeaderName: { type: Sequelize.STRING(60), allowNull: true },
        apiKeyEnc: { type: Sequelize.TEXT, allowNull: true },
        cookieEnc: { type: Sequelize.TEXT, allowNull: true },
        webhookSecretEnc: { type: Sequelize.TEXT, allowNull: true },
        fieldMapping: { type: Sequelize.JSONB, allowNull: false, defaultValue: {} },
        parserPreset: { type: Sequelize.STRING(40), allowNull: false, defaultValue: 'auto' },
        allowPrivateNetwork: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        autoApplyWebhook: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        autoAdvanceNodes: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: true },
        lastTestAt: { type: Sequelize.DATE, allowNull: true },
        lastTestStatus: { type: Sequelize.STRING(30), allowNull: true },
        lastTestMessage: { type: Sequelize.STRING(255), allowNull: true },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await qi.addIndex('DepotConnectors', ['enabled', 'providerType']);
    }

    // 幂等预置 4 条默认连接器
    const existing = await qi.sequelize.query('SELECT code FROM "DepotConnectors"', {
      type: QueryTypes.SELECT,
    });
    const codeSet = new Set(existing.map((r) => r.code));
    const missing = DEFAULT_DEPOT_CONNECTORS.filter((c) => !codeSet.has(c.code)).map((c) => ({
      ...c,
      createdAt: now,
      updatedAt: now,
    }));
    if (missing.length) await qi.bulkInsert('DepotConnectors', missing);

    if (!(await tableExists(qi, 'DepotSyncLogs'))) {
      await qi.createTable('DepotSyncLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true, allowNull: false },
        connectorCode: { type: Sequelize.STRING(50), allowNull: true },
        sourceType: {
          type: Sequelize.ENUM('paste', 'excel', 'csv', 'connector_pull', 'webhook'),
          allowNull: false,
        },
        parserPreset: { type: Sequelize.STRING(40), allowNull: true },
        orderId: { type: Sequelize.INTEGER, allowNull: true },
        queryRef: { type: Sequelize.STRING(120), allowNull: true },
        status: {
          type: Sequelize.ENUM('preview', 'pending', 'applied', 'partial', 'failed'),
          allowNull: false,
          defaultValue: 'applied',
        },
        matchedOrders: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        appliedContainers: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        advancedNodes: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        summary: { type: Sequelize.STRING(255), allowNull: true },
        normalizedItems: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
        errors: { type: Sequelize.JSONB, allowNull: false, defaultValue: [] },
        operatorId: { type: Sequelize.INTEGER, allowNull: true },
        operatorName: { type: Sequelize.STRING(60), allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
      await qi.addIndex('DepotSyncLogs', ['createdAt']);
      await qi.addIndex('DepotSyncLogs', ['status']);
      await qi.addIndex('DepotSyncLogs', ['orderId']);
    }

    if (await tableExists(qi, 'OrderContainers')) {
      await ensureColumn(qi, 'OrderContainers', 'depotName', {
        type: Sequelize.STRING(80),
        allowNull: true,
      });
      await ensureColumn(qi, 'OrderContainers', 'gateInAt', {
        type: Sequelize.DATE,
        allowNull: true,
      });
      await ensureColumn(qi, 'OrderContainers', 'customsStatus', {
        type: Sequelize.STRING(40),
        allowNull: true,
      });
      await ensureColumn(qi, 'OrderContainers', 'lastDepotSyncAt', {
        type: Sequelize.DATE,
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const qi = queryInterface;
    if (await tableExists(qi, 'OrderContainers')) {
      const desc = await qi.describeTable('OrderContainers');
      for (const col of ['lastDepotSyncAt', 'customsStatus', 'gateInAt', 'depotName']) {
        if (desc[col]) await qi.removeColumn('OrderContainers', col);
      }
    }
    if (await tableExists(qi, 'DepotSyncLogs')) {
      await qi.dropTable('DepotSyncLogs');
    }
    if (await tableExists(qi, 'DepotConnectors')) {
      await qi.dropTable('DepotConnectors');
    }
  },
};
