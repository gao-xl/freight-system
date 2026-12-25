const fs = require('fs');
const path = require('path');
const cron = require('node-cron');
const { Op } = require('sequelize');
const {
  AuditLog,
  AiResultCache,
  AiTask,
  Session,
  AlertDispatchLog,
  AutomationRunLog,
} = require('../models');
const config = require('../config');
const { withAdvisoryLock } = require('./distributedLock');
const { logger } = require('../utils/logger');

// 数据保留策略：每日清理过期的审计日志，防止 AuditLogs 无限增长。
// 默认关闭（AUDIT_RETENTION_DAYS=0），避免无意删除审计记录；显式设置天数后启用。
// 属于可逆性差的破坏性清理，故逾期天数、每日执行时间均在配置/注释中明确，便于复核。

const jobs = [];

function stopDataRetention() {
  for (const j of jobs) {
    try {
      j.stop();
    } catch {
      /* 忽略已停止/无效任务 */
    }
  }
  jobs.length = 0;
  logger.info('[RETENTION] 数据保留清理任务已停止');
}

// 清理 createdAt 早于 cutoff 的审计日志；返回删除行数
async function runAuditRetention() {
  const days = config.auditRetentionDays;
  if (!days || days <= 0) {
    logger.info('[RETENTION] 审计日志保留未启用（AUDIT_RETENTION_DAYS=0，跳过）');
    return 0;
  }
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  try {
    const deleted = await AuditLog.destroy({ where: { createdAt: { [Op.lt]: cutoff } } });
    logger.info('[RETENTION] 审计日志清理完成', { olderThanDays: days, deleted });
    return deleted;
  } catch (e) {
    logger.error('[RETENTION] 审计日志清理失败', { message: e.message });
    return 0;
  }
}

// 清理过期 AI 缓存与废弃/超期临时草稿原件（防止挤占小主机磁盘）
async function runAiRetention() {
  let cacheDeleted = 0;
  let filesDeleted = 0;
  try {
    cacheDeleted = await AiResultCache.destroy({
      where: { expiresAt: { [Op.lt]: new Date() } },
    });
  } catch (e) {
    logger.warn('[RETENTION] AI 缓存清理跳过', { message: e.message });
  }
  try {
    const days = Number(process.env.AI_TEMP_RETENTION_DAYS || 14);
    const cutoff = new Date(Date.now() - Math.max(1, days) * 24 * 60 * 60 * 1000);
    const uploadRoot = path.resolve(__dirname, '../../uploads');
    const staleTasks = await AiTask.findAll({
      where: {
        status: { [Op.in]: ['rejected', 'failed', 'awaiting_confirm'] },
        archivedDocumentId: null,
        storedFilePath: { [Op.ne]: null },
        updatedAt: { [Op.lt]: cutoff },
      },
      limit: 200,
    });
    for (const task of staleTasks) {
      const resolved = path.resolve(task.storedFilePath);
      if (resolved.startsWith(uploadRoot + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
          filesDeleted += 1;
        } catch {
          /* ignore unlink race */
        }
      }
      await task.update({ storedFilePath: null });
    }
    if (cacheDeleted || filesDeleted) {
      logger.info('[RETENTION] AI 临时数据清理完成', { cacheDeleted, filesDeleted });
    }
  } catch (e) {
    logger.warn('[RETENTION] AI 临时文件清理跳过', { message: e.message });
  }
  return { cacheDeleted, filesDeleted };
}

// 清理过期/已撤销超过 7 天的死 Sessions（防 15m 短令牌高频轮换膨胀）与超过 30 天的预警幂等日志
async function runSessionAndAlertRetention() {
  let sessionsDeleted = 0;
  let alertsDeleted = 0;
  try {
    const sessionCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    sessionsDeleted = await Session.destroy({
      where: {
        [Op.or]: [
          { expiresAt: { [Op.lt]: sessionCutoff } },
          { revokedAt: { [Op.lt]: sessionCutoff } },
        ],
      },
    });
  } catch (e) {
    logger.warn('[RETENTION] 过期会话清理跳过', { message: e.message });
  }
  try {
    const alertCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    alertsDeleted = await AlertDispatchLog.destroy({
      where: { sentAt: { [Op.lt]: alertCutoff } },
    });
  } catch (e) {
    logger.warn('[RETENTION] 预警派发日志清理跳过', { message: e.message });
  }
  if (sessionsDeleted || alertsDeleted) {
    logger.info('[RETENTION] 会话与预警日志清理完成', { sessionsDeleted, alertsDeleted });
  }
  return { sessionsDeleted, alertsDeleted };
}

// 清理过期的自动化执行台账（默认保留 90 天）
async function runAutomationLogRetention() {
  let deleted = 0;
  try {
    const days = Math.max(1, Number(process.env.AUTOMATION_LOG_RETENTION_DAYS || 90));
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    deleted = await AutomationRunLog.destroy({ where: { createdAt: { [Op.lt]: cutoff } } });
    if (deleted)
      logger.info('[RETENTION] 自动化执行日志清理完成', { olderThanDays: days, deleted });
  } catch (e) {
    logger.warn('[RETENTION] 自动化执行日志清理跳过', { message: e.message });
  }
  return deleted;
}

function startDataRetention() {
  // 每天凌晨 03:17 执行一次（避开业务高峰；纯内部任务，无并发写冲突）
  const job = cron.schedule('17 3 * * *', () => {
    withAdvisoryLock('data_retention_daily', async () => {
      await runAuditRetention();
      await runAiRetention();
      await runSessionAndAlertRetention();
      await runAutomationLogRetention();
    }).catch((e) => logger.error('[RETENTION] 定时清理异常', { message: e.message }));
  });
  jobs.push(job);
  const mode =
    config.auditRetentionDays > 0
      ? `启用：每日清理超过 ${config.auditRetentionDays} 天的审计日志`
      : '未启用（AUDIT_RETENTION_DAYS=0）';
  logger.info(`[RETENTION] 数据保留清理已注册（${mode}；死会话 >7d 与预警日志 >30d 默认启用）`);
  return job;
}

module.exports = {
  startDataRetention,
  stopDataRetention,
  runAuditRetention,
  runAiRetention,
  runSessionAndAlertRetention,
  runAutomationLogRetention,
};
