'use strict';

// 本地认证提供者（v1.0 收敛为本地账密 + 可选 2FA，移出 LDAP/OIDC）
const localProviderFactory = require('./providers/localProvider');
const { logger } = require('../utils/logger');

const PROVIDERS = {
  local: localProviderFactory,
};

const instances = new Map();

function resolveAuthProvider(config) {
  const providerName = (config.auth && config.auth.provider) || 'local';
  const factory = PROVIDERS[providerName];
  if (!factory) {
    throw new Error(`不支持的认证提供者: ${providerName}（v1.0 仅支持 local）`);
  }
  if (!instances.has(providerName)) {
    instances.set(providerName, factory(config));
    logger.info(`[AUTH] 认证提供者已初始化: ${providerName}`);
  }
  return instances.get(providerName);
}

function resetProviders() {
  instances.clear();
}

module.exports = { resolveAuthProvider, PROVIDERS, resetProviders };
