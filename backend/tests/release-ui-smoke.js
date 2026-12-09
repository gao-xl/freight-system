// 前端生产构建的隔离页面验收：所有 API 均由浏览器拦截模拟，不连接数据库。
// 先运行 frontend preview（端口 4183），再 node backend/tests/release-ui-smoke.js。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('token', 'isolated-ui-test-token');
      localStorage.setItem(
        'user',
        JSON.stringify({ id: 2, role: 'admin', name: '页面测试', permissions: ['*'] })
      );
      localStorage.setItem(
        'onboarding_flags',
        JSON.stringify({ wizardFinished: true, checklistDismissed: true })
      );
    });
    let failRelease = true;
    let approvalPayload;
    let release = {
      order: { id: 10, orderNo: 'UI-TEST-10', releaseStatus: 'none' },
      hasReceivables: false,
      receivableBalance: null,
      balancesByCurrency: {},
      reviewReason: '尚未建立应收费用，须由他人审批核验',
      records: [],
    };
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== '127.0.0.1') return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const path = url.pathname.slice(4);
      if (path === '/system/client-error') errors.push(route.request().postDataJSON().message);
      let data = { list: [], count: 0, prefs: {}, nodes: [] };
      if (path === '/orders/10/detail')
        data = {
          order: {
            id: 10,
            orderNo: 'UI-TEST-10',
            type: 'export',
            mode: 'sea',
            status: 'confirmed',
          },
          bookings: [],
          customs: [],
          documents: [],
          finance: [],
        };
      if (path === '/orders/10/containers' || path === '/fee-templates') data = [];
      if (path === '/system/defaults') data = { defaultCurrency: 'CNY' };
      if (path === '/system/capabilities') data = { pdf: { renderer: 'off' } };
      if (path === '/release/orders/10') {
        if (failRelease)
          return route.fulfill({ status: 503, json: { code: 1, message: '模拟读取失败' } });
        data = release;
      }
      if (path === '/release/1/approve') {
        approvalPayload = route.request().postDataJSON();
        release.order.releaseStatus = 'approved';
        release.records[0].approvalStatus = 'approved';
        data = release.records[0];
      }
      await route.fulfill({ json: { code: 0, message: 'ok', data } });
    });
    await page.goto('http://127.0.0.1:4183/orders/10', { waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /财务/ }).click();
    await page.getByText('放单信息加载失败，无法确认应收或审批状态，请重试').waitFor();
    assert.equal(
      await page.getByRole('button', { name: '申请放单', exact: true }).isDisabled(),
      true
    );
    assert.equal(await page.getByText('暂无放单记录', { exact: true }).isVisible(), false);
    failRelease = false;
    await page.getByRole('button', { name: '重试加载' }).click();
    await page.getByText('尚未建立应收', { exact: true }).waitFor();
    assert.equal(
      await page.getByRole('button', { name: '申请放单', exact: true }).isDisabled(),
      false
    );

    release.order.releaseStatus = 'pending';
    release.records = [
      {
        id: 1,
        releaseType: 'original',
        operatorName: '另一申请人',
        operatorId: 1,
        approvalStatus: 'pending',
        receivableBalance: null,
      },
    ];
    await page.reload();
    await page.getByRole('tab', { name: /财务/ }).click();
    await page.getByRole('button', { name: '通过', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '批准放单' });
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    await dialog.getByText('请填写 1–255 字的审批意见', { exact: true }).waitFor();
    assert.equal(approvalPayload, undefined);
    await dialog.getByRole('textbox').fill('已核对合同与付款凭证');
    await dialog.getByRole('button', { name: '确定', exact: true }).click();
    await page.getByText('已批准，待交付', { exact: true }).waitFor();
    assert.deepEqual(approvalPayload, { approve: true, remark: '已核对合同与付款凭证' });
    assert.equal(
      await page.getByRole('button', { name: '申请放单', exact: true }).isDisabled(),
      true
    );

    release = { ...release, balancesByCurrency: { CNY: 20, USD: 10 }, hasReceivables: true };
    await page.reload();
    await page.getByRole('tab', { name: /财务/ }).click();
    await page.getByText('20 CNY / 10 USD', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log(
      'PASS: API 失败与重试、无应收、未知快照、审批意见、批准非交付、多币种显示（模拟页面，非真实后端验收）'
    );
  } finally {
    await browser.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
