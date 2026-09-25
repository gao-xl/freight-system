'use strict';

// OIDC 认证 provider（架构 A4）：基于 openid-client 实现授权码 + PKCE + nonce 流程。
//
// 接口：
//   buildAuthorizeUrl(req)               生成授权跳转 URL（携带自签 state）
//   handleCallback(req, res)             处理授权回调，签发本地会话并 302 回前端
//   isInteractiveOidc                    声明走重定向流程（区别于账号密码表单）
//
// state 自签方案：本服务无 session 存储，state 内嵌 nonce + PKCE verifier，
// 用本地 JWT 私钥签名并限时（10 分钟），回调时验签还原，杜绝 CSRF 与明文 verifier 泄露。
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { Issuer } = require('openid-client');
const config = require('../../config');
const { resolveAccount } = require('../accountLink');
const { issueSession } = require('../sessionIssuer');

const STATE_TTL = '10m';

function createOidcProvider(authConfig) {
  const cfg = (authConfig && authConfig.auth && authConfig.auth.oidc) || {};
  if (!cfg.issuer) throw new Error('OIDC 认证未配置 issuer（环境变量 OIDC_ISSUER）');
  if (!cfg.clientId) throw new Error('OIDC 认证未配置 clientId（环境变量 OIDC_CLIENT_ID）');

  const scope = cfg.scope || 'openid email profile';
  const redirectUri = cfg.redirectUri || 'http://localhost:3001/api/auth/oidc/callback';
  const frontendRedirect = cfg.frontendRedirect || '/';
  const autoProvision = !!cfg.autoProvision;
  const defaultRole = cfg.defaultRole || 'operator';

  // 懒初始化：discover + client 都是异步，缓存同一 Promise，进程内只建一次
  let readyPromise = null;
  function getClient() {
    if (!readyPromise) {
      readyPromise = Issuer.discover(cfg.issuer).then(
        (iss) =>
          new iss.Client({
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret || undefined,
            redirect_uris: [redirectUri],
            response_types: ['code'],
          })
      );
    }
    return readyPromise;
  }

  function signState(payload) {
    return jwt.sign(payload, config.jwtSecret, { expiresIn: STATE_TTL, algorithm: 'HS256' });
  }
  function verifyState(token) {
    try {
      return jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    } catch {
      return null;
    }
  }

  function claim(decoded, names) {
    for (const n of names) {
      if (decoded && decoded[n]) return String(decoded[n]);
    }
    return '';
  }

  return {
    name: 'oidc',
    isInteractiveOidc: true,

    async buildAuthorizeUrl() {
      const client = await getClient();
      const nonce = crypto.randomBytes(16).toString('hex');
      const verifier = crypto.randomBytes(32).toString('hex');
      const state = signState({ nonce, verifier });
      const url = client.authorizationUrl({
        scope,
        state,
        nonce,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      });
      return url;
    },

    async handleCallback(req, res) {
      try {
        const params = client_params(req);
        const state = verifyState(params.state);
        if (!state) throw err('无效的授权回调状态（state 校验失败）');
        const client = await getClient();
        const tokenSet = await client.callback(redirectUri, params, {
          state: params.state,
          nonce: state.nonce,
          code_verifier: state.verifier,
        });
        // 优先从 ID Token 取身份声明；未返回 ID Token 时回退到 userinfo 端点
        let claims = tokenSet.claims && tokenSet.claims();
        if (!claims || !claims.sub) {
          claims = await client.userinfo(tokenSet.access_token);
        }

        const identity = {
          provider: 'oidc',
          username: claim(claims, [cfg.usernameField || 'preferred_username', 'sub']),
          email: claim(claims, [cfg.emailField || 'email']),
          displayName: claim(claims, [cfg.displayNameField || 'name']),
          externalId: claim(claims, ['sub']),
          attributes: claims,
        };
        if (!identity.username) identity.username = identity.externalId;

        const resolved = await resolveAccount(identity, {
          autoProvision,
          defaultRole,
          syncProfile: true,
        });
        if (!resolved.ok) {
          if (res.json) return res.status(401).json({ code: 401, message: resolved.reason });
          throw err(resolved.reason);
        }

        const data = await issueSession(resolved.user, req, res);
        const frag = `token=${encodeURIComponent(data.token)}&expires_in=${data.expiresIn}&name=${encodeURIComponent(data.user.name)}`;
        const sep = frontendRedirect.includes('?') ? '&' : '?';
        return res.redirect(`${frontendRedirect}${sep}${frag}`);
      } catch (e) {
        // 回调失败回前端登录页并携带错误，不暴露内部细节
        const sep = frontendRedirect.includes('?') ? '&' : '?';
        return res.redirect(
          `${frontendRedirect}${sep}error=${encodeURIComponent('登录失败，请重试')}`
        );
      }
    },
  };

  // 取回调参数：兼容 express query 对象与字符串化 authCode 场景
  function client_params(req) {
    const q = req.query || {};
    return {
      code: q.code || null,
      state: q.state || null,
      session_state: q.session_state || null,
      iss: q.iss || null,
    };
  }
  function err(msg) {
    const e = new Error(msg);
    e.status = 400;
    return e;
  }
}

module.exports = createOidcProvider;
