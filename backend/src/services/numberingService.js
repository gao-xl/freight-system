'use strict';

// P1 发票号段发号服务：按 bizType 顺序分配下一号，行级锁保证并发不重号。
// 依赖：NumberSegment 表已在迁移中建好并写入默认号段。
const { NumberSegment } = require('../models');
const { Op } = require('sequelize');

// 取符合 bizType 的启用号段（优先当前年度 yearly 号段 → 小组私享 → 全局连续号段；显式透传 transaction 防死锁）
async function resolveSegment(bizType, groupId, opts = {}) {
  const where = { bizType, enabled: true };
  const txOpt = opts && opts.transaction ? { transaction: opts.transaction } : {};
  const year = opts.fiscalYear || new Date().getFullYear();

  const tryFind = async (extraWhere) =>
    NumberSegment.findOne({ where: { ...where, ...extraWhere }, ...txOpt });

  if (groupId) {
    const ownYearly = await tryFind({ groupId, resetPolicy: 'yearly', fiscalYear: year });
    if (ownYearly) return ownYearly;
    const own = await tryFind({ groupId, resetPolicy: { [Op.or]: ['none', null] } });
    if (own) return own;
  }
  const globalYearly = await tryFind({
    groupId: { [Op.or]: [null, 0] },
    resetPolicy: 'yearly',
    fiscalYear: year,
  });
  if (globalYearly) return globalYearly;
  return tryFind({
    groupId: { [Op.or]: [null, 0] },
    [Op.or]: [{ resetPolicy: 'none' }, { resetPolicy: null }, { fiscalYear: null }],
  });
}

// 原子发号：在已开启的事务内，锁定该号段行并将 currentSeq 加一，返回格式化号码。
// 必须在事务 t 内调用，否则并发下可能重号。
async function nextNumber({ bizType, groupId, fiscalYear, transaction }) {
  const seg = await resolveSegment(bizType, groupId, { fiscalYear, transaction });
  if (!seg) return null; // 未配置号段 → 调用方回退到旧随机号
  // 行级锁读取当前值（SELECT ... FOR UPDATE）
  const locked = await NumberSegment.findByPk(seg.id, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!locked || !locked.enabled) return null;
  // 校验号段是否已耗尽（PostgreSQL BIGINT 在 Sequelize 中返回字符串，必须转为数值比较，防 '2' >= '10' 误判）
  const endSeq = Number(locked.endSeq || 0);
  const currentSeq = Number(locked.currentSeq || 0);
  if (endSeq > 0 && currentSeq >= endSeq) return null;
  const next = currentSeq + 1;
  await locked.update({ currentSeq: next }, { transaction });
  const digit = Number(locked.digit) || 8;
  const seqStr = String(next).padStart(digit, '0');
  return `${locked.prefix}-${seqStr}`;
}

module.exports = { nextNumber, resolveSegment };
