import request from './request';

export const portMasterAPI = {
  list: (params) => request.get('/port-master', { params }),
  get: (id) => request.get(`/port-master/${id}`),
  create: (data) => request.post('/port-master', data),
  update: (id, data) => request.put(`/port-master/${id}`, data),
  remove: (id) => request.delete(`/port-master/${id}`),
};
