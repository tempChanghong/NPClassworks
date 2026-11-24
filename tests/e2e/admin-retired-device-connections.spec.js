import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

test('device retirement gates the alias and retains report search and independent fallback', async ({browser}, testInfo) => {
  let releaseDeclaration;
  const waiting = new Promise(resolve => { releaseDeclaration = resolve; });
  const policy = {sections: ['npep-devices', 'audit'], version: '0.1.12', supported: true, authorized: true};
  const requests = [];
  const visit = (section, school = 'school') => `${origin}/classworks-admin?${new URLSearchParams({section, school, term: 'term'})}`;
  const {context, page, errors} = await openAdmin(browser, 1360, 'OWNER', {}, 'npep', async context => {
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await waiting;
      await route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.sections}});
    });
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route => route.fulfill({json: {data: [{
      role: 'OWNER', school: {id: policy.authorized ? 'school' : 'other', name: '互联试点校',
        code: 'LIVE', terms: [{id: 'term', name: '在用秋季', status: 'ACTIVE'}]},
    }]}}));
    await context.route(`${api}/api/v2/setup/status`, route => route.fulfill({json: {data: {
      state: 'COMPLETED', supportsDesktopDeviceConnections: policy.supported,
    }}}));
    await context.route(`${origin}/downloads/npeduconsole/**`, route => route.request().method() === 'HEAD'
      ? route.fulfill({contentType: 'application/zip', headers: {'Content-Length': '76890000'}})
      : route.fulfill({json: {schemaVersion: 1, platform: 'win-x64', version: policy.version,
        fileName: `NPEduConsole-${policy.version}-win-x64.zip`, sizeBytes: 76890000, sha256: 'a'.repeat(64)}}));
    await context.route(`${api}/api/v2/npep/**`, route => {
      const req = route.request(), url = new URL(req.url());
      requests.push(url.pathname + url.search);
      const rear = url.searchParams.has('cursor') || url.searchParams.get('search') === '后屏';
      const items = [{deviceId: rear ? 'rear' : 'front', deviceName: rear ? '试点后屏' : '试点前屏',
        state: 'ACTIVE', connectivity: 'ONLINE', issues: []}];
      const data = url.pathname.endsWith('device-overview') ? {asOf: new Date().toISOString(),
        summary: {total: 2, active: 2, online: 2, offline: 0, unreported: 0, attention: 0, inactive: 0},
        matchedTotal: rear ? 1 : 2, items, nextCursor: rear ? null : 'next'} : {items: []};
      return route.fulfill({json: {protocolVersion: req.headers()['x-npep-version'], requestId: req.headers()['x-request-id'],
        serverTime: new Date().toISOString(), data}});
    });
  });
  try {
    await expect(page.getByRole('region', {name: '学校管理办理去向'})).toContainText('正在核对本站的学校管理配置');
    expect(requests).toEqual([]);
    releaseDeclaration();
    const guide = page.getByRole('heading', {name: '网页版已停止办理大屏互联'});
    await expect(guide).toBeVisible();
    await expect(page.getByText(/原学期：在用秋季/)).toBeVisible();
    await expect(page.locator('.admin-navigation').getByText('大屏互联', {exact: true})).toHaveCount(0);
    await expect(page.getByRole('button', {name: '获取 Windows 管理端'})).toBeVisible();
    expect(requests).toEqual([]);
    await page.screenshot({path: testInfo.outputPath('device-connections-wide.png')});
    await page.setViewportSize({width: 390, height: 900});
    await expect(guide).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('device-connections-narrow.png')});

    await page.goto(visit('npep-study'));
    await page.getByRole('button', {name: '报告与照片'}).click();
    await expect.poll(() => requests.some(path => path.includes('device-overview'))).toBe(true);
    await page.getByRole('button', {name: '加载更多互联设备'}).click();
    await expect.poll(() => requests.some(path => path.includes('cursor=next'))).toBe(true);
    await page.getByRole('textbox', {name: '查找报告设备'}).fill('后屏');
    await page.getByRole('button', {name: '搜索', exact: true}).click();
    await expect.poll(() => requests.some(path => new URL(path, api).searchParams.get('search') === '后屏')).toBe(true);
    await page.locator('.v-select').filter({hasText: '报告设备（当前已加载列表）'}).locator('.v-field').click();
    await page.getByRole('option', {name: /试点后屏/}).click();
    await page.getByRole('button', {name: '查看噪音报告'}).click();
    await expect.poll(() => requests.some(path => path.includes('/devices/rear/'))).toBe(true);
    expect(requests.filter(path => /pairing|class-management|\/equipment|\/info$/.test(path))).toEqual([]);

    for (const [version, supported] of [['0.1.11', true], ['0.1.12', false]]) {
      Object.assign(policy, {version, supported});
      await page.goto(visit('npep-devices'));
      await expect(page.getByRole('heading', {name: '已登记的互联设备'})).toBeVisible();
    }
    Object.assign(policy, {supported: true, sections: ['audit']});
    await page.reload();
    await expect(page.getByRole('heading', {name: '已登记的互联设备'})).toBeVisible();
    await page.goto(visit('audit'));
    await expect(page.getByRole('heading', {name: '网页版已停止办理审计记录'})).toBeVisible();
    policy.sections.push('npep-devices');
    policy.authorized = false;
    requests.length = 0;
    await page.goto(visit('npep'));
    await expect(page.getByText(/原学校不可访问/)).toBeVisible();
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    releaseDeclaration();
    await context.close();
  }
});
