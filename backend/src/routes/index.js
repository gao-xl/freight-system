const router = require('express').Router();
const { authRequired, requirePermission, requireRole, guard, requireReauthIfEnabled, denyApiKeyAuth, forcePasswordChange } = require('../middleware/auth');
const { dataScope } = require('../middleware/dataScope');
const { validate } = require('../middleware/validate');
const { uploadMemory } = require('../middleware/upload');
const { demoGuard } = require('../middleware/demoGuard');

// 全局中间件
router.use(authRequired, demoGuard, dataScope, forcePasswordChange);

// 模块路由
router.use('/', require('./auth'));
router.use('/', require('./order'));
router.use('/', require('./customer'));
router.use('/', require('./finance'));
router.use('/', require('./quotation'));
router.use('/', require('./system'));
router.use('/', require('./integration'));
router.use('/api-keys', require('./apiKey'));

module.exports = router;
