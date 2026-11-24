import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

const sections = ['overview', 'structure', 'students', 'organization', 'teachers', 'accounts', 'screens',
  'npep-devices', 'npep-study', 'npep-seating', 'migration', 'audit', 'terms'];
const archive = {id: 'archive-a', name: '秋季', status: 'ARCHIVED'};
const active = {id: 'term', name: '春季', status: 'ACTIVE'};
const original = {id: 'school', code: 'A', name: '甲校', terms: [active, archive]};
const other = {id: 'school-b', code: 'B', name: '乙校', terms: [{...active, id: 'spring-b'}]};
const url = query => origin + '/classworks-admin?' + new URLSearchParams(query);
const originalOverview = {school: original.id, term: archive.id};
const screenBookmark = {...originalOverview, section: 'screens', classId: 'old-class', screen: 'rear'};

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
      route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminRetiredSections: state.retired,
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
