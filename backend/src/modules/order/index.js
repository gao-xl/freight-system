'use strict';

// order 模块 —— 路由收敛（架构 P1-3）：从 routes/order.js 迁出全部订单域路由，
// 与迁移前守卫/校验/注册顺序等价（含场站、客户门户、批量操作、报关单申报）。
const {
  authRequired,
  requirePermission,
  requireRole,
  guard,
  requireReauthIfEnabled,
} = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const { Order, OrderContainer, OrderNode, ReleaseRecord, Booking } = require('../../models');

const order = require('../../controllers/orderController');
const yard = require('../../controllers/yardController');
const release = require('../../controllers/releaseController');
const portal = require('../../controllers/portalController');
const customField = require('../../controllers/customFieldController');
const flow = require('../../controllers/flowController');
const container = require('../../controllers/containerController');
const billOfLading = require('../../controllers/billOfLadingController'); // P0 提单
const batch = require('../../controllers/batchController'); // P1-2 批量操作
const customsSync = require('../../controllers/customsSyncController'); // P2-2 报关单申报/查询

const cfOrder = customField.customFieldValues('order', Order);
const cfBooking = customField.customFieldValues('booking', Booking);

module.exports = {
  name: 'order',
  title: '订单管理',
  dependencies: ['customer', 'supplier'],
  models: [Order, OrderContainer, OrderNode, ReleaseRecord],
  routes(router) {
    router.get('/orders/:id/nodes', guard('order', 'read'), flow.orderNodes);
    router.put('/orders/:id/nodes/:nodeCode', guard('order', 'update'), flow.updateOrderNode);

    // B4 自定义字段值读写（按业务实体）
    // L2 修复：读写接口补上对应模块的权限守卫，防止任意登录用户（含只读角色）改写业务记录自定义字段
    router.get('/orders/:id/custom-fields', guard('order', 'read'), cfOrder.getValues);
    router.put('/orders/:id/custom-fields', guard('order', 'update'), cfOrder.updateValues);
    router.get('/bookings/:id/custom-fields', guard('booking', 'read'), cfBooking.getValues);
    router.put('/bookings/:id/custom-fields', guard('booking', 'update'), cfBooking.updateValues);

    // 订单
    router.get('/orders', guard('order', 'read'), order.list);
    router.get('/orders/export', guard('order', 'read'), order.exportExcel);
    router.get('/orders/profit-summary', guard('finance', 'read'), order.profitSummary);
    router.post('/orders/batch-delete', guard('order', 'delete'), order.batchRemove);
    router.post('/orders/batch-update', guard('order', 'update'), order.batchUpdate);
    router.post('/orders/batch-advance', guard('order', 'update'), order.batchAdvance);
    router.post('/orders/batch-status', guard('order', 'update'), order.batchStatus);
    router.post('/orders/:id/restore', guard('order', 'update'), order.restore); // U5 回收站恢复
    router.get('/orders/:id/detail', guard('order', 'read'), order.detail);
    router.get('/orders/:id/timeline', guard('order', 'read'), order.timeline);
    router.get('/orders/:id/flow', guard('order', 'read'), order.flow); // A6 业务节点流转
    router.post('/orders/:id/advance', guard('order', 'update'), order.advance); // A6 手动推进节点
    router.get('/orders/:id/profit', guard('finance', 'read'), order.profit);
    router.get('/orders/:id', guard('order', 'read'), order.get);
    router.post('/orders', guard('order', 'create'), validate(S.orderCreate), order.create);
    router.put('/orders/:id', guard('order', 'update'), validate(S.orderUpdate), order.update);
    router.delete('/orders/:id', guard('order', 'delete'), requireReauthIfEnabled, order.remove);

    // C6 一单多箱
    router.get('/orders/:orderId/containers', guard('order', 'read'), container.listByOrder);
    router.put(
      '/orders/:orderId/containers',
      guard('order', 'update'),
      validate(S.containerSave),
      container.saveByOrder
    );
    router.post('/orders/:id/release', guard('release', 'create'), release.apply);
    router.get('/orders/:orderId/bills-of-lading', guard('order', 'read'), billOfLading.byOrder);

    // P2-2 报关单申报/状态查询（海关单一窗口）
    router.post('/customs-declarations/:id/submit', guard('customs', 'update'), customsSync.submit);
    router.get(
      '/customs-declarations/:id/sync-status',
      guard('customs', 'read'),
      customsSync.query
    );

    // 场站信息查询
    router.get('/yards', guard('yard', 'read'), yard.yards);
    router.get('/yards/status', guard('yard', 'read'), yard.status);
    router.get('/yards/records', guard('yard', 'read'), yard.records);
    router.post('/yards/query', guard('yard', 'update'), yard.query);
    router.post('/yards/records', guard('yard', 'update'), yard.manualCreate);
    router.post('/yards', guard('yard', 'update'), yard.create); // 新增场站名录
    router.get('/yards/:id', guard('yard', 'read'), yard.get);
    router.put('/yards/:id', guard('yard', 'update'), yard.update); // 人工录入/修正/名录编辑
    router.delete('/yards/:id', guard('yard', 'update'), yard.remove);

    // 客户门户
    const portalRole = requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer');
    router.get('/portal/orders', authRequired, portalRole, portal.myOrders);
    router.get('/portal/orders/:id', authRequired, portalRole, portal.orderDetail);
    /**
     * @openapi
     * /api/portal/orders/{id}/invoices/{invoiceId}/download:
     *   get:
     *     tags: [客户门户]
     *     summary: 下载账单 PDF（发票/费用通知单）
     *     description: 仅本客户订单的账单可下载。invoiceId 可为发票（Invoice）或应收费用行（FinanceRecord），
     *       分别渲染发票/费用通知单 PDF；非本客户订单/账单返回 404。
     *     security: [{ bearerAuth: [] }]
     *     parameters:
     *       - { name: id, in: path, required: true, schema: { type: integer }, description: 订单 id }
     *       - { name: invoiceId, in: path, required: true, schema: { type: integer }, description: 发票 id }
     *     responses:
     *       200:
     *         description: PDF 文件流
     *         content: { application/pdf: { schema: { type: string, format: binary } } }
     *       401: { description: 未登录 }
     *       404: { description: 订单或账单不存在或无权访问 }
     */
    router.get(
      '/portal/orders/:id/invoices/:invoiceId/download',
      authRequired,
      portalRole,
      portal.downloadInvoice
    );
    /**
     * @openapi
     * /api/portal/orders/{id}/documents/{docId}/download:
     *   get:
     *     tags: [客户门户]
     *     summary: 下载提单 PDF
     *     description: 仅本客户订单的提单（bl/packing_list/order 单据）可下载，非本客户订单一律 404。
     *     security: [{ bearerAuth: [] }]
     *     parameters:
     *       - { name: id, in: path, required: true, schema: { type: integer }, description: 订单 id }
     *       - { name: docId, in: path, required: true, schema: { type: integer }, description: 单证 id }
     *     responses:
     *       200:
     *         description: PDF 文件流
     *         content: { application/pdf: { schema: { type: string, format: binary } } }
     *       401: { description: 未登录 }
     *       404: { description: 订单或单证不存在或无权访问 }
     */
    router.get(
      '/portal/orders/:id/documents/:docId/download',
      authRequired,
      portalRole,
      portal.downloadDocument
    );
    /**
     * @openapi
     * /api/portal/orders/{id}/si:
     *   post:
     *     tags: [客户门户]
     *     summary: 在线补料（SI）提交
     *     description: 客户提交提单补料字段，写入订单并记录补料状态，操作员可见。契约字段：shipper/consignee/notifyParty/marksNumbers/cargoDesc/remark。
     *     security: [{ bearerAuth: [] }]
     *     parameters:
     *       - { name: id, in: path, required: true, schema: { type: integer }, description: 订单 id }
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             properties:
     *               shipper: { type: string, description: 发货人（名称与地址） }
     *               consignee: { type: string, description: 收货人（名称与地址） }
     *               notifyParty: { type: string, description: 通知方 }
     *               marksNumbers: { type: string, description: 唛头/件数 }
     *               cargoDesc: { type: string, description: 货描 }
     *               remark: { type: string, description: 备注 }
     *     responses:
     *       200:
     *         description: 补料已提交
     *       401: { description: 未登录 }
     *       404: { description: 订单不存在或无权访问 }
     */
    router.post(
      '/portal/orders/:id/si',
      authRequired,
      portalRole,
      validate(S.portalSi),
      portal.submitSi
    );

    // P1-2 批量操作
    router.post(
      '/batch/bookings',
      authRequired,
      requirePermission('booking', 'create'),
      batch.batchBooking
    );
  },
  services: {},
  menu: { path: '/orders', icon: 'Document', permission: 'order:read' },
  events: ['order.created', 'order.updated', 'order.deleted', 'order.transitioned'],
};
