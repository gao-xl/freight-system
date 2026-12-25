'use strict';

// BYOK 外部通道自检与售后脱敏诊断包生成服务（严禁输出任何密钥、密码、令牌或客户商业金额）
const os = require('os');
const defaultModels = require('../models');
const { getLicenseState } = require('../core/license/licenseService');
const { getStorageMode, readS3Config } = require('./storageDriver');

function resolveDeps(deps = {}) {
  return {
    VatProviderConfig: deps.VatProviderConfig || defaultModels.VatProviderConfig,
    AiProvider: deps.AiProvider || defaultModels.AiProvider,
    ImChannelConfig: deps.ImChannelConfig || defaultModels.ImChannelConfig,
    DepotConnector: deps.DepotConnector || defaultModels.DepotConnector,
    CompanyProfile: deps.CompanyProfile || defaultModels.CompanyProfile,
    getLicense: deps.getLicenseState || getLicenseState,
  };
}

async function safeFindAll(model, opts = {}) {
  if (!model || typeof model.findAll !== 'function') return [];
  try {
    return await model.findAll({ ...opts, raw: true });
  } catch {
    return [];
  }
}

async function collectByokDiagnostics(deps = {}) {
  const {
    VatProviderConfig,
    AiProvider,
    ImChannelConfig,
    DepotConnector,
    CompanyProfile,
    getLicense,
  } = resolveDeps(deps);
  const items = [];

  // 1. 数电票通道
  const vatRows = await safeFindAll(VatProviderConfig, {
    attributes: ['providerCode', 'displayName', 'isActive', 'environment', 'taxNo', 'appKey'],
  });
  const activeVat = vatRows.find((r) => r.isActive && r.providerCode !== 'mock');
  if (activeVat) {
    const ready = Boolean(activeVat.taxNo && activeVat.appKey);
    items.push({
      key: 'vat',
      name: '数电票开放平台（BYOK）',
      status: ready ? 'ok' : 'warn',
      detail: `当前通道：${activeVat.providerCode}（${activeVat.environment || 'sandbox'}）`,
      guidance: ready
        ? '通道基础参数已配置'
        : '请补全销方税号（taxNo）与开放平台 AppKey / AppSecret',
    });
  } else {
    items.push({
      key: 'vat',
      name: '数电票开放平台（BYOK）',
      status: 'warn',
      detail: '未启用诺诺/百望直连通道',
      guidance:
        '无直连账号可直接使用【电子税务局标准 Excel 导出/回填】完成开票；如需直连请在数电票设置填入自有 Key。',
    });
  }

  // 2. 大模型 AI 网关
  const aiRows = await safeFindAll(AiProvider, { attributes: ['name', 'enabled', 'baseUrl'] });
  const enabledAi = aiRows.filter((r) => r.enabled);
  items.push({
    key: 'ai',
    name: 'AI 单据识别网关（BYOK）',
    status: enabledAi.length ? 'ok' : 'info',
    detail: enabledAi.length
      ? `已启用 ${enabledAi.length} 个模型端点`
      : '未配置外部大模型，使用本地解析引擎',
    guidance: enabledAi.length
      ? '可在 AI 设置中执行一键连通性测试'
      : '请前往【系统设置 → AI 智能服务】填入 OpenAI 兼容 API Key。',
  });

  // 3. 协同 IM 通道
  const imRows = await safeFindAll(ImChannelConfig, { attributes: ['channelType', 'enabled'] });
  const enabledIm = imRows.filter((r) => r.enabled);
  items.push({
    key: 'im',
    name: '企微 / 钉钉 / 飞书消息通道',
    status: enabledIm.length ? 'ok' : 'info',
    detail: enabledIm.length
      ? `已启用：${enabledIm.map((r) => r.channelType).join(', ')}`
      : '未启用 IM 机器人推送',
    guidance: enabledIm.length ? '推送已就绪' : '按需填入企业自有机器人 Webhook 或自建应用凭据。',
  });

  // 4. 港口场站动态连接器
  const depotRows = await safeFindAll(DepotConnector, {
    attributes: ['code', 'providerType', 'enabled', 'lastTestStatus'],
  });
  const activeRealDepot = depotRows.filter((r) => r.enabled && r.providerType !== 'mock');
  const activeMockDepot = depotRows.filter((r) => r.enabled && r.providerType === 'mock');
  items.push({
    key: 'depot',
    name: '口岸场站动态连接器',
    status:
      activeMockDepot.length && process.env.NODE_ENV === 'production'
        ? 'fail'
        : activeRealDepot.length
          ? 'ok'
          : 'info',
    detail: `真实连接器启用 ${activeRealDepot.length} 个，仿真启用 ${activeMockDepot.length} 个`,
    guidance: activeMockDepot.length
      ? '生产环境禁止启用 mock 连接器，请停用或切换为真实 HTTP API / Webhook。'
      : '支持配置标准 HTTP API、Webhook 推送或 Excel 粘贴导入。',
  });

  // 5. SMTP 企业邮箱
  let smtpConfigured = false;
  if (CompanyProfile && typeof CompanyProfile.findByPk === 'function') {
    try {
      const profile = await CompanyProfile.findByPk(1, { attributes: ['smtpHost', 'smtpUser'] });
      smtpConfigured = Boolean(profile?.smtpHost && profile?.smtpUser);
    } catch {
      smtpConfigured = false;
    }
  }
  items.push({
    key: 'smtp',
    name: 'SMTP 企业邮箱（账单/数电票发送）',
    status: smtpConfigured ? 'ok' : 'warn',
    detail: smtpConfigured ? '已配置 SMTP 服务器' : '尚未配置 SMTP 邮件服务器',
    guidance: smtpConfigured
      ? '邮箱通道参数完整'
      : '请在企业设置中填入 SMTP 主机、端口与授权码以启用自动发信。',
  });

  // 6. 文件存储驱动
  const storageMode = getStorageMode();
  const s3Cfg = readS3Config();
  const s3Ready =
    storageMode === 's3' &&
    Boolean(s3Cfg.endpoint && s3Cfg.bucket && s3Cfg.accessKey && s3Cfg.secretKey);
  items.push({
    key: 'storage',
    name: '单证附件存储驱动',
    status: storageMode === 's3' ? (s3Ready ? 'ok' : 'fail') : 'ok',
    detail:
      storageMode === 's3'
        ? `对象存储 S3/OSS（bucket: ${s3Cfg.bucket || '未填'}）`
        : '本地分片目录（uploads/YYYY/MM/）',
    guidance:
      storageMode === 's3' && !s3Ready
        ? 'STORAGE_DRIVER=s3 但缺少 endpoint/bucket/key 参数'
        : '建议定期通过 ops 守护容器同步至异地 S3/OSS 备份。',
  });

  // 7. 商业授权状态
  const license = await getLicense().catch(() => ({
    edition: 'community',
    status: 'community_free',
    maxSeats: 2,
    activeSeats: 0,
  }));
  items.push({
    key: 'license',
    name: '商业授权（Ed25519 离线 License）',
    status: license.readOnly ? 'fail' : license.inGrace || license.seatExceeded ? 'warn' : 'ok',
    detail: `${license.edition === 'commercial' ? '商业版' : '社区免费版'} · 席位 ${license.activeSeats}/${license.maxSeats}`,
    guidance: license.readOnly
      ? '授权已超宽限期进入只读保护模式，请在【系统设置 → 商业授权】导入新授权码。'
      : '离线授权运行正常，无需联网回传。',
  });

  return {
    checkedAt: new Date().toISOString(),
    env: process.env.NODE_ENV || 'development',
    items,
  };
}

async function buildSanitizedSupportBundle(deps = {}) {
  const byok = await collectByokDiagnostics(deps);
  const mem = process.memoryUsage();
  return {
    bundleVersion: '2.0',
    generatedAt: new Date().toISOString(),
    sanitized: true,
    note: '本诊断包已自动剥离全部密钥、密码、令牌、Cookie 及客户财务金额，仅含运行状态与通道自检摘要。',
    runtime: {
      nodeVersion: process.version,
      platform: `${os.platform()}-${os.arch()}`,
      uptimeSec: Math.round(process.uptime()),
      env: process.env.NODE_ENV || 'development',
      memoryMb: {
        rss: Math.round(mem.rss / 1024 / 1024),
        heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
        heapTotal: Math.round(mem.heapTotal / 1024 / 1024),
      },
      cpuCount: os.cpus().length,
      freeMemMb: Math.round(os.freemem() / 1024 / 1024),
    },
    diagnostics: byok.items,
  };
}

module.exports = {
  collectByokDiagnostics,
  buildSanitizedSupportBundle,
};
