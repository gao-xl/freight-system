const router = require('express').Router();
const { authRequired, requirePermission, requireRole, guard, requireReauthIfEnabled, denyApiKeyAuth, forcePasswordChange } = require('../middleware/auth');

const { dataScope } = require('../middleware/dataScope');

const { validate } = require('../middleware/validate');

const S = require('../validation/schemas');

const feeTemplate = require('../controllers/feeTemplateController'); // N1 费用模板

const portal = require('../controllers/portalController');

const { uploadMemory } = require('../middleware/upload');



// N1 费用模板
router.get('/fee-templates', guard('finance', 'read'), feeTemplate.list);
router.get('/fee-templates/:id', guard('finance', 'read'), feeTemplate.get);
router.post('/fee-templates', guard('finance', 'create'), feeTemplate.create);
router.put('/fee-templates/:id', guard('finance', 'update'), feeTemplate.update);
router.delete('/fee-templates/:id', guard('finance', 'delete'), feeTemplate.remove);
/**
 * @openapi
 * /api/portal/rates:
 *   get:
 *     tags: [客户门户]
 *     summary: 运价查询
 *     description: 复用 FreightRate 检索：from=起运港，to=目的港，keyword 模糊匹配航线/起运港/目的港，只返回有效期内运价。
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: from, in: query, schema: { type: string }, description: 起运港 }
 *       - { name: to, in: query, schema: { type: string }, description: 目的港 }
 *       - { name: keyword, in: query, schema: { type: string }, description: 关键字（航线/起运港/目的港） }
 *       - { name: containerType, in: query, schema: { type: string, enum: [20GP, 40GP, 40HQ] }, description: 箱型 }
 *     responses:
 *       200:
 *         description: 运价列表
 *       401: { description: 未登录 }
 */
router.get('/portal/rates', authRequired, requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'), portal.rates);

module.exports = router;
