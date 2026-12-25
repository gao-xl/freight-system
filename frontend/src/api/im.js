import request from './request';

export const imAPI = {
  listChannels: () => request.get('/im/channels'),
  saveChannel: (platform, data) => request.put(`/im/channels/${platform}`, data),
  testChannel: (platform) => request.post(`/im/channels/${platform}/test`),
  myBindings: () => request.get('/im/bindings/me'),
  createBindToken: (platform) => request.post('/im/bindings/token', { platform }),
  removeBinding: (id) => request.delete(`/im/bindings/${id}`),
  oauthAuthorize: (platform, params) => request.get(`/im/oauth/${platform}/authorize`, { params }),
  oauthExchange: (platform, data) => request.post(`/im/oauth/${platform}/exchange`, data),
};
