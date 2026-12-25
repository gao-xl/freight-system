'use strict';

// 增量迁移：为 CompanyProfiles 增加系统级开箱初始化状态与协作模式字段，并自动回填存量库
module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable('CompanyProfiles');
    if (!table.onboardingStatus) {
      await queryInterface.addColumn('CompanyProfiles', 'onboardingStatus', {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: 'pending',
      });
    }
    if (!table.onboardingCompletedAt) {
      await queryInterface.addColumn('CompanyProfiles', 'onboardingCompletedAt', {
        type: Sequelize.DATE,
        allowNull: true,
      });
    }
    if (!table.usageMode) {
      await queryInterface.addColumn('CompanyProfiles', 'usageMode', {
        type: Sequelize.STRING(20),
        allowNull: false,
        defaultValue: 'personal',
      });
    }

    // 存量库识别：若已有公司名称或已有业务订单，自动标记为 completed，不打扰存量老用户
    const { QueryTypes } = Sequelize;
    const [profileRow] = await queryInterface.sequelize.query(
      'SELECT id, "companyName", "onboardingStatus" FROM "CompanyProfiles" ORDER BY id ASC LIMIT 1',
      { type: QueryTypes.SELECT }
    );
    const [orderRow] = await queryInterface.sequelize.query(
      'SELECT COUNT(*)::int AS cnt FROM "Orders"',
      { type: QueryTypes.SELECT }
    );
    const hasOrders = Number(orderRow?.cnt || 0) > 0;
    const hasCompanyName = !!(profileRow?.companyName && String(profileRow.companyName).trim());

    if (hasCompanyName || hasOrders) {
      if (profileRow) {
        if (profileRow.onboardingStatus === 'pending') {
          await queryInterface.sequelize.query(
            'UPDATE "CompanyProfiles" SET "onboardingStatus" = :status, "onboardingCompletedAt" = COALESCE("onboardingCompletedAt", NOW()) WHERE id = :id',
            { replacements: { status: 'completed', id: profileRow.id } }
          );
        }
      } else {
        const now = new Date();
        await queryInterface.bulkInsert('CompanyProfiles', [
          {
            companyName: '',
            defaultCurrency: 'CNY',
            onboardingStatus: 'completed',
            onboardingCompletedAt: now,
            usageMode: 'personal',
            security2faEnabled: false,
            securityEmailEnabled: false,
            securityTotpEnabled: false,
            createdAt: now,
            updatedAt: now,
          },
        ]);
      }
    }
  },

  async down(queryInterface) {
    const table = await queryInterface.describeTable('CompanyProfiles');
    if (table.usageMode) {
      await queryInterface.removeColumn('CompanyProfiles', 'usageMode');
    }
    if (table.onboardingCompletedAt) {
      await queryInterface.removeColumn('CompanyProfiles', 'onboardingCompletedAt');
    }
    if (table.onboardingStatus) {
      await queryInterface.removeColumn('CompanyProfiles', 'onboardingStatus');
    }
  },
};
