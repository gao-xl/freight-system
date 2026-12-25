'use strict';

const cron = require('node-cron');
const { Invoice } = require('../../models');
const { logger } = require('../../utils/logger');
const { withAdvisoryLock } = require('../../services/distributedLock');
const { syncIssuingInvoice } = require('./vatInvoiceService');
const { retryPendingWebhooks } = require('./vatWebhookService');

let task = null;
let running = false;

async function runVatSyncTick() {
  if (running) return;
  running = true;
  try {
    await withAdvisoryLock('vat_sync_tick', async () => {
      const issuingList = await Invoice.findAll({
        where: { vatStatus: 'issuing' },
        attributes: ['id', 'invoiceNo'],
        limit: 30,
      });
      for (const inv of issuingList) {
        try {
          await syncIssuingInvoice(inv.id);
        } catch (e) {
          logger.warn(`[VAT-SYNC] 同步开票状态失败 #${inv.id}: ${e.message}`);
        }
      }
      const retried = await retryPendingWebhooks();
      if (issuingList.length || retried) {
        logger.info(
          `[VAT-SYNC] 巡检完成：同步开票中 ${issuingList.length} 张，重试回调 ${retried} 条`
        );
      }
    });
  } catch (e) {
    logger.warn(`[VAT-SYNC] 巡检任务异常: ${e.message}`);
  } finally {
    running = false;
  }
}

function startVatSyncScheduler() {
  if (task) return task;
  if (process.env.VAT_SYNC_AUTO === 'off') return null;
  task = cron.schedule('*/2 * * * *', () => {
    runVatSyncTick().catch(() => {});
  });
  logger.info('[VAT-SYNC] 数电票状态同步与 Webhook 重试调度器已启动 (*/2 * * * *)');
  return task;
}

function stopVatSyncScheduler() {
  if (task) {
    task.stop();
    task = null;
  }
}

module.exports = { startVatSyncScheduler, stopVatSyncScheduler, runVatSyncTick };
