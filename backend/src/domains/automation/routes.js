'use strict';

const router = require('express').Router();
const { guard } = require('../../middleware/auth');
const ctrl = require('./automationController');

// 字面量路由优先于 :code 参数路由
router.get('/automation/rules', guard('automation', 'read'), ctrl.listRules);
router.put('/automation/rules/:code', guard('automation', 'manage'), ctrl.updateRule);
router.post('/automation/rules/:code/run', guard('automation', 'manage'), ctrl.runRuleNow);
router.get('/automation/logs', guard('automation', 'read'), ctrl.listLogs);
router.get('/automation/channels', guard('automation', 'manage'), ctrl.getChannels);
router.put('/automation/channels', guard('automation', 'manage'), ctrl.saveChannels);
router.post('/automation/channels/test', guard('automation', 'manage'), ctrl.testChannels);

module.exports = router;
