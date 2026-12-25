'use strict';

/**
 * 财务核心记账加固、月结/年结锁账与费用更改单增量迁移（0007，幂等可重入）
 *
 * 包含：
 *  1. 新建 FiscalYears（年度主表与年末结转快照）
 *  2. 新建 FeeChangeOrders / FeeChangeOrderItems（财务费用更改单主子表）
 *  3. 扩展 AccountingPeriods（profit 扩为 DECIMAL(15,2) + 分币种/现金流快照 + 开启信息 + 重开次数 + version）
 *  4. 扩展 FinanceRecords（recordType / changeOrderId / adjustRefId / invoiceAdjustStatus + 回填 settleMonth + 有符号 CHECK 约束）
 *  5. 扩展 PaymentRecords（status / reversedAt / reversedBy / reverseReason + paidAt 索引）
 *  6. 扩展 PaymentAllocations（allocationType + receiptId 允许为空以支持直核与纯正负互抵）
 *  7. 扩展 NumberSegments（resetPolicy / fiscalYear + 兼容按年分段的唯一索引）
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const isPg = sequelize.getDialect() === 'postgres';
    const rawTables = await queryInterface.showAllTables();
    const existingTables = new Set(rawTables.map((t) => (typeof t === 'string' ? t : t.tableName)));

    const addColumnIfMissing = async (table, col, def) => {
      if (!existingTables.has(table)) return;
      const desc = await queryInterface.describeTable(table);
      if (!desc[col]) {
        await queryInterface.addColumn(table, col, def);
      }
    };

    const addIndexSafe = async (table, fields, options = {}) => {
      if (!existingTables.has(table)) return;
      try {
        await queryInterface.addIndex(table, fields, options);
      } catch (e) {
        const msg = String((e && e.message) || '');
        const code = e && e.original && e.original.code;
        if (code !== '42P07' && !/already exists/i.test(msg) && !/已经存在/.test(msg)) throw e;
      }
    };

    // 1. 新建 FiscalYears
    if (!existingTables.has('FiscalYears')) {
      await queryInterface.createTable('FiscalYears', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        year: { type: Sequelize.INTEGER, allowNull: false, unique: true },
        status: {
          type: Sequelize.ENUM('open', 'closed', 'locked'),
          allowNull: false,
          defaultValue: 'open',
        },
        baseCurrency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'CNY' },
        summarySnapshot: { type: isPg ? Sequelize.JSONB : Sequelize.TEXT, allowNull: true },
        openingArApSnapshot: { type: isPg ? Sequelize.JSONB : Sequelize.TEXT, allowNull: true },
        closingArApSnapshot: { type: isPg ? Sequelize.JSONB : Sequelize.TEXT, allowNull: true },
        openedBy: { type: Sequelize.INTEGER, allowNull: true },
        openedAt: { type: Sequelize.DATE, allowNull: true },
        closedBy: { type: Sequelize.INTEGER, allowNull: true },
        closedAt: { type: Sequelize.DATE, allowNull: true },
        closeNote: { type: Sequelize.TEXT, allowNull: true },
        lockedBy: { type: Sequelize.INTEGER, allowNull: true },
        lockedAt: { type: Sequelize.DATE, allowNull: true },
        lockNote: { type: Sequelize.TEXT, allowNull: true },
        reopenedBy: { type: Sequelize.INTEGER, allowNull: true },
        reopenedAt: { type: Sequelize.DATE, allowNull: true },
        reopenReason: { type: Sequelize.TEXT, allowNull: true },
        reopenCount: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('FiscalYears');
    }
    await addIndexSafe('FiscalYears', ['year'], { name: 'idx_fiscal_years_year', unique: true });

    // 2. 新建 FeeChangeOrders
    if (!existingTables.has('FeeChangeOrders')) {
      await queryInterface.createTable('FeeChangeOrders', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        changeNo: { type: Sequelize.STRING(40), allowNull: false, unique: true },
        orderId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'Orders', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'RESTRICT',
        },
        targetPeriodCode: { type: Sequelize.STRING(7), allowNull: false },
        status: {
          type: Sequelize.ENUM(
            'draft',
            'pending',
            'manager_pending',
            'approved',
            'rejected',
            'cancelled'
          ),
          allowNull: false,
          defaultValue: 'pending',
        },
        reason: { type: Sequelize.TEXT, allowNull: false },
        requiresManagerApproval: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        escalationReason: { type: Sequelize.STRING(255), allowNull: true },
        beforeProfitLocal: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
        afterProfitLocal: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
        requestedBy: { type: Sequelize.INTEGER, allowNull: true },
        requestedAt: { type: Sequelize.DATE, allowNull: true },
        approvedBy: { type: Sequelize.INTEGER, allowNull: true },
        approvedAt: { type: Sequelize.DATE, allowNull: true },
        approveRemark: { type: Sequelize.TEXT, allowNull: true },
        rejectedBy: { type: Sequelize.INTEGER, allowNull: true },
        rejectedAt: { type: Sequelize.DATE, allowNull: true },
        groupId: { type: Sequelize.INTEGER, allowNull: true },
        ownerId: { type: Sequelize.INTEGER, allowNull: true },
        version: { type: Sequelize.INTEGER, allowNull: false, defaultValue: 0 },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('FeeChangeOrders');
    }
    await addIndexSafe('FeeChangeOrders', ['orderId'], { name: 'idx_fee_change_orders_order_id' });
    await addIndexSafe('FeeChangeOrders', ['targetPeriodCode', 'status'], {
      name: 'idx_fee_change_orders_period_status',
    });
    await addIndexSafe('FeeChangeOrders', ['status'], { name: 'idx_fee_change_orders_status' });

    // 3. 新建 FeeChangeOrderItems
    if (!existingTables.has('FeeChangeOrderItems')) {
      await queryInterface.createTable('FeeChangeOrderItems', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        changeOrderId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'FeeChangeOrders', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        action: {
          type: Sequelize.ENUM('add', 'increase', 'decrease', 'void'),
          allowNull: false,
        },
        originalFinanceRecordId: {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: { model: 'FinanceRecords', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        direction: { type: Sequelize.ENUM('receivable', 'payable'), allowNull: false },
        category: { type: Sequelize.STRING(30), allowNull: false, defaultValue: 'other' },
        transportScope: { type: Sequelize.STRING(20), allowNull: true },
        description: { type: Sequelize.STRING(255), allowNull: true },
        counterpartyId: { type: Sequelize.INTEGER, allowNull: true },
        currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'CNY' },
        originalAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        targetAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        deltaAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
        exchangeRate: { type: Sequelize.DECIMAL(12, 6), allowNull: true },
        deltaLocalAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
        invoiceAdjustRequired: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        generatedFinanceRecordId: { type: Sequelize.INTEGER, allowNull: true },
        remark: { type: Sequelize.TEXT, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false },
        updatedAt: { type: Sequelize.DATE, allowNull: false },
      });
      existingTables.add('FeeChangeOrderItems');
    }
    await addIndexSafe('FeeChangeOrderItems', ['changeOrderId'], {
      name: 'idx_fee_change_order_items_co_id',
    });
    await addIndexSafe('FeeChangeOrderItems', ['originalFinanceRecordId'], {
      name: 'idx_fee_change_order_items_orig_fee',
    });

    // 4. 扩展 AccountingPeriods
    if (existingTables.has('AccountingPeriods')) {
      if (isPg) {
        await sequelize.query(
          'ALTER TABLE "AccountingPeriods" ALTER COLUMN "profit" TYPE DECIMAL(15,2);'
        );
      }
      await addColumnIfMissing('AccountingPeriods', 'currencySnapshot', {
        type: isPg ? Sequelize.JSONB : Sequelize.TEXT,
        allowNull: true,
      });
      await addColumnIfMissing('AccountingPeriods', 'cashReceived', {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
        defaultValue: 0,
      });
      await addColumnIfMissing('AccountingPeriods', 'cashPaid', {
        type: Sequelize.DECIMAL(15, 2),
        allowNull: false,
        defaultValue: 0,
      });
      await addColumnIfMissing('AccountingPeriods', 'openedBy', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
      await addColumnIfMissing('AccountingPeriods', 'openedAt', {
        type: Sequelize.DATE,
        allowNull: true,
      });
      await addColumnIfMissing('AccountingPeriods', 'reopenCount', {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      });
      await addColumnIfMissing('AccountingPeriods', 'version', {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      });
    }

    // 5. 扩展 FinanceRecords
    if (existingTables.has('FinanceRecords')) {
      await addColumnIfMissing('FinanceRecords', 'recordType', {
        type: Sequelize.ENUM('normal', 'adjustment', 'reversal'),
        allowNull: false,
        defaultValue: 'normal',
      });
      await addColumnIfMissing('FinanceRecords', 'changeOrderId', {
        type: Sequelize.INTEGER,
        allowNull: true,
        references: { model: 'FeeChangeOrders', key: 'id' },
        onUpdate: 'CASCADE',
        onDelete: 'SET NULL',
      });
      await addColumnIfMissing('FinanceRecords', 'adjustRefId', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
      await addColumnIfMissing('FinanceRecords', 'invoiceAdjustStatus', {
        type: Sequelize.ENUM('none', 'pending', 'done'),
        allowNull: false,
        defaultValue: 'none',
      });

      await addIndexSafe('FinanceRecords', ['changeOrderId'], {
        name: 'idx_finance_records_change_order_id',
      });
      await addIndexSafe('FinanceRecords', ['adjustRefId'], {
        name: 'idx_finance_records_adjust_ref_id',
      });
      await addIndexSafe('FinanceRecords', ['settleMonth', 'direction'], {
        name: 'idx_finance_records_settle_month_dir',
      });

      // 回填历史 settleMonth IS NULL 记录为 createdAt 所在月首日（不覆盖已手工指定值）
      if (isPg) {
        await sequelize.query(`
          UPDATE "FinanceRecords"
          SET "settleMonth" = date_trunc('month', "createdAt")::date
          WHERE "settleMonth" IS NULL AND "createdAt" IS NOT NULL;
        `);
        // 升级为有符号边界 CHECK 约束，确保正/负费用统一遵守 open = amount - paidAmount
        await sequelize.query(`
          DO $$
          BEGIN
            IF EXISTS (
              SELECT 1 FROM pg_constraint WHERE conname = 'chk_finance_records_paid_bounds'
            ) THEN
              ALTER TABLE "FinanceRecords" DROP CONSTRAINT chk_finance_records_paid_bounds;
            END IF;
            ALTER TABLE "FinanceRecords"
              ADD CONSTRAINT chk_finance_records_paid_bounds
              CHECK (
                ("amount" >= 0 AND "paidAmount" >= 0 AND "paidAmount" <= "amount")
                OR ("amount" < 0 AND "paidAmount" <= 0 AND "paidAmount" >= "amount")
              ) NOT VALID;
          END $$;
        `);
      }
    }

    // 6. 扩展 PaymentRecords
    if (existingTables.has('PaymentRecords')) {
      await addColumnIfMissing('PaymentRecords', 'status', {
        type: Sequelize.ENUM('active', 'reversed'),
        allowNull: false,
        defaultValue: 'active',
      });
      await addColumnIfMissing('PaymentRecords', 'reversedAt', {
        type: Sequelize.DATE,
        allowNull: true,
      });
      await addColumnIfMissing('PaymentRecords', 'reversedBy', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
      await addColumnIfMissing('PaymentRecords', 'reverseReason', {
        type: Sequelize.STRING(255),
        allowNull: true,
      });
      await addIndexSafe('PaymentRecords', ['paidAt'], { name: 'idx_payment_records_paid_at' });
    }

    // 7. 扩展 PaymentAllocations
    if (existingTables.has('PaymentAllocations')) {
      await addColumnIfMissing('PaymentAllocations', 'allocationType', {
        type: Sequelize.ENUM('cash', 'credit_offset', 'refund'),
        allowNull: false,
        defaultValue: 'cash',
      });
      if (isPg) {
        await sequelize.query(
          'ALTER TABLE "PaymentAllocations" ALTER COLUMN "receiptId" DROP NOT NULL;'
        );
      }
    }

    // 8. 扩展 NumberSegments
    if (existingTables.has('NumberSegments')) {
      await addColumnIfMissing('NumberSegments', 'resetPolicy', {
        type: Sequelize.ENUM('none', 'yearly'),
        allowNull: false,
        defaultValue: 'none',
      });
      await addColumnIfMissing('NumberSegments', 'fiscalYear', {
        type: Sequelize.INTEGER,
        allowNull: true,
      });
      if (isPg) {
        // 移除旧 (bizType, prefix) 唯一索引/约束，改为按 (bizType, prefix, COALESCE(fiscalYear, 0)) 唯一
        await sequelize.query(`
          DO $$
          DECLARE r RECORD;
          BEGIN
            FOR r IN
              SELECT indexname
              FROM pg_indexes
              WHERE tablename = 'NumberSegments'
                AND indexdef LIKE '%UNIQUE%'
                AND indexdef LIKE '%("bizType", "prefix")%'
            LOOP
              EXECUTE format('DROP INDEX IF EXISTS %I', r.indexname);
            END LOOP;
          END $$;
        `);
        await sequelize.query(`
          CREATE UNIQUE INDEX IF NOT EXISTS uniq_number_segments_biz_prefix_year
          ON "NumberSegments" ("bizType", "prefix", COALESCE("fiscalYear", 0));
        `);
      }
    }
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    const isPg = sequelize.getDialect() === 'postgres';
    const rawTables = await queryInterface.showAllTables();
    const existingTables = new Set(rawTables.map((t) => (typeof t === 'string' ? t : t.tableName)));

    const dropColSafe = async (table, col) => {
      if (!existingTables.has(table)) return;
      const desc = await queryInterface.describeTable(table);
      if (desc[col]) await queryInterface.removeColumn(table, col);
    };

    if (existingTables.has('NumberSegments')) {
      if (isPg) {
        await sequelize.query('DROP INDEX IF EXISTS uniq_number_segments_biz_prefix_year;');
      }
      await dropColSafe('NumberSegments', 'fiscalYear');
      await dropColSafe('NumberSegments', 'resetPolicy');
    }

    if (existingTables.has('PaymentAllocations')) {
      await dropColSafe('PaymentAllocations', 'allocationType');
    }

    if (existingTables.has('PaymentRecords')) {
      await dropColSafe('PaymentRecords', 'reverseReason');
      await dropColSafe('PaymentRecords', 'reversedBy');
      await dropColSafe('PaymentRecords', 'reversedAt');
      await dropColSafe('PaymentRecords', 'status');
    }

    if (existingTables.has('FinanceRecords')) {
      await dropColSafe('FinanceRecords', 'invoiceAdjustStatus');
      await dropColSafe('FinanceRecords', 'adjustRefId');
      await dropColSafe('FinanceRecords', 'changeOrderId');
      await dropColSafe('FinanceRecords', 'recordType');
    }

    if (existingTables.has('AccountingPeriods')) {
      await dropColSafe('AccountingPeriods', 'version');
      await dropColSafe('AccountingPeriods', 'reopenCount');
      await dropColSafe('AccountingPeriods', 'openedAt');
      await dropColSafe('AccountingPeriods', 'openedBy');
      await dropColSafe('AccountingPeriods', 'cashPaid');
      await dropColSafe('AccountingPeriods', 'cashReceived');
      await dropColSafe('AccountingPeriods', 'currencySnapshot');
    }

    if (existingTables.has('FeeChangeOrderItems')) {
      await queryInterface.dropTable('FeeChangeOrderItems');
    }
    if (existingTables.has('FeeChangeOrders')) {
      await queryInterface.dropTable('FeeChangeOrders');
    }
    if (existingTables.has('FiscalYears')) {
      await queryInterface.dropTable('FiscalYears');
    }
  },
};
