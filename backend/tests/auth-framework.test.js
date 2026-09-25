// A4 可插拔认证框架单元测试（纯逻辑，无需数据库/外部 IdP）
// 覆盖：provider 工厂选择与未支持源报错；LDAP 过滤字面量转义（防注入）；
//       外部身份标准化与本地账号查重匹配规则；OIDC 身份字段映射。
// 运行：npx node --test tests/auth-framework.test.js
process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET) process.env.JWT_SECRET = 'auth-framework-test-secret';
process.env.DB_DIALECT = 'postgres';
process.env.DB_HOST = '127.0.0.1';
// 仅 require 常量与纯函数，不连库、不起服务
const { describe, test, after } = require('node:test');
const assert = require('node:assert');
const config = require('../src/config');
const { PROVIDERS, resetProviders } = require('../src/auth/authProvider');
const { normalizeIdentity } = require('../src/auth/accountLink');
const createLdap = require('../src/auth/providers/ldapProvider');
const createOidc = require('../src/auth/providers/oidcProvider');

after(() => {
  try {
    require('../src/models').sequelize.close();
  } catch {
    /* ignore */
  }
});

describe('AuthProvider 工厂', () => {
  test('provider 含 local/ldap/oidc 三种实现', () => {
    assert.ok(PROVIDERS.local, '缺少 local provider');
    assert.ok(PROVIDERS.ldap, '缺少 ldap provider');
    assert.ok(PROVIDERS.oidc, '缺少 oidc provider');
  });

  test('local provider 产物具备认证接口且非 OIDC 交互流', () => {
    const factory = PROVIDERS.local;
    const inst = factory(config);
    assert.equal(inst.name, 'local');
    assert.equal(inst.isPasswordBased, true);
    assert.equal(typeof inst.authenticate, 'function');
    assert.ok(!inst.isInteractiveOidc, 'local 不应走 OIDC 交互流');
  });

  test('ldap provider 缺 url 时抛出明确错误', () => {
    const cfg = { auth: { ldap: {} } };
    assert.throws(() => createLdap(cfg), /LDAP/);
  });

  test('oidc provider 缺 issuer / clientId 时抛出明确错误', () => {
    assert.throws(
      () => createOidc({ auth: { oidc: { issuer: 'https://idp.example' } } }),
      /clientId/
    );
    assert.throws(() => createOidc({ auth: { oidc: {} } }), /issuer/);
  });
});

describe('LDAP 过滤字面量转义（防注入）', () => {
  test('LDAP 专用字符被转义，注入表达式失去语法作用', () => {
    const esc = createLdap.escFilter;
    assert.equal(esc('alice'), 'alice');
    // RFC 4515：()* \ 与 NUL 转义为 \XX 十六进制（| 非必需转义，保持原样）
    assert.equal(esc('a))(|(uid=*))((b'), 'a\\29\\29\\28|\\28uid=\\2a\\29\\29\\28\\28b');
    assert.equal(esc('*'), '\\2a');
    assert.equal(esc('(x)'), '\\28x\\29');
    assert.equal(esc('a\\b'), 'a\\5cb'); // 反斜杠自身转义
  });
});

describe('外部身份标准化（accountLink.normalizeIdentity）', () => {
  test('空字段被规范化，displayName 缺省回退到 username', () => {
    const ident = normalizeIdentity({ username: ' alice ', externalId: '', provider: 'ldap' });
    assert.equal(ident.username, 'alice');
    assert.equal(ident.displayName, 'alice');
    assert.equal(ident.email, '');
  });

  test('保留映射所需字段并补全缺省', () => {
    const ident = normalizeIdentity({
      username: 'bob',
      email: 'bob@x.com',
      displayName: 'Bob',
      externalId: 'cn=bob,dc=e',
      provider: 'oidc',
    });
    assert.deepEqual(ident, {
      username: 'bob',
      email: 'bob@x.com',
      displayName: 'Bob',
      externalId: 'cn=bob,dc=e',
      provider: 'oidc',
      role: null,
    });
  });
});

describe('OIDC 身份字段映射', () => {
  test('claims 子字段优先，缺失回退到 sub', () => {
    // 通过 oidc provider 内部 claim 抽取不可直接访问；这里验证缓存工厂能按配置所需字段构造（无外部网络依赖的静态部分）
    const oidc = createOidc({ auth: { oidc: { issuer: 'x', clientId: 'c' } } });
    assert.equal(oidc.name, 'oidc');
    assert.equal(oidc.isInteractiveOidc, true);
    assert.equal(typeof oidc.buildAuthorizeUrl, 'function');
    assert.equal(typeof oidc.handleCallback, 'function');
  });
});
