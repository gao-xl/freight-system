'use strict';

// LDAP 认证 provider（架构 A4）：用 ldapjs 直接绑定验证口令，
// 认证成功后把外部身份交由 accountLink 映射/自动建号，不依赖任何网关。
//
// 流程：
//   1. 连接 LDAP，用 bindDn/bindPassword 作搜索绑定（可留空走匿名/直绑）
//   2. 按 searchFilter + searchBase 定位用户条目
//   3. 用用户条目 DN + 提交的口令重新绑定 → 验证密码
//   4. 由条目字段构造 identity → resolveAccount 映射本系统账号
//
// 安全：# ldapbind 全程用用户自提交口令，绝不自持密码；searchFilter 中的用户名做 LDAP 过滤字面量转义，防注入。
const ldap = require('ldapjs');
const { resolveAccount } = require('../accountLink');

// LDAP 过滤字面量转义（RFC 4515）：防 filter 注入——用户名被塞进搜索模板时不得携带语法字符
// 须转义：\ ( ) * 与 NUL 字符（反斜杠自身先转义，避免其改变后续字符的转义语义）
function escFilter(input) {
  return String(input || '').replace(/[\\*()\u0000]/g, (c) => '\\' + c.charCodeAt(0).toString(16));
}

function createLdapProvider(config) {
  const cfg = (config && config.auth && config.auth.ldap) || {};
  if (!cfg.url) throw new Error('LDAP 认证未配置 url（环境变量 LDAP_URL）');

  const searchBase = cfg.searchBase || 'ou=users,dc=example,dc=com';
  const usernameField = cfg.usernameField || 'uid';
  const emailField = cfg.emailField || 'mail';
  const displayNameField = cfg.displayNameField || 'cn';
  const autoProvision = !!cfg.autoProvision;
  const defaultRole = cfg.defaultRole || 'operator';

  function buildFilter(username) {
    const tmpl = cfg.searchFilter || `(${usernameField}={{username}})`;
    return tmpl.split('{{username}}').join(escFilter(username));
  }

  function createClient() {
    return ldap.createClient({ url: cfg.url });
  }

  // 定位用户条目：优先用管理员绑定搜索；无可绑定账号时尝试直接以搜索模板匹配（依赖目录允许匿名）
  function findUserEntry(client, username) {
    return new Promise((resolve, reject) => {
      const opts = {
        filter: buildFilter(username),
        scope: 'sub',
        attributes: [usernameField, emailField, displayNameField, 'dn'],
      };
      let found = null;
      client.search(searchBase, opts, (err, res) => {
        if (err) return reject(err);
        res.on('searchEntry', (entry) => {
          if (!found) found = entry;
        });
        res.on('error', reject);
        res.on('end', () => resolve(found));
      });
    });
  }

  function bind(client, dn, password) {
    return new Promise((resolve, reject) => {
      client.bind(dn, password, (err) => (err ? reject(err) : resolve()));
    });
  }

  function close(client) {
    return new Promise((r) => {
      try {
        client.unbind(() => r());
      } catch {
        r();
      }
    });
  }

  function attributeValue(entry, name) {
    if (entry && entry.attributes) {
      const attr = entry.attributes.find((a) => a.type === name);
      if (attr && Array.isArray(attr.values) && attr.values.length) return String(attr.values[0]);
    }
    return entry && entry.object && entry.object[name] ? String(entry.object[name]) : '';
  }

  return {
    name: 'ldap',
    isPasswordBased: true,

    async authenticate(username, password) {
      if (!username) return { ok: false, reason: '用户名和密码不能为空' };
      let client = null;
      try {
        client = createClient();
        // 1) 管理员搜索绑定（可选）
        if (cfg.bindDn) {
          await bind(client, cfg.bindDn, cfg.bindPassword || '');
        }
        // 2) 定位用户条目
        const entry = await findUserEntry(client, username);
        if (!entry) {
          await close(client);
          return { ok: false, reason: '用户名或密码错误' };
        }
        const entryDn = entry.objectName || entry.dn;
        // 3) 用用户 DN + 提交口令验证密码
        await bind(client, entryDn, password);
        await close(client);

        const identity = {
          provider: 'ldap',
          username: attributeValue(entry, usernameField) || username,
          email: attributeValue(entry, emailField),
          displayName: attributeValue(entry, displayNameField),
          externalId: String(entryDn),
          attributes: { dn: entryDn },
        };

        const resolved = await resolveAccount(identity, {
          autoProvision,
          defaultRole,
          syncProfile: true,
        });
        if (!resolved.ok) return { ok: false, reason: resolved.reason };
        return { ok: true, user: resolved.user, identity };
      } catch (err) {
        if (client) await close(client);
        // 绑定失败（口令错误 / 目录不可达）统一按凭证错误处理，不向调用方暴露目录细节
        return { ok: false, reason: '用户名或密码错误' };
      }
    },
  };
}

module.exports = createLdapProvider;
module.exports.escFilter = escFilter;
