import request from './request';

export const portFacilityAPI = {
  list: (params) => request.get('/port-facilities', { params }),
  get: (id) => request.get(`/port-facilities/${id}`),
  create: (data) => request.post('/port-facilities', data),
  update: (id, data) => request.put(`/port-facilities/${id}`, data),
  remove: (id) => request.delete(`/port-facilities/${id}`),
};

export const portPackAPI = {
  list: () => request.get('/port-presets'),
  summary: (packCode = 'qingdao') => request.get(`/port-presets/${packCode}/summary`),
  importPack: (packCode = 'qingdao', modules) =>
    request.post(`/port-presets/${packCode}/import`, { modules }),
  exportWorkbook: (packCode = 'qingdao') =>
    request.get(`/port-presets/${packCode}/export`, { responseType: 'blob' }),
};

export const qingdaoPresetAPI = {
  summary: () => portPackAPI.summary('qingdao'),
  importPack: (modules) => portPackAPI.importPack('qingdao', modules),
  exportWorkbook: () => portPackAPI.exportWorkbook('qingdao'),
};
