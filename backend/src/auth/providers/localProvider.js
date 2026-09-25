'use strict';

// 本机口令认证（默认 provider）：完全保持既有 S3 登录锁定 + 恒定时间防枚举行为。
// 账号锁定中 → 423；密码错误/用户不存在同一文案，且对不存在用户也执行一次 bcrypt 保持耗时一致。
const bcrypt = require('bcryptjs');
const { User } = require('../../services/dataAccess');
const config = require('../../config');

// 占位密码哈希：用户不存在时也执行一次 bcrypt 比较，保持耗时一致，防时序侧信道枚举用户名
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

function createLocalProvider() {
  return {
    name: 'local',
    isPasswordBased: true,

    async authenticate(username, password) {
      const user = await User.findOne({ where: { username } });
      const { maxFails, lockoutMinutes } = config.loginLock;
      const now = Date.now();

      // 账号锁定中直接拒绝并返回剩余分钟数（423，避免走前端 401 刷新流程）
      if (user && user.lockedUntil && new Date(user.lockedUntil).getTime() > now) {
        const remainMin = Math.ceil((new Date(user.lockedUntil).getTime() - now) / 60000);
        return {
          ok: false,
          reason: `登录失败次数过多，账号已锁定，请 ${remainMin} 分钟后再试`,
          statusCode: 423,
        };
      }

      const validUser = !!user && user.status === 'active';
      // 恒定时间比较：无论用户是否存在/禁用都执行 bcrypt
      const passwordValid = validUser
        ? await bcrypt.compare(password, user.password)
        : await bcrypt.compare(password, DUMMY_HASH);
      if (!validUser || !passwordValid) {
        // 仅对真实存在的活动账号累计失败（不存在的账号不产生可枚举副作用）
        if (validUser) {
          const fails = (user.loginFails || 0) + 1;
          if (fails >= maxFails) {
            await user.update({
              loginFails: 0,
              lockedUntil: new Date(now + lockoutMinutes * 60000),
            });
          } else {
            await user.update({ loginFails: fails });
          }
        }
        return { ok: false, reason: '用户名或密码错误' };
      }

      // 登录成功：清除失败计数与锁定
      await user.update({ lastLoginAt: new Date(), loginFails: 0, lockedUntil: null });
      return {
        ok: true,
        user,
        identity: { provider: 'local', externalId: null, attributes: { username } },
      };
    },
  };
}

module.exports = createLocalProvider;
