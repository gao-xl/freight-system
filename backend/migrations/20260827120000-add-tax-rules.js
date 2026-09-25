'use strict';

// 税收规则适配（青岛地区，市南税务局牵头逐步普及）
// - FinanceRecords.category 枚举新增 port_fee（港口码头，6%）
// - FinanceRecords 新增 transportScope 枚举列（domestic/international，区分国内 9% / 国际免税）
// 幂等：已存在则跳过，空库/升级/重复执行均安全。
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = 'FinanceRecords';

    // 1) category 枚举新增 port_fee（Postgres：增量 ADD VALUE，不影响既有数据）
    await queryInterface.sequelize.query(
      `ALTER TYPE "enum_FinanceRecords_category" ADD VALUE IF NOT EXISTS 'port_fee'`
    );

    // 2) transportScope 列（幂等）
    const cols = await queryInterface.sequelize.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
      { bind: [table], type: Sequelize.QueryTypes.SELECT }
    );
    const existing = new Set(cols.map((r) => r.column_name));
    if (!existing.has('transportScope')) {
      await queryInterface.addColumn(table, 'transportScope', {
        type: Sequelize.ENUM('domestic', 'international'),
        allowNull: true,
      });
    }
  },

  async down(queryInterface) {
    const table = 'FinanceRecords';
    const cols = await queryInterface.sequelize.query(
      `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
      { bind: [table], type: queryInterface.sequelize.Sequelize.QueryTypes.SELECT }
    );
    const existing = new Set(cols.map((r) => r.column_name));
    if (existing.has('transportScope')) {
      await queryInterface.removeColumn(table, 'transportScope');
    }
    await queryInterface.sequelize.query(
      'DROP TYPE IF EXISTS "enum_FinanceRecords_transportScope"'
    );
    // category 的 port_fee 无法从 ENUM 中安全移除（可能已被历史数据引用），保留以兼容回滚。
  },
};
