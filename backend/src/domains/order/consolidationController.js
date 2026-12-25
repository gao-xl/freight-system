'use strict';

const { ok, asyncHandler } = require('../../utils/response');
const { splitMasterPayableToChildren } = require('./consolidationService');

const allocateCost = asyncHandler(async (req, res) => {
  const result = await splitMasterPayableToChildren(
    { ...req.body, masterOrderId: Number(req.params.id) },
    req.user
  );
  ok(res, result, `已将主单成本分摊至 ${result.items.length} 票子单`);
});

module.exports = { allocateCost };
