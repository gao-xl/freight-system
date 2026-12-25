import request from './request';

export const vatAPI = {
  // 跨订单合票 / CNY 折算 / 拆票预览与生成
  fromFeesVat: (data) => request.post('/finance/invoices/from-fees-vat', data),

  // 单张 / 批量 API 开具与状态同步
  issue: (id) => request.post(`/finance/invoices/${id}/vat-issue`),
  batchIssue: (ids) => request.post('/finance/invoices/vat-batch-issue', { ids }),
  sync: (id) => request.post(`/finance/invoices/${id}/vat-sync`),

  // 红冲
  redFlush: (id, data) => request.post(`/finance/invoices/${id}/red-flush`, data),

  // 版式文件下载（Blob）
  downloadFile: (id, format) =>
    request.get(`/finance/invoices/${id}/files/${format}`, { responseType: 'blob' }),

  // 邮件发送与流水
  sendEmail: (id, data) => request.post(`/finance/invoices/${id}/send-email`, data || {}),
  logs: (id) => request.get(`/finance/invoices/${id}/vat-logs`),

  // 双向 Excel 导入 / 税局导出 / 结果回填
  downloadImportTemplate: () =>
    request.get('/finance/invoices/import-template', { responseType: 'blob' }),
  importExcel: (formData) =>
    request.post('/finance/invoices/import-excel', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  exportTaxExcel: (ids) =>
    request.post('/finance/invoices/export-tax-excel', { ids }, { responseType: 'blob' }),
  importTaxResult: (formData) =>
    request.post('/finance/invoices/import-tax-result', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  // 19 位税收分类编码映射
  listTaxCodes: () => request.get('/vat/tax-codes'),
  createTaxCode: (data) => request.post('/vat/tax-codes', data),
  updateTaxCode: (id, data) => request.put(`/vat/tax-codes/${id}`, data),
  deleteTaxCode: (id) => request.delete(`/vat/tax-codes/${id}`),
  resetTaxCodes: () => request.post('/vat/tax-codes/reset-defaults'),

  // 开票通道配置与风控
  listProviders: () => request.get('/vat/providers'),
  updateProvider: (code, data) => request.put(`/vat/providers/${code}`, data),
  activateProvider: (code) => request.post(`/vat/providers/${code}/activate`),
  testProvider: (code) => request.post(`/vat/providers/${code}/test`),

  // 对外 OpenAPI 客户端管理
  listApiClients: () => request.get('/vat/api-clients'),
  createApiClient: (data) => request.post('/vat/api-clients', data),
  updateApiClient: (id, data) => request.put(`/vat/api-clients/${id}`, data),
  deleteApiClient: (id) => request.delete(`/vat/api-clients/${id}`),
  rotateApiClientSecret: (id) => request.post(`/vat/api-clients/${id}/rotate-secret`),
};
