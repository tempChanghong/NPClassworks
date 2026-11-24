import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});
const current = {id: 'term', name: '秋季在用', status: 'ACTIVE'};
const archived = {id: 'archive', name: '春季归档', status: 'ARCHIVED'};
const school = {id: 'school', name: '甲校', code: 'FIRST', terms: [current, archived]};
const other = {id: 'other', name: '乙校', code: 'NEXT', terms: [{...current, id: 'elsewhere'}]};
const subject = {id: 'physics', name: '物理', code: 'PHY'};
const directory = {subjects: [subject], grades: [{id: 'grade', name: '高二', code: 'G2'}], teacherAccounts: [], administrativeClasses: []};
const link = (term, target = {}) => `${origin}/classworks-admin?${new URLSearchParams({section: 'structure', school: 'school', term, ...target})}`;
const guide = page => page.getByRole('region', {name: '学校管理办理去向'});

async function open(browser, policy) {
  const calls = [];
  const session = await openAdmin(browser, 1400, 'OWNER', {}, 'structure', async context => {
    const json = (route, data) => route.fulfill({json: {data}});
    await context.route(`${api}/accounts/profile`, route => json(route, {id: 'operator'}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      json(route, (policy.schools ?? [school, other]).map(row => ({role: 'OWNER', school: row}))));
    await context.route(`${api}/api/v2/setup/status`, route => json(route, {state: 'COMPLETED',
      supportsDesktopStructure: policy.capable, supportsDesktopManagementAccounts: true}));
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await policy.wait;
      return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.retired ?? ['structure', 'accounts']}});
    });
    await context.route(`${origin}/downloads/npeduconsole/**`, route => {
      const version = policy.version ?? '0.1.10', sizeBytes = 76900000;
      const release = {schemaVersion: 1, platform: 'win-x64', version, fileName: `NPEduConsole-${version}-win-x64.zip`, sha256: 'b'.repeat(64), sizeBytes};
      return route.request().url().endsWith('/console-release.json') ? route.fulfill({json: release}) :
        route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(sizeBytes)}});
    });
    await context.route(url => url.origin === api && /\/(?:academic-structure|teaching-relationships|profile)$/.test(url.pathname) &&
      url.pathname.includes('/api/v2/admin/'), route => {
      const url = new URL(route.request().url()), term = url.searchParams.get('termId');
      calls.push({method: route.request().method(), resource: url.pathname.split('/').at(-1), term});
      if (url.pathname.endsWith('/profile')) return json(route, {id: school.id, name: school.name, code: school.code, teacherAuthMode: 'LOCAL_PIN', allowOAuthTeacherLogin: false});
      if (url.pathname.endsWith('/academic-structure')) return json(route, {...directory, courseGroups: []});
      const id = term === archived.id ? 'original-group' : 'same-name-group';
      return json(route, {...directory, courseGroups: [{id, gradeId: 'grade', name: '物理 A1', code: 'A1', subjectId: subject.id,
        subject, assignments: [{id: 'assignment', accountId: 'first-teacher', subjectId: subject.id, position: 'PRIMARY',
          isActive: true, account: {name: '同名教师', localUsername: 'first'}}]}]});
    });
  });
  return {...session, calls};
}

test('structure independently retires after a slow policy and keeps the original archive bookmark', async ({browser}, testInfo) => {
  let finish;
  const policy = {capable: true, wait: new Promise(resolve => { finish = resolve; })};
  const {page, context, calls} = await open(browser, policy);
  try {
    await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
    expect(calls).toEqual([]);
    finish();
    const target = {space: 'original-group', subject: subject.id, teacher: 'first-teacher'};
    await page.goto(link(archived.id, target));
    await expect(guide(page)).toContainText('原学期：春季归档');
    await expect(guide(page)).toContainText('原教学空间编号：original-group');
    await expect(guide(page)).toContainText('教师编号：first-teacher');
    await expect(page.locator('.admin-navigation .v-list').getByText('组织与班级', {exact: true})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('structure-wide.png')});
    await page.setViewportSize({width: 390, height: 920});
    await page.locator('.admin-mobile-page-switcher .v-field').click();
    await expect(page.getByRole('option', {name: /管理总览/})).toBeVisible();
    await expect(page.getByRole('option', {name: /组织与班级/})).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.screenshot({path: testInfo.outputPath('structure-narrow.png'), animations: 'disabled'});
    policy.schools = [other];
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(guide(page)).toContainText('原学校不可访问');
    expect(calls).toEqual([]);
    policy.schools = [school, other];
    policy.retired = ['accounts'];
    await page.reload();
    await expect(page.getByText('物理 A1（A1） · 物理', {exact: true})).toBeVisible();
    await expect(page.getByText(/原教师编号 first-teacher/)).toBeVisible();
    expect(calls).toEqual([{method:'GET', resource:'teaching-relationships', term:'archive'}]);
    await page.goto(`${origin}/classworks-admin?section=accounts&school=school`);
    await expect(guide(page)).toContainText('网页版已停止办理账号与管理员');
  } finally { finish(); await context.close(); }
});

test('old KV or an old package keeps structure usable and navigation cancellation retains login policy and exact scope', async ({browser}) => {
  const policy = {capable: false};
  const {page, context, calls} = await open(browser, policy);
  try {
    const backup = page.getByRole('checkbox', {name: '允许 OAuth 作为备用登录方式'});
    await expect(backup).toBeVisible();
    await backup.check();
    const go = page.evaluate(query => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({path: '/classworks-admin', query}),
      {section:'structure', school:'school', term:'archive', space:'original-group', subject:'physics'});
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await go;
    await expect(backup).toBeChecked();
    expect(calls.some(call => call.term === 'archive')).toBe(false);
    policy.capable = true;
    policy.version = '0.1.9';
    await page.goto(link(archived.id, {space: 'original-group', subject: 'physics'}));
    await page.getByRole('button', {name: '核对原任课'}).click();
    await expect(page.getByRole('dialog').getByText('同名教师（first） · 主讲教师')).toBeVisible();
    const changeTarget = page.evaluate(query => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({path: '/classworks-admin', query}),
      {section:'structure', school:'school', term:'archive', space:'missing-group', subject:'physics'});
    await page.getByRole('button', {name: '放弃并离开'}).click();
    await changeTarget;
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByText(/原教学空间、科目或指定教师的任课已不可用/)).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('button', {name: '核对原任课'})).toBeVisible();
    await page.goto(link(current.id, {space: 'original-group', subject: 'physics'}));
    await expect(page.getByText(/原教学空间、科目或指定教师的任课已不可用/)).toBeVisible();
    await expect(page.getByRole('button', {name: '核对原任课'})).toHaveCount(0);
  } finally { await context.close(); }
});
