const router = require('express').Router();
const { authRequired, requirePermission, requireRole, guard, requireReauthIfEnabled, denyApiKeyAuth, forcePasswordChange } = require('../middleware/auth');

const { dataScope } = require('../middleware/dataScope');

const { validate } = require('../middleware/validate');

const S = require('../validation/schemas');

const portalSubscription = require('../controllers/portalSubscriptionController'); // P2-4 客户通知订阅偏好

const { uploadMemory } = require('../middleware/upload');


router.get('/customers/:id/custom-fields', guard('customer', 'read'), cfCustomer.getValues);
router.put('/customers/:id/custom-fields', guard('customer', 'update'), cfCustomer.updateValues);

// P2-4 客户通知订阅偏好（仅本客户，customerId 隔离）
router.get('/portal/subscriptions', authRequired, requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'), portalSubscription.getSubscriptions);
router.put('/portal/subscriptions', authRequired, requireRole('customer', 'admin', 'manager', 'operator', 'finance', 'viewer'), portalSubscription.upsertSubscriptions);

module.exports = router;
