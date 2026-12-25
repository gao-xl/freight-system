<template>
  <div class="wizard-body">
    <el-form
      label-position="top"
      size="default"
      @submit.prevent
    >
      <div class="form-grid">
        <el-form-item
          class="span-2"
          label="公司全称（本步保存必填）"
          :error="touched && !form.companyName.trim() ? '请填写公司全称' : ''"
        >
          <el-input
            v-model="form.companyName"
            placeholder="如：青岛海通达国际货运代理有限公司"
            @blur="touched = true"
          />
        </el-form-item>
        <el-form-item label="公司简称（选填）">
          <el-input
            v-model="form.shortName"
            placeholder="如：海通达物流"
          />
        </el-form-item>
        <el-form-item label="英文名称（选填，提单/对账单常用）">
          <el-input
            v-model="form.enName"
            placeholder="如：QINGDAO HAITONGDA LOGISTICS CO., LTD."
          />
        </el-form-item>
        <el-form-item label="统一社会信用代码 / 税号（选填）">
          <el-input
            v-model="form.taxNo"
            placeholder="开票抬头使用"
          />
        </el-form-item>
        <el-form-item label="联系电话（选填）">
          <el-input
            v-model="form.phone"
            placeholder="如：0532-88886666"
          />
        </el-form-item>
        <el-form-item label="公司邮箱（选填）">
          <el-input
            v-model="form.email"
            placeholder="如：service@company.com"
          />
        </el-form-item>
        <el-form-item label="注册 / 办公地址（选填）">
          <el-input
            v-model="form.address"
            placeholder="用于报价单及对账单页脚展示"
          />
        </el-form-item>
      </div>

      <div class="account-box">
        <div
          class="account-toggle"
          role="button"
          tabindex="0"
          @click="showAccount = !showAccount"
          @keyup.enter="showAccount = !showAccount"
        >
          <div>
            <div class="account-title">默认收款银行账号（选填）</div>
            <div class="account-sub">
              用于对账单、Debit Note 与水单核销默认展示，可后续在公司设置中补充
            </div>
          </div>
          <el-icon><ArrowDown v-if="!showAccount" /><ArrowUp v-else /></el-icon>
        </div>
        <div
          v-if="showAccount"
          class="account-fields"
        >
          <div class="form-grid">
            <el-form-item label="收款户名">
              <el-input
                v-model="form.account.accountName"
                placeholder="与公司全称一致或对公户名"
              />
            </el-form-item>
            <el-form-item label="银行账号">
              <el-input
                v-model="form.account.accountNo"
                placeholder="请输入对公银行账号"
              />
            </el-form-item>
            <el-form-item label="开户银行">
              <el-input
                v-model="form.account.bankName"
                placeholder="如：中国银行青岛分行"
              />
            </el-form-item>
            <el-form-item label="账户币种">
              <el-select
                v-model="form.account.currency"
                style="width: 100%"
              >
                <el-option
                  label="CNY 人民币"
                  value="CNY"
                />
                <el-option
                  label="USD 美元"
                  value="USD"
                />
                <el-option
                  label="EUR 欧元"
                  value="EUR"
                />
                <el-option
                  label="HKD 港币"
                  value="HKD"
                />
              </el-select>
            </el-form-item>
          </div>
        </div>
      </div>
    </el-form>
  </div>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { ArrowDown, ArrowUp } from '@element-plus/icons-vue';

const props = defineProps({ model: { type: Object, required: true } });
const form = computed(() => props.model);
const touched = ref(false);
const showAccount = ref(!!(props.model.account?.accountName || props.model.account?.accountNo));

watch(
  () => [props.model.account?.accountName, props.model.account?.accountNo],
  ([name, no]) => {
    if (name || no) showAccount.value = true;
  }
);
</script>

<style scoped>
.wizard-body {
  padding: 4px 0;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 0 12px;
}
.span-2 {
  grid-column: span 2;
}
.account-box {
  margin-top: 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg-subtle);
  overflow: hidden;
}
.account-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 14px;
  cursor: pointer;
}
.account-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-main);
}
.account-sub {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
}
.account-fields {
  padding: 12px 14px 2px;
  border-top: 1px solid var(--border);
  background: var(--bg-card);
}
@media (max-width: 560px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
  .span-2 {
    grid-column: span 1;
  }
}
</style>
