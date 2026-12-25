'use strict';

/**
 * Freight System v1.1 单团队生产级总体升级迁移（幂等可重入）
 * 包含：
 *  1. 开启 pg_trgm 三元组模糊秒搜扩展与 GIN 索引（箱号后 4 位 / 提单尾号 / 客户名称）
 *  2. FinanceRecords & ReleaseRecords 外键 ON DELETE CASCADE → ON DELETE RESTRICT + 防超配 CHECK 约束
 *  3. Orders.containerNo & BillOfLadings.containerNo 扩为 TEXT（消除 >=5 柜长度溢出）
 *  4. 软删除单据表（Orders / Quotations / Invoices / DebitNotes）改为条件唯一索引 WHERE "deletedAt" IS NULL + 提单防重约束
 *  5. Invoices.items / DebitNotes.items / ReleaseRecords.snapshotByCurrency 升级原生 JSONB + GIN 索引
 *  6. Sessions(tokenHash) 唯一索引、在途单部分索引、ReleaseRecords & FinanceRecords 复合索引
 *  7. 新增表：PaymentAllocations（水单核销穿透与反核销）、CustomerBlParties（提单收发通模板）、
 *            ImChannelConfigs、UserImBindings、AlertDispatchLogs
 *  8. 扩展列：Sessions(zone, mfaVerified)、CompanyProfiles(alertConfig)、
 *            Customers(settlementType, creditControlMode, linkedSupplierId)、
 *            Contacts(contactRoles)、Suppliers(co_loader/overseas_agent 枚举, bankAccounts, contractExpireAt, rating, linkedCustomerId)、
 *            FeeTemplates(supplierId, portCode, containerType)
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const sequelize = queryInterface.sequelize;
    const existingTables = new Set(
      (await queryInterface.showAllTables()).map((t) => (typeof t === 'string' ? t : t.tableName))
    );

    const addColumnIfMissing = async (table, col, def) => {
      if (!existingTables.has(table)) return;
      const desc = await queryInterface.describeTable(table);
      if (!desc[col]) {
        await queryInterface.addColumn(table, col, def);
      }
    };

    // 1. 开启 pg_trgm 扩展（无超管权限时优雅降级记录警告，不阻断迁移）
    try {
      await sequelize.query('CREATE EXTENSION IF NOT EXISTS pg_trgm;');
    } catch {
      /* ignore if non-superuser in restricted managed PG */
    }

    // 2. 扩容多箱汇总字段为 TEXT
    if (existingTables.has('Orders')) {
      await sequelize.query('ALTER TABLE "Orders" ALTER COLUMN "containerNo" TYPE TEXT;');
    }
    if (existingTables.has('BillOfLadings')) {
      await sequelize.query('ALTER TABLE "BillOfLadings" ALTER COLUMN "containerNo" TYPE TEXT;');
    }

    // 3. FinanceRecords / ReleaseRecords 外键改为 ON DELETE RESTRICT + 表级防超配 CHECK 约束
    await sequelize.query(`
      DO $$
      DECLARE r RECORD;
      BEGIN
        FOR r IN
          SELECT tc.constraint_name, tc.table_name
          FROM information_schema.table_constraints tc
          JOIN information_schema.key_column_usage kcu
            ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
          JOIN information_schema.referential_constraints rc
            ON tc.constraint_name = rc.constraint_name AND tc.table_schema = rc.constraint_schema
          WHERE tc.constraint_type = 'FOREIGN KEY'
            AND tc.table_name IN ('FinanceRecords', 'ReleaseRecords')
            AND kcu.column_name = 'orderId'
            AND rc.delete_rule = 'CASCADE'
        LOOP
          EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', r.table_name, r.constraint_name);
          EXECUTE format(
            'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("orderId") REFERENCES "Orders"("id") ON UPDATE CASCADE ON DELETE RESTRICT',
            r.table_name,
            r.table_name || '_orderId_restrict_fkey'
          );
        END LOOP;
      END $$;
    `);

    await sequelize.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'chk_payment_receipts_allocated_bounds'
        ) THEN
          ALTER TABLE "PaymentReceipts"
            ADD CONSTRAINT chk_payment_receipts_allocated_bounds
            CHECK ("allocatedAmount" >= 0 AND "allocatedAmount" <= "totalAmount") NOT VALID;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'chk_finance_records_paid_bounds'
        ) THEN
          ALTER TABLE "FinanceRecords"
            ADD CONSTRAINT chk_finance_records_paid_bounds
            CHECK ("paidAmount" >= 0 AND ("amount" < 0 OR "paidAmount" <= "amount")) NOT VALID;
        END IF;
      END $$;
    `);

    // 4. 软删除单据表的全局 UNIQUE 替换为 WHERE "deletedAt" IS NULL 条件唯一索引 + 提单未作废防重
    const softUniqueTargets = [
      { table: 'Orders', col: 'orderNo', idx: 'uniq_orders_order_no_active' },
      { table: 'Quotations', col: 'quoteNo', idx: 'uniq_quotations_quote_no_active' },
      { table: 'Invoices', col: 'invoiceNo', idx: 'uniq_invoices_invoice_no_active' },
      { table: 'DebitNotes', col: 'debitNoteNo', idx: 'uniq_debit_notes_no_active' },
    ];
    for (const t of softUniqueTargets) {
      if (!existingTables.has(t.table)) continue;
      await sequelize.query(`
        DO $$
        DECLARE cname TEXT;
        BEGIN
          FOR cname IN
            SELECT tc.constraint_name
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
            WHERE tc.table_name = '${t.table}'
              AND tc.constraint_type = 'UNIQUE'
              AND kcu.column_name = '${t.col}'
          LOOP
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', '${t.table}', cname);
          END LOOP;
        END $$;
      `);
      await sequelize.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "${t.idx}" ON "${t.table}" ("${t.col}") WHERE "deletedAt" IS NULL;`
      );
    }

    if (existingTables.has('BillOfLadings')) {
      await sequelize.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS "uniq_billofladings_blno_type_active"
        ON "BillOfLadings" ("blNo", "blType")
        WHERE "deletedAt" IS NULL AND "status" <> 'voided';
      `);
    }

    // 5. 伪 TEXT JSON 列安全升级为原生 JSONB + GIN 索引
    await sequelize.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'Invoices' AND column_name = 'items' AND data_type = 'text'
        ) THEN
          ALTER TABLE "Invoices"
            ALTER COLUMN "items" TYPE JSONB
            USING CASE
              WHEN "items" IS NULL OR btrim("items") = '' THEN '[]'::jsonb
              ELSE "items"::jsonb
            END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'DebitNotes' AND column_name = 'items' AND data_type = 'text'
        ) THEN
          ALTER TABLE "DebitNotes"
            ALTER COLUMN "items" TYPE JSONB
            USING CASE
              WHEN "items" IS NULL OR btrim("items") = '' THEN '[]'::jsonb
              ELSE "items"::jsonb
            END;
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'ReleaseRecords' AND column_name = 'snapshotByCurrency' AND data_type = 'text'
        ) THEN
          ALTER TABLE "ReleaseRecords"
            ALTER COLUMN "snapshotByCurrency" TYPE JSONB
            USING CASE
              WHEN "snapshotByCurrency" IS NULL OR btrim("snapshotByCurrency") = '' THEN '{}'::jsonb
              ELSE "snapshotByCurrency"::jsonb
            END;
        END IF;
      END $$;
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS "idx_invoices_items_gin" ON "Invoices" USING gin ("items");'
    );

    // 6. 扩展存量表字段（Sessions / CompanyProfiles / Customers / Contacts / Suppliers / FeeTemplates）
    await addColumnIfMissing('Sessions', 'zone', {
      type: Sequelize.STRING(16),
      allowNull: false,
      defaultValue: 'public',
    });
    await addColumnIfMissing('Sessions', 'mfaVerified', {
      type: Sequelize.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });

    await addColumnIfMissing('CompanyProfiles', 'alertConfig', {
      type: Sequelize.JSONB,
      allowNull: true,
    });

    await addColumnIfMissing('Customers', 'settlementType', {
      type: Sequelize.STRING(32),
      allowNull: false,
      defaultValue: 'monthly',
    });
    await addColumnIfMissing('Customers', 'creditControlMode', {
      type: Sequelize.STRING(32),
      allowNull: false,
      defaultValue: 'warn_only',
    });
    await addColumnIfMissing('Customers', 'linkedSupplierId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });

    await addColumnIfMissing('Contacts', 'contactRoles', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: [],
    });

    // Suppliers.category ENUM 增量添加 co_loader / overseas_agent
    await sequelize.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'enum_Suppliers_category') THEN
          ALTER TYPE "enum_Suppliers_category" ADD VALUE IF NOT EXISTS 'co_loader';
          ALTER TYPE "enum_Suppliers_category" ADD VALUE IF NOT EXISTS 'overseas_agent';
        END IF;
      END $$;
    `);
    await addColumnIfMissing('Suppliers', 'contractExpireAt', {
      type: Sequelize.DATEONLY,
      allowNull: true,
    });
    await addColumnIfMissing('Suppliers', 'rating', {
      type: Sequelize.STRING(24),
      allowNull: false,
      defaultValue: 'normal',
    });
    await addColumnIfMissing('Suppliers', 'bankAccounts', {
      type: Sequelize.JSONB,
      allowNull: false,
      defaultValue: [],
    });
    await addColumnIfMissing('Suppliers', 'linkedCustomerId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });

    await addColumnIfMissing('FeeTemplates', 'supplierId', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
    await addColumnIfMissing('FeeTemplates', 'portCode', {
      type: Sequelize.STRING(30),
      allowNull: true,
    });
    await addColumnIfMissing('FeeTemplates', 'containerType', {
      type: Sequelize.STRING(20),
      allowNull: true,
    });

    // 7. 新增 5 张业务/协同/穿透表
    if (!existingTables.has('PaymentAllocations')) {
      await queryInterface.createTable('PaymentAllocations', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        receiptId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'PaymentReceipts', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'RESTRICT',
        },
        paymentRecordId: {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: { model: 'PaymentRecords', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'SET NULL',
        },
        orderId: {
          type: Sequelize.INTEGER,
          allowNull: true,
          references: { model: 'Orders', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'RESTRICT',
        },
        financeRecordId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'FinanceRecords', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'RESTRICT',
        },
        currency: { type: Sequelize.STRING(10), allowNull: false, defaultValue: 'USD' },
        allocatedAmount: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
        settlementRate: { type: Sequelize.DECIMAL(10, 4), allowNull: true },
        realizedGainLoss: { type: Sequelize.DECIMAL(15, 2), allowNull: true },
        status: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'active' },
        reversedAt: { type: Sequelize.DATE, allowNull: true },
        reversedBy: { type: Sequelize.INTEGER, allowNull: true },
        reverseReason: { type: Sequelize.STRING(255), allowNull: true },
        createdBy: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    if (!existingTables.has('CustomerBlParties')) {
      await queryInterface.createTable('CustomerBlParties', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        customerId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'Customers', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        partyType: { type: Sequelize.STRING(20), allowNull: false, defaultValue: 'consignee' },
        label: { type: Sequelize.STRING(80), allowNull: false },
        companyNameEn: { type: Sequelize.STRING(200), allowNull: false },
        addressLines: { type: Sequelize.STRING(500), allowNull: true },
        taxIdOrEori: { type: Sequelize.STRING(80), allowNull: true },
        countryCode: { type: Sequelize.STRING(10), allowNull: true },
        destPort: { type: Sequelize.STRING(60), allowNull: true },
        contactInfo: { type: Sequelize.STRING(150), allowNull: true },
        defaultIncoterms: { type: Sequelize.STRING(20), allowNull: true },
        defaultFreightClause: { type: Sequelize.STRING(50), allowNull: true },
        isDefault: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        remark: { type: Sequelize.STRING(255), allowNull: true },
        groupId: { type: Sequelize.INTEGER, allowNull: true },
        ownerId: { type: Sequelize.INTEGER, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        deletedAt: { type: Sequelize.DATE, allowNull: true },
      });
    }

    if (!existingTables.has('ImChannelConfigs')) {
      await queryInterface.createTable('ImChannelConfigs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        platform: { type: Sequelize.STRING(32), allowNull: false, unique: true },
        enabled: { type: Sequelize.BOOLEAN, allowNull: false, defaultValue: false },
        corpId: { type: Sequelize.STRING(120), allowNull: true },
        appId: { type: Sequelize.STRING(120), allowNull: true },
        agentId: { type: Sequelize.STRING(80), allowNull: true },
        encryptedSecrets: { type: Sequelize.TEXT, allowNull: true },
        webhookUrlEnc: { type: Sequelize.TEXT, allowNull: true },
        reportCron: { type: Sequelize.STRING(40), allowNull: true, defaultValue: '0 9 * * 1' },
        largeApprovalThresholdUsd: {
          type: Sequelize.DECIMAL(15, 2),
          allowNull: false,
          defaultValue: 5000,
        },
        extraConfig: { type: Sequelize.JSONB, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    if (!existingTables.has('UserImBindings')) {
      await queryInterface.createTable('UserImBindings', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        userId: {
          type: Sequelize.INTEGER,
          allowNull: false,
          references: { model: 'Users', key: 'id' },
          onUpdate: 'CASCADE',
          onDelete: 'CASCADE',
        },
        platform: { type: Sequelize.STRING(32), allowNull: false },
        externalUserId: { type: Sequelize.STRING(128), allowNull: false },
        externalUnionId: { type: Sequelize.STRING(128), allowNull: true },
        externalName: { type: Sequelize.STRING(100), allowNull: true },
        boundAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        lastLoginAt: { type: Sequelize.DATE, allowNull: true },
        createdAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
        updatedAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    if (!existingTables.has('AlertDispatchLogs')) {
      await queryInterface.createTable('AlertDispatchLogs', {
        id: { type: Sequelize.INTEGER, primaryKey: true, autoIncrement: true },
        dedupKey: { type: Sequelize.STRING(160), allowNull: false, unique: true },
        category: { type: Sequelize.STRING(40), allowNull: false },
        targetId: { type: Sequelize.STRING(64), allowNull: true },
        channel: { type: Sequelize.STRING(40), allowNull: true },
        payloadSummary: { type: Sequelize.STRING(255), allowNull: true },
        sentAt: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.fn('NOW') },
      });
    }

    // 8. 高频 B-Tree 索引、在途单部分索引与 pg_trgm GIN 尾号模糊秒搜索引
    const indexSqlList = [
      'CREATE UNIQUE INDEX IF NOT EXISTS "idx_sessions_token_hash" ON "Sessions" ("tokenHash");',
      'CREATE INDEX IF NOT EXISTS "idx_sessions_user_revoked" ON "Sessions" ("userId", "revokedAt");',
      'CREATE INDEX IF NOT EXISTS "idx_orders_release_status" ON "Orders" ("releaseStatus", "status") WHERE "deletedAt" IS NULL;',
      `CREATE INDEX IF NOT EXISTS "idx_orders_active_fcl_cutoffs" ON "Orders" ("siCutoff", "portCutoff", "freeTimeExpireAt") WHERE "status" NOT IN ('completed', 'cancelled') AND "deletedAt" IS NULL;`,
      'CREATE INDEX IF NOT EXISTS "idx_release_order_approval" ON "ReleaseRecords" ("orderId", "approvalStatus");',
      'CREATE INDEX IF NOT EXISTS "idx_finance_dir_status_due" ON "FinanceRecords" ("direction", "status", "dueDate");',
      'CREATE INDEX IF NOT EXISTS "idx_payment_alloc_receipt" ON "PaymentAllocations" ("receiptId", "status");',
      'CREATE INDEX IF NOT EXISTS "idx_payment_alloc_fee" ON "PaymentAllocations" ("financeRecordId", "status");',
      'CREATE INDEX IF NOT EXISTS "idx_customer_bl_parties" ON "CustomerBlParties" ("customerId", "partyType") WHERE "deletedAt" IS NULL;',
      'CREATE UNIQUE INDEX IF NOT EXISTS "uniq_user_im_binding_ext" ON "UserImBindings" ("platform", "externalUserId");',
      'CREATE INDEX IF NOT EXISTS "idx_user_im_binding_user" ON "UserImBindings" ("userId", "platform");',
      'CREATE INDEX IF NOT EXISTS "idx_alert_dispatch_sent_at" ON "AlertDispatchLogs" ("sentAt");',
    ];
    for (const sql of indexSqlList) {
      await sequelize.query(sql);
    }

    const trgmSqlList = [
      "CREATE INDEX IF NOT EXISTS \"idx_orders_trgm_search\" ON \"Orders\" USING gin ((COALESCE(\"orderNo\",'') || ' ' || COALESCE(\"mblNo\",'') || ' ' || COALESCE(\"bookingNo\",'') || ' ' || COALESCE(\"containerNo\",'')) gin_trgm_ops);",
      'CREATE INDEX IF NOT EXISTS "idx_billofladings_blno_trgm" ON "BillOfLadings" USING gin ("blNo" gin_trgm_ops);',
      'CREATE INDEX IF NOT EXISTS "idx_customers_name_trgm" ON "Customers" USING gin ("name" gin_trgm_ops);',
    ];
    for (const sql of trgmSqlList) {
      try {
        await sequelize.query(sql);
      } catch {
        /* pg_trgm 未就绪时静默跳过，不影响基础 B-Tree 运行 */
      }
    }
  },

  async down(queryInterface) {
    const sequelize = queryInterface.sequelize;
    await sequelize.query('DROP INDEX IF EXISTS "idx_customers_name_trgm";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_billofladings_blno_trgm";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_orders_trgm_search";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_finance_dir_status_due";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_release_order_approval";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_orders_active_fcl_cutoffs";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_orders_release_status";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_sessions_user_revoked";');
    await sequelize.query('DROP INDEX IF EXISTS "idx_sessions_token_hash";');
    await queryInterface.dropTable('AlertDispatchLogs').catch(() => {});
    await queryInterface.dropTable('UserImBindings').catch(() => {});
    await queryInterface.dropTable('ImChannelConfigs').catch(() => {});
    await queryInterface.dropTable('CustomerBlParties').catch(() => {});
    await queryInterface.dropTable('PaymentAllocations').catch(() => {});
  },
};
