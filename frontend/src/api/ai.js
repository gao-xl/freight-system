import request from './request';

export const aiAPI = {
  runtimeConfig: () => request.get('/ai/runtime-config'),

  // 多端点模型池
  listProviders: () => request.get('/ai/providers'),
  createProvider: (data) => request.post('/ai/providers', data),
  updateProvider: (id, data) => request.put(`/ai/providers/${id}`, data),
  deleteProvider: (id) => request.delete(`/ai/providers/${id}`),
  testProvider: (data) => request.post('/ai/providers/test', data),

  // 9 大模块独立开关与全局预算
  listModules: () => request.get('/ai/modules'),
  updateModule: (code, data) => request.put(`/ai/modules/${code}`, data),

  // 效能与审计看板 & 别名字典
  analytics: () => request.get('/ai/analytics'),
  listAliases: (params) => request.get('/ai/aliases', { params }),
  saveAlias: (data) => request.post('/ai/aliases', data),
  deleteAlias: (id) => request.delete(`/ai/aliases/${id}`),

  // 业务作业入口
  extract: (formData) =>
    request.post('/ai/extract', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 90000,
    }),
  inboxUpload: (formData) =>
    request.post('/ai/inbox/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    }),
  crossCheck: (formData) =>
    request.post('/ai/cross-check', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 90000,
    }),
  reconcileAp: (formData) =>
    request.post('/ai/finance/reconcile-ap', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    }),
  opsComm: (data) => request.post('/ai/ops-comm', data, { timeout: 60000 }),

  // 待确认草稿队列
  listTasks: (params) => request.get('/ai/tasks', { params }),
  getTask: (id) => request.get(`/ai/tasks/${id}`),
  confirmTask: (id, data) => request.post(`/ai/tasks/${id}/confirm`, data),
  rejectTask: (id, reason) => request.post(`/ai/tasks/${id}/reject`, { reason }),
};
