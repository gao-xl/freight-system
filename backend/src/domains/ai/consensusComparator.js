'use strict';

// 双模型并行盲审比对器 + 人工修改 Diff 计算器
const { validateISO6346 } = require('../../utils/containerValidator');

const NUMERIC_KEYS = new Set([
  'amount',
  'totalAmount',
  'unitPrice',
  'quantity',
  'grossWeight',
  'netWeight',
  'tareWeight',
  'vgmWeight',
  'volume',
  'packages',
  'packageCount',
  'freeDays',
  'originalBLCount',
]);

const ID_KEYS = new Set([
  'orderNo',
  'bookingNo',
  'blNo',
  'containerNo',
  'sealNo',
  'bankRef',
  'pol',
  'pod',
  'currency',
  'hsCode',
  'containerType',
]);

const DATE_KEYS = new Set([
  'receivedDate',
  'etd',
  'eta',
  'siCutoff',
  'vgmCutoff',
  'customsCutoff',
  'portCutoff',
  'dueDate',
  'validUntil',
]);

function normalizeValueForCompare(key, val) {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'boolean') return String(val);

  if (NUMERIC_KEYS.has(key)) {
    const n = Number(String(val).replace(/[,￥$¥\sA-Za-z]/g, ''));
    return Number.isFinite(n) ? Number(n.toFixed(4)).toString() : String(val).trim();
  }
  if (ID_KEYS.has(key)) {
    return String(val).trim().toUpperCase().replace(/\s+/g, '');
  }
  if (DATE_KEYS.has(key)) {
    const raw = String(val).trim();
    const ymd = raw.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (ymd) {
      return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return raw.replace(/[/.]/g, '-');
  }
  if (typeof val === 'object') {
    return JSON.stringify(val);
  }
  return String(val)
    .trim()
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[.,;:'"()（）【】]/g, '');
}

// 逐字段比对主模型 A 与复核模型 B 的盲提 JSON
function compareDualOutputs(primaryObj = {}, secondaryObj = {}) {
  const merged = {};
  const conflicts = [];
  const consensusFields = [];
  const allKeys = new Set([...Object.keys(primaryObj || {}), ...Object.keys(secondaryObj || {})]);

  for (const key of allKeys) {
    if (key.startsWith('_')) continue;
    const valA = primaryObj ? primaryObj[key] : undefined;
    const valB = secondaryObj ? secondaryObj[key] : undefined;
    const normA = normalizeValueForCompare(key, valA);
    const normB = normalizeValueForCompare(key, valB);

    if (normA === normB) {
      merged[key] = valA !== undefined && valA !== '' ? valA : valB;
      if (normA !== '') consensusFields.push(key);
      continue;
    }

    // 数组字段（如箱单、费用明细）做摘要级比对，避免误报微小顺序差
    if (Array.isArray(valA) && Array.isArray(valB)) {
      if (valA.length === valB.length && JSON.stringify(valA) === JSON.stringify(valB)) {
        merged[key] = valA;
        consensusFields.push(key);
        continue;
      }
    }

    // 针对箱号，用 ISO 6346 校验位提供智能推荐提示
    let hint = null;
    if (key === 'containerNo') {
      const checkA = validateISO6346(valA);
      const checkB = validateISO6346(valB);
      if (checkA.valid && !checkB.valid) hint = 'primary_valid_iso6346';
      else if (checkB.valid && !checkA.valid) hint = 'secondary_valid_iso6346';
    }

    merged[key] = hint === 'secondary_valid_iso6346' ? valB : (valA ?? valB);
    conflicts.push({
      field: key,
      primaryValue: valA ?? null,
      secondaryValue: valB ?? null,
      hint,
      resolved: false,
    });
  }

  return {
    mergedDraft: merged,
    conflicts,
    consensusFields,
    hasConflicts: conflicts.length > 0,
  };
}

// 计算人工确认终值 vs AI 原始合并草稿之间的修改字段（用于纠错审计看板）
function computeModifiedFields(aiDraft = {}, humanFinal = {}) {
  const modified = [];
  const keys = new Set([...Object.keys(aiDraft || {}), ...Object.keys(humanFinal || {})]);
  for (const key of keys) {
    if (key.startsWith('_')) continue;
    const before = normalizeValueForCompare(key, aiDraft ? aiDraft[key] : undefined);
    const after = normalizeValueForCompare(key, humanFinal ? humanFinal[key] : undefined);
    if (before !== after) {
      modified.push({
        field: key,
        aiValue: aiDraft ? (aiDraft[key] ?? null) : null,
        humanValue: humanFinal ? (humanFinal[key] ?? null) : null,
      });
    }
  }
  return modified;
}

module.exports = {
  normalizeValueForCompare,
  compareDualOutputs,
  computeModifiedFields,
};
