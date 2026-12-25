'use strict';

const fs = require('fs');
const crypto = require('crypto');
const {
  Invoice,
  TaxClassificationCode,
  VatProviderConfig,
  VatApiClient,
  VatOperationLog,
} = require('../../services/dataAccess');
const { ok, fail, asyncHandler } = require('../../utils/response');
const { scopedFindOne } = require('../../middleware/dataScope');
const { encryptSecret } = require('../../utils/crypto');
const { assertSafeUrl } = require('../../utils/ssrf');
const { DEFAULT_TAX_CODES, TAX_CODE_REGEX } = require('./vatRuleEngine');
const { getProviderByCode, sanitizeProviderConfig } = require('./vatProviderRegistry');
const { resolveArchiveFilePath } = require('./vatArchiveService');
const { sendVatInvoiceEmail } = require('./vatEmailService');
const { buildImportTemplateBuffer } = require('./vatExcelService');
const vatSvc = require('./vatInvoiceService');
const { shouldMaskProfit } = require('../../services/profitMaskService');

// 脱敏岗位仅允许处理应付单据，禁止操作应收数电票
async function assertVatAllowedForRole(req, inv) {
  if ((!inv || inv.invoiceType === 'receivable') && (await shouldMaskProfit(req))) {
    const err = new Error('当前岗位已启用应收脱敏，禁止操作应收数电票');
    err.status = 403;
    throw err;
  }
}

// ── 业务开票操作 ──
const fromFeesVat = asyncHandler(async (req, res) => {
  try {
    const result = await vatSvc.previewAndCreateFromFees(req, req.body || {});
    ok(res, result, result.dryRun ? '拆票预览已生成' : `已生成 ${result.count} 张数电票草稿`);
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const vatIssueSingle = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  try {
    await assertVatAllowedForRole(req, inv);
    const result = await vatSvc.submitToVatProvider(inv.id, {
      operatorId: req.user.id,
      forceBypassThreshold: true, // 财务人工点击确认放行
    });
    ok(
      res,
      result,
      result.vatStatus === 'issued'
        ? '数电票已开具'
        : result.issueError || result.reason || '已提交通道受理'
    );
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const vatBatchIssue = asyncHandler(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter((n) => n > 0);
  if (!ids.length) return fail(res, '请选择要开具的发票', 1, 400);
  const results = [];
  for (const id of ids) {
    const inv = await scopedFindOne(req, Invoice, { id });
    if (!inv) {
      results.push({ invoiceId: id, skipped: true, reason: '发票不存在' });
      continue;
    }
    try {
      await assertVatAllowedForRole(req, inv);
      results.push(
        await vatSvc.submitToVatProvider(inv.id, {
          operatorId: req.user.id,
          forceBypassThreshold: true,
        })
      );
    } catch (e) {
      results.push({
        invoiceId: id,
        invoiceNo: inv.invoiceNo,
        vatStatus: 'issue_failed',
        issueError: e.message,
      });
    }
  }
  const issuedCount = results.filter((r) => r.vatStatus === 'issued').length;
  const issuingCount = results.filter((r) => r.vatStatus === 'issuing').length;
  const failedCount = results.filter((r) => r.vatStatus === 'issue_failed').length;
  ok(
    res,
    { results, issuedCount, issuingCount, failedCount },
    `批量开票完成：成功 ${issuedCount} 张，受理中 ${issuingCount} 张，失败 ${failedCount} 张`
  );
});

const vatSync = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  try {
    await assertVatAllowedForRole(req, inv);
    const result = await vatSvc.syncIssuingInvoice(inv.id, { operatorId: req.user.id });
    ok(res, result, '状态已同步');
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const redFlush = asyncHandler(async (req, res) => {
  try {
    const result = await vatSvc.redFlushInvoice(req, req.params.id, req.body || {});
    ok(res, result, result.fullyReversed ? '全额红冲成功，已释放费用勾稽' : '部分红冲成功');
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const downloadFile = asyncHandler(async (req, res) => {
  const format = String(req.params.format || '').toLowerCase();
  if (!['pdf', 'ofd', 'xml'].includes(format)) return fail(res, '不支持的文件格式', 1, 400);
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertVatAllowedForRole(req, inv);

  const localPath = inv[`${format}LocalPath`];
  const abs = resolveArchiveFilePath(localPath);
  if (!abs || !fs.existsSync(abs)) {
    const remote = inv[`${format}Url`];
    if (remote) {
      try {
        const parsed = new URL(String(remote));
        if (parsed.protocol !== 'https:') {
          return fail(res, `该发票远程 ${format.toUpperCase()} 地址协议不受信任`, 1, 404);
        }
        await assertSafeUrl(parsed.toString(), { allowPrivate: false });
        return res.redirect(parsed.toString());
      } catch {
        return fail(res, `该发票远程 ${format.toUpperCase()} 地址不可用或未通过安全校验`, 1, 404);
      }
    }
    return fail(res, `该发票暂无 ${format.toUpperCase()} 版式文件`, 1, 404);
  }
  const mimeMap = {
    pdf: 'application/pdf',
    ofd: 'application/ofd',
    xml: 'application/xml',
  };
  res.setHeader('Content-Type', mimeMap[format]);
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${inv.taxInvoiceNo || inv.invoiceNo}.${format}"`
  );
  fs.createReadStream(abs).pipe(res);
});

const sendEmail = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  await assertVatAllowedForRole(req, inv);
  const result = await sendVatInvoiceEmail(inv, {
    toEmail: req.body?.email,
    operatorId: req.user.id,
  });
  if (!result.sent) return fail(res, result.reason || '邮件发送失败', 1, 400);
  ok(res, result, '发票邮件已发送');
});

const listVatLogs = asyncHandler(async (req, res) => {
  const inv = await scopedFindOne(req, Invoice, { id: req.params.id });
  if (!inv) return fail(res, '发票不存在', 1, 404);
  const logs = await VatOperationLog.findAll({
    where: { invoiceId: inv.id },
    order: [['id', 'DESC']],
    limit: 100,
  });
  ok(res, logs);
});

// ── 双向 Excel 导入 / 导出 / 回填 ──
const downloadImportTemplate = asyncHandler(async (req, res) => {
  const buf = await buildImportTemplateBuffer();
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader(
    'Content-Disposition',
    `attachment; filename*=UTF-8''${encodeURIComponent('待开票数据批量导入模板.xlsx')}`
  );
  res.send(buf);
});

const importExcel = asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) return fail(res, '请上传 Excel 文件', 1, 400);
  const autoIssue =
    String(req.body?.autoIssue || '').toLowerCase() === 'true' || req.body?.autoIssue === true;
  const sellerTitleId = req.body?.sellerTitleId ? Number(req.body.sellerTitleId) : null;
  try {
    const report = await vatSvc.importInvoicesFromExcel(req, req.file.buffer, {
      autoIssue,
      sellerTitleId,
    });
    ok(
      res,
      report,
      `导入完成：成功创建 ${report.createdCount} 张，错误 ${report.errors.length} 行`
    );
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const exportTaxExcel = asyncHandler(async (req, res) => {
  try {
    await assertVatAllowedForRole(req, null);
    const { buffer, exportBatchNo, count } = await vatSvc.exportInvoicesToEtaxExcel(
      req,
      req.body || {}
    );
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('X-Export-Batch-No', exportBatchNo);
    res.setHeader('X-Export-Count', String(count));
    res.setHeader(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(`数电票批量开票-${exportBatchNo}.xlsx`)}`
    );
    res.send(buffer);
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

const importTaxResult = asyncHandler(async (req, res) => {
  if (!req.file || !req.file.buffer) return fail(res, '请上传电子税务局开具结果 Excel', 1, 400);
  try {
    await assertVatAllowedForRole(req, null);
    const report = await vatSvc.importEtaxResultExcel(req, req.file.buffer);
    ok(
      res,
      report,
      `回填完成：成功 ${report.succeeded.length} 张，跳过 ${report.skipped.length} 张，失败 ${report.errors.length} 条`
    );
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

// ── 第三方通道回调 ──
const providerWebhook = asyncHandler(async (req, res) => {
  try {
    const result = await vatSvc.handleProviderWebhook(req.params.provider, req);
    ok(res, result, '回调处理成功');
  } catch (e) {
    fail(res, e.message, 1, e.status || 400);
  }
});

// ── 19 位税收分类编码维护 ──
const listTaxCodes = asyncHandler(async (req, res) => {
  const rows = await TaxClassificationCode.findAll({
    order: [
      ['feeCategory', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  ok(res, rows);
});

const createTaxCode = asyncHandler(async (req, res) => {
  const body = req.body || {};
  if (!TAX_CODE_REGEX.test(String(body.code || '').trim())) {
    return fail(res, '税收分类编码必须为 19 位数字', 1, 400);
  }
  if (!String(body.shortName || '').trim() || !String(body.itemName || '').trim()) {
    return fail(res, '税收分类简称和标准项目名称不能为空', 1, 400);
  }
  const row = await TaxClassificationCode.create({
    code: String(body.code).trim(),
    shortName: String(body.shortName).trim(),
    itemName: String(body.itemName).trim(),
    feeCategory: body.feeCategory || null,
    transportScope: body.transportScope || null,
    defaultTaxRate: Number(body.defaultTaxRate) || 0,
    isExempt: Boolean(body.isExempt),
    taxZeroFlag: body.taxZeroFlag || (body.isExempt ? '1' : null),
    preferentialPolicy: body.preferentialPolicy || (body.isExempt ? '免税' : null),
    unit: body.unit || '票',
    isDefault: Boolean(body.isDefault),
    status: body.status || 'active',
    remark: body.remark || null,
  });
  ok(res, row, '税收分类编码已创建');
});

const updateTaxCode = asyncHandler(async (req, res) => {
  const row = await TaxClassificationCode.findByPk(req.params.id);
  if (!row) return fail(res, '税收分类编码不存在', 1, 404);
  const body = req.body || {};
  if (body.code !== undefined && !TAX_CODE_REGEX.test(String(body.code).trim())) {
    return fail(res, '税收分类编码必须为 19 位数字', 1, 400);
  }
  await row.update({
    code: body.code !== undefined ? String(body.code).trim() : row.code,
    shortName: body.shortName !== undefined ? body.shortName : row.shortName,
    itemName: body.itemName !== undefined ? body.itemName : row.itemName,
    feeCategory: body.feeCategory !== undefined ? body.feeCategory : row.feeCategory,
    transportScope:
      body.transportScope !== undefined ? body.transportScope || null : row.transportScope,
    defaultTaxRate:
      body.defaultTaxRate !== undefined ? Number(body.defaultTaxRate) : row.defaultTaxRate,
    isExempt: body.isExempt !== undefined ? Boolean(body.isExempt) : row.isExempt,
    taxZeroFlag: body.taxZeroFlag !== undefined ? body.taxZeroFlag || null : row.taxZeroFlag,
    preferentialPolicy:
      body.preferentialPolicy !== undefined
        ? body.preferentialPolicy || null
        : row.preferentialPolicy,
    unit: body.unit !== undefined ? body.unit : row.unit,
    isDefault: body.isDefault !== undefined ? Boolean(body.isDefault) : row.isDefault,
    status: body.status !== undefined ? body.status : row.status,
    remark: body.remark !== undefined ? body.remark : row.remark,
  });
  ok(res, row, '税收分类编码已更新');
});

const deleteTaxCode = asyncHandler(async (req, res) => {
  const row = await TaxClassificationCode.findByPk(req.params.id);
  if (!row) return fail(res, '税收分类编码不存在', 1, 404);
  await row.destroy();
  ok(res, null, '已删除');
});

const resetDefaultTaxCodes = asyncHandler(async (req, res) => {
  let added = 0;
  for (const def of DEFAULT_TAX_CODES) {
    const exists = await TaxClassificationCode.findOne({
      where: { feeCategory: def.feeCategory, itemName: def.itemName },
    });
    if (!exists) {
      await TaxClassificationCode.create(def);
      added += 1;
    }
  }
  ok(res, { added }, `已补齐 ${added} 条货代默认税收分类编码`);
});

// ── 出站开票通道配置 ──
const listProviders = asyncHandler(async (req, res) => {
  const rows = await VatProviderConfig.findAll({ order: [['id', 'ASC']] });
  ok(res, rows.map(sanitizeProviderConfig));
});

const updateProvider = asyncHandler(async (req, res) => {
  const row = await VatProviderConfig.findOne({ where: { providerCode: req.params.code } });
  if (!row) return fail(res, '通道不存在', 1, 404);
  const body = req.body || {};
  if (body.apiBaseUrl && String(body.apiBaseUrl).trim()) {
    try {
      await assertSafeUrl(body.apiBaseUrl, { allowPrivate: Boolean(body.allowPrivateWebhook) });
    } catch (e) {
      return fail(res, `API 地址校验失败：${e.message}`, 1, 400);
    }
  }
  const updates = {
    displayName: body.displayName ?? row.displayName,
    environment: body.environment ?? row.environment,
    apiBaseUrl: body.apiBaseUrl !== undefined ? body.apiBaseUrl : row.apiBaseUrl,
    appKey: body.appKey !== undefined ? body.appKey : row.appKey,
    taxNo: body.taxNo !== undefined ? body.taxNo : row.taxNo,
    singleInvoiceLimit:
      body.singleInvoiceLimit !== undefined
        ? Number(body.singleInvoiceLimit)
        : row.singleInvoiceLimit,
    autoIssueMaxAmount:
      body.autoIssueMaxAmount !== undefined
        ? Number(body.autoIssueMaxAmount)
        : row.autoIssueMaxAmount,
    autoSendEmail:
      body.autoSendEmail !== undefined ? Boolean(body.autoSendEmail) : row.autoSendEmail,
    allowPrivateWebhook:
      body.allowPrivateWebhook !== undefined
        ? Boolean(body.allowPrivateWebhook)
        : row.allowPrivateWebhook,
    drawer: body.drawer !== undefined ? body.drawer : row.drawer,
    checker: body.checker !== undefined ? body.checker : row.checker,
    payee: body.payee !== undefined ? body.payee : row.payee,
  };
  if (body.appSecret) updates.appSecretEnc = encryptSecret(body.appSecret);
  if (body.authToken) updates.authTokenEnc = encryptSecret(body.authToken);
  await row.update(updates);
  ok(res, sanitizeProviderConfig(row), '通道配置已保存');
});

const activateProvider = asyncHandler(async (req, res) => {
  const row = await VatProviderConfig.findOne({ where: { providerCode: req.params.code } });
  if (!row) return fail(res, '通道不存在', 1, 404);
  await VatProviderConfig.update({ isActive: false }, { where: {} });
  await row.update({ isActive: true });
  ok(res, sanitizeProviderConfig(row), `已切换当前开票通道为「${row.displayName}」`);
});

const testProvider = asyncHandler(async (req, res) => {
  const { provider } = await getProviderByCode(req.params.code);
  const result = await provider.testConnection();
  ok(res, result, result.message);
});

// ── 对外 OpenAPI 客户端管理 ──
function sanitizeApiClient(row) {
  const obj = typeof row.toJSON === 'function' ? row.toJSON() : { ...row };
  const hasWebhookSecret = Boolean(obj.webhookSecretEnc);
  delete obj.apiSecretEnc;
  delete obj.webhookSecretEnc;
  return { ...obj, hasWebhookSecret };
}

const listApiClients = asyncHandler(async (req, res) => {
  const rows = await VatApiClient.findAll({ order: [['id', 'DESC']] });
  ok(res, rows.map(sanitizeApiClient));
});

const createApiClient = asyncHandler(async (req, res) => {
  const body = req.body || {};
  if (!String(body.name || '').trim()) return fail(res, '客户端名称不能为空', 1, 400);
  if (body.defaultWebhookUrl) {
    try {
      await assertSafeUrl(body.defaultWebhookUrl, { allowPrivate: Boolean(body.allowPrivate) });
    } catch (e) {
      return fail(res, `Webhook URL 校验失败：${e.message}`, 1, 400);
    }
  }
  const apiKey = `vat_${crypto.randomBytes(12).toString('hex')}`;
  const apiSecret = `sk_${crypto.randomBytes(24).toString('hex')}`;
  const webhookSecret = body.webhookSecret || `wh_${crypto.randomBytes(16).toString('hex')}`;
  const row = await VatApiClient.create({
    name: String(body.name).trim(),
    apiKey,
    apiSecretEnc: encryptSecret(apiSecret),
    webhookSecretEnc: encryptSecret(webhookSecret),
    status: 'active',
    allowAutoIssue: body.allowAutoIssue !== false,
    maxAutoIssueAmount: Number(body.maxAutoIssueAmount) || 50000,
    defaultWebhookUrl: body.defaultWebhookUrl || null,
    allowedIps: body.allowedIps || null,
    createdBy: req.user.id,
  });
  ok(
    res,
    { ...sanitizeApiClient(row), apiSecret, webhookSecret },
    'OpenAPI 客户端已创建，请立即保存 Secret（仅展示一次）'
  );
});

const updateApiClient = asyncHandler(async (req, res) => {
  const row = await VatApiClient.findByPk(req.params.id);
  if (!row) return fail(res, '客户端不存在', 1, 404);
  const body = req.body || {};
  if (body.defaultWebhookUrl) {
    try {
      await assertSafeUrl(body.defaultWebhookUrl, { allowPrivate: Boolean(body.allowPrivate) });
    } catch (e) {
      return fail(res, `Webhook URL 校验失败：${e.message}`, 1, 400);
    }
  }
  const updates = {
    name: body.name ?? row.name,
    status: body.status ?? row.status,
    allowAutoIssue:
      body.allowAutoIssue !== undefined ? Boolean(body.allowAutoIssue) : row.allowAutoIssue,
    maxAutoIssueAmount:
      body.maxAutoIssueAmount !== undefined
        ? Number(body.maxAutoIssueAmount)
        : row.maxAutoIssueAmount,
    defaultWebhookUrl:
      body.defaultWebhookUrl !== undefined ? body.defaultWebhookUrl || null : row.defaultWebhookUrl,
    allowedIps: body.allowedIps !== undefined ? body.allowedIps || null : row.allowedIps,
  };
  if (body.webhookSecret) updates.webhookSecretEnc = encryptSecret(body.webhookSecret);
  await row.update(updates);
  ok(res, sanitizeApiClient(row), '客户端已更新');
});

const deleteApiClient = asyncHandler(async (req, res) => {
  const row = await VatApiClient.findByPk(req.params.id);
  if (!row) return fail(res, '客户端不存在', 1, 404);
  await row.destroy();
  ok(res, null, '客户端已删除');
});

const rotateApiClientSecret = asyncHandler(async (req, res) => {
  const row = await VatApiClient.findByPk(req.params.id);
  if (!row) return fail(res, '客户端不存在', 1, 404);
  const apiSecret = `sk_${crypto.randomBytes(24).toString('hex')}`;
  await row.update({ apiSecretEnc: encryptSecret(apiSecret) });
  ok(res, { id: row.id, apiKey: row.apiKey, apiSecret }, '密钥已轮换，请立即保存新 Secret');
});

module.exports = {
  fromFeesVat,
  vatIssueSingle,
  vatBatchIssue,
  vatSync,
  redFlush,
  downloadFile,
  sendEmail,
  listVatLogs,
  downloadImportTemplate,
  importExcel,
  exportTaxExcel,
  importTaxResult,
  providerWebhook,
  listTaxCodes,
  createTaxCode,
  updateTaxCode,
  deleteTaxCode,
  resetDefaultTaxCodes,
  listProviders,
  updateProvider,
  activateProvider,
  testProvider,
  listApiClients,
  createApiClient,
  updateApiClient,
  deleteApiClient,
  rotateApiClientSecret,
};
