import { defineStore } from 'pinia';
import { ref } from 'vue';
import { aiAPI } from '@/api/ai';

export const useAiConfigStore = defineStore('aiConfig', () => {
  const modules = ref({});
  const pendingCount = ref(0);
  const loaded = ref(false);

  async function refresh() {
    try {
      const data = await aiAPI.runtimeConfig();
      modules.value = data?.modules || {};
      pendingCount.value = Number(data?.pendingCount || 0);
      loaded.value = true;
    } catch {
      // 未登录或接口不可用时静默保持关闭态，不阻塞主界面
    }
  }

  function isEnabled(code) {
    return Boolean(modules.value?.[code]?.enabled);
  }

  function isDualVerify(code) {
    return Boolean(modules.value?.[code]?.dualVerifyEnabled);
  }

  function reset() {
    modules.value = {};
    pendingCount.value = 0;
    loaded.value = false;
  }

  return { modules, pendingCount, loaded, refresh, isEnabled, isDualVerify, reset };
});
