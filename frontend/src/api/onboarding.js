// Onboarding 引导系统 API 封装
// 静默实例用于探测/预取端点（不弹全局错误 Toast），写操作支持按需由调用方展示明确反馈。
import axios from 'axios';

const silent = axios.create({ baseURL: '/api', timeout: 15000 });
silent.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
silent.interceptors.response.use(
  (response) => {
    const res = response.data;
    if (res && typeof res === 'object' && 'code' in res) {
      if (res.code === 0) return res.data;
      return Promise.reject(new Error(res.message || '请求失败'));
    }
    return res;
  },
  (error) => {
    const msg = error?.response?.data?.message;
    if (msg) {
      error.message = msg;
    }
    return Promise.reject(error);
  }
);

function is404(error) {
  return error?.response?.status === 404;
}

// 系统初始化状态（公开）：GET /api/system/init-status
export function getInitStatus() {
  return silent.get('/system/init-status');
}

// 创建首个管理员（公开，仅空库有效）：POST /api/system/setup-admin
export function setupAdmin(data) {
  return silent.post('/system/setup-admin', data);
}

// 空态与开箱状态权威源：GET /api/onboarding/status
export function getOnboardingStatus() {
  return silent.get('/onboarding/status');
}

// 向导回显聚合快照（需 admin）：GET /api/onboarding/config
export function getOnboardingConfig() {
  return silent.get('/onboarding/config');
}

// Step 2 保存公司主体与可选默认收款银行账号：PUT /api/onboarding/company
export function saveOnboardingCompany(data) {
  return silent.put('/onboarding/company', data);
}

// Step 3 保存默认币种、当月汇率微调与 FCL 预设字典：PUT /api/onboarding/finance-presets
export function saveOnboardingFinancePresets(data) {
  return silent.put('/onboarding/finance-presets', data);
}

// Step 4 / 跳过 / 完成：POST /api/onboarding/complete
export function completeOnboarding(data = {}) {
  return silent.post('/onboarding/complete', data);
}

// 一键生成示例数据：优先新路径，404 回退旧别名
export async function generateDemoData() {
  try {
    return await silent.post('/onboarding/demo-data');
  } catch (error) {
    if (is404(error)) return silent.post('/system/demo-data');
    throw error;
  }
}

// 清空示例数据：优先新路径，404 回退旧别名
export async function clearDemoData() {
  try {
    return await silent.delete('/onboarding/demo-data');
  } catch (error) {
    if (is404(error)) return silent.delete('/system/demo-data');
    throw error;
  }
}

// 系统健康三态：GET /api/system/health
export function getSystemHealth() {
  return silent.get('/system/health');
}

// 默认设置读写（CompanyProfile.defaultCurrency，默认 CNY）
export function getSystemDefaults() {
  return silent.get('/system/defaults');
}
export function saveSystemDefaults(data) {
  return silent.put('/system/defaults', data);
}

// 兼容旧导出：标记向导完成
export function markWizardDone(data = { status: 'completed' }) {
  return completeOnboarding(data).catch(() => null);
}
