'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluateCustomerCreditBlock } = require('../src/services/currencyService');
const {
  classifyActivityStatus,
  computeNettingByCurrency,
} = require('../src/controllers/customerController');

test('evaluateCustomerCreditBlock 正确拦截黑名单/超限/超期30天', () => {
  assert.equal(evaluateCustomerCreditBlock({ status: 'inactive' }, null, 0).status, 403);
  assert.equal(
    evaluateCustomerCreditBlock(
      { status: 'active', creditControlMode: 'block_over_limit' },
      { isOverCredit: true, warningMessage: '超限' },
      0
    ).status,
    409
  );
  assert.equal(
    evaluateCustomerCreditBlock(
      { status: 'active', creditControlMode: 'block_over_limit' },
      { isOverCredit: false, warningMessage: '' },
      35
    ).status,
    409
  );
  assert.equal(
    evaluateCustomerCreditBlock(
      { status: 'active', creditControlMode: 'warn' },
      { isOverCredit: true, warningMessage: '超限' },
      45
    ).allowed,
    true
  );
});

test('classifyActivityStatus 分层准确', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  assert.equal(classifyActivityStatus(null, now), 'new');
  assert.equal(classifyActivityStatus('2026-12-10T00:00:00Z', now), 'active');
  assert.equal(classifyActivityStatus('2026-11-15T00:00:00Z', now), 'dormant_30d');
  assert.equal(classifyActivityStatus('2026-10-01T00:00:00Z', now), 'at_risk_60d');
});

test('computeNettingByCurrency 严格分币种互抵不裸加', () => {
  const res = computeNettingByCurrency(
    [
      { currency: 'USD', amount: 1000, paidAmount: 200, status: 'partial' },
      { currency: 'CNY', amount: 5000, paidAmount: 0, status: 'unpaid' },
      { currency: 'USD', amount: 300, paidAmount: 300, status: 'paid' },
    ],
    [{ currency: 'USD', amount: 300, paidAmount: 50, status: 'partial' }]
  );
  const usd = res.find((r) => r.currency === 'USD');
  const cny = res.find((r) => r.currency === 'CNY');
  assert.equal(usd.receivableOpen, 800);
  assert.equal(usd.payableOpen, 250);
  assert.equal(usd.net, 550);
  assert.equal(cny.receivableOpen, 5000);
  assert.equal(cny.payableOpen, 0);
  assert.equal(cny.net, 5000);
});
