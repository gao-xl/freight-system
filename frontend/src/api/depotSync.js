import request from './request';

export const depotConnectorAPI = {
  list: (params) => request.get('/depot-connectors', { params }),
  create: (data) => request.post('/depot-connectors', data),
  update: (id, data) => request.put(`/depot-connectors/${id}`, data),
  remove: (id) => request.delete(`/depot-connectors/${id}`),
  test: (id, data) => request.post(`/depot-connectors/${id}/test`, data || {}),
};

export const depotSyncAPI = {
  previewText: (data) => request.post('/depot-sync/preview-text', data),
  previewFile: (formData) =>
    request.post('/depot-sync/preview-file', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  pull: (data) => request.post('/depot-sync/pull', data),
  apply: (data) => request.post('/depot-sync/apply', data),
  applyLog: (id, data) => request.post(`/depot-sync/logs/${id}/apply`, data || {}),
  logs: (params) => request.get('/depot-sync/logs', { params }),
};
