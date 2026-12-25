import { describe, test, expect } from 'vitest';
import { checkPasswordRules, validatePassword } from '@/utils/passwordPolicy';

describe('passwordPolicy 前后端对齐密码强度校验', () => {
  test('拒绝少于 8 位、缺字母或缺数字的密码', () => {
    expect(validatePassword('Abc123').ok).toBe(false);
    expect(validatePassword('12345678').ok).toBe(false);
    expect(validatePassword('abcdefgh').ok).toBe(false);
    expect(validatePassword('').ok).toBe(false);
  });

  test('拒绝超过 128 位的密码', () => {
    const longPwd = 'A1' + 'a'.repeat(127);
    expect(validatePassword(longPwd).ok).toBe(false);
  });

  test('接受 8-128 位同时包含字母与数字的密码', () => {
    expect(validatePassword('Admin123').ok).toBe(true);
    expect(validatePassword('a1b2c3d4!').ok).toBe(true);
  });

  test('checkPasswordRules 返回实时分项检查状态', () => {
    expect(checkPasswordRules('abc')).toEqual({
      lengthOk: false,
      hasLetter: true,
      hasDigit: false,
    });
    expect(checkPasswordRules('Admin1234')).toEqual({
      lengthOk: true,
      hasLetter: true,
      hasDigit: true,
    });
  });
});
