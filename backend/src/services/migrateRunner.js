// 零依赖迁移执行器：启动时自动跑 migrations/ 目录下未执行的迁移
// 与 sequelize-cli 共用 SequelizeMeta 表（表结构一致），两者互不冲突：
//   - sequelize-cli db:migrate 照常可用（手动场景）
//   - 启动自动迁移只执行"未记录"的文件，天然幂等
// 用途：OPC/小团队自部署零命令启动（AUTO_MIGRATE 默认开，config.autoMigrate 可关）

const path = require('path');
const fs = require('fs');
const Sequelize = require('sequelize');
const sequelize = require('../db');
const { logger } = require('../utils/logger');

const IDEMPOTENT_QI_METHODS = new Set(['createTable', 'addColumn', 'addIndex', 'addConstraint']);

function isAlreadyExistsError(e) {
  const msg = String((e && e.message) || '');
  const sqlstate = e && e.original && e.original.code;
  return (
    sqlstate === '42P07' ||
    sqlstate === '42701' ||
    /already exists/i.test(msg) ||
    /已经存在/.test(msg)
  );
}

// 逐语句幂等容错包装：仅吞掉单条建表/加列/加索引/加约束的"已存在"冲突，
// 杜绝因迁移文件第 1 条已存在而跳过后续未执行的 DDL 并仍写入 SequelizeMeta。
function createIdempotentQueryInterface(q, file, log = logger) {
  return new Proxy(q, {
    get(target, prop) {
      const value = target[prop];
      if (typeof value !== 'function') return value;
      if (!IDEMPOTENT_QI_METHODS.has(String(prop))) return value.bind(target);
      return async (...args) => {
        try {
          return await value.apply(target, args);
        } catch (e) {
          if (isAlreadyExistsError(e)) {
            log.warn(
              `[MIGRATE] ${file} 跳过已存在对象 (${String(prop)})：${String(e.message || '')}`
            );
            return undefined;
          }
          throw e;
        }
      };
    },
  });
}

// 在持有迁移锁时执行实际工作。迁移文件历史上没有统一接收 transaction，
// 因此这里的锁用于进程间串行，而不改变现有迁移的执行契约。
async function runMigrationsUnlocked() {
  const q = sequelize.getQueryInterface();
  // 确保 SequelizeMeta 存在（与 sequelize-cli 同构），不存在则建
  await q.createTable(
    'SequelizeMeta',
    { name: { type: Sequelize.STRING(255), primaryKey: true } },
    { ifNotExists: true }
  );
  const doneRows = await sequelize.query('SELECT name FROM "SequelizeMeta"', {
    type: sequelize.QueryTypes.SELECT,
  });
  const done = new Set(doneRows.map((r) => r.name));

  const dir = path.join(__dirname, '../../migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .sort();
  const applied = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const migration = require(path.join(dir, file));
    if (typeof migration.up !== 'function') continue;
    try {
      const safeQi = createIdempotentQueryInterface(q, file, logger);
      await migration.up(safeQi, Sequelize);
    } catch (e) {
      const msg = String((e && e.message) || '');
      logger.error(
        `[MIGRATE] 迁移失败 ${file}，启动中止（可用 AUTO_MIGRATE=false 关闭自动迁移后人工排查）`,
        {
          message: msg,
        }
      );
      throw e;
    }
    await sequelize.query('INSERT INTO "SequelizeMeta" (name) VALUES (?)', {
      replacements: [file],
    });
    applied.push(file);
    logger.info(`[MIGRATE] 已执行 ${file}`);
  }
  return applied;
}

// 返回本次新执行的迁移文件名数组。
// 多副本/测试进程同时启动时，原先会同时读到同一份 SequelizeMeta，随后重复
// INSERT 产生唯一键冲突。PostgreSQL 事务级 advisory lock 会在当前事务结束时自动释放。
async function runMigrations() {
  if (sequelize.getDialect() !== 'postgres') return runMigrationsUnlocked();
  return sequelize.transaction(async (transaction) => {
    await sequelize.query('SELECT pg_advisory_xact_lock(:lockKey)', {
      replacements: { lockKey: 18741002 },
      transaction,
    });
    return runMigrationsUnlocked();
  });
}

module.exports = { runMigrations, createIdempotentQueryInterface, isAlreadyExistsError };
