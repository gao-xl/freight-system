'use strict';

// 客户口径的应收条件：供应商返给公司的返佣（category=commission）虽然记为应收，
// 但付款方是供应商而不是客户，授信、对账单、放单判定、账龄等客户口径统计必须排除。
const { Op } = require('sequelize');

const COMMISSION_CATEGORY = 'commission';

const CUSTOMER_RECEIVABLE = {
  direction: 'receivable',
  category: { [Op.ne]: COMMISSION_CATEGORY },
};

module.exports = { COMMISSION_CATEGORY, CUSTOMER_RECEIVABLE };
