const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { assessReceivables } = require('../src/domains/order/releasePolicy');

const paid = (amount = '100.00', currency = 'CNY') => ({
  amount,
  paidAmount: amount,
  currency,
  status: 'paid',
});

describe('放单资金关卡必须逐笔核销并对未知情况关闭自动批准', () => {
  test('没有应收记录不能被当作余额为零并自动批准', () => {
    const result = assessReceivables([]);
    assert.equal(result.autoApproved, false);
    assert.equal(result.reasonCode, 'NO_RECEIVABLE');
    assert.equal(result.receivableBalance, null);
  });

  test('每笔应收均有完整核销记录时保留自动批准', () => {
    const result = assessReceivables([paid('100.00'), paid('20.50')]);
    assert.equal(result.autoApproved, true);
    assert.equal(result.receivableBalance, 0);
    assert.equal(result.reasonCode, null);
  });

  test('超额核销不能抵消另一笔未收款', () => {
    const result = assessReceivables([
      { ...paid('100.00'), paidAmount: '120.00' },
      { ...paid('100.00'), paidAmount: '80.00', status: 'partial' },
    ]);
    assert.equal(result.autoApproved, false);
    assert.equal(result.balancesByCurrency.CNY, 20);
  });

  test('冲销、豁免、零金额和无效金额均转人工', () => {
    for (const row of [
      { ...paid(), reverseRef: 5 },
      { ...paid(), reversedAt: new Date() },
      { ...paid(), status: 'waived' },
      paid('0.00'),
      paid('-100.00'),
      paid('1.001'),
      paid('999999999999999999.00'),
      { ...paid(), currency: '' },
      { ...paid(), paidAmount: 'NaN' },
    ]) {
      assert.equal(assessReceivables([row]).autoApproved, false);
    }
  });

  test('多币种逐笔结清可通过；未结清按币种列出而不伪造合计', () => {
    assert.equal(
      assessReceivables([paid('100.00', 'USD'), paid('100.00', 'CNY')]).autoApproved,
      true
    );
    const result = assessReceivables([
      paid('100.00', 'USD'),
      { ...paid('100.00', 'CNY'), paidAmount: '80.00', status: 'partial' },
    ]);
    assert.equal(result.autoApproved, false);
    assert.equal(result.receivableBalance, null);
    assert.deepEqual(result.balancesByCurrency, { USD: 0, CNY: 20 });
  });
});
