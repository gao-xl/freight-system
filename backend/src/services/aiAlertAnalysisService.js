'use strict';

// Track 2：AI 预警分析服务（辅助型：AI 出建议，人工确认后执行）
// 订阅 alert.created 事件，异步调用 aiService.analyzeAlert 生成处置建议并落库。
// 设计：纯异步、非阻塞；AI 未启用/失败时静默降级，绝不影响预警落库与主流程。

const { logger } = require('../utils/logger');
const { AlertRecord, Order, FinanceRecord } = require('../models');
const aiService = require('./aiService');

// 组装业务上下文：只取关键字段，控制 token 成本，不越过数据隔离边界取全量明细
async function buildContext({ orderId, bookingId, financeId }) {
  const context = {};
  if (orderId) {
    const o = await Order.findByPk(orderId, {
      attributes: [
        'id',
        'orderNo',
        'type',
        'mode',
        'status',
        'originPort',
        'destPort',
        'cargoDesc',
        'cargoWeight',
        'cargoVolume',
        'packageCount',
        'containerNo',
        'etd',
        'eta',
        'cutoffTime',
        'terminal',
        'shipperName',
        'consigneeName',
        'notifyParty',
      ],
    }).catch(() => null);
    if (o) context.order = o.toJSON();
  }
  if (financeId) {
    const f = await FinanceRecord.findByPk(financeId, {
      attributes: [
        'id',
        'orderId',
        'direction',
        'category',
        'description',
        'amount',
        'currency',
        'status',
        'paidAmount',
        'dueDate',
      ],
    }).catch(() => null);
    if (f) context.finance = f.toJSON();
  }
  if (bookingId) context.bookingId = bookingId;
  return context;
}

// 对单条预警执行分析并落库（幂等：已有建议不重复分析）
async function runAnalysis(alert) {
  const context = await buildContext({
    orderId: alert.orderId,
    bookingId: alert.bookingId,
    financeId: alert.financeId,
  });
  const result = await aiService.analyzeAlert(
    { type: alert.type, level: alert.level, title: alert.title, message: alert.message },
    context
  );
  await alert.update({ suggestion: result.suggestion });
  logger.info(`[AI-ALERT] 预警 ${alert.id} 处置建议已生成`, {
    confidence: result.confidence,
    steps: result.steps.length,
  });
  return alert;
}

async function analyzeAlertById(alertId) {
  const alert = await AlertRecord.findByPk(alertId);
  if (!alert) return null;
  if (alert.suggestion) return alert; // 已生成建议，不重复调用 AI
  return runAnalysis(alert);
}

function subscribe() {
  const events = require('./eventBus');
  events.onAsync('alert.created', async ({ payload }) => {
    if (!payload || !payload.alertId) return;
    try {
      await analyzeAlertById(payload.alertId);
    } catch (e) {
      // AI 未启用/调用失败：静默降级为无建议，不影响预警本身
      logger.warn('[AI-ALERT] 预警建议生成失败（降级为无建议）', {
        alertId: payload.alertId,
        message: e.message,
      });
    }
  });
  logger.info('[AI-ALERT] 已订阅 alert.created，将异步生成处置建议');
}

module.exports = { subscribe, analyzeAlertById };
