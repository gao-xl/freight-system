// Onboarding 引导状态 store
// - 服务端状态权威源：GET /api/onboarding/status（含 onboardingStatus / usageMode / demoData / 各资源计数）
// - localStorage 仅保留 Checklist 关闭与上下文提醒去重标记
import { defineStore } from 'pinia';
import { getOnboardingStatus } from '@/api/onboarding';
import { checklistSteps, CORE_IDS } from '@/config/checklistConfig';

const LS_KEY = 'onboarding_flags';

function loadFlags() {
  try {
    return JSON.parse(localStorage.getItem(LS_KEY) || '{}');
  } catch {
    return {};
  }
}
function saveFlags(flags) {
  localStorage.setItem(LS_KEY, JSON.stringify(flags));
}

export const useOnboardingStore = defineStore('onboarding', {
  state: () => ({
    status: null, // GET /api/onboarding/status 快照
    statusLoaded: false,
    loadedUserId: null,
    groupCount: 0, // 团队模式小组数（建组进阶步完成判定）
    flags: loadFlags(), // { checklistDismissed, usage, remindersShown, remindersSuppressed }
  }),
  getters: {
    usage(state) {
      const mode = state.status?.usageMode || state.flags.usage;
      return mode === 'team' ? 'team' : 'personal';
    },
    onboardingStatus(state) {
      return state.status?.onboardingStatus || 'pending';
    },
    // Checklist 步骤（核心 4 步 + 进阶 + 团队建组），全部派生自真实数据
    steps(state) {
      const mode = state.status?.usageMode || state.flags.usage;
      const usage = mode === 'team' ? 'team' : 'personal';
      return checklistSteps
        .filter((s) => !s.teamOnly || usage === 'team')
        .map((s) => ({
          ...s,
          done: s.done(state.status, state.groupCount || 0),
        }));
    },
    coreDone() {
      const core = this.steps.filter((st) => CORE_IDS.includes(st.id));
      return core.length > 0 && core.every((st) => st.done);
    },
    allDone() {
      return this.steps.length > 0 && this.steps.every((st) => st.done);
    },
    // 是否展示 Checklist：核心未全完成 且 未被手动关闭
    showChecklist() {
      return !this.coreDone && !this.flags.checklistDismissed;
    },
  },
  actions: {
    // 拉取空态与开箱状态权威源（失败时 fail-open，不阻塞业务页面）
    async fetchStatus(userId = null) {
      try {
        this.status = await getOnboardingStatus();
        this.statusLoaded = true;
        this.loadedUserId = userId;
        if (this.status?.usageMode) {
          this.setUsage(this.status.usageMode);
        }
      } catch {
        this.statusLoaded = false;
      }
      return this.status;
    },
    markStatus(onboardingStatus, usageMode, userId = undefined) {
      if (!this.status) this.status = {};
      if (onboardingStatus) this.status.onboardingStatus = onboardingStatus;
      if (usageMode) {
        this.status.usageMode = usageMode;
        this.setUsage(usageMode);
      }
      if (userId !== undefined) this.loadedUserId = userId;
      this.statusLoaded = true;
    },
    resetSessionState() {
      this.status = null;
      this.statusLoaded = false;
      this.loadedUserId = null;
    },
    setFlag(key, value) {
      this.flags[key] = value;
      saveFlags(this.flags);
    },
    dismissChecklist() {
      this.setFlag('checklistDismissed', true);
    },
    setUsage(usage) {
      this.setFlag('usage', usage === 'team' ? 'team' : 'personal');
    },
    // 上下文提醒去重：同一场景每账号最多提示一次（自动 1 次）
    shouldRemind(key) {
      if (this.flags.remindersShown && this.flags.remindersShown[key]) return false;
      this.setFlag('remindersShown', { ...(this.flags.remindersShown || {}), [key]: true });
      return true;
    },
    // 手动"不再提示"：压制后该场景永不再提示
    suppressReminder(key) {
      this.setFlag('remindersSuppressed', {
        ...(this.flags.remindersSuppressed || {}),
        [key]: true,
      });
      this.setFlag('remindersShown', { ...(this.flags.remindersShown || {}), [key]: true });
    },
    isReminderSuppressed(key) {
      return !!(this.flags.remindersSuppressed && this.flags.remindersSuppressed[key]);
    },
  },
});
