'use strict';

const path = require('path');
const multer = require('multer');
const os = require('os');
const router = require('express').Router();
const {
  authRequired,
  requirePermission,
  guard,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { enforceUploadedFileMagic } = require('../../utils/fileMagic');
const S = require('../../validation/schemas');

const dashboard = require('../../controllers/dashboardController');
const role = require('../../controllers/roleController');
const system = require('../../controllers/systemController');
const group = require('../../controllers/groupController');
const company = require('../../controllers/companyController');
const searchCtrl = require('../../controllers/searchController');
const numberSegment = require('../../controllers/numberSegmentController');
const onboarding = require('../../controllers/onboardingController');
const backupCtrl = require('../../controllers/backupController');
const uiConfigCtrl = require('../../controllers/uiConfigController');
const workbenchCtrl = require('../../controllers/workbenchController');
const licenseCtrl = require('../../controllers/licenseController');

// 备份恢复上传：落盘到系统临时目录，仅接受 pg_dump tar 与 SQL 格式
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
    filename: (req, file, cb) => {
      const safeName = path
        .basename(String((file && file.originalname) || 'backup.sql'))
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `freight-restore-${Date.now()}-${safeName || 'backup.sql'}`);
    },
  }),
  limits: { fileSize: 512 * 1024 * 1024 },
  fileFilter: restoreFileFilter,
});

// 驾驶舱看板
router.get('/dashboard', guard('dashboard', 'read'), dashboard.dashboard);
router.get('/dashboard/order-status', guard('dashboard', 'read'), dashboard.orderStatusDist);
router.get('/dashboard/mode-dist', guard('dashboard', 'read'), dashboard.modeDist);
router.get('/dashboard/recent-orders', guard('dashboard', 'read'), dashboard.recentOrders);
router.get('/dashboard/metrics', guard('dashboard', 'read'), dashboard.metrics);
router.get('/dashboard/aging', guard('dashboard', 'read'), dashboard.aging);
router.get('/dashboard/sales-performance', guard('dashboard', 'read'), dashboard.salesPerformance);
router.get('/dashboard/team-workload', guard('dashboard', 'read'), dashboard.teamWorkload);

// v1.2 五大岗位工作台聚合接口 & 双层模块装配中心配置
router.get('/workbench/:roleCode', authRequired, workbenchCtrl.getWorkbench);
router.get('/system/ui-config', authRequired, uiConfigCtrl.getConfig);
router.put(
  '/system/ui-config/modules',
  authRequired,
  requirePermission('system', '*'),
  uiConfigCtrl.updateModules
);
router.put(
  '/system/ui-config/roles/:code',
  authRequired,
  requirePermission('system', '*'),
  uiConfigCtrl.updateRoleConfig
);
router.post(
  '/system/ui-config/reset',
  authRequired,
  requirePermission('system', '*'),
  uiConfigCtrl.resetConfig
);

// 初始化与引导（init-status / setup-admin 为公开端点，由全局中间件白名单放行）
router.get('/system/init-status', onboarding.initStatus);
router.post('/system/setup-admin', onboarding.setupAdmin);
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
router.get('/onboarding/status', authRequired, onboarding.status);
router.get(
  '/onboarding/config',
  authRequired,
  requirePermission('system', '*'),
  onboarding.getConfig
);
router.put(
  '/onboarding/company',
  authRequired,
  requirePermission('system', '*'),
  onboarding.saveCompany
);
router.put(
  '/onboarding/finance-presets',
  authRequired,
  requirePermission('system', '*'),
  onboarding.saveFinancePresets
);
router.post(
  '/onboarding/complete',
  authRequired,
  requirePermission('system', '*'),
  onboarding.complete
);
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
router.post(
  '/onboarding/wizard/done',
  authRequired,
  requirePermission('system', '*'),
  onboarding.wizardDone
);

// 系统健康、默认设置、安全与备份
router.get('/system/health', authRequired, requirePermission('system', '*'), system.health);
router.post(
  '/system/security-check',
  authRequired,
  requirePermission('system', '*'),
  system.securityCheck
);
router.get('/system/defaults', authRequired, system.getDefaults);
router.get('/system/capabilities', authRequired, system.capabilities);
router.put('/system/defaults', authRequired, requirePermission('system', '*'), system.putDefaults);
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
  requireReauthIfEnabled,
  system.putSecuritySettings
);
router.get(
  '/system/alert-config',
  authRequired,
  requirePermission('system', '*'),
  system.getAlertConfig
);
router.put(
  '/system/alert-config',
  authRequired,
  requirePermission('system', '*'),
  system.putAlertConfig
);
router.post(
  '/system/alert-config/test',
  authRequired,
  requirePermission('system', '*'),
  system.testAlertConfig
);
router.post('/system/smtp-test', authRequired, requirePermission('system', '*'), system.smtpTest);
router.post('/system/backup', authRequired, requirePermission('system', '*'), backupCtrl.backup);
router.get('/system/backup/list', authRequired, requirePermission('system', '*'), backupCtrl.list);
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
  enforceUploadedFileMagic,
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
  requireReauthIfEnabled,
  restoreUpload.single('file'),
  enforceUploadedFileMagic,
  backupCtrl.restore
);
router.post('/system/client-error', system.clientError);

// 全局搜索
router.get('/search', searchCtrl.search);

// RBAC 权限、角色、用户与小组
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

// 发票号段管理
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

// 小组管理
router.get('/groups', authRequired, requirePermission('system', 'group'), group.list);
router.get('/groups/members', authRequired, requirePermission('system', 'group'), group.members);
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

// 公司信息/部门/银行账号/开票抬头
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
  requireReauthIfEnabled,
  company.createAccount
);
router.put(
  '/company-accounts/:id',
  authRequired,
  requirePermission('system', 'company'),
  requireReauthIfEnabled,
  company.updateAccount
);
router.delete(
  '/company-accounts/:id',
  authRequired,
  requirePermission('system', 'company'),
  requireReauthIfEnabled,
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

// 商业授权（离线 Ed25519 License 查看 / 激活 / 恢复社区版）
router.get('/system/license', authRequired, licenseCtrl.getStatus);
router.post(
  '/system/license/activate',
  authRequired,
  requirePermission('system', '*'),
  licenseCtrl.activate
);
router.delete(
  '/system/license',
  authRequired,
  requirePermission('system', '*'),
  licenseCtrl.remove
);
router.get(
  '/system/diagnostics/byok',
  authRequired,
  requirePermission('system', '*'),
  system.byokDiagnostics
);
router.get(
  '/system/diagnostics/bundle',
  authRequired,
  requirePermission('system', '*'),
  system.supportBundle
);

module.exports = router;
