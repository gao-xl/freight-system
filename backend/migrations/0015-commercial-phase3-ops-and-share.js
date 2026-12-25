'use strict';

// 0015: 商用 Phase 3 —— LCL/空运轻量字段、一主多分关联、免登录外部协同分享短链
async function addColumnIfMissing(queryInterface, tableName, colName, spec) {
  const desc = await queryInterface.describeTable(tableName);
  if (!desc[colName]) {
    await queryInterface.addColumn(tableName, colName, spec);
  }
}

module.exports = {
  async up(queryInterface, Sequelize) {
    await addColumnIfMissing(queryInterface, 'Orders', 'masterOrderId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'Orders', 'chargeableWeight', {
      type: Sequelize.DECIMAL(12, 2),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'Orders', 'flightNo', {
      type: Sequelize.STRING(50),
      allowNull: true,
    });
    await addColumnIfMissing(queryInterface, 'Orders', 'awbNo', {
      type: Sequelize.STRING(50),
      allowNull: true,
    });

    const tables = (await queryInterface.showAllTables()).map((t) =>
      typeof t === 'string' ? t : t.tableName
    );
    if (!tables.includes('ExternalShareLinks')) {
      await queryInterface.createTable('ExternalShareLinks', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        token: { type: Sequelize.STRING(96), allowNull: false, unique: true },
        shareType: { type: Sequelize.STRING(30), allowNull: false }, // bl_draft / statement / debit_note
        targetId: { type: Sequelize.INTEGER, allowNull: true },
        customerId: { type: Sequelize.INTEGER, allowNull: true },
        ourTitleId: { type: Sequelize.INTEGER, allowNull: true },
        accessCodeHash: { type: Sequelize.STRING(128), allowNull: true },
        expiresAt: { type: Sequelize.DATE, allowNull: false },
        revokedAt: { type: Sequelize.DATE, allowNull: true },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' }, // active / confirmed / revoked
        snapshotJson: { type: Sequelize.JSONB, allowNull: true },
        snapshotSha256: { type: Sequelize.STRING(64), allowNull: true },
        confirmedAt: { type: Sequelize.DATE, allowNull: true },
        confirmedByName: { type: Sequelize.STRING(80), allowNull: true },
        confirmedByContact: { type: Sequelize.STRING(80), allowNull: true },
        confirmedIp: { type: Sequelize.STRING(64), allowNull: true },
        confirmRemark: { type: Sequelize.STRING(500), allowNull: true },
        viewCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        createdBy: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
    }
  },

  async down(queryInterface) {
    await queryInterface.dropTable('ExternalShareLinks').catch(() => {});
  },
};
