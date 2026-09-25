'use strict';

// integration 模块 —— 路由收敛（架构 P1-3）：从 routes/integration.js 迁出全部对接域路由，
// 与迁移前守卫/校验/注册顺序等价（含消息中心、看板、待办、邮件建单、预警、打印模板）。
const { authRequired, requirePermission, guard } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const S = require('../../validation/schemas');
const { IntegrationConfig, EdiMessage, ExchangeRate } = require('../../models');

const integration = require('../../controllers/integrationController');
const dashboard = require('../../controllers/dashboardController');
const alert = require('../../controllers/alertController');
const message = require('../../controllers/messageController'); // F6 统一消息中心
const print = require('../../controllers/printTemplateController');
const task = require('../../controllers/taskController');
const emailTask = require('../../controllers/emailTaskController'); // F1 邮件自动建单：确认队列
const port = require('../../controllers/portController');
const batch = require('../../controllers/batchController'); // P1-2 批量操作
const gateway = require('../../controllers/gatewayController'); // P2-1 API 集成网关
const gatewayClient = require('../../controllers/integrationClientController'); // P2-1 外部调用方注册

module.exports = {
  name: 'integration',
  title: '外部对接',
  dependencies: ['order'],
  models: [IntegrationConfig, EdiMessage, ExchangeRate],
  routes(router) {
    // F6 统一消息中心：站内消息（数据隔离只看自己的）
    router.get('/messages', message.list);
    router.get('/messages/unread-count', message.unreadCount);
    router.post('/messages/:id/read', message.read);
    router.post('/messages/read-all', message.readAll);

    // 看板
    router.get('/dashboard', guard('dashboard', 'read'), dashboard.dashboard);
    router.get('/dashboard/order-status', guard('dashboard', 'read'), dashboard.orderStatusDist);
    router.get('/dashboard/mode-dist', guard('dashboard', 'read'), dashboard.modeDist);
    router.get('/dashboard/recent-orders', guard('dashboard', 'read'), dashboard.recentOrders);
    router.get('/dashboard/metrics', guard('dashboard', 'read'), dashboard.metrics);
    router.get('/dashboard/aging', guard('dashboard', 'read'), dashboard.aging);
    router.get(
      '/dashboard/sales-performance',
      guard('dashboard', 'read'),
      dashboard.salesPerformance
    );
    router.get('/dashboard/team-workload', guard('dashboard', 'read'), dashboard.teamWorkload); // F9 团队工作量

    // 待办任务中心（A4）——聚合各业务模块，登录用户即可访问
    router.get('/tasks/todo', authRequired, task.todo);

    // F1 邮件自动建单：收件解析确认队列（run 必须先于 :id 注册，避免路径段被吞）
    router.get('/emails/tasks', guard('order', 'read'), emailTask.list);
    router.post('/emails/tasks/run', guard('integration', 'update'), emailTask.run);
    router.get('/emails/tasks/:id', guard('order', 'read'), emailTask.detail);
    router.post(
      '/emails/tasks/:id/confirm',
      guard('order', 'create'),
      validate(S.emailTaskConfirm),
      emailTask.confirm
    );
    router.post('/emails/tasks/:id/ignore', guard('order', 'update'), emailTask.ignore);

    // 外部系统对接
    // 注意：所有具体路径（registry/trigger/gateway*/clients*）必须先于 /integrations/:id 注册，
    // 否则 /integrations/clients 等会被 :id 段吞掉，导致按 'clients' 作整数 id 查库而抛错/崩溃。
    router.get('/integrations', guard('integration', 'read'), integration.list);
    router.get('/integrations/registry', guard('integration', 'read'), integration.registry);
    router.post('/integrations/trigger', guard('integration', 'trigger'), integration.trigger);

    // P2-1 API 集成网关：手动调用 / 日志查询 / 运行态概览
    router.post('/integrations/gateway/send', guard('integration', 'trigger'), gateway.invoke);
    router.get('/integrations/gateway/logs', guard('integration', 'read'), gateway.logs);
    router.get('/integrations/gateway/status', guard('integration', 'read'), gateway.status);

    // P2-1 外部调用方（入站回调渠道）注册管理
    router.get('/integrations/clients', guard('integration', 'read'), gatewayClient.list);
    router.post('/integrations/clients', guard('integration', 'update'), gatewayClient.create);
    router.put('/integrations/clients/:id', guard('integration', 'update'), gatewayClient.update);
    router.delete(
      '/integrations/clients/:id',
      guard('integration', 'update'),
      gatewayClient.remove
    );

    router.get('/integrations/:id', guard('integration', 'read'), integration.get);
    router.post('/integrations', guard('integration', 'update'), integration.create);
    router.put('/integrations/:id', guard('integration', 'update'), integration.update);
    router.delete('/integrations/:id', guard('integration', 'update'), integration.remove);

    // 预警中心
    router.get('/alerts', guard('alert', 'read'), alert.list);
    router.post('/alerts/run', guard('alert', 'read'), alert.run);
    router.post('/alerts/:id/resolve', guard('alert', 'update'), alert.handle);
    router.post('/alerts/:id/ignore', guard('alert', 'update'), alert.handle);

    // C1 港口官方平台
    router.get('/ports', guard('track', 'read'), port.ports);
    router.get('/ports/query', guard('track', 'read'), port.query);
    router.post('/ports/query', guard('track', 'read'), port.query);
    router.post('/ports/report', guard('track', 'update'), port.report);

    // 打印模板
    router.get('/print-templates', guard('print', 'read'), print.list);
    router.get('/print-templates/fields/:docType', guard('print', 'read'), print.fields);
    router.post('/print-templates', guard('print', 'create'), print.create);
    router.post('/print-templates/:id/copy', guard('print', 'create'), print.copy);
    router.put('/print-templates/:id/default', guard('print', 'update'), print.setDefault);
    router.post('/print-templates/:id/preview', guard('print', 'read'), print.preview);
    router.get('/print-templates/:id', guard('print', 'read'), print.get);
    router.put('/print-templates/:id', guard('print', 'update'), print.update);
    router.delete('/print-templates/:id', guard('print', 'delete'), print.remove);
    // 打印渲染（PDF/HTML）
    router.get('/print/:docType/:bizId', guard('print', 'read'), print.print);
    router.post('/batch/print', authRequired, requirePermission('print', 'read'), batch.batchPrint);
  },
  services: {},
  menu: { path: '/integrations', icon: 'Connection', permission: 'integration:read' },
  events: [],
};
