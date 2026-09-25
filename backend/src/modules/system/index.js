'use strict';

// system 模块 —— 路由收敛（架构 P1-4）：从 routes/system.js 迁出系统域全部路由，
// 与迁移前守卫/校验/注册顺序等价（含 RBAC、小组、公司设置、备份恢复、运维监控、
// 号段、HS 编码、汇率、借记单、提单、AI、预算、规则引擎、工作流、报表、EDI、门户）。
const multer = require('multer');
const os = require('os');
const {
  authRequired,
  requirePermission,
  requireRole,
  guard,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const { uploadMemory } = require('../../middleware/upload');

const role = require('../../controllers/roleController');
const system = require('../../controllers/systemController');
const message = require('../../controllers/messageController'); // F6 统一消息中心
const external = require('../../controllers/externalController');
const release = require('../../controllers/releaseController');
const group = require('../../controllers/groupController');
const flow = require('../../controllers/flowController');
const customField = require('../../controllers/customFieldController');
const container = require('../../controllers/containerController');
const portal = require('../../controllers/portalController');
const portMaster = require('../../controllers/portMasterController');
const edi = require('../../controllers/ediController');
const company = require('../../controllers/companyController');
const automation = require('../../controllers/automationController');
const importCtrl = require('../../controllers/importController');
const debitNote = require('../../controllers/debitNoteController'); // P0 借记通知单
const billOfLading = require('../../controllers/billOfLadingController'); // P0 提单
const businessRule = require('../../controllers/businessRuleController');
const workflow = require('../../controllers/workflowController');
const report = require('../../controllers/reportController');
const exchangeRate = require('../../controllers/exchangeRateController'); // 汇率管理
const searchCtrl = require('../../controllers/searchController');
const numberSegment = require('../../controllers/numberSegmentController'); // P1 发票号段
const hsCode = require('../../controllers/hsCodeController'); // P1-3 HS编码知识库
const ai = require('../../controllers/aiController'); // 第三方 AI 能力
const gateway = require('../../controllers/gatewayController'); // P2-1 API 集成网关
const budget = require('../../controllers/budgetController'); // P3-2 预算管理
const monitor = require('../../controllers/monitorController'); // P3-3 运维监控增强
const onboarding = require('../../controllers/onboardingController');
const backupCtrl = require('../../controllers/backupController');
const realtime = require('../../services/realtimeService');

// 备份恢复上传：落盘到系统临时目录（大文件），仅接受 pg_dump tar 与 SQL 格式（V3 加固）
const RESTORE_EXT = new Set(['.tar.gz', '.sql', '.gz', '.pg']);
function restoreFileFilter(req, file, cb) {
  const name = (file && file.originalname) || '';
  const lower = name.toLowerCase();
  if (RESTORE_EXT.has(lower.slice(lower.lastIndexOf('.')))) return cb(null, true);
  if (lower.endsWith('.tar.gz')) return cb(null, true);
  const e = new Error('不支持的文件类型，恢复备份仅允许 .tar.gz/.sql');
  e.status = 400;
  cb(e);
}
const restoreUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, os.tmpdir()),
    filename: (req, file, cb) => cb(null, `freight-restore-${Date.now()}-${file.originalname}`),
  }),
  limits: { fileSize: 512 * 1024 * 1024 },
  fileFilter: restoreFileFilter,
});

module.exports = {
  name: 'system',
  title: '系统管理',
  dependencies: ['auth'],
  models: [],
  routes(router) {
    // 自动化（仅管理员可手动触发；定时任务由 alertScheduler 自动执行）
    router.post('/automation/run', guard('system', '*'), automation.run);

    // Onboarding 引导系统：初始化状态/创建首账号为公开端点（无管理员时前端引导创建）
    router.get('/system/init-status', onboarding.initStatus);
    router.post('/system/setup-admin', onboarding.setupAdmin);
    // 旧路径兼容别名（存量脚本/旧前端缓存仍可调用；前端统一改用 /api/onboarding/* 正式契约）
    router.post(
      '/system/demo-data',
      authRequired,
      requirePermission('system', '*'),
      onboarding.createDemoData
    );
    router.delete(
      '/system/demo-data',
      authRequired,
      requirePermission('system', '*'),
      onboarding.removeDemoData
    );

    // Onboarding 正式契约路径（Spec §5）：status/wizard 需登录；示例数据需 admin；旧 /api/system/* 保留为兼容别名
    router.get('/onboarding/status', authRequired, onboarding.status);
    router.post(
      '/onboarding/demo-data',
      authRequired,
      requirePermission('system', '*'),
      onboarding.createDemoData
    );
    router.delete(
      '/onboarding/demo-data',
      authRequired,
      requirePermission('system', '*'),
      onboarding.removeDemoData
    );
    router.post('/onboarding/wizard/done', authRequired, onboarding.wizardDone);

    // 系统健康（admin）与默认设置（登录）；health 与公开 /api/health 并存，/api/health 保持原样
    router.get('/system/health', authRequired, requirePermission('system', '*'), system.health);
    router.post(
      '/system/security-check',
      authRequired,
      requirePermission('system', '*'),
      system.securityCheck
    );
    router.get('/system/defaults', authRequired, system.getDefaults);
    // 能力开关（登录即可）：前端据此隐藏/禁用 PDF 打印按钮等
    router.get('/system/capabilities', authRequired, system.capabilities);
    // L3 修复：系统默认设置写接口仅鉴权 → 增加 system:* 权限守卫，限制为管理员
    router.put(
      '/system/defaults',
      authRequired,
      requirePermission('system', '*'),
      system.putDefaults
    );

    // S4 安全设置（2FA 开关 + SMTP 配置）：读需 system:company 权限，写/测试发信需 system:* 管理员
    router.get(
      '/system/security-settings',
      authRequired,
      requirePermission('system', 'company'),
      system.getSecuritySettings
    );
    router.put(
      '/system/security-settings',
      authRequired,
      requirePermission('system', '*'),
      system.putSecuritySettings
    );
    router.post(
      '/system/smtp-test',
      authRequired,
      requirePermission('system', '*'),
      system.smtpTest
    );

    // 备份/恢复（AC-22，admin；复用 scripts/backup.js + scripts/restore.js 逻辑）
    // V3 加固：恢复备份仅接受 pg_dump tar 与 SQL 格式，拒绝任意文件
    router.post(
      '/system/backup',
      authRequired,
      requirePermission('system', '*'),
      backupCtrl.backup
    );
    router.get(
      '/system/backup/list',
      authRequired,
      requirePermission('system', '*'),
      backupCtrl.list
    );
    router.delete(
      '/system/backup/:filename',
      authRequired,
      requirePermission('system', '*'),
      backupCtrl.remove
    );
    router.post(
      '/system/backup/inspect',
      authRequired,
      requirePermission('system', '*'),
      restoreUpload.single('file'),
      backupCtrl.inspect
    );
    router.get(
      '/system/backup/download/:filename',
      authRequired,
      requirePermission('system', '*'),
      backupCtrl.download
    );
    router.post(
      '/system/restore',
      authRequired,
      requirePermission('system', '*'),
      restoreUpload.single('file'),
      backupCtrl.restore
    );

    // P2-2 海关单一窗口入站回调（外部系统 Webhook，走 HMAC 签名鉴权，非 JWT）
    // 外部海关无法持有本系统 JWT，authRequired 白名单放行。
    router.post('/callbacks/customs', gateway.customsCallback);

    // F5 实时推送：SSE 长连接（fetch 携带 Bearer，鉴权已过 authRequired）
    router.get('/events/stream', realtime.handleSSE);
    router.get('/message-preferences', message.getPrefs);
    router.put('/message-preferences', message.updatePrefs);

    // 全局搜索：跨客户/供应商/订单/报价（各模块按权限点过滤，数据范围沿用 dataScope）
    router.get('/search', searchCtrl.search);

    // RBAC 系统管理（admin）
    router.get('/roles', authRequired, requirePermission('system', 'role'), role.list);
    router.post(
      '/roles',
      authRequired,
      requirePermission('system', 'role'),
      validate(S.roleCreate),
      role.create
    );
    router.put('/roles/:id', authRequired, requirePermission('system', 'role'), role.update);
    router.delete('/roles/:id', authRequired, requirePermission('system', 'role'), role.remove);
    router.put(
      '/roles/:id/permissions',
      authRequired,
      requirePermission('system', 'role'),
      validate(S.assignPermissions),
      role.assignPermissions
    );
    router.get(
      '/permissions',
      authRequired,
      requirePermission('system', 'role'),
      system.permissionList
    );
    router.get('/users', authRequired, requirePermission('system', 'user'), system.userList);
    router.post(
      '/users',
      authRequired,
      requirePermission('system', 'user'),
      validate(S.userCreate),
      system.createUser
    );
    router.put(
      '/users/:id',
      authRequired,
      requirePermission('system', 'user'),
      validate(S.userUpdate),
      system.updateUser
    );
    router.delete(
      '/users/:id',
      authRequired,
      requirePermission('system', 'user'),
      requireReauthIfEnabled,
      system.removeUser
    );
    router.put(
      '/users/:id/roles',
      authRequired,
      requirePermission('system', 'user'),
      validate(S.assignRoles),
      system.assignRoles
    );
    router.get(
      '/system/audit-logs',
      authRequired,
      requirePermission('system', 'audit'),
      system.auditLogs
    );

    // P1 发票号段管理（admin，system 模块）
    router.get(
      '/number-segments',
      authRequired,
      requirePermission('system', 'finance'),
      numberSegment.list
    );
    router.post(
      '/number-segments',
      authRequired,
      requirePermission('system', 'finance'),
      numberSegment.create
    );
    router.put(
      '/number-segments/:id',
      authRequired,
      requirePermission('system', 'finance'),
      numberSegment.update
    );
    router.delete(
      '/number-segments/:id',
      authRequired,
      requirePermission('system', 'finance'),
      numberSegment.remove
    );

    // B2 小组管理（数据权限）
    router.get('/groups', authRequired, requirePermission('system', 'group'), group.list);
    router.get(
      '/groups/members',
      authRequired,
      requirePermission('system', 'group'),
      group.members
    );
    router.get('/groups/:id', authRequired, requirePermission('system', 'group'), group.get);
    router.post('/groups', authRequired, requirePermission('system', 'group'), group.create);
    router.put('/groups/:id', authRequired, requirePermission('system', 'group'), group.update);
    router.delete('/groups/:id', authRequired, requirePermission('system', 'group'), group.remove);
    router.post(
      '/groups/:id/members',
      authRequired,
      requirePermission('system', 'group'),
      group.addMember
    );
    router.delete(
      '/groups/:id/members/:userId',
      authRequired,
      requirePermission('system', 'group'),
      group.removeMember
    );

    // 公司设置（公司信息/部门/银行账号/开票抬头）
    router.get(
      '/company/profile',
      authRequired,
      requirePermission('system', 'company'),
      company.getProfile
    );
    router.put(
      '/company/profile',
      authRequired,
      requirePermission('system', 'company'),
      company.saveProfile
    );
    router.get(
      '/departments',
      authRequired,
      requirePermission('system', 'company'),
      company.listDepartments
    );
    router.post(
      '/departments',
      authRequired,
      requirePermission('system', 'company'),
      company.createDepartment
    );
    router.put(
      '/departments/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.updateDepartment
    );
    router.delete(
      '/departments/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.removeDepartment
    );
    router.get(
      '/company-accounts',
      authRequired,
      requirePermission('system', 'company'),
      company.listAccounts
    );
    router.post(
      '/company-accounts',
      authRequired,
      requirePermission('system', 'company'),
      company.createAccount
    );
    router.put(
      '/company-accounts/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.updateAccount
    );
    router.delete(
      '/company-accounts/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.removeAccount
    );
    router.get(
      '/invoice-titles',
      authRequired,
      requirePermission('system', 'company'),
      company.listTitles
    );
    router.post(
      '/invoice-titles',
      authRequired,
      requirePermission('system', 'company'),
      company.createTitle
    );
    router.put(
      '/invoice-titles/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.updateTitle
    );
    router.delete(
      '/invoice-titles/:id',
      authRequired,
      requirePermission('system', 'company'),
      company.removeTitle
    );

    // B3 进出口流程节点
    router.get('/flow-nodes', guard('order', 'read'), flow.listFlowNodes);
    router.put('/flow-nodes/:id', guard('order', 'update'), flow.updateFlowNode);
    router.get('/flow-stats', guard('dashboard', 'read'), flow.flowStats);

    // B4 自定义字段（二开扩展）
    router.get('/custom-fields', authRequired, customField.list);
    router.post(
      '/custom-fields',
      authRequired,
      requirePermission('system', 'custom'),
      customField.create
    );
    router.put(
      '/custom-fields/:id',
      authRequired,
      requirePermission('system', 'custom'),
      customField.update
    );
    router.delete(
      '/custom-fields/:id',
      authRequired,
      requirePermission('system', 'custom'),
      customField.remove
    );

    // P2.3 Excel 批量导入（客户/供应商/订单）
    // 模板下载用对应模块 read 权限，导入写入用 create 权限；复用 uploadMemory（内存 10MB）
    router.get(
      '/import/templates/:biz',
      authRequired,
      importCtrl.importGuard('read'),
      importCtrl.template
    );
    router.post(
      '/import/:biz',
      authRequired,
      importCtrl.importGuard('create'),
      uploadMemory.single('file'),
      importCtrl.importFile
    );
    router.get('/containers', guard('order', 'read'), container.list);
    router.get('/containers/:id', guard('order', 'read'), container.get);
    router.delete('/containers/:id', guard('order', 'delete'), container.remove);

    // 放单控制（B8）
    router.get('/release', guard('release', 'read'), release.list);
    router.get('/release/orders/:id', guard('release', 'read'), release.records);
    router.post(
      '/release/batch-approve',
      guard('release', 'approve'),
      validate(S.batchReleaseApprove),
      release.batchApprove
    );
    router.post('/release/:id/approve', guard('release', 'approve'), release.approve);

    // P1-3 HS编码知识库
    router.get('/hs-codes/search', guard('customs', 'read'), hsCode.search);
    router.get('/hs-codes/chapters', guard('customs', 'read'), hsCode.chapters);
    // 汇率管理（多币种：查看/手动维护/刷新/换算）
    router.get('/exchange-rates', guard('finance', 'read'), exchangeRate.list);
    router.post('/exchange-rates/convert', guard('finance', 'read'), exchangeRate.convert);
    router.put('/exchange-rates/:id', guard('finance', 'update'), exchangeRate.update);
    router.post('/exchange-rates', guard('finance', 'update'), exchangeRate.upsert);
    router.post('/exchange-rates/refresh', guard('finance', 'update'), exchangeRate.refresh);

    // P0 借记通知单
    router.get('/debit-notes', guard('finance', 'read'), debitNote.list);
    router.get('/debit-notes/:id', guard('finance', 'read'), debitNote.get);
    router.post(
      '/debit-notes',
      guard('finance', 'create'),
      validate(S.debitNoteCreate),
      debitNote.create
    );
    router.put(
      '/debit-notes/:id',
      guard('finance', 'update'),
      validate(S.debitNoteUpdate),
      debitNote.update
    );
    router.delete(
      '/debit-notes/:id',
      guard('finance', 'delete'),
      requireReauthIfEnabled,
      debitNote.remove
    );
    router.post(
      '/debit-notes/batch-delete',
      guard('finance', 'delete'),
      requireReauthIfEnabled,
      debitNote.batchRemove
    );
    router.post('/debit-notes/batch-update', guard('finance', 'update'), debitNote.batchUpdate);
    router.post('/debit-notes/:id/restore', guard('finance', 'update'), debitNote.restore);

    // P0 提单（主单/分单）
    router.get('/bills-of-lading', guard('order', 'read'), billOfLading.list);
    router.get('/bills-of-lading/:id/house-bls', guard('order', 'read'), billOfLading.houseBls);
    router.get('/bills-of-lading/:id', guard('order', 'read'), billOfLading.get);
    router.post(
      '/bills-of-lading',
      guard('order', 'create'),
      validate(S.blCreate),
      billOfLading.create
    );
    router.put(
      '/bills-of-lading/:id',
      guard('order', 'update'),
      validate(S.blUpdate),
      billOfLading.update
    );
    router.delete(
      '/bills-of-lading/:id',
      guard('order', 'delete'),
      requireReauthIfEnabled,
      billOfLading.remove
    );
    router.post(
      '/bills-of-lading/batch-delete',
      guard('order', 'delete'),
      requireReauthIfEnabled,
      billOfLading.batchRemove
    );
    router.post(
      '/bills-of-lading/batch-update',
      guard('order', 'update'),
      billOfLading.batchUpdate
    );
    router.post('/bills-of-lading/:id/restore', guard('order', 'update'), billOfLading.restore);

    // P3-1 AI深化：智能HS归类 / 客户门户智能客服
    router.post('/ai/hs-classify', guard('customs', 'read'), ai.hsClassify);
    router.post(
      '/portal/ai-support',
      authRequired,
      requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'),
      ai.customerSupport
    );

    // P3-2 预算管理
    router.get('/budgets', guard('budget', 'read'), budget.list);
    router.get('/budgets/:id', guard('budget', 'read'), budget.detail);
    router.post('/budgets', guard('budget', 'create'), budget.create);
    router.post('/budgets/:id/lines', guard('budget', 'update'), budget.addLine);
    router.put('/budgets/:id/lines/:lineId', guard('budget', 'update'), budget.updateLine);
    router.delete('/budgets/:id/lines/:lineId', guard('budget', 'update'), budget.removeLine);
    router.post('/budgets/:id/status', guard('budget', 'update'), budget.transition);
    router.post('/budgets/:id/adjustments', guard('budget', 'update'), budget.createAdjustment);
    router.post(
      '/budgets/adjustments/:adjId/review',
      guard('budget', 'approve'),
      budget.reviewAdjustment
    );

    // P3-3 运维监控（运维中心使用，仅系统管理员）
    router.get(
      '/ops/monitor/snapshot',
      authRequired,
      requirePermission('system', '*'),
      monitor.snapshot
    );
    router.get(
      '/ops/monitor/rules',
      authRequired,
      requirePermission('system', '*'),
      monitor.getRules
    );
    router.put(
      '/ops/monitor/rules',
      authRequired,
      requirePermission('system', '*'),
      monitor.putRules
    );
    router.post(
      '/ops/monitor/escalate/run',
      authRequired,
      requirePermission('system', '*'),
      monitor.runEscalate
    );

    // P3.1 业务规则引擎（DB 化）
    router.get('/business-rules', guard('alert', 'read'), businessRule.list);
    router.get('/business-rules/meta', guard('alert', 'read'), businessRule.meta);
    router.post('/business-rules', guard('alert', 'update'), businessRule.create);
    router.put('/business-rules/:id', guard('alert', 'update'), businessRule.update);
    router.delete('/business-rules/:id', guard('alert', 'update'), businessRule.remove);
    router.post('/business-rules/:id/test', guard('alert', 'update'), businessRule.test);

    // P3.2 流程状态机配置化
    router.get('/workflow/status-options', guard('alert', 'read'), workflow.statusOptions);
    router.get('/workflow/configs', guard('alert', 'read'), workflow.list);
    router.post('/workflow/configs', guard('alert', 'update'), workflow.create);
    router.put('/workflow/configs/:id', guard('alert', 'update'), workflow.update);
    router.delete('/workflow/configs/:id', guard('alert', 'update'), workflow.remove);
    router.post('/workflow/transition', guard('order', 'update'), workflow.doTransition);

    // P3.3 自定义报表
    router.get('/reports/meta', guard('dashboard', 'read'), report.meta);
    router.get('/reports', guard('dashboard', 'read'), report.list);
    router.post('/reports', guard('dashboard', 'update'), report.create);
    router.put('/reports/:id', guard('dashboard', 'update'), report.update);
    router.delete('/reports/:id', guard('dashboard', 'update'), report.remove);
    router.post('/reports/:id/run', guard('dashboard', 'read'), report.run);

    // 免费第三方外部API
    router.get('/external/vessel/:mmsi', guard('track', 'read'), external.vessel);
    router.get('/external/schedule', guard('track', 'read'), external.schedule);
    router.get('/external/rate', guard('finance', 'read'), external.rate);
    router.get('/external/freight-rate', guard('order', 'read'), external.freightRate); // C4 运价

    // 第三方 AI 能力（OpenAI 兼容 / OpenRouter）
    router.get('/ai/status', guard('ai', 'use'), ai.status);
    router.post('/ai/chat', guard('ai', 'use'), ai.chat);
    router.post('/ai/extract', guard('ai', 'use'), ai.extract);
    router.post('/ai/generate', guard('ai', 'use'), ai.generate);
    router.post('/ai/recommend', guard('ai', 'use'), ai.recommend);
    // AI 服务商设置（写入 IntegrationConfig，复用对接管理权限）
    router.get('/ai/settings', guard('ai', 'use'), ai.getSettings);
    router.put('/ai/settings', guard('integration', 'update'), ai.saveSettings);
    router.post('/ai/test', guard('integration', 'update'), ai.test);

    // 邮件监听器设置
    router.get(
      '/email-listener/settings',
      guard('integration', 'update'),
      system.getEmailListenerSettings
    );
    router.put(
      '/email-listener/settings',
      guard('integration', 'update'),
      system.saveEmailListenerSettings
    );

    // 港口主数据：所有登录用户可读取用于业务表单选择；仅公司设置权限可维护。
    router.get('/port-master', portMaster.list);
    router.get('/port-master/:id', portMaster.get);
    router.post(
      '/port-master',
      requirePermission('system', 'company'),
      validate(S.portMasterCreate),
      portMaster.create
    );
    router.put(
      '/port-master/:id',
      requirePermission('system', 'company'),
      validate(S.portMasterUpdate),
      portMaster.update
    );
    router.delete('/port-master/:id', requirePermission('system', 'company'), portMaster.remove);

    // C2 EDI 报文
    router.get('/edi/messages', guard('order', 'read'), edi.list);
    router.post('/edi/send-booking', guard('order', 'update'), edi.sendBooking);
    router.post('/edi/receive', guard('order', 'update'), edi.receive);

    // C5 客户自助门户（只读，customer 角色）
    router.get(
      '/portal/overview',
      authRequired,
      requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'),
      portal.overview
    );
    router.get(
      '/portal/bills',
      authRequired,
      requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'),
      portal.myBills
    );

    // 客户端错误收集
    router.post('/system/client-error', system.clientError);
  },
  services: {},
  events: [],
};
