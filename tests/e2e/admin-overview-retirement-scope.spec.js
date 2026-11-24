import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

const sections = ['overview', 'structure', 'students', 'organization', 'teachers', 'accounts', 'screens',
  'npep-devices', 'npep-study', 'npep-seating', 'migration', 'audit', 'terms'];
const archive = {id: 'archive-a', name: '秋季', academicYear: 2025, semester: 1, status: 'ARCHIVED'};
const active = {id: 'term', name: '春季', academicYear: 2025, semester: 2, status: 'ACTIVE'};
const original = {id: 'school', code: 'A', name: '甲校', terms: [active, archive]};
const other = {id: 'school-b', code: 'B', name: '乙校', terms: [{...active, id: 'spring-b'}]};
const url = query => origin + '/classworks-admin?' + new URLSearchParams(query);
const originalOverview = {school: original.id, term: archive.id};
const screenBookmark = {...originalOverview, section: 'screens', classId: 'old-class', screen: 'rear'};

async function secondTab(context) {
  const tab = await context.newPage();
  const address = origin + '/__test/session-tab';
  await tab.route(address, route => route.fulfill({contentType: 'text/html', body: '<title>同站标签页</title>'}));
  await tab.goto(address);
  return tab;
}

async function fixture(browser, width) {
  const state = {retired: sections, schools: [original, other]};
  const requests = [];
  const session = await openAdmin(browser, width, 'OWNER', {}, 'overview', async context => {
    const data = (route, value) => route.fulfill({json: {data: value}});
    context.on('request', request => {
      const target = new URL(request.url());
      if (target.origin === api && target.pathname.startsWith('/api/v2/admin/')) {
        requests.push([request.method(), target.pathname, target.search]);
      }
    });
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      data(route, state.schools.map(school => ({role: 'OWNER', school}))));
    await context.route(api + '/api/v2/catalog/schools', route => data(route, [other, original]));
    await context.route(api + '/accounts/profile*', route => data(route, {id: 'original-owner'}));
    await context.route(api + '/api/v2/setup/status', route => data(route, {state: 'COMPLETED', supportsDesktopSetup: true,
      supportsOrganizationRetirement: true, supportsSchoolMigrationExport: true, supportsDesktopTermManagement: true,
      supportsDesktopManagementAccounts: true, supportsDesktopStructure: true, supportsDesktopTeacherAllocation: true,
      supportsDesktopScreenDutyHistory: true, supportsDesktopDeviceConnections: true, supportsDesktopManagementOverview: true}));
    await context.route(origin + '/.well-known/npclassworks-deployment.json', route =>
      route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: state.retired,
        adminManagementHandoffPilot: true, adminAuditNavigationPilot: true}}));
    await context.route(origin + '/downloads/npeduconsole/**', route => route.request().method() === 'HEAD'
      ? route.fulfill({contentType: 'application/zip', headers: {'Content-Length': '76000000'}})
      : route.fulfill({json: {schemaVersion: 1, platform: 'win-x64', version: '0.1.13',
        fileName: 'NPEduConsole-0.1.13-win-x64.zip', sha256: 'a'.repeat(64), sizeBytes: 76000000}}));
    const screen = (id, name, classId, termId) => ({id, name, loginCode: id, administrativeClassId: classId,
      administrativeClass: {id: classId, termId, name: '七班', code: 'G7'}, isActive: true, dutyState: 'OFFLINE'});
    await context.route(api + '/api/v2/admin/schools/school/classroom-screens*', route =>
      data(route, [screen('front', '原班前屏', 'old-class', archive.id), screen('rear', '原班后屏', 'old-class', archive.id),
        screen('new-rear', '同码新班后屏', 'new-class', active.id)]));
    await context.route(url => url.origin === api && url.pathname.endsWith('/management-overview'), route => {
      const target = new URL(route.request().url());
      const school = state.schools.find(item => target.pathname.endsWith('/schools/' + item.id + '/management-overview'));
      const term = school?.terms.find(item => item.id === target.searchParams.get('termId'));
      if (!term) return route.fulfill({status: 404, json: {message: '找不到原学期'}});
      return data(route, {school, term, generatedAt: '2026-11-24T08:00:00Z', summary: {healthy: true}, diagnostics: []});
    });
  });
  return {...session, state, requests};
}

test('fixed OAuth return restores the retired archived overview and revocation never substitutes another school', async ({browser}, info) => {
  const {context, page, state, requests, errors} = await fixture(browser, 390);
  try {
    const destination = page.getByRole('region', {name: '学校管理办理去向'});
    await expect(destination).toContainText('原学校：甲校');
    await page.evaluate(() => {
      localStorage.removeItem('classworks-v2-access-token');
      localStorage.removeItem('classworks-v2-refresh-token');
      localStorage.setItem('npclassworks-admin-context:v1', JSON.stringify({tab: 'screens', schoolId: 'school-b', termId: 'spring-b'}));
    });
    await context.route(api + '/accounts/oauth/providers', route => route.fulfill({json: {data: [{id: 'isolated', displayName: '隔离登录'}]}}));
    const callbacks = [];
    await context.route(url => url.origin === api && url.pathname === '/accounts/oauth/isolated', route => {
      callbacks.push(new URL(route.request().url()).searchParams.get('redirect_uri'));
      return route.fulfill({contentType: 'text/html', body: '<script>location.replace(' +
        JSON.stringify(origin + '/__test/review-return') + ')</script>'});
    });
    await context.route(origin + '/__test/review-return', route => route.fulfill({contentType: 'text/html',
      body: "<script>localStorage.setItem('classworks-v2-access-token','signed-in');localStorage.setItem('classworks-v2-refresh-token','renewed');location.replace('/classworks-admin')</script>"}));
    await page.goto(url(originalOverview));
    await page.getByRole('button', {name: '使用 隔离登录 登录'}).click();
    await expect(destination).toContainText('原学校：甲校');
    await expect(destination).toContainText('原学期：秋季（编号 archive-a）');
    expect(callbacks).toEqual([origin + '/classworks-admin']);
    expect(requests).toEqual([]);
    await page.screenshot({path: info.outputPath('oauth-original-archive.png')});
    state.schools = [other];
    await page.goto(url(originalOverview));
    await expect(destination).toContainText('原学校不可访问');
    await expect(destination).toContainText('原学期编号：archive-a');
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('handoff browser history changes the school code and destination together', async ({browser}) => {
  const {context, page, state, requests} = await fixture(browser, 390);
  try {
    state.retired = sections.filter(section => section !== 'audit');
    await page.goto(origin + '/school-management?school=school');
    const website = page.getByRole('link', {name: '查看网页版可办栏目'});
    const code = page.locator('.management-entry__context strong');
    await expect(code).toHaveText('A');
    await expect(website).toHaveAttribute('href', /section=entry&school=school$/);
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
      path: '/school-management', query: {school: 'school-b'},
    }));
    await expect(code).toHaveText('B');
    await expect(website).toHaveAttribute('href', /section=entry&school=school-b$/);
    await page.goBack();
    await expect(code).toHaveText('A');
    await website.click();
    const entry = page.getByRole('region', {name: '学校管理办理入口'});
    await expect(entry.getByRole('button', {name: '网页版兼容 · 审计记录'})).toBeVisible();
    expect(requests).toEqual([]);
  } finally { await context.close(); }
});

test('a second tab signing out and switching accounts clears the first tab without leaving its archived bookmark', async ({browser}) => {
  const {context, page, state, requests} = await fixture(browser, 1160);
  try {
    await page.goto(url(originalOverview));
    const destination = page.getByRole('region', {name: '学校管理办理去向'});
    await expect(destination).toContainText('原学期：秋季');
    const second = await secondTab(context);
    await second.evaluate(() => {
      localStorage.removeItem('classworks-v2-access-token');
      localStorage.removeItem('classworks-v2-refresh-token');
    });
    await expect(page.getByRole('button', {name: '登录', exact: true})).toBeVisible();
    await expect(destination).toHaveCount(0);
    state.schools = [other];
    await second.evaluate(() => {
      localStorage.setItem('classworks-v2-access-token', 'second-account');
      localStorage.setItem('classworks-v2-refresh-token', 'second-session');
    });
    await expect(destination).toContainText('原学校不可访问');
    await expect(destination).toContainText('原学期编号：archive-a');
    await expect(page).toHaveURL(url(originalOverview));
    expect(requests).toEqual([]);
  } finally { await context.close(); }
});

test('handoff keeps its original school during another tab’s account switch and tolerates ordinary access-token renewal', async ({browser}) => {
  const {context, page, state, requests} = await fixture(browser, 390);
  try {
    await page.goto(origin + '/school-management?school=school');
    const code = page.locator('.management-entry__context strong');
    await expect(code).toHaveText('A');
    const second = await secondTab(context);
    const originalField = await code.elementHandle();
    const renewal = page.waitForFunction(() => localStorage.getItem('classworks-v2-access-token') === 'renewed');
    await second.evaluate(() => localStorage.setItem('classworks-v2-access-token', 'renewed'));
    await renewal;
    await expect(code).toHaveText('A');
    expect(await originalField.evaluate(element => element.isConnected)).toBe(true);
    state.schools = [other];
    await second.evaluate(() => {
      localStorage.setItem('classworks-v2-access-token', 'second-account');
      localStorage.setItem('classworks-v2-refresh-token', 'second-session');
    });
    await expect(page.getByText('原学校不可访问。请选择你可以管理的学校。')).toBeVisible();
    await expect(code).toHaveCount(0);
    await expect(page).toHaveURL(origin + '/school-management?school=school');
    expect(requests).toEqual([]);
  } finally { await context.close(); }
});

test('a compatibility term draft survives token renewal and is cleared when a different operator signs in at the same school', async ({browser}) => {
  const {context, page, state, requests} = await fixture(browser, 1160);
  try {
    state.retired = sections.filter(section => section !== 'terms');
    await page.goto(url({...originalOverview, section: 'terms'}));
    const name = page.getByRole('textbox', {name: /^新学期名称/});
    await expect(name).toBeVisible();
    await expect(name).toHaveValue('2025-2026学年第二学期');
    const second = await secondTab(context);
    await name.fill('甲管理员的学期草稿');
    await second.evaluate(() => localStorage.setItem('classworks-v2-access-token', 'renewed'));
    await page.waitForFunction(() => localStorage.getItem('classworks-v2-access-token') === 'renewed');
    await expect(name).toHaveValue('甲管理员的学期草稿');
    const leaving = page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
      path: '/classworks-admin', query: {section: 'terms', school: 'school-b'},
    }).then(() => undefined));
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', {name: '取消', exact: true})).toBeVisible();
    await second.evaluate(() => {
      localStorage.setItem('classworks-v2-access-token', 'second-account');
      localStorage.setItem('classworks-v2-refresh-token', 'second-session');
    });
    await leaving;
    await expect(dialog).toHaveCount(0);
    await expect(name).toHaveValue('2025-2026学年第二学期');
    await expect(page).toHaveURL(url({...originalOverview, section: 'terms'}));
    expect(requests.filter(([method]) => method !== 'GET')).toEqual([]);
  } finally { await context.close(); }
});

test('a handoff link with an ambiguous school requires a choice even with only one authorized school', async ({browser}) => {
  const {context, page, state, requests} = await fixture(browser, 390);
  try {
    state.schools = [other];
    state.retired = ['overview'];
    for (const query of ['school=', 'school=school&school=school-b']) {
      await page.goto(origin + '/school-management?' + query);
      await expect(page.getByText('无法确定链接中的原学校。请选择学校。')).toBeVisible();
      await expect(page.getByRole('button', {name: '获取 Windows 管理端'})).toBeDisabled();
      const fallback = page.getByRole('link', {name: '查看网页版可办栏目'});
      await expect(fallback).toHaveAttribute('href', /section=entry&school=$/);
    }
    await page.getByRole('combobox', {name: '选择学校', exact: true}).press('ArrowDown');
    await page.getByRole('option', {name: '乙校（B）', exact: true}).click();
    await expect(page.getByRole('link', {name: '查看网页版可办栏目'})).toHaveAttribute('href', /school=school-b$/);
    expect(requests).toEqual([]);
  } finally { await context.close(); }
});

test('restoring only the overview reopens the archived bookmark while the screens bookmark remains retired', async ({browser}) => {
  const {context, page, state, requests, errors} = await fixture(browser, 390);
  try {
    const destination = page.getByRole('region', {name: '学校管理办理去向'});
    await page.goto(url(originalOverview));
    await expect(destination).toContainText('原学期：秋季');
    expect(requests).toEqual([]);
    state.retired = sections.filter(section => section !== 'overview');
    await page.reload();
    await expect(page.getByText('运行正常', {exact: true})).toBeVisible();
    expect(requests.map(([method, path, query]) => [method, path, new URLSearchParams(query).get('termId')]))
      .toEqual([['GET', '/api/v2/admin/schools/school/management-overview', archive.id]]);
    await page.goto(url(screenBookmark));
    await expect(destination).toContainText('原大屏绑定编号：rear');
    expect(requests).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test('reopening only screens preserves the original archived binding across all-retired landing and browser history', async ({browser}, info) => {
  const {context, page, requests, state, errors} = await fixture(browser, 1160);
  try {
    const destination = page.getByRole('region', {name: '学校管理办理去向'});
    await expect(destination).toContainText('原学校：甲校');
    await page.goto(url({section: 'entry', school: original.id}));
    await expect(page.getByRole('region', {name: '学校管理办理入口'})).toBeVisible();
    await expect(page.locator('.v-app-bar-title')).toHaveText('学校管理');
    await page.goto(url(screenBookmark));
    await expect(destination).toContainText('原大屏绑定编号：rear');
    await expect(destination).toContainText('原班级编号：old-class');
    expect(requests).toEqual([]);
    state.retired = sections.filter(section => section !== 'screens');
    await page.reload();
    await expect(page.getByText('原班后屏', {exact: true})).toBeVisible();
    await expect(page.getByText('原班前屏', {exact: true})).toHaveCount(0);
    await expect(page.getByText('同码新班后屏', {exact: true})).toHaveCount(0);
    expect(requests.some(([, path]) => path.endsWith('/schools/school/classroom-screens'))).toBe(true);
    expect(requests.every(([method, path]) => method === 'GET' && !path.includes('/school-b/') && !path.includes('/management-overview'))).toBe(true);
    await page.screenshot({path: info.outputPath('single-screen-rollback.png'), animations: 'disabled'});
    await page.goBack();
    await expect(page.getByRole('region', {name: '学校管理办理入口'})).toBeVisible();
    await page.goForward();
    await expect(page.getByText('原班后屏', {exact: true})).toBeVisible();
    state.retired = sections;
    await page.reload();
    await expect(destination).toContainText('原大屏绑定编号：rear');
    requests.length = 0;
    await page.goto(url(originalOverview));
    await expect(destination).toContainText('原学期：秋季');
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
