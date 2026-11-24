import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

const active = {id: 'term', name: '春季在用', status: 'ACTIVE'};
const archived = {id: 'archive', name: '秋季归档', status: 'ARCHIVED'};
const school = {id: 'school', code: 'SCHOOL', name: '配套试点校', teacherAuthMode: 'LOCAL_PIN', terms: [active, archived]};
const second = {id: 'other', code: 'OTHER', name: '另一所学校', terms: [active]};
const screen = (id, name, classId, term) => ({id, name, administrativeClassId: classId,
  administrativeClass: {id: classId, code: 'G2-07', name: '高二七班', termId: term.id},
  loginCode: id, isActive: true, dutyState: 'OFFLINE'});
const exact = {section: 'screens', school: school.id, term: archived.id, classId: 'old-room', screen: 'old-rear'};
const url = query => `${origin}/classworks-admin?${new URLSearchParams(query)}`;

test('the device page waits for policy, preserves the old exact binding and rolls back independently', async ({browser}, testInfo) => {
  let unblock;
  const declaration = new Promise(resolve => { unblock = resolve; });
  const policy = {sections: ['teachers', 'screens'], version: '0.1.11', screens: true, teachers: false, schools: [school, second]};
  const calls = [];
  const {context, page, errors} = await openAdmin(browser, 1440, 'OWNER', {}, 'screens', async context => {
    const data = (route, value) => route.fulfill({json: {data: value}});
    await context.route(`${api}/accounts/profile`, route => data(route, {id: 'owner'}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      data(route, policy.schools.map(item => ({role: 'OWNER', school: item}))));
    await context.route(`${api}/api/v2/setup/status`, route => data(route, {state: 'COMPLETED',
      supportsDesktopTeacherAllocation: policy.teachers, supportsDesktopScreenDutyHistory: policy.screens}));
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await declaration;
      await route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.sections}});
    });
    await context.route(`${origin}/downloads/npeduconsole/**`, route => {
      const {version} = policy;
      return route.request().method() === 'HEAD' ? route.fulfill({contentType: 'application/zip', headers: {'Content-Length': '76890000'}}) :
        route.fulfill({json: {schemaVersion: 1, platform: 'win-x64', version, fileName: `NPEduConsole-${version}-win-x64.zip`,
          sha256: 'a'.repeat(64), sizeBytes: 76890000}});
    });
    await context.route(url => url.origin === api && /\/schools\/[^/]+\/(workspace-memberships|homework-settings|classroom-screens)(?:\/.*)?$/.test(url.pathname),
      route => {
        const target = new URL(route.request().url()), resource = target.pathname.split('/')[6];
        calls.push([resource, target.pathname.split('/')[5], target.searchParams.get('termId'), route.request().method()]);
        if (resource === 'classroom-screens') return data(route, [screen('old-front', '原学期前屏', 'old-room', archived),
          screen('old-rear', '原学期后屏', 'old-room', archived), screen('new-rear', '在用学期后屏', 'new-room', active)]);
        if (resource === 'workspace-memberships') return data(route, {workspaces: [], term: active});
        return data(route, {quickInputs: [{label: '课堂词', text: '课上完成'}],
          quickDeadlines: [{label: '明天', time: '18:00', dateRule: 'RELATIVE', dayOffset: 1}], versions: {}, subjects: []});
      });
  });

  try {
    await expect(page.getByRole('region', {name: '学校管理办理去向'})).toContainText('正在核对本站的学校管理配置');
    expect(calls).toEqual([]);
    unblock();
    await page.goto(url(exact));
    const retired = page.getByRole('heading', {name: '网页版已停止办理大屏设备'});
    await expect(retired).toBeVisible();
    await expect(page.getByText('原大屏绑定编号：old-rear')).toBeVisible();
    await expect(page.getByText(/原学期：秋季归档/)).toBeVisible();
    expect(calls).toEqual([]);
    await expect(page.locator('.admin-navigation').getByText('大屏互联', {exact: true})).toBeVisible();
    await expect(page.locator('.admin-navigation').getByText('大屏设备', {exact: true})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('screens-wide.png')});
    await page.setViewportSize({width: 390, height: 900});
    await expect(retired).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('screens-narrow.png')});

    policy.screens = false;
    await page.reload();
    await expect(page.getByText('原学期后屏', {exact: true})).toBeVisible();
    await expect(page.getByText('原学期前屏', {exact: true})).toHaveCount(0);
    await expect(page.getByText('在用学期后屏', {exact: true})).toHaveCount(0);
    await expect.poll(() => calls.some(entry => entry[0] === 'workspace-memberships' && entry[2] === active.id)).toBe(true);
    const classOnly = {...exact};
    delete classOnly.screen;
    await page.goto(url(classOnly));
    await expect(page.getByText('请选择原班的具体大屏。')).toBeVisible();
    await expect(page.getByText('原学期前屏', {exact: true})).toBeVisible();
    await expect(page.getByText('原学期后屏', {exact: true})).toBeVisible();
    await expect(page.getByText('在用学期后屏', {exact: true})).toHaveCount(0);
    await page.goBack();
    await expect(page.getByText('原学期前屏', {exact: true})).toHaveCount(0);
    await page.goForward();
    await expect(page.getByText('原学期前屏', {exact: true})).toBeVisible();

    policy.screens = true;
    policy.version = '0.1.10';
    await page.reload();
    await expect(page.getByText('原学期前屏', {exact: true})).toBeVisible();
    policy.version = '0.1.11';
    policy.teachers = true;
    policy.sections = ['teachers'];
    await page.reload();
    await expect(page.getByText('原学期前屏', {exact: true})).toBeVisible();
    await page.goto(url({section: 'teachers', school: school.id, term: active.id}));
    await expect(page.getByRole('heading', {name: '网页版已停止办理教师分配'})).toBeVisible();
    policy.sections = ['screens'];
    calls.length = 0;
    policy.schools = [second];
    await page.goto(url(exact));
    await expect(page.getByText(/原学校不可访问/)).toBeVisible();
    const orphan = {...exact};
    delete orphan.school;
    await page.goto(url(orphan));
    await expect(page.getByText(/未明确指定原学校/)).toBeVisible();
    expect(calls).toEqual([]);
    expect(errors).toEqual([]);
  } finally {
    unblock();
    await context.close();
  }
});
