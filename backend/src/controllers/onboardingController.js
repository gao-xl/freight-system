'use strict';

// Onboarding 开箱引导控制器
// 职责：
//   - GET    /api/system/init-status       初始化状态（公开，无需登录）
//   - POST   /api/system/setup-admin       创建首个管理员（公开，仅 Users 表为空时可调）
//   - GET    /api/onboarding/status        空态判定 + 开箱态 + 示例数据摘要（需登录）
//   - GET    /api/onboarding/config        向导回显聚合快照（需 admin）
//   - PUT    /api/onboarding/company       保存公司主体与可选默认收款银行账号（需 admin）
//   - PUT    /api/onboarding/finance-presets 保存默认币种、当月常用汇率与 FCL 预设字典（需 admin）
//   - POST   /api/onboarding/complete      标记开箱完成/跳过与协作模式（需 admin）
//   - POST   /api/onboarding/wizard/done   兼容别名（同 complete，需 admin）
//   - POST   /api/onboarding/demo-data     一键生成 FCL 示例数据（需 admin）
//   - DELETE /api/onboarding/demo-data     级联清空示例数据（需 admin）

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { Transaction, Op } = require('sequelize');
const {
  sequelize,
  User,
  Role,
  UserRole,
  CompanyProfile,
  CompanyAccount,
  ExchangeRate,
  PortMaster,
  FeeTemplate,
} = require('../services/dataAccess');
const config = require('../config');
const { ok, fail, asyncHandler } = require('../utils/response');
const { validatePassword } = require('../utils/passwordPolicy');
const {
  getInitStatus,
  seedDefaultPorts,
  seedDefaultFeeTemplates,
} = require('../services/bootstrapService');
const {
  generateDemoData,
  clearDemoData,
  getOnboardingStatus,
  getDemoDataSummary,
} = require('../services/demoDataService');
const { getPermissions, invalidate } = require('../services/permissionService');
const sessionService = require('../services/sessionService');
const { periodOf, monthRange } = require('../services/rateLookupService');
const {
  DEFAULT_PORTS,
  BASE_EXCHANGE_RATES,
  DEFAULT_FCL_FEE_TEMPLATES,
} = require('../seedData/referenceData');

const JWT_ISSUER = 'freight-system';
const JWT_AUDIENCE = 'freight-web';
const REFRESH_COOKIE = 'ft_refresh';
const ALLOWED_ONBOARDING_STATUS = new Set(['completed', 'skipped']);
const ALLOWED_USAGE_MODE = new Set(['personal', 'team']);
const ALLOWED_CURRENCIES = new Set(['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP']);

function setRefreshCookie(res, refreshToken) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProd,
    path: '/',
    maxAge: sessionService.exprToMs(config.jwtRefreshExpiresIn),
  });
}

async function getOrCreateProfile(transaction) {
  let profile = await CompanyProfile.findByPk(1, transaction ? { transaction } : undefined);
  if (!profile) {
    profile = await CompanyProfile.create(
      { id: 1, companyName: '', defaultCurrency: 'CNY', onboardingStatus: 'pending' },
      transaction ? { transaction } : undefined
    );
  }
  return profile;
}

// 初始化状态（公开）：前端据此决定进入 /onboarding Step 1（无管理员）或正常登录
const initStatus = asyncHandler(async (req, res) => {
  const s = await getInitStatus();
  ok(res, s);
});

// 创建首个管理员（公开，仅空库可调；成功后该端点立即失效）
const setupAdmin = asyncHandler(async (req, res) => {
  const { username, password, name } = req.body || {};
  if (!username || !password) return fail(res, '用户名和密码不能为空');
  if (String(username).trim().length < 2 || String(username).trim().length > 50) {
    return fail(res, '用户名长度需为 2-50 位');
  }
  const pw = validatePassword(password);
  if (!pw.ok) return fail(res, pw.message);
  if (!name || !String(name).trim()) return fail(res, '请填写管理员姓名');

  const s = await getInitStatus();
  if (!s.needsSetup) return fail(res, '系统已完成初始化，请直接登录', 1, 409);

  const user = await User.sequelize.transaction(
    { isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE },
    async (t) => {
      if (User.sequelize.getDialect() === 'postgres') {
        await User.sequelize.query('SELECT pg_advisory_xact_lock(:lockKey)', {
          replacements: { lockKey: 18741001 },
          transaction: t,
        });
      }
      const count = await User.count({ transaction: t });
      if (count > 0) throw Object.assign(new Error('系统已完成初始化'), { status: 409 });
      const adminRole = await Role.findOne({ where: { code: 'admin' }, transaction: t });
      const created = await User.create(
        {
          username: String(username).trim(),
          name: String(name).trim() || '管理员',
          role: 'admin',
          password: bcrypt.hashSync(String(password), 10),
          status: 'active',
          mustChangePassword: false,
        },
        { transaction: t }
      );
      if (adminRole) {
        await UserRole.create({ userId: created.id, roleId: adminRole.id }, { transaction: t });
      }
      return created;
    }
  );

  invalidate(user.id);
  const ua = req.headers['user-agent'] || '';
  const session = await sessionService.createSession(user, {
    deviceLabel: ua ? ua.slice(0, 60) : '未知设备',
    ip: req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '',
    userAgent: ua,
  });
  const token = jwt.sign(
    {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      ver: user.tokenVersion || 0,
      sid: session.sessionId,
      jti: crypto.randomUUID(),
    },
    config.jwtSecret,
    {
      expiresIn: config.jwtExpiresIn,
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    }
  );
  const permissions = await getPermissions(user.id);
  setRefreshCookie(res, session.refreshToken);
  ok(
    res,
    {
      token,
      expiresIn: Math.floor(sessionService.exprToMs(config.jwtExpiresIn) / 1000),
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
        email: user.email,
        permissions,
        mustChangePassword: false,
      },
    },
    '管理员创建成功，请继续完成系统初始化配置'
  );
});

// 空态判定 + 开箱初始化权威源
const status = asyncHandler(async (req, res) => {
  const s = await getOnboardingStatus();
  ok(res, s);
});

// 向导回显聚合快照（需 admin）
const getConfig = asyncHandler(async (req, res) => {
  const period = periodOf();
  const { start, next } = monthRange(period);
  const [profile, defaultAccount, allRates, portsCount, feeTemplatesCount, demoData] =
    await Promise.all([
      getOrCreateProfile(),
      CompanyAccount.findOne({
        where: { status: 'active', accountType: { [Op.in]: ['receive', 'both'] } },
        order: [
          ['isDefault', 'DESC'],
          ['id', 'ASC'],
        ],
      }),
      ExchangeRate.findAll({
        where: { targetCurrency: 'CNY' },
        order: [['rateDate', 'DESC']],
      }),
      PortMaster.count(),
      FeeTemplate.count(),
      getDemoDataSummary(),
    ]);

  const rates = BASE_EXCHANGE_RATES.map((ref) => {
    const forPair = allRates.filter(
      (r) => r.baseCurrency === ref.baseCurrency && r.targetCurrency === ref.targetCurrency
    );
    const inMonth = forPair.find((r) => r.rateDate >= start && r.rateDate < next);
    const latest = forPair[0];
    const picked = inMonth || latest;
    return {
      baseCurrency: ref.baseCurrency,
      targetCurrency: ref.targetCurrency,
      rate: picked ? Number(picked.rate) : ref.rate,
      rateDate: picked ? picked.rateDate : null,
      isCurrent: !!inMonth,
    };
  });

  ok(res, {
    profile: {
      companyName: profile.companyName || '',
      shortName: profile.shortName || '',
      enName: profile.enName || '',
      taxNo: profile.taxNo || '',
      phone: profile.phone || '',
      address: profile.address || '',
      email: profile.email || '',
      defaultCurrency: profile.defaultCurrency || 'CNY',
      onboardingStatus: profile.onboardingStatus || 'pending',
      onboardingCompletedAt: profile.onboardingCompletedAt || null,
      usageMode: profile.usageMode || 'personal',
    },
    defaultAccount: defaultAccount
      ? {
          id: defaultAccount.id,
          accountName: defaultAccount.accountName || '',
          accountNo: defaultAccount.accountNo || '',
          bankName: defaultAccount.bankName || '',
          bankBranch: defaultAccount.bankBranch || '',
          currency: defaultAccount.currency || 'CNY',
        }
      : null,
    period,
    rates,
    presets: {
      portsCount,
      feeTemplatesCount,
      defaultPortsTotal: DEFAULT_PORTS.length,
      defaultFeeTemplatesTotal: DEFAULT_FCL_FEE_TEMPLATES.length,
    },
    demoData,
  });
});

// Step 2：保存公司主体与可选默认收款银行账号（需 admin）
const saveCompany = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const companyName = String(body.companyName || '').trim();
  if (!companyName) return fail(res, '请填写公司全称', 1, 400);

  const account = body.account && typeof body.account === 'object' ? body.account : null;
  const acctName = account ? String(account.accountName || '').trim() : '';
  const acctNo = account ? String(account.accountNo || '').trim() : '';
  if (account && ((acctName && !acctNo) || (!acctName && acctNo))) {
    return fail(res, '填写默认收款账号时，户名和账号需同时提供', 1, 400);
  }

  const result = await sequelize.transaction(async (t) => {
    const profile = await getOrCreateProfile(t);
    await profile.update(
      {
        companyName: companyName.slice(0, 120),
        shortName: String(body.shortName || '')
          .trim()
          .slice(0, 60),
        enName: String(body.enName || '')
          .trim()
          .slice(0, 200),
        taxNo: String(body.taxNo || '')
          .trim()
          .slice(0, 50),
        phone: String(body.phone || '')
          .trim()
          .slice(0, 50),
        address: String(body.address || '')
          .trim()
          .slice(0, 255),
        email: String(body.email || '')
          .trim()
          .slice(0, 100),
      },
      { transaction: t }
    );

    let savedAccount = null;
    if (acctName && acctNo) {
      const currencyRaw = String(account.currency || 'CNY')
        .trim()
        .toUpperCase();
      const currency = ['CNY', 'USD', 'EUR', 'HKD', 'JPY', 'OTHER'].includes(currencyRaw)
        ? currencyRaw
        : 'OTHER';
      const payload = {
        accountName: acctName.slice(0, 120),
        accountNo: acctNo.slice(0, 50),
        bankName: String(account.bankName || '')
          .trim()
          .slice(0, 120),
        bankBranch: String(account.bankBranch || '')
          .trim()
          .slice(0, 200),
        currency,
        accountType: 'receive',
        isDefault: true,
        status: 'active',
      };
      const existing = await CompanyAccount.findOne({
        where: { isDefault: true, status: 'active' },
        order: [['id', 'ASC']],
        transaction: t,
      });
      if (existing) {
        await existing.update(payload, { transaction: t });
        savedAccount = existing;
      } else {
        savedAccount = await CompanyAccount.create(payload, { transaction: t });
      }
      await CompanyAccount.update(
        { isDefault: false },
        { where: { id: { [Op.ne]: savedAccount.id } }, transaction: t }
      );
    }

    return { profile, account: savedAccount };
  });

  ok(res, result, '公司主体配置已保存');
});

// Step 3：保存默认币种、当月汇率微调与 FCL 基础字典预设（需 admin）
const saveFinancePresets = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const defaultCurrency = String(body.defaultCurrency || '')
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(defaultCurrency)) {
    return fail(res, '币种格式不合法（需为 ISO 4217 三位大写字母，如 CNY/USD/EUR）', 1, 400);
  }

  const ratesInput = Array.isArray(body.rates) ? body.rates : [];
  for (const item of ratesInput) {
    const base = String(item?.baseCurrency || '')
      .trim()
      .toUpperCase();
    const target = String(item?.targetCurrency || 'CNY')
      .trim()
      .toUpperCase();
    const rate = Number(item?.rate);
    if (!/^[A-Z]{3}$/.test(base) || !/^[A-Z]{3}$/.test(target)) {
      return fail(res, '汇率币种代码不合法', 1, 400);
    }
    if (!Number.isFinite(rate) || rate <= 0) {
      return fail(res, `${base}→${target} 汇率必须为正数`, 1, 400);
    }
  }

  const period = periodOf(body.period);
  const { start, next } = monthRange(period);
  let ratesUpdated = 0;

  await sequelize.transaction(async (t) => {
    const profile = await getOrCreateProfile(t);
    await profile.update({ defaultCurrency }, { transaction: t });

    for (const item of ratesInput) {
      const base = String(item.baseCurrency).trim().toUpperCase();
      const target = String(item.targetCurrency || 'CNY')
        .trim()
        .toUpperCase();
      if (base === target) continue;
      const rate = Number(Number(item.rate).toFixed(6));
      await ExchangeRate.destroy({
        where: {
          baseCurrency: base,
          targetCurrency: target,
          rateDate: { [Op.gte]: start, [Op.lt]: next },
        },
        transaction: t,
      });
      await ExchangeRate.create(
        {
          baseCurrency: base,
          targetCurrency: target,
          rate,
          rateDate: start,
        },
        { transaction: t }
      );
      ratesUpdated += 1;
    }
  });

  const ports = body.seedPorts ? await seedDefaultPorts() : null;
  const feeTemplates = body.seedFeeTemplates ? await seedDefaultFeeTemplates() : null;

  ok(
    res,
    {
      defaultCurrency,
      ratesUpdated,
      ports,
      feeTemplates,
    },
    '财务与 FCL 基础预设已保存'
  );
});

// Step 4 / 跳过 / 完成：将开箱状态与协作模式持久化写入 CompanyProfile（需 admin）
const complete = asyncHandler(async (req, res) => {
  const body = req.body || {};
  const nextStatus = body.status ? String(body.status).trim() : 'completed';
  if (!ALLOWED_ONBOARDING_STATUS.has(nextStatus)) {
    return fail(res, '不支持的初始化状态，仅允许 completed 或 skipped', 1, 400);
  }
  const usageMode = body.usageMode ? String(body.usageMode).trim() : null;
  if (usageMode && !ALLOWED_USAGE_MODE.has(usageMode)) {
    return fail(res, '不支持的协作模式，仅允许 personal 或 team', 1, 400);
  }
  if (body.defaultCurrency !== undefined) {
    const cur = String(body.defaultCurrency || '')
      .trim()
      .toUpperCase();
    if (!ALLOWED_CURRENCIES.has(cur) && !/^[A-Z]{3}$/.test(cur)) {
      return fail(res, '默认币种格式不合法', 1, 400);
    }
  }

  const profile = await getOrCreateProfile();
  const patch = {
    onboardingStatus: nextStatus,
  };
  if (nextStatus === 'completed') {
    patch.onboardingCompletedAt = new Date();
  }
  if (usageMode) {
    patch.usageMode = usageMode;
  }
  await profile.update(patch);

  ok(
    res,
    {
      ok: true,
      onboardingStatus: profile.onboardingStatus,
      onboardingCompletedAt: profile.onboardingCompletedAt,
      usageMode: profile.usageMode,
    },
    nextStatus === 'skipped' ? '已跳过初始化向导' : '系统初始化配置已完成'
  );
});

// 示例数据生成与清空
const createDemoData = asyncHandler(async (req, res) => {
  const result = await generateDemoData();
  ok(res, result, 'FCL 示例数据已生成（带演示标记，可一键清空）');
});

const removeDemoData = asyncHandler(async (req, res) => {
  const deleted = await clearDemoData();
  ok(res, { deleted }, '示例数据已清空');
});

// 兼容旧路径 /api/onboarding/wizard/done
const wizardDone = complete;

module.exports = {
  initStatus,
  setupAdmin,
  status,
  getConfig,
  saveCompany,
  saveFinancePresets,
  complete,
  createDemoData,
  removeDemoData,
  wizardDone,
};
