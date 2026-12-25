'use strict';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const config = require('../src/config');
const models = require('../src/models');
const auditService = require('../src/core/auditService');
const { authRequired } = require('../src/middleware/auth');
const { requireModule, attachUiConfigVersionHeader } = require('../src/middleware/moduleGuard');
const { setCachedAuth, clearAll: clearAuthCache } = require('../src/services/authContextCache');
const uiConfigService = require('../src/services/uiConfigService');
const uiConfigController = require('../src/controllers/uiConfigController');
const profitMaskService = require('../src/services/profitMaskService');

function signToken(payload) {
  return jwt.sign(payload, config.jwtSecret, {
    algorithm: 'HS256',
    issuer: 'freight-system',
    audience: 'freight-web',
    expiresIn: '1h',
  });
}

describe('HTTP end-to-end: 岗位工作台配置、模块拦截与零信任脱敏', () => {
  let server;
  let baseUrl;
  let adminToken;
  let operatorToken;

  const originals = {};
  let pendingReleaseCount = 2;
  let profileState;
  let roleStates;

  const sampleOrder = {
    id: 1,
    orderNo: 'LX-2026-0001',
    totalAmount: 12500,
    receivableTotal: 12500,
    payableTotal: 8200,
    profit: 4300,
    marginRate: 34.4,
  };

  function makeRoleRecord(code, name) {
    return {
      id: roleStates[code].id,
      code,
      name,
      dataScope: 'all',
      get workbenchConfig() {
        return roleStates[code].workbenchConfig;
      },
      async update(patch) {
        if (patch && patch.workbenchConfig !== undefined) {
          roleStates[code].workbenchConfig = patch.workbenchConfig;
        }
        return this;
      },
    };
  }

  before(async () => {
    profileState = {
      id: 1,
      companyName: 'Test Logistics',
      moduleConfig: { ...uiConfigService.DEFAULT_MODULE_CONFIG },
    };
    roleStates = {
      admin: {
        id: 1,
        code: 'admin',
        name: '管理员',
        workbenchConfig: JSON.parse(
          JSON.stringify(uiConfigService.DEFAULT_ROLE_WORKBENCH_CONFIGS.admin)
        ),
      },
      manager: {
        id: 2,
        code: 'manager',
        name: '经理',
        workbenchConfig: JSON.parse(
          JSON.stringify(uiConfigService.DEFAULT_ROLE_WORKBENCH_CONFIGS.manager)
        ),
      },
      sales: {
        id: 3,
        code: 'sales',
        name: '销售',
        workbenchConfig: JSON.parse(
          JSON.stringify(uiConfigService.DEFAULT_ROLE_WORKBENCH_CONFIGS.sales)
        ),
      },
      operator: {
        id: 4,
        code: 'operator',
        name: '操作',
        workbenchConfig: JSON.parse(
          JSON.stringify(uiConfigService.DEFAULT_ROLE_WORKBENCH_CONFIGS.operator)
        ),
      },
      finance: {
        id: 5,
        code: 'finance',
        name: '财务',
        workbenchConfig: JSON.parse(
          JSON.stringify(uiConfigService.DEFAULT_ROLE_WORKBENCH_CONFIGS.finance)
        ),
      },
    };

    const profileInst = {
      id: 1,
      get moduleConfig() {
        return profileState.moduleConfig;
      },
      async update(patch) {
        if (patch && patch.moduleConfig !== undefined) {
          profileState.moduleConfig = patch.moduleConfig;
        }
        return this;
      },
    };

    originals.companyFindOne = models.CompanyProfile.findOne;
    originals.companyCreate = models.CompanyProfile.create;
    originals.roleFindAll = models.Role.findAll;
    originals.roleFindOne = models.Role.findOne;
    originals.userRoleFindAll = models.UserRole.findAll;
    originals.releaseCount = models.ReleaseRecord.count;
    originals.auditRecord = auditService.record;

    models.CompanyProfile.findOne = async () => profileInst;
    models.CompanyProfile.create = async (data) => {
      profileState.moduleConfig = data.moduleConfig;
      return profileInst;
    };
    models.Role.findAll = async () =>
      Object.values(roleStates).map((r) => makeRoleRecord(r.code, r.name));
    models.Role.findOne = async ({ where } = {}) => {
      const target = where && where.code ? roleStates[where.code] : null;
      return target ? makeRoleRecord(target.code, target.name) : null;
    };
    models.UserRole.findAll = async () => [];
    models.ReleaseRecord.count = async () => pendingReleaseCount;
    auditService.record = async () => true;

    uiConfigService.invalidateUiConfigCache();

    setCachedAuth(901, 'sess-admin', {
      user: {
        id: 901,
        status: 'active',
        role: 'admin',
        tokenVersion: 0,
        mustChangePassword: false,
      },
      session: {
        id: 'sess-admin',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 3600_000),
        zone: 'public',
        mfaVerified: true,
      },
    });
    setCachedAuth(902, 'sess-op', {
      user: {
        id: 902,
        status: 'active',
        role: 'operator',
        tokenVersion: 0,
        mustChangePassword: false,
      },
      session: {
        id: 'sess-op',
        revokedAt: null,
        expiresAt: new Date(Date.now() + 3600_000),
        zone: 'public',
        mfaVerified: true,
      },
    });

    adminToken = signToken({
      id: 901,
      sid: 'sess-admin',
      ver: 0,
      role: 'admin',
      username: 'admin',
    });
    operatorToken = signToken({
      id: 902,
      sid: 'sess-op',
      ver: 0,
      role: 'operator',
      username: 'operator',
    });

    const app = express();
    app.use(express.json());
    app.use(attachUiConfigVersionHeader);

    const uiRouter = express.Router();
    uiRouter.use(authRequired);
    uiRouter.get('/', uiConfigController.getConfig);
    uiRouter.put('/modules', uiConfigController.updateModules);
    uiRouter.put('/roles/:code', uiConfigController.updateRoleConfig);
    uiRouter.post('/reset', uiConfigController.resetConfig);
    app.use('/api/system/ui-config', uiRouter);

    app.post('/api/quotations', authRequired, requireModule('quotations'), (req, res) => {
      res.status(201).json({ code: 0, data: { id: 1001 } });
    });

    app.get('/api/orders/:id', authRequired, async (req, res) => {
      const masked = await profitMaskService.shouldMaskProfit(req);
      const payload = masked ? profitMaskService.maskOrderRow(sampleOrder) : { ...sampleOrder };
      res.json({ code: 0, data: payload });
    });

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        server.keepAliveTimeout = 0;
        const addr = server.address();
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    models.CompanyProfile.findOne = originals.companyFindOne;
    models.CompanyProfile.create = originals.companyCreate;
    models.Role.findAll = originals.roleFindAll;
    models.Role.findOne = originals.roleFindOne;
    models.UserRole.findAll = originals.userRoleFindAll;
    models.ReleaseRecord.count = originals.releaseCount;
    auditService.record = originals.auditRecord;
    clearAuthCache();
    uiConfigService.invalidateUiConfigCache();
    if (server) {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    if (models.sequelize && typeof models.sequelize.close === 'function') {
      await models.sequelize.close().catch(() => {});
    }
  });

  it('未登录访问 /api/system/ui-config 返回 401 并携带 X-UI-Config-Version 响应头', async () => {
    const res = await fetch(`${baseUrl}/api/system/ui-config`);
    assert.equal(res.status, 401);
    assert.ok(res.headers.get('x-ui-config-version'));
  });

  it('管理员 GET /api/system/ui-config 返回 8 大模块、16 部件及 5 个可预览岗位', async () => {
    const res = await fetch(`${baseUrl}/api/system/ui-config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.moduleCatalog.length, 8);
    assert.equal(body.data.widgetCatalog.length, 16);
    assert.equal(body.data.availableRoles.length, 5);
  });

  it('停用 release_lock 时存在待审批放单记录返回 409，带 forceDisableReleaseLock 可放行', async () => {
    pendingReleaseCount = 2;
    const blocked = await fetch(`${baseUrl}/api/system/ui-config/modules`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ release_lock: false }),
    });
    assert.equal(blocked.status, 409);
    const blockedBody = await blocked.json();
    assert.equal(blockedBody.pendingReleaseCount, 2);

    const forced = await fetch(`${baseUrl}/api/system/ui-config/modules`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ release_lock: false, forceDisableReleaseLock: true }),
    });
    assert.equal(forced.status, 200);
    const forcedBody = await forced.json();
    assert.equal(forcedBody.data.modules.release_lock, false);
  });

  it('核心模块 orders_core 不可停用；停用 quotations 后递增版本并返回 403 MODULE_DISABLED', async () => {
    const beforeRes = await fetch(`${baseUrl}/api/system/ui-config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const beforeVer = beforeRes.headers.get('x-ui-config-version');

    const upd = await fetch(`${baseUrl}/api/system/ui-config/modules`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ orders_core: false, quotations: false }),
    });
    assert.equal(upd.status, 200);
    const updBody = await upd.json();
    assert.equal(updBody.data.modules.orders_core, true);
    assert.equal(updBody.data.modules.quotations, false);

    const afterRes = await fetch(`${baseUrl}/api/quotations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(afterRes.status, 403);
    const errBody = await afterRes.json();
    assert.equal(errBody.errorCode, 'MODULE_DISABLED');
    assert.notEqual(afterRes.headers.get('x-ui-config-version'), beforeVer);
  });

  it('PUT /api/system/ui-config/roles/sales 更新岗位装配并持久生效', async () => {
    const upd = await fetch(`${baseUrl}/api/system/ui-config/roles/sales`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        hideProfit: false,
        menus: ['role_home', 'orders'],
        widgets: ['sales_funnel'],
        orderTabs: ['overview', 'finance'],
        homeRoute: '/workbench/sales',
      }),
    });
    assert.equal(upd.status, 200);

    const getRes = await fetch(`${baseUrl}/api/system/ui-config`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const body = await getRes.json();
    assert.deepEqual(body.data.roles.sales.menus, ['role_home', 'orders']);
    assert.deepEqual(body.data.roles.sales.widgets, ['sales_funnel']);
  });

  it('零信任毛利脱敏与防 X-Active-Role 伪造：operator 无法提权查看应收与毛利', async () => {
    const adminAsOp = await fetch(`${baseUrl}/api/orders/1`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'X-Active-Role': 'operator',
      },
    });
    const adminAsOpBody = await adminAsOp.json();
    assert.equal(adminAsOpBody.data._profitMasked, true);
    assert.equal(adminAsOpBody.data.totalAmount, null);
    assert.equal(adminAsOpBody.data.receivableTotal, null);
    assert.equal(adminAsOpBody.data.profit, null);
    assert.equal(adminAsOpBody.data.payableTotal, 8200);

    const adminAsMgr = await fetch(`${baseUrl}/api/orders/1`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'X-Active-Role': 'manager',
      },
    });
    const adminAsMgrBody = await adminAsMgr.json();
    assert.equal(adminAsMgrBody.data.totalAmount, 12500);
    assert.equal(adminAsMgrBody.data.profit, 4300);

    const opSpoof = await fetch(`${baseUrl}/api/orders/1`, {
      headers: {
        Authorization: `Bearer ${operatorToken}`,
        'X-Active-Role': 'manager',
      },
    });
    const opSpoofBody = await opSpoof.json();
    assert.equal(opSpoofBody.data._profitMasked, true);
    assert.equal(opSpoofBody.data.totalAmount, null);
    assert.equal(opSpoofBody.data.profit, null);
    assert.equal(opSpoofBody.data.payableTotal, 8200);
  });
});
