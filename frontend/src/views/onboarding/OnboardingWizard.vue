<template>
  <div class="wizard-page">
    <div class="wizard-box">
      <div class="wizard-topbar">
        <span class="wizard-badge">
          {{ isReconfigure ? '重新配置初始化参数' : 'FCL 开箱初始化向导' }}
        </span>
        <el-button
          v-if="isReconfigure"
          link
          type="primary"
          @click="router.push('/system')"
          >返回系统设置</el-button
        >
        <el-button
          v-else-if="canSkipAll"
          link
          type="info"
          :loading="completing"
          @click="skipAll"
          >暂不配置，直接进入系统</el-button
        >
      </div>

      <div class="wizard-head">
        <div class="wizard-logo">
          <img
            src="/icons/icon-192.svg"
            alt="货代管理系统"
          />
        </div>
        <h2>{{ currentStep.title || '初始化系统' }}</h2>
        <p class="wizard-sub">{{ currentStep.desc }}</p>
      </div>

      <el-steps
        :active="stepIndex"
        align-center
        finish-status="success"
        class="wizard-steps"
      >
        <el-step
          v-for="(s, idx) in steps"
          :key="s.id"
          :title="s.label"
          :class="{ 'step-clickable': canJumpTo(idx) }"
          @click="jumpTo(idx)"
        />
      </el-steps>

      <div
        v-loading="initializing"
        class="wizard-content"
      >
        <WizardAdmin
          v-if="currentStep.id === 'admin'"
          :model="adminForm"
        />
        <WizardCompany
          v-else-if="currentStep.id === 'company'"
          :model="companyForm"
        />
        <WizardFinancePresets
          v-else-if="currentStep.id === 'finance'"
          :model="financeForm"
          :presets="presetsMeta"
        />
        <WizardLaunch
          v-else-if="currentStep.id === 'launch'"
          :usage="usageMode"
          :prepare="prepareMode"
          :demo-data="demoDataMeta"
          :loading="demoLoading"
          :reconfigure="isReconfigure"
          @update:usage="usageMode = $event"
          @choose="choosePrepare"
        />
      </div>

      <div class="wizard-foot">
        <el-button
          v-if="canGoPrev"
          text
          @click="prev"
          >上一步</el-button
        >
        <div v-else />
        <div class="wizard-foot-right">
          <el-button
            v-if="currentStep.skippable"
            text
            type="info"
            @click="skipStep"
            >跳过此步</el-button
          >
          <el-button
            v-if="currentStep.id !== 'launch'"
            type="primary"
            :loading="saving"
            :disabled="!canProceed"
            @click="goNext"
          >
            {{ currentStep.cta || '保存并继续' }}
          </el-button>
          <el-button
            v-else
            type="primary"
            :loading="completing"
            @click="finishWizard('completed', usageMode)"
          >
            {{ isReconfigure ? '保存并返回系统' : '完成并进入系统' }}
          </el-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import WizardAdmin from '@/components/onboarding/WizardAdmin.vue';
import WizardCompany from '@/components/onboarding/WizardCompany.vue';
import WizardFinancePresets from '@/components/onboarding/WizardFinancePresets.vue';
import WizardLaunch from '@/components/onboarding/WizardLaunch.vue';
import {
  getInitStatus,
  setupAdmin,
  getOnboardingConfig,
  saveOnboardingCompany,
  saveOnboardingFinancePresets,
  completeOnboarding,
  generateDemoData,
} from '@/api/onboarding';
import { useAuthStore } from '@/stores/auth';
import { useOnboardingStore } from '@/stores/onboarding';
import { safeHome } from '@/router';
import { validatePassword } from '@/utils/passwordPolicy';
import { track } from '@/utils/track';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();
const onboarding = useOnboardingStore();

const initializing = ref(true);
const saving = ref(false);
const completing = ref(false);
const demoLoading = ref(false);
const needsAdminStep = ref(false);
const stepIndex = ref(0);

const adminForm = reactive({
  username: 'admin',
  name: '',
  password: '',
  confirm: '',
});

const companyForm = reactive({
  companyName: '',
  shortName: '',
  enName: '',
  taxNo: '',
  phone: '',
  address: '',
  email: '',
  account: {
    accountName: '',
    accountNo: '',
    bankName: '',
    currency: 'CNY',
  },
});

const financeForm = reactive({
  defaultCurrency: 'CNY',
  period: '',
  rates: [
    { baseCurrency: 'USD', targetCurrency: 'CNY', rate: 7.2 },
    { baseCurrency: 'EUR', targetCurrency: 'CNY', rate: 7.8 },
    { baseCurrency: 'HKD', targetCurrency: 'CNY', rate: 0.92 },
  ],
  seedPorts: true,
  seedFeeTemplates: true,
});

const presetsMeta = ref({
  portsCount: 0,
  feeTemplatesCount: 0,
  defaultPortsTotal: 14,
  defaultFeeTemplatesTotal: 2,
});
const demoDataMeta = ref({ enabled: true, active: false, canGenerate: true });
const usageMode = ref('personal');
const prepareMode = ref('manual');

const isReconfigure = computed(() => route.query.mode === 'reconfigure');

const steps = computed(() => {
  const list = [];
  if (needsAdminStep.value) {
    list.push({
      id: 'admin',
      label: '创建管理员',
      title: '初始化系统管理员',
      desc: '系统首次启动，请先创建拥有全部权限的管理员账号，随后即可完成业务预设。',
      cta: '创建并继续',
      skippable: false,
    });
  }
  list.push(
    {
      id: 'company',
      label: '公司主体',
      title: '公司主体与默认收款账号',
      desc: '公司名称、税号与默认收款账号将直接用于报价单、提单及客户对账单。',
      cta: '保存并继续',
      skippable: true,
    },
    {
      id: 'finance',
      label: 'FCL 预设',
      title: '币种、当月汇率与 FCL 字典',
      desc: '确认本位币与当月参考汇率，并一键补齐常用海运港口与 FCL 费用模板。',
      cta: '保存并继续',
      skippable: true,
    },
    {
      id: 'launch',
      label: '模式与起步',
      title: '协作模式与数据起步',
      desc: '选择团队协作模式，并决定直接开始录入或一键生成 FCL 全闭环示例数据。',
      skippable: false,
    }
  );
  return list;
});

const currentStep = computed(() => steps.value[stepIndex.value] || {});
const canSkipAll = computed(() => auth.isLoggedIn && !needsAdminStep.value && !isReconfigure.value);
const canGoPrev = computed(() => {
  if (stepIndex.value <= 0) return false;
  const prevStep = steps.value[stepIndex.value - 1];
  return prevStep && prevStep.id !== 'admin';
});

const canProceed = computed(() => {
  const id = currentStep.value.id;
  if (id === 'admin') {
    return (
      adminForm.username.trim().length >= 2 &&
      !!adminForm.name.trim() &&
      validatePassword(adminForm.password).ok &&
      adminForm.password === adminForm.confirm
    );
  }
  if (id === 'company') {
    return !!companyForm.companyName.trim();
  }
  return true;
});

function canJumpTo(idx) {
  if (!isReconfigure.value) return false;
  return steps.value[idx]?.id !== 'admin';
}

function jumpTo(idx) {
  if (canJumpTo(idx)) stepIndex.value = idx;
}

function prev() {
  if (canGoPrev.value) stepIndex.value -= 1;
}

function skipStep() {
  if (stepIndex.value < steps.value.length - 1) {
    stepIndex.value += 1;
  } else {
    finishWizard('skipped', usageMode.value);
  }
}

async function loadConfigSnapshot() {
  try {
    const cfg = await getOnboardingConfig();
    if (!cfg) return;
    if (cfg.profile) {
      companyForm.companyName = cfg.profile.companyName || '';
      companyForm.shortName = cfg.profile.shortName || '';
      companyForm.enName = cfg.profile.enName || '';
      companyForm.taxNo = cfg.profile.taxNo || '';
      companyForm.phone = cfg.profile.phone || '';
      companyForm.address = cfg.profile.address || '';
      companyForm.email = cfg.profile.email || '';
      financeForm.defaultCurrency = cfg.profile.defaultCurrency || 'CNY';
      usageMode.value = cfg.profile.usageMode || 'personal';
    }
    if (cfg.defaultAccount) {
      companyForm.account.accountName = cfg.defaultAccount.accountName || '';
      companyForm.account.accountNo = cfg.defaultAccount.accountNo || '';
      companyForm.account.bankName = cfg.defaultAccount.bankName || '';
      companyForm.account.currency = cfg.defaultAccount.currency || 'CNY';
    }
    if (Array.isArray(cfg.rates) && cfg.rates.length) {
      financeForm.rates = cfg.rates.map((r) => ({ ...r }));
    }
    financeForm.period = cfg.period || '';
    if (cfg.presets) presetsMeta.value = cfg.presets;
    if (cfg.demoData) demoDataMeta.value = cfg.demoData;
  } catch {
    /* 拉取回显失败不阻塞 */
  }
}

async function goNext() {
  const id = currentStep.value.id;
  if (id === 'admin') return submitAdmin();
  if (id === 'company') return submitCompany();
  if (id === 'finance') return submitFinance();
}

async function submitAdmin() {
  const pw = validatePassword(adminForm.password);
  if (!pw.ok) return ElMessage.warning(pw.message);
  if (adminForm.password !== adminForm.confirm) return ElMessage.warning('两次输入的密码不一致');
  saving.value = true;
  try {
    const data = await setupAdmin({
      username: adminForm.username.trim(),
      name: adminForm.name.trim(),
      password: adminForm.password,
    });
    auth.setSession(data);
    track('onboarding_admin_created');
    ElMessage.success('管理员已创建，请继续完成系统初始化配置');
    await loadConfigSnapshot();
    stepIndex.value = 1;
  } catch (e) {
    ElMessage.error(e?.message || '创建管理员失败');
    if (e?.response?.status === 409) router.replace('/login');
  } finally {
    saving.value = false;
  }
}

async function submitCompany() {
  if (!companyForm.companyName.trim()) return ElMessage.warning('请填写公司全称');
  const acctName = companyForm.account.accountName.trim();
  const acctNo = companyForm.account.accountNo.trim();
  if ((acctName && !acctNo) || (!acctName && acctNo)) {
    return ElMessage.warning('填写默认收款账号时，收款户名和银行账号需同时填写');
  }
  saving.value = true;
  try {
    await saveOnboardingCompany({
      companyName: companyForm.companyName.trim(),
      shortName: companyForm.shortName.trim(),
      enName: companyForm.enName.trim(),
      taxNo: companyForm.taxNo.trim(),
      phone: companyForm.phone.trim(),
      address: companyForm.address.trim(),
      email: companyForm.email.trim(),
      account: acctName && acctNo ? { ...companyForm.account } : undefined,
    });
    track('onboarding_company_saved');
    ElMessage.success('公司信息已保存');
    stepIndex.value += 1;
  } catch (e) {
    ElMessage.error(e?.message || '保存公司信息失败');
  } finally {
    saving.value = false;
  }
}

async function submitFinance() {
  saving.value = true;
  try {
    const res = await saveOnboardingFinancePresets({
      defaultCurrency: financeForm.defaultCurrency,
      period: financeForm.period,
      rates: financeForm.rates.map((r) => ({
        baseCurrency: r.baseCurrency,
        targetCurrency: r.targetCurrency || 'CNY',
        rate: Number(r.rate),
      })),
      seedPorts: financeForm.seedPorts,
      seedFeeTemplates: financeForm.seedFeeTemplates,
    });
    if (res?.ports) presetsMeta.value.portsCount = res.ports.total;
    if (res?.feeTemplates) presetsMeta.value.feeTemplatesCount = res.feeTemplates.total;
    track('onboarding_finance_saved', { currency: financeForm.defaultCurrency });
    ElMessage.success('财务与 FCL 基础预设已保存');
    stepIndex.value += 1;
  } catch (e) {
    ElMessage.error(e?.message || '保存基础预设失败');
  } finally {
    saving.value = false;
  }
}

async function choosePrepare(mode) {
  prepareMode.value = mode;
  if (mode === 'manual') {
    return finishWizard('completed', usageMode.value);
  }
  if (mode === 'import') {
    await finishWizard('completed', usageMode.value, '/import');
    return;
  }
  try {
    await ElMessageBox.confirm(
      '将生成 3 客户、2 供应商、2 份 FCL 报价、2 票 FCL 进出口订单（含集装箱/提单/订舱/报关/锁费与水单/待审批放单）。正式数据不受影响，可随时在系统设置一键清空。',
      '生成 FCL 示例数据？',
      { confirmButtonText: '生成并进入系统', cancelButtonText: '取消', type: 'warning' }
    );
  } catch {
    return;
  }
  demoLoading.value = true;
  try {
    await generateDemoData();
    track('onboarding_demo_created');
    ElMessage.success('FCL 示例数据已生成，可到订单管理查看完整业务闭环');
    await finishWizard('completed', usageMode.value);
  } catch (e) {
    ElMessage.error(e?.message || '示例数据生成失败');
  } finally {
    demoLoading.value = false;
  }
}

async function skipAll() {
  await finishWizard('skipped', usageMode.value);
}

async function finishWizard(status, mode, targetPath = null) {
  completing.value = true;
  try {
    await completeOnboarding({ status, usageMode: mode });
    onboarding.markStatus(status, mode, auth.user?.id || null);
    await onboarding.fetchStatus(auth.user?.id || null);
    track(status === 'skipped' ? 'onboarding_wizard_skipped' : 'onboarding_wizard_finish');
    if (targetPath) {
      router.replace(targetPath);
    } else if (isReconfigure.value) {
      ElMessage.success('初始化参数已更新');
      router.replace('/system');
    } else {
      router.replace(safeHome(auth));
    }
  } catch (e) {
    ElMessage.error(e?.message || '提交初始化状态失败');
  } finally {
    completing.value = false;
  }
}

onMounted(async () => {
  try {
    const init = await getInitStatus();
    if (init?.needsSetup) {
      needsAdminStep.value = true;
      stepIndex.value = 0;
      return;
    }
    if (!auth.token) {
      router.replace('/login');
      return;
    }
    const isAdmin = auth.role === 'admin' || auth.hasPermission('system:*');
    if (!isAdmin) {
      router.replace(safeHome(auth));
      return;
    }
    await onboarding.fetchStatus(auth.user?.id || null);
    if (!isReconfigure.value && onboarding.status?.onboardingStatus !== 'pending') {
      router.replace(safeHome(auth));
      return;
    }
    await loadConfigSnapshot();
  } finally {
    initializing.value = false;
  }
});
</script>

<style scoped>
.wizard-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-page);
  padding: 24px;
}
.wizard-box {
  width: 100%;
  max-width: 680px;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-xl);
  padding: 24px 32px 28px;
  box-shadow: var(--shadow-lg);
}
.wizard-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.wizard-badge {
  font-size: 12px;
  font-weight: 500;
  color: var(--accent-text);
  background: var(--accent-soft);
  padding: 3px 10px;
  border-radius: var(--radius-pill);
}
.wizard-head {
  text-align: center;
  margin-bottom: 18px;
}
.wizard-logo img {
  width: 48px;
  height: 48px;
  margin-bottom: 8px;
}
.wizard-head h2 {
  font-size: 20px;
  font-weight: 700;
  color: var(--text-main);
  margin: 0 0 6px;
}
.wizard-sub {
  font-size: 13px;
  color: var(--text-sub);
  margin: 0;
  line-height: 1.5;
}
.wizard-steps {
  margin-bottom: 20px;
}
.wizard-steps :deep(.step-clickable) {
  cursor: pointer;
}
.wizard-content {
  min-height: 260px;
}
.wizard-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 22px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}
.wizard-foot-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
@media (max-width: 600px) {
  .wizard-box {
    padding: 20px 18px;
  }
}
</style>
