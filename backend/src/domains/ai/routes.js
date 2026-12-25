'use strict';

const fs = require('fs');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const rateLimit = require('express-rate-limit');
const router = require('express').Router();
const { authRequired, guard } = require('../../middleware/auth');
const { requireModule } = require('../../middleware/moduleGuard');
const adminCtrl = require('./aiAdminController');
const ctrl = require('./aiController');

const UPLOAD_DIR = path.resolve(__dirname, '../../../uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const ALLOWED_EXT = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.xlsx',
  '.xls',
  '.csv',
  '.txt',
]);

const aiUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.bin';
      cb(null, `ai-${uuidv4()}${ext}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (ALLOWED_EXT.has(ext)) return cb(null, true);
    const err = new Error(`AI 识别不支持的文件类型：${ext}`);
    err.status = 400;
    cb(err);
  },
});

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: 'Webhook 投递过于频繁，请稍后重试' },
});

// 公开白名单入口（内部独立校验 Webhook 加密密钥 + 专用限流）
router.post('/ai/webhooks/inbound', webhookLimiter, aiUpload.single('file'), ctrl.inboundWebhook);

// 运行时开关查询（所有登录用户可读）
router.get('/ai/runtime-config', authRequired, ctrl.runtimeConfig);

// 管理员配置：多端点模型池、9 大模块开关、预算与效能看板、别名字典
router.get('/ai/providers', guard('ai', 'manage'), adminCtrl.listProviders);
router.post('/ai/providers', guard('ai', 'manage'), adminCtrl.createProvider);
router.post('/ai/providers/test', guard('ai', 'manage'), adminCtrl.testProvider);
router.put('/ai/providers/:id', guard('ai', 'manage'), adminCtrl.updateProvider);
router.delete('/ai/providers/:id', guard('ai', 'manage'), adminCtrl.deleteProvider);

router.get('/ai/modules', guard('ai', 'manage'), adminCtrl.listModules);
router.put('/ai/modules/:code', guard('ai', 'manage'), adminCtrl.updateModule);

router.get('/ai/analytics', guard('ai', 'manage'), adminCtrl.getAnalytics);
router.get('/ai/aliases', guard('ai', 'manage'), adminCtrl.listAliases);
router.post('/ai/aliases', guard('ai', 'manage'), adminCtrl.saveAlias);
router.delete('/ai/aliases/:id', guard('ai', 'manage'), adminCtrl.deleteAlias);

// 业务员日常作业入口（全局 ai_copilot 模块关闭时统一拦截 403 MODULE_DISABLED）
router.post(
  '/ai/extract',
  requireModule('ai_copilot'),
  guard('ai', 'use'),
  aiUpload.single('file'),
  ctrl.extract
);
router.post(
  '/ai/inbox/upload',
  requireModule('ai_copilot'),
  guard('ai', 'use'),
  aiUpload.array('files', 10),
  ctrl.inboxUpload
);
router.post(
  '/ai/cross-check',
  requireModule('ai_copilot'),
  guard('ai', 'use'),
  aiUpload.single('file'),
  ctrl.crossCheck
);
router.post(
  '/ai/finance/reconcile-ap',
  requireModule('ai_copilot'),
  guard('ai', 'use'),
  guard('finance', 'read'),
  aiUpload.single('file'),
  ctrl.reconcileAp
);
router.post('/ai/ops-comm', requireModule('ai_copilot'), guard('ai', 'use'), ctrl.opsComm);

// 待确认草稿队列（字面量路由先于 :id 参数路由）
router.get('/ai/tasks', guard('ai', 'use'), ctrl.listTasks);
router.get('/ai/tasks/:id', guard('ai', 'use'), ctrl.getTask);
router.post('/ai/tasks/:id/confirm', guard('ai', 'use'), ctrl.confirmTask);
router.post('/ai/tasks/:id/reject', guard('ai', 'use'), ctrl.rejectTask);

module.exports = router;
