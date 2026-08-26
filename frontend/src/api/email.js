import request from './request';

// F1 邮件自动建单：收件解析确认队列
export const emailTaskAPI = {
  list: (params) => request.get('/emails/tasks', { params }),
  detail: (id) => request.get(`/emails/tasks/${id}`),
  confirm: (id, data) => request.post(`/emails/tasks/${id}/confirm`, data),
  ignore: (id) => request.post(`/emails/tasks/${id}/ignore`),
  run: () => request.post('/emails/tasks/run'),
};
