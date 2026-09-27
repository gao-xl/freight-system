const { describe, test, mock } = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const finance = require('../src/integrations/adapters/finance');

describe('财务对接不得把模拟结果当真实成功', () => {
  test('未配置服务地址时拒绝发送', async () => {
    await assert.rejects(finance.send({}, { voucherId: 'V1' }), /未配置服务地址/);
  });

  test('上游明确拒绝或返回模拟结果时拒绝确认', async () => {
    for (const body of [{ success: false }, { ok: false }, { mock: true }, { simulated: true }]) {
      const post = mock.method(axios, 'post', async () => ({ data: body }));
      try {
        await assert.rejects(
          finance.send({ baseUrl: 'https://example.invalid' }, { voucherId: 'V1' }),
          /未确认真实接收/
        );
      } finally {
        post.mock.restore();
      }
    }
  });

  test('上游真实确认时返回响应', async () => {
    const post = mock.method(axios, 'post', async () => ({
      data: { success: true, externalId: 'E1' },
    }));
    try {
      const result = await finance.send(
        { baseUrl: 'https://example.invalid' },
        { voucherId: 'V1' }
      );
      assert.equal(result.externalId, 'E1');
    } finally {
      post.mock.restore();
    }
  });
});
