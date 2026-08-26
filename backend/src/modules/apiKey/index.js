'use strict';

// apiKey 模块 —— 路由收敛（架构 P1-4）：从 routes/apiKey.js 迁出接口密钥管理路由。
//
// 原挂载点 router.use('/api-keys', apiKeyRoutes)，收敛后路径补全 /api-keys 前缀；
// 父路由已统一套上 authRequired + dataScope，此处只补权限与密钥自管理限制。
//
// 两道额外闸门：
//   requirePermission('system','apikey')  只有拿到该权限点的角色能管密钥
//   denyApiKeyAuth                        禁止用密钥管理密钥，否则一把密钥能自我繁殖，
//                                         管理员就失去了对密钥生命周期的控制
const { requirePermission, denyApiKeyAuth } = require('../../middleware/auth');
const { ApiKey } = require('../../models');
const apiKey = require('../../controllers/apiKeyController');

module.exports = {
  name: 'apiKey',
  title: '接口密钥',
  dependencies: ['auth'],
  models: [ApiKey],
  routes(router) {
    const adminOnly = [denyApiKeyAuth, requirePermission('system', 'apikey')];
    router.get('/api-keys', adminOnly, apiKey.list);
    router.post('/api-keys', adminOnly, apiKey.create);
    router.delete('/api-keys/:id', adminOnly, apiKey.remove);
  },
  services: {},
  events: [],
};
