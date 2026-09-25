'use strict';

// customer 模块 —— 路由收敛（架构 P1-1）：
// 从 routes/index.js 迁出完整客户域路由（CRUD / 联系人 / 跟进 / 附件 / 回收站 / 导入），
// 守卫与校验与迁移前完全等价。
const { guard, authRequired, requireRole } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { uploadMemory } = require('../../middleware/upload');
const S = require('../../validation/schemas');
const { Customer } = require('../../models');
const customerController = require('../../controllers/customerController');
const customerAttachment = require('../../controllers/customerAttachmentController');
const portalSubscription = require('../../controllers/portalSubscriptionController'); // P2-4 客户通知订阅偏好
const customField = require('../../controllers/customFieldController');

const cfCustomer = customField.customFieldValues('customer', Customer);

module.exports = {
  name: 'customer',
  title: '客户管理',
  dependencies: [],
  models: [],
  routes(router) {
    const g = (...args) => guard('customer', ...args);
    // 自定义字段值读写（按客户实体，L2 修复守卫）。迁移前位于独立路由文件先于模块主体注册，
    // 须保持在该位置以维持与 /customers/contacts/:contactId 的精确定序。
    router.get('/customers/:id/custom-fields', g('read'), cfCustomer.getValues);
    router.put('/customers/:id/custom-fields', g('update'), cfCustomer.updateValues);
    // 静态路径须先于 /customers/:id 注册，避免被 :id 捕获
    router.get('/customers', g('read'), customerController.list);
    router.get('/customers/stats', g('read'), customerController.stats);
    router.get('/customers/pending-follows', g('read'), customerController.pendingFollows);
    router.get('/customers/import-template', g('read'), customerController.importTemplate);
    router.post(
      '/customers/import',
      g('create'),
      uploadMemory.single('file'),
      customerController.importExcel
    );
    router.post('/customers/batch-delete', g('delete'), customerController.batchRemove);
    router.post('/customers/batch-update', g('update'), customerController.batchUpdate);
    router.post('/customers/:id/restore', g('update'), customerController.restore); // U5 回收站恢复
    router.get('/customers/:id', g('read'), customerController.get);
    router.get('/customers/:id/overview', g('read'), customerController.overview); // N4 客户360°
    // P1 多联系人
    router.get('/customers/:id/contacts', g('read'), customerController.listContacts);
    router.post('/customers/:id/contacts', g('update'), customerController.createContact);
    router.put('/customers/contacts/:contactId', g('update'), customerController.updateContact);
    router.delete('/customers/contacts/:contactId', g('delete'), customerController.removeContact);
    // P1 客户附件
    router.get('/customers/:id/attachments', g('read'), customerAttachment.list);
    router.post(
      '/customers/:id/attachments',
      g('update'),
      customerAttachment.upload.single('file'),
      customerAttachment.create
    );
    router.get('/customers/attachments/:id/download', g('read'), customerAttachment.download);
    router.delete('/customers/attachments/:id', g('delete'), customerAttachment.remove);
    // 跟进记录
    router.get('/customers/:id/follows', g('read'), customerController.listFollows);
    router.post(
      '/customers/:id/follows',
      g('update'),
      validate(S.followCreate),
      customerController.createFollow
    );
    router.put(
      '/customers/follows/:followId',
      g('update'),
      validate(S.followUpdate),
      customerController.updateFollow
    );
    router.delete('/customers/follows/:followId', g('delete'), customerController.removeFollow);
    router.post('/customers', g('create'), validate(S.customerCreate), customerController.create);
    router.put(
      '/customers/:id',
      g('update'),
      validate(S.customerUpdate),
      customerController.update
    );
    router.delete('/customers/:id', g('delete'), customerController.remove);

    // P2-4 客户通知订阅偏好（仅本客户，customerId 隔离）
    const portalRole = requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer');
    router.get(
      '/portal/subscriptions',
      authRequired,
      portalRole,
      portalSubscription.getSubscriptions
    );
    router.put(
      '/portal/subscriptions',
      authRequired,
      portalRole,
      portalSubscription.upsertSubscriptions
    );
  },
  services: {},
  menu: { path: '/customers', icon: 'User', permission: 'customer:read' },
  events: ['customer.created', 'customer.updated', 'customer.deleted', 'customer.followed'],
};
