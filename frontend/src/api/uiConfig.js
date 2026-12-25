import request from './request';

// v1.2 全局模块装配与岗位工作台配置 API
export const uiConfigAPI = {
  get: () => request.get('/system/ui-config'),
  saveModules: (data) => request.put('/system/ui-config/modules', data),
  saveRole: (code, data) => request.put(`/system/ui-config/roles/${code}`, data),
  reset: () => request.post('/system/ui-config/reset'),
};

export const workbenchAPI = {
  get: (roleCode) => request.get(`/workbench/${roleCode}`),
};
