<template>
  <div class="wizard-body">
    <div class="section-label">1. 默认结算本位币</div>
    <div class="currency-grid">
      <div
        v-for="c in currencies"
        :key="c.value"
        class="currency-card"
        :class="{ active: form.defaultCurrency === c.value }"
        role="radio"
        :aria-checked="form.defaultCurrency === c.value"
        tabindex="0"
        @click="form.defaultCurrency = c.value"
        @keyup.enter="form.defaultCurrency = c.value"
      >
        <el-icon class="currency-icon"><Money /></el-icon>
        <div class="currency-code">{{ c.value }}</div>
        <div class="currency-name">{{ c.label }}</div>
        <el-icon
          v-if="form.defaultCurrency === c.value"
          class="currency-check"
          ><CircleCheckFilled
        /></el-icon>
      </div>
    </div>

    <div class="section-label">2. 当月常用汇率确认（{{ form.period || '当月' }}）</div>
    <p class="section-hint">
      FCL 费用录入与锁费严格校验当月汇率，可在此微调常用外币对人民币（CNY）汇率：
    </p>
    <div class="rates-grid">
      <div
        v-for="r in displayRates"
        :key="r.baseCurrency"
        class="rate-row"
      >
        <span class="rate-pair">1 {{ r.baseCurrency }} =</span>
        <el-input-number
          v-model="r.rate"
          :min="0.0001"
          :step="0.01"
          :precision="4"
          controls-position="right"
          size="small"
        />
        <span class="rate-unit">CNY</span>
      </div>
    </div>

    <div class="section-label">3. FCL 基础字典预设（幂等补齐，不覆盖已有数据）</div>
    <div class="preset-list">
      <label class="preset-item">
        <el-checkbox v-model="form.seedPorts" />
        <div class="preset-text">
          <div class="preset-title">
            常用海运港口字典（{{ presets.defaultPortsTotal || 14 }}
            港，含青岛/上海/宁波/深圳/南沙/釜山/汉堡等）
          </div>
          <div class="preset-meta">当前库内已有 {{ presets.portsCount || 0 }} 个港口</div>
        </div>
      </label>
      <label class="preset-item">
        <el-checkbox v-model="form.seedFeeTemplates" />
        <div class="preset-text">
          <div class="preset-title">
            FCL 进出口标准费用模板（{{ presets.defaultFeeTemplatesTotal || 2 }} 套：海出整箱 /
            海进整箱常用费用组合）
          </div>
          <div class="preset-meta">
            当前库内已有 {{ presets.feeTemplatesCount || 0 }} 套费用模板
          </div>
        </div>
      </label>
    </div>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { Money, CircleCheckFilled } from '@element-plus/icons-vue';

const props = defineProps({
  model: { type: Object, required: true },
  presets: { type: Object, default: () => ({}) },
});
const form = computed(() => props.model);
const displayRates = computed(() =>
  (form.value.rates || []).filter((r) => ['USD', 'EUR', 'HKD'].includes(r.baseCurrency))
);
const currencies = [
  { value: 'CNY', label: '人民币' },
  { value: 'USD', label: '美元' },
  { value: 'EUR', label: '欧元' },
];
</script>

<style scoped>
.wizard-body {
  padding: 4px 0;
}
.section-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
  margin: 14px 0 8px;
}
.section-label:first-child {
  margin-top: 0;
}
.section-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 0 0 8px;
}
.currency-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.currency-card {
  position: relative;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  padding: 14px 10px;
  text-align: center;
  cursor: pointer;
  background: var(--bg-card);
  transition:
    border-color var(--motion-fast) var(--ease-standard),
    background var(--motion-fast) var(--ease-standard);
}
.currency-card:hover {
  border-color: var(--brand);
}
.currency-card.active {
  border-color: var(--brand);
  background: var(--onboard-bg);
  box-shadow: 0 0 0 1px var(--brand) inset;
}
.currency-icon {
  font-size: 22px;
  color: var(--brand);
}
.currency-code {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-main);
  margin-top: 4px;
  font-family: var(--font-num);
}
.currency-name {
  font-size: 12px;
  color: var(--text-sub);
}
.currency-check {
  position: absolute;
  top: 8px;
  right: 8px;
  color: var(--brand);
  font-size: 15px;
}
.rates-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}
.rate-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-subtle);
}
.rate-pair,
.rate-unit {
  font-size: 12px;
  color: var(--text-sub);
  white-space: nowrap;
}
.rate-row :deep(.el-input-number) {
  width: 96px;
}
.preset-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.preset-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
  background: var(--bg-subtle);
}
.preset-title {
  font-size: 13px;
  color: var(--text-main);
  font-weight: 500;
}
.preset-meta {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}
@media (max-width: 600px) {
  .currency-grid,
  .rates-grid {
    grid-template-columns: 1fr;
  }
}
</style>
