<template>
  <div class="wizard-body">
    <el-form
      label-position="top"
      size="large"
      @submit.prevent
    >
      <div class="form-grid">
        <el-form-item label="管理员用户名（必填）">
          <el-input
            v-model="form.username"
            placeholder="如 admin"
            :prefix-icon="User"
          />
        </el-form-item>
        <el-form-item label="管理员姓名（必填）">
          <el-input
            v-model="form.name"
            placeholder="如 张三"
            :prefix-icon="Postcard"
          />
        </el-form-item>
      </div>
      <el-form-item label="设置密码（必填）">
        <el-input
          v-model="form.password"
          type="password"
          placeholder="8-128 位，需同时包含字母与数字"
          :prefix-icon="Lock"
          show-password
        />
        <div class="pwd-rules">
          <span :class="{ ok: rules.lengthOk }">
            <el-icon><CircleCheck /></el-icon>8 位及以上
          </span>
          <span :class="{ ok: rules.hasLetter }">
            <el-icon><CircleCheck /></el-icon>包含英文字母
          </span>
          <span :class="{ ok: rules.hasDigit }">
            <el-icon><CircleCheck /></el-icon>包含数字
          </span>
        </div>
      </el-form-item>
      <el-form-item
        label="确认密码（必填）"
        :error="form.confirm && form.confirm !== form.password ? '两次输入的密码不一致' : ''"
      >
        <el-input
          v-model="form.confirm"
          type="password"
          placeholder="再次输入密码"
          :prefix-icon="Lock"
          show-password
        />
      </el-form-item>
    </el-form>
    <p class="hint">该账号将拥有系统最高管理权限，创建后可直接继续完成公司与 FCL 基础预设。</p>
  </div>
</template>

<script setup>
import { computed } from 'vue';
import { User, Lock, Postcard, CircleCheck } from '@element-plus/icons-vue';
import { checkPasswordRules } from '@/utils/passwordPolicy';

const props = defineProps({ model: { type: Object, required: true } });
const form = computed(() => props.model);
const rules = computed(() => checkPasswordRules(form.value.password));
</script>

<style scoped>
.wizard-body {
  padding: 4px 0;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 12px;
}
.pwd-rules {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-muted);
}
.pwd-rules span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.pwd-rules span.ok {
  color: var(--success);
}
.hint {
  font-size: 12px;
  color: var(--text-muted);
  margin: 8px 0 0;
}
@media (max-width: 560px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
