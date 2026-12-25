import request from './request';

export const automationAPI = {
  listRules: () => request.get('/automation/rules'),
  updateRule: (code, data) => request.put(`/automation/rules/${code}`, data),
  runRule: (code, data = {}) => request.post(`/automation/rules/${code}/run`, data),
  listLogs: (params) => request.get('/automation/logs', { params }),
  getChannels: () => request.get('/automation/channels'),
  saveChannels: (data) => request.put('/automation/channels', data),
  testChannels: (data = {}) => request.post('/automation/channels/test', data),
};
