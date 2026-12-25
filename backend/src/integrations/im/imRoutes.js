'use strict';

const router = require('express').Router();
const { authRequired, requirePermission } = require('../../middleware/auth');
const { ok, fail, asyncHandler } = require('../../utils/response');
const config = require('../../config');
const { ImChannelConfig, UserImBinding, User } = require('../../models');
const { issueSession } = require('../../auth/sessionIssuer');
const twoFactorService = require('../../services/twoFactorService');
const imManager = require('./imManager');

// ── 公开端点（已纳入 routes/index.js PUBLIC_GET / PUBLIC_POST 白名单） ──

// 1. 发起四大平台 OAuth2 授权跳转
router.get(
  '/im/oauth/:platform/authorize',
  asyncHandler(async (req, res) => {
    const { platform } = req.params;
    const provider = imManager.getProvider(platform);
    const row = await ImChannelConfig.findOne({ where: { platform } });
    const channel = imManager.hydrateChannel(row);
    if (!channel || !channel.enabled) return fail(res, `${platform} 协同登录未启用`, 1, 400);

    const state = imManager.createOauthState(platform, req.query.bindToken || null);
    const base = (config.publicBaseUrl || `${req.protocol}://${req.get('host')}`).replace(
      /\/+$/,
      ''
    );
    const redirectUri = `${base}/m/oauth-callback?platform=${encodeURIComponent(platform)}`;
    const url = provider.buildAuthorizeUrl(channel, state, redirectUri);
    ok(res, { url, state });
  })
);

// 2. OAuth2 回调 code 换取身份（绑定态则建绑定；登录态仅允许已绑定员工免密进 /m/*）
router.post(
  '/im/oauth/:platform/exchange',
  asyncHandler(async (req, res) => {
    const { platform } = req.params;
    const { code, state, bindToken } = req.body || {};
    if (!code) return fail(res, '缺少授权码 code', 1, 400);
    if (!state || !String(state).trim()) return fail(res, '缺少 OAuth state 防伪参数', 1, 400);
    const stateData = imManager.consumeOauthState(String(state).trim(), platform);
    if (!stateData) return fail(res, 'OAuth state 无效或已过期', 1, 400);

    const provider = imManager.getProvider(platform);
    const row = await ImChannelConfig.findOne({ where: { platform } });
    const channel = imManager.hydrateChannel(row);
    if (!channel || !channel.enabled) return fail(res, `${platform} 未启用`, 1, 400);

    const identity = await provider.exchangeCode(channel, code);
    const effectiveBindToken = bindToken || (stateData && stateData.bindToken);

    // 绑定流程：使用 5 分钟一次性 bindToken 将外部账号绑定至现有内部员工
    if (effectiveBindToken) {
      const bindInfo = imManager.consumeBindToken(effectiveBindToken, platform);
      if (!bindInfo) return fail(res, '绑定令牌无效或已过期，请重新生成', 1, 400);
      const user = await User.findByPk(bindInfo.userId);
      if (!user || user.status !== 'active') return fail(res, '内部账号不可用', 1, 403);
      const existingExt = await UserImBinding.findOne({
        where: { platform, externalUserId: identity.externalUserId },
      });
      if (existingExt && Number(existingExt.userId) !== Number(user.id)) {
        return fail(res, '该外部协同账号已绑定其他内部员工，请先由管理员解绑', 1, 409);
      }
      await UserImBinding.upsert({
        userId: user.id,
        platform,
        externalUserId: identity.externalUserId,
        externalUnionId: identity.externalUnionId || null,
        externalName: identity.externalName || user.name,
        boundAt: new Date(),
      });
      return ok(
        res,
        { bound: true, platform, externalName: identity.externalName },
        '账号绑定成功'
      );
    }

    // 登录流程：严禁陌生外部账号自动创号
    const binding = await UserImBinding.findOne({
      where: { platform, externalUserId: identity.externalUserId },
      include: [{ model: User, as: 'user' }],
    });
    if (!binding || !binding.user || binding.user.status !== 'active') {
      return fail(
        res,
        '当前账号尚未绑定系统内部员工，请先在 PC 端【协同平台与预警】中完成扫码绑定',
        1,
        403
      );
    }
    if (await twoFactorService.needs2fa(binding.user)) {
      const settings = await twoFactorService.getSecuritySettings();
      const pendingToken = twoFactorService.signPendingToken(binding.user);
      return ok(
        res,
        {
          pending: true,
          pendingToken,
          channels: twoFactorService.channelsFor(binding.user, settings),
          mustChangePassword: !!binding.user.mustChangePassword,
        },
        '协同身份校验通过，请完成二次验证'
      );
    }
    await binding.update({ lastLoginAt: new Date() });
    const data = await issueSession(binding.user, req, res, {
      zone: req.networkZone || 'public',
      mfaVerified: false,
    });
    ok(res, data, '协同平台免登成功');
  })
);

// 3. 平台事件/卡片审批回调（强验签 + 5m 防重放 + 幂等去重）
router.get(
  '/im/callbacks/:platform',
  asyncHandler(async (req, res) => {
    const out = await imManager.handleInteractiveCallback(req.params.platform, req);
    if (out.rawText !== undefined) return res.status(out.status).send(out.rawText);
    return res.status(out.status).json(out.body);
  })
);
router.post(
  '/im/callbacks/:platform',
  asyncHandler(async (req, res) => {
    const out = await imManager.handleInteractiveCallback(req.params.platform, req);
    if (out.rawText !== undefined) return res.status(out.status).send(out.rawText);
    return res.status(out.status).json(out.body);
  })
);

// ── 需登录的管理端与个人绑定端点 ──

router.get(
  '/im/channels',
  authRequired,
  requirePermission('system', '*'),
  asyncHandler(async (req, res) => {
    ok(res, await imManager.listChannels());
  })
);

router.put(
  '/im/channels/:platform',
  authRequired,
  requirePermission('system', '*'),
  asyncHandler(async (req, res) => {
    const saved = await imManager.saveChannel(req.params.platform, req.body || {});
    ok(res, saved, '协同平台配置已保存');
  })
);

router.post(
  '/im/channels/:platform/test',
  authRequired,
  requirePermission('system', '*'),
  asyncHandler(async (req, res) => {
    const platform = req.params.platform;
    const provider = imManager.getProvider(platform);
    const channel = imManager.hydrateChannel(
      await ImChannelConfig.findOne({ where: { platform } })
    );
    if (!channel) return fail(res, '请先保存平台配置', 1, 400);
    const bindings = await UserImBinding.findAll({ where: { platform } });
    const targets = bindings.map((b) => b.externalUserId).filter(Boolean);
    const result = await provider.sendMarkdownMessage(channel, targets, '【货代系统】连通性测试', [
      `操作人：${req.user?.name || req.user?.username}`,
      `时间：${new Date().toISOString()}`,
    ]);
    if (!result.ok && !result.skipped) {
      return fail(res, `测试推送失败：${JSON.stringify(result.response || result.reason)}`, 1, 400);
    }
    ok(res, result, result.skipped ? result.reason : '测试消息已发送');
  })
);

router.get(
  '/im/bindings/me',
  authRequired,
  asyncHandler(async (req, res) => {
    const rows = await UserImBinding.findAll({
      where: { userId: req.user.id },
      order: [['boundAt', 'DESC']],
    });
    ok(res, rows);
  })
);

router.post(
  '/im/bindings/token',
  authRequired,
  asyncHandler(async (req, res) => {
    const { platform } = req.body || {};
    imManager.getProvider(platform);
    ok(res, imManager.createBindToken(req.user.id, platform));
  })
);

router.delete(
  '/im/bindings/:id',
  authRequired,
  asyncHandler(async (req, res) => {
    const row = await UserImBinding.findByPk(req.params.id);
    if (!row) return fail(res, '绑定记录不存在', 1, 404);
    if (row.userId !== req.user.id && req.user.role !== 'admin') {
      return fail(res, '无权解绑他人账号', 1, 403);
    }
    await row.destroy();
    ok(res, null, '已解除绑定');
  })
);

module.exports = router;
