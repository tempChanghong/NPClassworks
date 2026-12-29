import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});
const school = {id: 'school', name: '试点学校', code: 'FIRST', teacherAuthMode: 'LOCAL_PIN',
  terms: [{id: 'term', name: '启用学期', status: 'ACTIVE'}]};
const other = {id: 'other', name: '另一学校', code: 'OTHER', terms: [{id: 'other-term', name: '启用学期', status: 'ACTIVE'}]};
const link = (section, target = {}) => origin + '/classworks-admin?' + new URLSearchParams({section, school: 'school', term: 'term', ...target});

test('teacher retirement is gated independently, keeps exact bookmarks, and guards deadline drafts when teachers are available', async ({browser}, testInfo) => {
  const policy = {schools: [school, other], sections: ['teachers'], available: true, version: '0.1.11'};
  let resumePolicy;
  const slow = new Promise(resolve => { resumePolicy = resolve; });
  const calls = [];
  const {page, context} = await openAdmin(browser, 1440, 'OWNER', {}, 'teachers', async context => {
    const data = (route, value) => route.fulfill({json: {data: value}});
    await context.route(`${api}/accounts/profile`, route => data(route, {id: 'admin'}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      data(route, policy.schools.map(item => ({role: 'OWNER', school: item}))));
    await context.route(`${api}/api/v2/setup/status`, route =>
      data(route, {state: 'COMPLETED', supportsDesktopTeacherAllocation: policy.available}));
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await slow;
      return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.sections}});
    });
    await context.route(`${origin}/downloads/npeduconsole/**`, route => {
      const {version} = policy, sizeBytes = 76890000;
      return route.request().url().endsWith('/console-release.json') ?
        route.fulfill({json: {schemaVersion: 1, platform: 'win-x64', version,
          fileName: `NPEduConsole-${version}-win-x64.zip`, sha256: 'a'.repeat(64), sizeBytes}}) :
        route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(sizeBytes)}});
    });
    await context.route(url => url.origin === api && /\/schools\/[^/]+\/(?:workspace-memberships|homework-settings|classroom-screens|staff-responsibilities)$/.test(url.pathname),
      route => {
        const url = new URL(route.request().url());
        const resource = url.pathname.split('/').at(-1);
        calls.push([resource, url.pathname.split('/').at(-2), route.request().method()]);
        if (resource === 'workspace-memberships') return data(route, {workspaces: [], term: school.terms[0]});
        if (resource === 'classroom-screens') return data(route, []);
        return data(route, {quickInputs: [{label: '课堂', text: '课上完成'}],
          quickDeadlines: [{label: '明天', time: '18:00', dateRule: 'RELATIVE', dayOffset: 1}],
          versions: {quickInputs: 'a'.repeat(64), quickDeadlines: 'b'.repeat(64)}, subjects: []});
      });
  });
  try {
    await expect(page.getByRole('region', {name: '学校管理办理去向'})).toContainText('正在核对本站的学校管理配置');
    expect(calls).toEqual([]);
    resumePolicy();
    const exact = {space: 'original-room', teacher: 'original-teacher', subject: 'physics'};
    await page.goto(link('teachers', exact));
    await expect(page.getByRole('heading', {name: '网页版已停止办理教师分配'})).toBeVisible();
    await expect(page.getByText('原教学空间编号：original-room · 科目编号：physics · 教师编号：original-teacher')).toBeVisible();
    expect(calls).toEqual([]);
    await page.screenshot({path: testInfo.outputPath('teachers-wide.png')});
    await page.setViewportSize({width: 390, height: 900});
    await page.screenshot({path: testInfo.outputPath('teachers-narrow.png')});

    await expect(page.locator('.quick-deadline-row__label')).toHaveCount(0);

    // Quick deadlines now belong to teachers. Exercise the reverse retirement policy.
    policy.sections = ['screens'];
    await page.goto(link('teachers'));
    const label = page.locator('.quick-deadline-row__label input').first();
    await label.fill('保留下课草稿');
    const going = page.evaluate(query => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({path: '/classworks-admin', query}),
      {section: 'screens', school: 'school', term: 'term'});
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await going;
    await expect(label).toHaveValue('保留下课草稿');
    expect(calls.some(([key, , method]) => key === 'homework-settings' && method === 'PUT')).toBe(false);

    policy.sections = ['teachers'];
    policy.version = '0.1.10';
    await page.goto(link('teachers', exact));
    await expect(page.getByText(/原空间编号 original-room/)).toBeVisible();
    await page.getByRole('button', {name: '查看本学期教师分配'}).click();
    await expect(page.getByRole('button', {name: '确认分配'})).toBeVisible();
    policy.version = '0.1.11';
    policy.sections = [];
    await page.reload();
    await expect(page.getByRole('button', {name: '确认分配'})).toBeVisible();
    policy.sections = ['teachers'];
    policy.available = false;
    await page.reload();
    await expect(page.getByRole('button', {name: '确认分配'})).toBeVisible();
    policy.schools = [other];
    calls.length = 0;
    await page.goto(link('teachers', exact));
    await expect(page.getByText(/原学校不可访问/)).toBeVisible();
    expect(calls).toEqual([]);
  } finally { resumePolicy(); await context.close(); }
});
