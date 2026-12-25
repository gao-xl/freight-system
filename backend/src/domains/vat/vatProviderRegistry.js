'use strict';

const { VatProviderConfig } = require('../../models');
const { decryptSecret } = require('../../utils/crypto');
const MockVatProvider = require('./providers/mockProvider');
const NuonuoVatProvider = require('./providers/nuonuoProvider');
const BaiwangVatProvider = require('./providers/baiwangProvider');

function hydrateConfig(row) {
  if (!row) {
    return {
      providerCode: 'mock',
      displayName: '沙箱模拟通道（内置）',
      isActive: true,
      environment: 'sandbox',
      singleInvoiceLimit: 99999.99,
      autoIssueMaxAmount: 50000,
      autoSendEmail: false,
      allowPrivateWebhook: true,
      drawer: '系统开票员',
      checker: '系统复核员',
      payee: '系统收款员',
    };
  }
  const plain = typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
  return {
    ...plain,
    appSecret: plain.appSecretEnc ? decryptSecret(plain.appSecretEnc) : '',
    authToken: plain.authTokenEnc ? decryptSecret(plain.authTokenEnc) : '',
  };
}

function isProdEnv() {
  return process.env.NODE_ENV === 'production';
}

function mockBlockedError(message) {
  const err = new Error(
    message ||
      '生产环境未配置真实数电票通道（诺诺/百望），且已禁用仿真模拟通道；请前往【开票设置】配置通道密钥，或使用【电子税务局标准 Excel 导出/回填】完成开票'
  );
  err.status = 400;
  err.code = 'VAT_MOCK_DISABLED_IN_PROD';
  return err;
}

function instantiateProvider(hydrated) {
  switch (hydrated.providerCode) {
    case 'nuonuo':
      return new NuonuoVatProvider(hydrated);
    case 'baiwang':
      return new BaiwangVatProvider(hydrated);
    case 'mock':
    default:
      if (isProdEnv()) {
        throw mockBlockedError();
      }
      return new MockVatProvider(hydrated);
  }
}

async function getActiveProvider() {
  let row = await VatProviderConfig.findOne({ where: { isActive: true } });
  if (isProdEnv()) {
    if (!row || row.providerCode === 'mock') {
      throw mockBlockedError();
    }
    const config = hydrateConfig(row);
    return { provider: instantiateProvider(config), config };
  }
  row = row || (await VatProviderConfig.findOne({ where: { providerCode: 'mock' } }));
  const config = hydrateConfig(row);
  return { provider: instantiateProvider(config), config };
}

async function getProviderByCode(providerCode) {
  if (isProdEnv() && (!providerCode || providerCode === 'mock')) {
    throw mockBlockedError('生产环境已禁用数电票仿真模拟通道（mock），请使用诺诺或百望真实通道');
  }
  const row = await VatProviderConfig.findOne({ where: { providerCode } });
  const config = hydrateConfig(row || { providerCode });
  return { provider: instantiateProvider(config), config };
}

function sanitizeProviderConfig(row) {
  const obj = typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
  const hasAppSecret = Boolean(obj.appSecretEnc);
  const hasAuthToken = Boolean(obj.authTokenEnc);
  delete obj.appSecretEnc;
  delete obj.authTokenEnc;
  return { ...obj, hasAppSecret, hasAuthToken };
}

module.exports = {
  getActiveProvider,
  getProviderByCode,
  instantiateProvider,
  sanitizeProviderConfig,
};
