const { DataTypes } = require('sequelize');
const sequelize = require('../db');

// 费用/财务流水（应收/应付）
const FinanceRecord = sequelize.define(
  'FinanceRecord',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    orderId: { type: DataTypes.INTEGER, allowNull: false },
    direction: { type: DataTypes.ENUM('receivable', 'payable'), allowNull: false },
    category: {
      type: DataTypes.ENUM(
        'ocean_freight',
        'air_freight',
        'local_charge',
        'customs_fee',
        'document_fee',
        'warehouse_fee',
        'transport_fee',
        'port_fee',
        'other'
      ),
      defaultValue: 'other',
    },
    transportScope: { type: DataTypes.ENUM('domestic', 'international'), allowNull: true }, // 国内外标志：区分交通运输税率（国内9%/国际免税）
    description: { type: DataTypes.STRING(255) },
    unitPrice: { type: DataTypes.DECIMAL(15, 4), allowNull: true },
    quantity: { type: DataTypes.DECIMAL(12, 3), allowNull: true, defaultValue: 1 },
    unitType: { type: DataTypes.STRING(20), allowNull: true },
    amount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    currency: { type: DataTypes.STRING(10), defaultValue: null }, // 默认币种在 beforeCreate 钩子中按系统配置解析
    exchangeRate: { type: DataTypes.DECIMAL(12, 6), allowNull: true }, // 本币折算汇率（精确 6 位小数）
    localAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: true }, // 本币折算金额
    feeStatus: {
      type: DataTypes.ENUM('draft', 'confirmed', 'locked'),
      allowNull: false,
      defaultValue: 'draft',
    },
    confirmedBy: { type: DataTypes.INTEGER, allowNull: true },
    confirmedAt: { type: DataTypes.DATE, allowNull: true },
    status: { type: DataTypes.ENUM('unpaid', 'partial', 'paid', 'waived'), defaultValue: 'unpaid' },
    counterpartyId: { type: DataTypes.INTEGER }, // 客户或供应商
    invoiceNo: { type: DataTypes.STRING(50) },
    paidAmount: { type: DataTypes.DECIMAL(15, 2), defaultValue: 0 },
    dueDate: { type: DataTypes.DATEONLY },
    paidAt: { type: DataTypes.DATE },
    settleMonth: { type: DataTypes.DATEONLY }, // 结算归属月份（账期），为空则按 createdAt 归属
    remark: { type: DataTypes.TEXT },
    groupId: { type: DataTypes.INTEGER }, // 数据隔离：归属小组
    ownerId: { type: DataTypes.INTEGER }, // 数据隔离：归属操作员（负责人）
    version: { type: DataTypes.INTEGER, defaultValue: 0 }, // P3.7 乐观锁
    isDemo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false }, // Onboarding 演示数据标记（可一键清空）
    // P0.1 红字冲销
    reverseRef: { type: DataTypes.INTEGER, allowNull: true }, // 被冲销的原记录 ID（冲销记录指向原记录）
    reverseType: { type: DataTypes.ENUM('full', 'partial'), allowNull: true }, // 冲销类型：全额/部分
    reversedAt: { type: DataTypes.DATE, allowNull: true }, // 冲销时间
    reversedBy: { type: DataTypes.INTEGER, allowNull: true }, // 冲销操作人
    reversedReason: { type: DataTypes.STRING(255), allowNull: true }, // 冲销原因
    // P3 复杂汇兑损益
    exchangeRateMode: {
      type: DataTypes.ENUM('departure', 'invoice', 'locked'),
      defaultValue: 'locked',
    },
    settlementRate: { type: DataTypes.DECIMAL(10, 4), allowNull: true },
    realizedGainLoss: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
  },
  { timestamps: true, indexes: [{ fields: ['settleMonth'] }, { fields: ['reverseRef'] }] }
);

// 单价 × 数量自动推导原币金额（单价存在且未显式覆盖总价或单价/数量变更时生效）
function computeAmountFromUnitPricing(instance) {
  if (!instance || instance.unitPrice == null || instance.unitPrice === '') return;
  const price = Number(instance.unitPrice);
  const qty = instance.quantity != null && instance.quantity !== '' ? Number(instance.quantity) : 1;
  if (!Number.isFinite(price) || !Number.isFinite(qty) || price < 0 || qty < 0) return;
  const hasChanged =
    typeof instance.changed === 'function' &&
    (instance.changed('unitPrice') || instance.changed('quantity'));
  const explicitAmount =
    instance.amount != null && instance.amount !== '' && Number(instance.amount) > 0;
  const amountChanged = typeof instance.changed === 'function' && instance.changed('amount');
  if (!explicitAmount || hasChanged || !amountChanged) {
    instance.quantity = qty;
    instance.amount = Number((price * qty).toFixed(2));
  }
}

// 规则：exchangeRate 为唯一汇率入口（精确 DECIMAL(12,6)）；CNY 按 1:1；
//      非 CNY 且未 locked 指定时，按模式查 ExchangeRate 表；缺少汇率直接抛 HTTP 400（禁止静默 7.2 兜底）。
async function resolveLocalAmount(instance) {
  const amount = Number(instance.amount) || 0;
  const currency = String(instance.currency || 'CNY').toUpperCase();

  if (!currency || currency === 'CNY') {
    instance.exchangeRate = 1;
    instance.localAmount = amount;
    return;
  }

  const effRate =
    instance.exchangeRate != null && instance.exchangeRate !== '' ? instance.exchangeRate : null;

  // 如果模式是 locked 且传入了锁定汇率
  if (instance.exchangeRateMode === 'locked' && effRate != null && effRate !== '') {
    instance.exchangeRate = Number(effRate);
    instance.localAmount = Number((amount * instance.exchangeRate).toFixed(2));
    return;
  }

  try {
    const { getRate } = require('../services/rateLookupService');
    let targetDate = new Date();
    let exactDay = false;

    if (instance.exchangeRateMode === 'departure') {
      const { Order } = require('../services/dataAccess');
      const order = await Order.findByPk(instance.orderId, { attributes: ['atd', 'etd'] });
      const dep = order && (order.atd || order.etd);
      if (dep) {
        targetDate = new Date(dep);
        exactDay = true;
      }
    } else if (instance.exchangeRateMode === 'invoice') {
      // 若已有 invoiceNo，通常在记录创建或更新时可以有一个关联的发票日期。为简便，若有settleMonth则按月。
      const raw = instance.settleMonth || instance.createdAt || new Date();
      targetDate = raw instanceof Date ? raw : new Date(raw);
    } else {
      // 默认（原逻辑）月固定汇率
      const raw = instance.settleMonth || instance.createdAt || new Date();
      targetDate = raw instanceof Date ? raw : new Date(raw);
    }

    const periodStr = exactDay
      ? targetDate.toISOString().slice(0, 10)
      : targetDate.toISOString().slice(0, 7);
    const rate = await getRate(currency, 'CNY', periodStr);

    if (rate != null) {
      instance.exchangeRate = Number(rate);
      instance.localAmount = Number((amount * rate).toFixed(2));
    } else {
      const err = new Error(`缺少 ${currency} → CNY 有效汇率，请先在汇率表中维护或手动指定锁定汇率`);
      err.status = 400;
      throw err;
    }
  } catch (e) {
    if (e && e.status === 400) throw e;
    const err = new Error(`无法解析 ${currency} 汇率：${e.message}`);
    err.status = 400;
    throw err;
  }
}

// 默认币种：如果未明确设置，则从系统配置读取（CompanyProfile.defaultCurrency）
async function resolveDefaultCurrency(instance) {
  if (!instance.currency) {
    try {
      const { CompanyProfile } = require('../services/dataAccess');
      const profile = await CompanyProfile.findByPk(1, { attributes: ['defaultCurrency'] });
      if (profile && profile.defaultCurrency) {
        instance.currency = profile.defaultCurrency;
      }
    } catch {
      // 静默失败，保持模型默认值
    }
  }
}

// P0.2 账期自动计算：根据客户账期天数自动推导到期日
async function resolveDueDate(instance) {
  // 仅当设置了 counterpartyId 且未传入 dueDate 时自动计算
  if (instance.counterpartyId && !instance.dueDate) {
    try {
      const { Customer } = require('../services/dataAccess');
      const customer = await Customer.findByPk(instance.counterpartyId, {
        attributes: ['paymentTermDays', 'paymentTerms'],
      });
      const termDays = customer && (customer.paymentTermDays ?? customer.paymentTerms);
      if (termDays) {
        const days = Number(termDays) || 30;
        const created = instance.createdAt || new Date();
        const due = new Date(created);
        due.setDate(due.getDate() + days);
        instance.dueDate = due.toISOString().slice(0, 10);
      }
    } catch {
      // 静默失败，不影响创建流程
    }
  }
}

FinanceRecord.beforeCreate(async (instance) => {
  await resolveDefaultCurrency(instance);
  computeAmountFromUnitPricing(instance);
  await resolveLocalAmount(instance);
  await resolveDueDate(instance);
});

FinanceRecord.beforeUpdate(async (instance) => {
  computeAmountFromUnitPricing(instance);
  // 仅当金额/单价/数量/币种/汇率任一变化时重算，避免覆盖历史本币金额
  if (
    instance.changed('amount') ||
    instance.changed('unitPrice') ||
    instance.changed('quantity') ||
    instance.changed('currency') ||
    instance.changed('exchangeRate')
  ) {
    await resolveLocalAmount(instance);
  }
});

FinanceRecord.computeAmountFromUnitPricing = computeAmountFromUnitPricing;
FinanceRecord.resolveLocalAmount = resolveLocalAmount;

module.exports = FinanceRecord;
