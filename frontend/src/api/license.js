import request from './request';

export const licenseAPI = {
  getStatus: () => request.get('/system/license'),
  activate: (token) => request.post('/system/license/activate', { token }),
  remove: () => request.delete('/system/license'),
};
