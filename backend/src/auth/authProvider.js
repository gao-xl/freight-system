'use strict';

// 可插拔认证框架（架构 A4）：统一各认证源为 AuthProvider 抽象，配置驱动、运行期选择。
//
// 一个 provider 实现统一接口：
//   name          string                               唯一标识（local/ldap/oidc）
//   authenticate(username, password)                   用户名+密码校验 → { ok, user, identity, reason, statusCode }
//   buildAuthorizeUrl?(req)                            （OIDC）构造授权跳转 URL；非交互 provider 可省略
//   handleCallback?(req, res)                          （OIDC）处理授权回调，签发会话
//   isInteractiveOidc? boolean                         是否走重定向授权码流程（区别于账号密码表单）
//
// 统一结果约定（authenticate / resolve 一律返回）：
//   { ok:true,  user, identity }
//     user      本系统 User 记录（local 直接返回；外部源经 accountLink 映射/自动建号后返回）
//     identity  { externalId, provider, attributes }  标准化外部身份，供审计与二次映射
//   { ok:false, reason, statusCode? }
//     reason     人类可读原因（复用现有登录文案保持前端一致）
//     statusCode 默认 401
//
// 选择逻辑：config.auth.provider 决定启用哪个源。默认 local，完全保持既有行为；
// 配置 ldap / oidc 时接管 username+password（ldap）或重定向（oidc）认证入口。

const localProviderFactory = require('./providers/localProvider');
const ldapProviderFactory = require('./providers/ldapProvider');
const oidcProviderFactory = require('./providers/oidcProvider');
const { logger } = require('../utils/logger');

const PROVIDERS = {
  local: localProviderFactory,
  ldap: ldapProviderFactory,
  oidc: oidcProviderFactory,
};

// 懒实例化缓存：同一进程内每个名字只建一次（client 连接复用）
const instances = new Map();

function resolveAuthProvider(config) {
  const providerName = (config.auth && config.auth.provider) || 'local';
  const factory = PROVIDERS[providerName];
  if (!factory) {
    throw new Error(`不支持的认证提供者: ${providerName}（可选 local/ldap/oidc）`);
  }
  if (!instances.has(providerName)) {
    try {
      instances.set(providerName, factory(config));
      logger.info(`[AUTH] 认证提供者已初始化: ${providerName}`);
    } catch (e) {
      // 配置缺失时不阻断启动：调用侧（登录端点）再报明确错误，避免一配置错整个服务起不来
      const marker = { error: e.message, name: providerName };
      instances.set(providerName, marker);
      logger.warn(`[AUTH] 认证提供者 ${providerName} 初始化失败（未启用将忽略）: ${e.message}`);
    }
  }
  const got = instances.get(providerName);
  if (got && got.error) {
    throw new Error(`认证提供者 ${providerName} 未就绪: ${got.error}`);
  }
  return got;
}

// 供测试/热重载清空实例缓存
function resetProviders() {
  for (const inst of instances.values()) {
    if (inst && typeof inst.close === 'function') inst.close();
  }
  instances.clear();
}

module.exports = { resolveAuthProvider, PROVIDERS, resetProviders };
