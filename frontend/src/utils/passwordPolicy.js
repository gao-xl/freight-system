// 与后端 backend/src/utils/passwordPolicy.js 保持一致的密码强度规则：
// 8-128 位，且至少同时包含英文字母与数字。

export function checkPasswordRules(pwd) {
  const s = String(pwd ?? '');
  return {
    lengthOk: s.length >= 8 && s.length <= 128,
    hasLetter: /[A-Za-z]/.test(s),
    hasDigit: /\d/.test(s),
  };
}

export function validatePassword(pwd) {
  const s = String(pwd ?? '');
  if (s.length < 8) return { ok: false, message: '密码至少 8 位' };
  if (s.length > 128) return { ok: false, message: '密码不能超过 128 位' };
  if (!/[A-Za-z]/.test(s)) return { ok: false, message: '密码需包含英文字母' };
  if (!/\d/.test(s)) return { ok: false, message: '密码需包含数字' };
  return { ok: true, message: '' };
}
