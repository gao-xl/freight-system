'use strict';

const router = require('express').Router();
const {
  authRequired,
  requirePermission,
  guard,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');

const order = require('../../controllers/orderController');
const bookingController = require('../../controllers/bookingController');
const customsController = require('../../controllers/customsController');
const release = require('../../controllers/releaseController');
const flow = require('../../controllers/flowController');
const container = require('../../controllers/containerController');
const billOfLading = require('../../controllers/billOfLadingController');
const batch = require('../../controllers/batchController');
const portMaster = require('../../controllers/portMasterController');

// 订单主流程（静态路由先于 :id）
router.get('/orders', guard('order', 'read'), order.list);
router.get('/orders/export', guard('order', 'read'), order.exportExcel);
router.get('/orders/profit-summary', guard('finance', 'read'), order.profitSummary);
router.post('/orders/batch-delete', guard('order', 'delete'), order.batchRemove);
router.post('/orders/batch-update', guard('order', 'update'), order.batchUpdate);
router.post('/orders/batch-advance', guard('order', 'update'), order.batchAdvance);
router.post('/orders/batch-status', guard('order', 'update'), order.batchStatus);

router.get('/orders/:id/nodes', guard('order', 'read'), flow.orderNodes);
router.put('/orders/:id/nodes/:nodeCode', guard('order', 'update'), flow.updateOrderNode);
router.post('/orders/:id/duplicate', guard('order', 'create'), order.duplicate);
router.post('/orders/:id/restore', guard('order', 'update'), order.restore);
router.get('/orders/:id/detail', guard('order', 'read'), order.detail);
router.get('/orders/:id/timeline', guard('order', 'read'), order.timeline);
router.get('/orders/:id/flow', guard('order', 'read'), order.flow);
router.post('/orders/:id/advance', guard('order', 'update'), order.advance);
router.get('/orders/:id/profit', guard('finance', 'read'), order.profit);
router.get('/orders/:id', guard('order', 'read'), order.get);
router.post('/orders', guard('order', 'create'), validate(S.orderCreate), order.create);
router.put('/orders/:id', guard('order', 'update'), validate(S.orderUpdate), order.update);
router.delete('/orders/:id', guard('order', 'delete'), requireReauthIfEnabled, order.remove);

// 一单多箱
router.get('/orders/:orderId/containers', guard('order', 'read'), container.listByOrder);
router.put(
  '/orders/:orderId/containers',
  guard('order', 'update'),
  validate(S.containerSave),
  container.saveByOrder
);
router.get('/containers', guard('order', 'read'), container.list);
router.get('/containers/:id', guard('order', 'read'), container.get);
router.delete('/containers/:id', guard('order', 'delete'), container.remove);

// 放单管理
router.post('/orders/:id/release', guard('release', 'create'), release.apply);
router.post(
  '/orders/:id/release/revoke',
  guard('release', 'approve'),
  requireReauthIfEnabled,
  validate(S.releaseRevoke),
  release.revoke
);
router.post(
  '/orders/:id/release/deliver',
  guard('release', 'create'),
  validate(S.releaseDeliver),
  release.deliver
);
router.get('/release', guard('release', 'read'), release.list);
router.get('/release/orders/:id', guard('release', 'read'), release.records);
router.post(
  '/release/batch-approve',
  guard('release', 'approve'),
  validate(S.batchReleaseApprove),
  release.batchApprove
);
router.post('/release/:id/approve', guard('release', 'approve'), release.approve);

// 提单（主单/分单）
router.get('/orders/:orderId/bl-defaults', guard('order', 'read'), billOfLading.defaultsByOrder);
router.get('/orders/:orderId/bills-of-lading', guard('order', 'read'), billOfLading.byOrder);
router.get('/bills-of-lading', guard('order', 'read'), billOfLading.list);
router.post(
  '/bills-of-lading/batch-delete',
  guard('order', 'delete'),
  requireReauthIfEnabled,
  billOfLading.batchRemove
);
router.post('/bills-of-lading/batch-update', guard('order', 'update'), billOfLading.batchUpdate);
router.get('/bills-of-lading/:id/house-bls', guard('order', 'read'), billOfLading.houseBls);
router.post('/bills-of-lading/:id/restore', guard('order', 'update'), billOfLading.restore);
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

// 订舱
const bg = (...args) => guard('booking', ...args);
router.get('/bookings', bg('read'), bookingController.list);
router.get('/bookings/:id', bg('read'), bookingController.get);
router.post('/bookings', bg('create'), validate(S.bookingCreate), bookingController.create);
router.put('/bookings/:id', bg('update'), validate(S.bookingUpdate), bookingController.update);
router.post('/bookings/:id/restore', bg('update'), bookingController.restore);
router.post('/bookings/:id/copy', bg('create'), bookingController.copy);
router.delete('/bookings/:id', bg('delete'), bookingController.remove);
router.post(
  '/batch/bookings',
  authRequired,
  requirePermission('booking', 'create'),
  batch.batchBooking
);

// 报关
const cg = (...args) => guard('customs', ...args);
router.get('/customs', cg('read'), customsController.list);
router.get('/customs/:id', cg('read'), customsController.get);
router.post('/customs', cg('create'), validate(S.customsCreate), customsController.create);
router.put('/customs/:id', cg('update'), validate(S.customsUpdate), customsController.update);
router.delete('/customs/:id', cg('delete'), customsController.remove);

// 流程节点模板 & 港口主数据
router.get('/flow-nodes', guard('order', 'read'), flow.listFlowNodes);
router.put('/flow-nodes/:id', guard('order', 'update'), flow.updateFlowNode);
router.get('/flow-stats', guard('dashboard', 'read'), flow.flowStats);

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

module.exports = router;
