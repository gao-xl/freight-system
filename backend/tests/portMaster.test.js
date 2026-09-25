const test = require('node:test');
const assert = require('node:assert/strict');
const schemas = require('../src/validation/schemas');

test('港口主数据创建：名称必填，编码和排序受约束', () => {
  const valid = schemas.portMasterCreate.validate({
    name: '上海港',
    code: 'cnsha',
    country: '中国',
    enabled: true,
    sort: 10,
  });
  assert.equal(valid.error, undefined);

  assert.ok(schemas.portMasterCreate.validate({ code: 'CNSHA' }).error);
  assert.ok(schemas.portMasterCreate.validate({ name: '上海港', sort: -1 }).error);
});

test('港口主数据更新：允许仅调整启停状态', () => {
  const result = schemas.portMasterUpdate.validate({ enabled: false });
  assert.equal(result.error, undefined);
});
