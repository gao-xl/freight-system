'use strict';

const router = require('express').Router();
const { guard } = require('../../middleware/auth');
const { validate } = require('../../middleware/validate');
const { uploadMemory } = require('../../middleware/upload');
const { enforceUploadedFileMagic } = require('../../utils/fileMagic');
const S = require('../../validation/schemas');
const customerController = require('../../controllers/customerController');
const customerAttachment = require('../../controllers/customerAttachmentController');
const supplierController = require('../../controllers/supplierController');

// 客户管理
const cg = (...args) => guard('customer', ...args);
router.get('/customers', cg('read'), customerController.list);
router.get('/customers/stats', cg('read'), customerController.stats);
router.get('/customers/check-duplicate', cg('read'), customerController.checkDuplicate);
router.get('/customers/dormant', cg('read'), customerController.dormantCustomers);
router.get('/customers/pending-follows', cg('read'), customerController.pendingFollows);
router.get('/customers/import-template', cg('read'), customerController.importTemplate);
router.post(
  '/customers/import',
  cg('create'),
  uploadMemory.single('file'),
  enforceUploadedFileMagic,
  customerController.importExcel
);
router.post('/customers/batch-delete', cg('delete'), customerController.batchRemove);
router.post('/customers/batch-update', cg('update'), customerController.batchUpdate);
// 子资源静态前缀先于 /customers/:id 注册
router.put('/customers/contacts/:contactId', cg('update'), customerController.updateContact);
router.delete('/customers/contacts/:contactId', cg('delete'), customerController.removeContact);
router.put('/customers/bl-parties/:partyId', cg('update'), customerController.updateBlParty);
router.delete('/customers/bl-parties/:partyId', cg('delete'), customerController.removeBlParty);
router.get('/customers/attachments/:id/download', cg('read'), customerAttachment.download);
router.delete('/customers/attachments/:id', cg('delete'), customerAttachment.remove);
router.put(
  '/customers/follows/:followId',
  cg('update'),
  validate(S.followUpdate),
  customerController.updateFollow
);
router.delete('/customers/follows/:followId', cg('delete'), customerController.removeFollow);

router.post('/customers/:id/restore', cg('update'), customerController.restore);
router.get('/customers/:id/overview', cg('read'), customerController.overview);
router.get('/customers/:id/netting', cg('read'), customerController.netting);
router.get('/customers/:id/bl-parties', cg('read'), customerController.listBlParties);
router.post('/customers/:id/bl-parties', cg('update'), customerController.createBlParty);
router.get('/customers/:id/credit-summary', cg('read'), customerController.creditSummary);
router.get('/crm/customers/:id/credit-summary', cg('read'), customerController.creditSummary);
router.get('/customers/:id/contacts', cg('read'), customerController.listContacts);
router.post('/customers/:id/contacts', cg('update'), customerController.createContact);
router.get('/customers/:id/attachments', cg('read'), customerAttachment.list);
router.post(
  '/customers/:id/attachments',
  cg('update'),
  customerAttachment.upload.single('file'),
  enforceUploadedFileMagic,
  customerAttachment.create
);
router.get('/customers/:id/follows', cg('read'), customerController.listFollows);
router.post(
  '/customers/:id/follows',
  cg('update'),
  validate(S.followCreate),
  customerController.createFollow
);
router.get('/customers/:id', cg('read'), customerController.get);
router.post('/customers', cg('create'), validate(S.customerCreate), customerController.create);
router.put('/customers/:id', cg('update'), validate(S.customerUpdate), customerController.update);
router.delete('/customers/:id', cg('delete'), customerController.remove);

// 供应商管理
const sg = (...args) => guard('supplier', ...args);
router.get('/suppliers', sg('read'), supplierController.list);
router.get('/suppliers/import-template', sg('read'), supplierController.importTemplate);
router.post(
  '/suppliers/import',
  sg('create'),
  uploadMemory.single('file'),
  enforceUploadedFileMagic,
  supplierController.importExcel
);
router.post('/suppliers/batch-delete', sg('delete'), supplierController.batchRemove);
router.post('/suppliers/batch-update', sg('update'), supplierController.batchUpdate);
router.post('/suppliers/:id/restore', sg('update'), supplierController.restore);
router.get('/suppliers/:id/overview', sg('read'), supplierController.overview);
router.get('/suppliers/:id', sg('read'), supplierController.get);
router.post('/suppliers', sg('create'), validate(S.supplierCreate), supplierController.create);
router.put('/suppliers/:id', sg('update'), validate(S.supplierUpdate), supplierController.update);
router.delete('/suppliers/:id', sg('delete'), supplierController.remove);

module.exports = router;
