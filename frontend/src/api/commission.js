import request from './request';

const crud = (resource) => ({
  list: (params) => request.get(`/${resource}`, { params }),
  get: (id) => request.get(`/${resource}/${id}`),
  create: (data) => request.post(`/${resource}`, data),
  update: (id, data) => request.put(`/${resource}/${id}`, data),
  remove: (id) => request.delete(`/${resource}/${id}`),
});

export const commissionAPI = {
  ...crud('commissions'),
  salesUsers: () => request.get('/commissions/sales-users'),
  generate: (orderId) => request.post('/commissions/generate', { orderId }),
  confirm: (id) => request.post(`/commissions/${id}/confirm`),
  cancel: (id, reason) => request.post(`/commissions/${id}/cancel`, { reason }),
  receive: (id, data = {}) => request.post(`/commissions/${id}/receive`, data),
};
export const commissionRuleAPI = crud('commission-rules');
