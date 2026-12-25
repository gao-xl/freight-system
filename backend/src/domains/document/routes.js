'use strict';

const router = require('express').Router();
const { authRequired, guard } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { uploadMemory } = require('../../middleware/upload');
const { enforceUploadedFileMagic } = require('../../utils/fileMagic');
const S = require('../../validation/schemas');
const documentController = require('../../controllers/documentController');
const importCtrl = require('../../controllers/importController');
const shareCtrl = require('../../controllers/externalShareController');

// 业务单证
const g = (...args) => guard('document', ...args);
router.get('/documents', g('read'), documentController.list);
router.get('/documents/generate', g('create'), documentController.generate);
router.get('/documents/pdf/booking/:orderId', g('read'), documentController.pdfBooking);
router.get('/documents/pdf/bl/:orderId', g('read'), documentController.pdfBlConfirm);
router.get('/documents/pdf/debit-note/:orderId', g('read'), documentController.pdfDebitNote);
router.get('/documents/pdf/statement', g('read'), documentController.pdfStatement);
router.get('/documents/:id/download', g('read'), documentController.download);
router.get('/documents/:id/file', g('read'), documentController.preview);
router.post('/documents/:id/status', g('update'), documentController.changeStatus);
router.post(
  '/documents/:id/upload',
  g('update'),
  documentController.upload.single('file'),
  enforceUploadedFileMagic,
  documentController.uploadFile
);
router.get('/documents/:id', g('read'), documentController.get);
router.post('/documents', g('create'), validate(S.documentCreate), documentController.create);
router.put('/documents/:id', g('update'), validate(S.documentUpdate), documentController.update);
router.delete('/documents/:id', g('delete'), documentController.remove);

// Excel 批量导入（客户/供应商/订单）
router.get(
  '/import/templates/:biz',
  authRequired,
  importCtrl.importGuard('read'),
  importCtrl.template
);
router.post(
  '/import/:biz',
  authRequired,
  importCtrl.importGuard('create'),
  uploadMemory.single('file'),
  enforceUploadedFileMagic,
  importCtrl.importFile
);

// 免登录微信外部协同确认短链（公开路由带 Token 隔离；管理路由需登录）
router.get('/public/share/:token', shareCtrl.publicView);
router.post('/public/share/:token/confirm', shareCtrl.publicConfirm);
router.get('/external-shares', guard('order', 'read'), shareCtrl.listShares);
router.post('/external-shares', guard('order', 'update'), shareCtrl.createShare);
router.post('/external-shares/:id/revoke', guard('order', 'update'), shareCtrl.revokeShare);

module.exports = router;
