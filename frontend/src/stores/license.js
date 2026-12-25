import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { licenseAPI } from '@/api/license';

const DEFAULT_STATE = {
  edition: 'community',
  status: 'community_free',
  licenseId: null,
  customerName: '',
  maxSeats: 2,
  activeSeats: 0,
  seatExceeded: false,
  whiteLabel: false,
  brandName: 'Logix Lite',
  issuedAt: null,
  expiresAt: null,
  graceDays: 15,
  inGrace: false,
  graceRemainingDays: null,
  readOnly: false,
  tokenConfigured: false,
  invalidReason: null,
};

export const useLicenseStore = defineStore('license', () => {
  const state = ref({ ...DEFAULT_STATE });
  const loaded = ref(false);
  const loading = ref(false);

  const showWatermark = computed(() => !state.value.whiteLabel);
  const isReadOnly = computed(() => Boolean(state.value.readOnly));
  const inGrace = computed(() => Boolean(state.value.inGrace));
  const isCommercial = computed(
    () => state.value.edition === 'commercial' && !state.value.readOnly
  );
  const brandLabel = computed(() => state.value.brandName || 'Logix Lite');

  async function fetchStatus(force = false) {
    if (loaded.value && !force) return state.value;
    loading.value = true;
    try {
      const res = await licenseAPI.getStatus();
      const data = res && res.edition ? res : res?.data || null;
      if (data) {
        state.value = { ...DEFAULT_STATE, ...data };
      }
      loaded.value = true;
    } catch {
      // 未登录或网络瞬断时维持默认状态，不阻断页面渲染
    } finally {
      loading.value = false;
    }
    return state.value;
  }

  async function activate(token) {
    const res = await licenseAPI.activate(token);
    const data = res && res.edition ? res : res?.data || null;
    if (data) {
      state.value = { ...DEFAULT_STATE, ...data };
      loaded.value = true;
    }
    return state.value;
  }

  async function remove() {
    const res = await licenseAPI.remove();
    const data = res && res.edition ? res : res?.data || null;
    if (data) {
      state.value = { ...DEFAULT_STATE, ...data };
      loaded.value = true;
    }
    return state.value;
  }

  return {
    state,
    loaded,
    loading,
    showWatermark,
    isReadOnly,
    inGrace,
    isCommercial,
    brandLabel,
    fetchStatus,
    activate,
    remove,
  };
});
