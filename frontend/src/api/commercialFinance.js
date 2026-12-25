import request from './request';

export const paymentRequestAPI = {
  list: (params) => request.get('/finance/payment-requests', { params }),
  get: (id) => request.get(`/finance/payment-requests/${id}`),
  create: (data) => request.post('/finance/payment-requests', data),
  approve: (id, data) => request.post(`/finance/payment-requests/${id}/approve`, data),
  reject: (id, data) => request.post(`/finance/payment-requests/${id}/reject`, data),
  pay: (id, data) => request.post(`/finance/payment-requests/${id}/pay`, data),
};

export const nettingAPI = {
  list: (params) => request.get('/finance/nettings', { params }),
  create: (data) => request.post('/finance/nettings', data),
};

export const voucherAPI = {
  listMappings: () => request.get('/finance/accounting-mappings'),
  saveMapping: (data) => request.post('/finance/accounting-mappings', data),
  deleteMapping: (id) => request.delete(`/finance/accounting-mappings/${id}`),
  exportVouchers: (data) =>
    request.post('/finance/vouchers/export', data, { responseType: 'blob' }),
  exportLogs: () => request.get('/finance/vouchers/logs'),
};

export const diagnosticsAPI = {
  byok: () => request.get('/system/diagnostics/byok'),
  downloadBundle: () => request.get('/system/diagnostics/bundle', { responseType: 'blob' }),
};

export const externalShareAPI = {
  publicView: (token, code = '') =>
    request.get(`/public/share/${token}`, { params: code ? { code } : {} }),
  publicConfirm: (token, data) => request.post(`/public/share/${token}/confirm`, data),
  create: (data) => request.post('/external-shares', data),
  list: (params) => request.get('/external-shares', { params }),
  revoke: (id) => request.post(`/external-shares/${id}/revoke`),
};
