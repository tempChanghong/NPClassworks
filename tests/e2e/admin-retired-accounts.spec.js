import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});
const schools = [{id: 'school', name: '甲校', code: 'FIRST', terms: []},
  {id: 'other', name: '乙校', code: 'NEXT', terms: []}];
const accounts = ['first', 'second'].map(id => ({id, name: '同名老师', username: id, schoolRole: 'ADMIN', disabled: false, workspaces: []}));
const url = (school, account) => `${origin}/classworks-admin?section=accounts${school ? '&school=' + school : ''}${account ? '&account=' + account : ''}`;
const guide = page => page.getByRole('region', {name: '学校管理办理去向'});

async function open(browser, policy) {
  const reads = [];
  const session = await openAdmin(browser, 1400, 'OWNER', {}, 'accounts', async context => {
    const json = (route, data) => route.fulfill({json: {data}});
    await context.route(`${api}/accounts/profile`, route => json(route, {id: 'owner', name: '测试所有者'}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      json(route, (policy.schools ?? schools).map(school => ({school, role: 'OWNER'}))));
    await context.route(`${api}/api/v2/setup/status`, route => json(route, {state: 'COMPLETED', supportsDesktopManagementAccounts: policy.capability}));
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await policy.wait;
      return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.retired ?? ['accounts']}});
    });
    await context.route(`${origin}/downloads/npeduconsole/**`, route => {
      const version = policy.version ?? '0.1.9';
      const release = {schemaVersion: 1, platform: 'win-x64', version, fileName: `NPEduConsole-${version}-win-x64.zip`,
        sha256: 'b'.repeat(64), sizeBytes: 76880000};
      return route.request().url().endsWith('/console-release.json') ? route.fulfill({json: release}) :
        route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(release.sizeBytes)}});
    });
    await context.route(url => url.origin === api && url.pathname.endsWith('/local-accounts'), route => {
      const key = new URL(route.request().url()).pathname.split('/').at(-2);
      reads.push(key);
      return json(route, key === 'school' ? accounts : [{...accounts[1], id: 'other-second'}]);
    });
  });
  return {...session, reads};
}

test('accounts waits for the site policy, preserves the school/account, and rolls back independently', async ({browser}, testInfo) => {
  let resume;
  const policy = {capability: true, retired: ['accounts', 'audit'], wait: new Promise(resolve => { resume = resolve; })};
  const {page, context, reads} = await open(browser, policy);
  try {
    await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
    expect(reads).toEqual([]);
    resume();
    await page.goto(url('school', 'second'));
    await expect(guide(page)).toContainText('原账号编号：second');
    await expect(guide(page)).toContainText('原学校：甲校');
    await expect(guide(page)).toContainText('无需选择学期');
    await expect(page.locator('.admin-navigation .v-list').getByText('账号与管理员', {exact: true})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('accounts-wide.png')});
    await page.setViewportSize({width: 390, height: 920});
    await page.locator('.admin-mobile-page-switcher .v-field').click();
    await expect(page.getByRole('option', {name: /管理总览/})).toBeVisible();
    await expect(page.getByRole('option', {name: /账号与管理员/})).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.screenshot({path: testInfo.outputPath('accounts-narrow.png'), animations: 'disabled'});
    policy.schools = [schools[1]];
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(guide(page)).toContainText('原学校不可访问');
    await expect(guide(page)).toContainText('原账号编号：second');
    expect(reads).toEqual([]);
    policy.schools = schools;
    policy.retired = ['audit'];
    await page.reload();
    await expect(page.getByText('同名老师 · @second', {exact: true})).toBeVisible();
    await expect(page.getByText('同名老师 · @first', {exact: true})).toHaveCount(0);
    await page.goto(`${origin}/classworks-admin?section=audit&school=school`);
    await expect(guide(page)).toContainText('网页版已停止办理审计记录');
    expect(reads).not.toContain('other');
  } finally { resume(); await context.close(); }
});

test('a capable package with old KV and a capable KV with an old package both keep the exact old account path', async ({browser}) => {
  const policy = {version: '0.1.9'};
  const {page, context, reads} = await open(browser, policy);
  try {
    await page.goto(url('school', 'second'));
    await expect(page.getByText('同名老师 · @second', {exact: true})).toBeVisible();
    await page.goto(url('school', 'missing'));
    await expect(page.getByText('该账号已不在本校账号名册。')).toBeVisible();
    await expect(page.getByText(/同名老师 · @/)).toHaveCount(0);
    const before = reads.length;
    await page.goto(url(null, 'second'));
    await expect(page.getByText(/未明确指定学校/)).toBeVisible();
    expect(reads).toHaveLength(before);
    policy.capability = true;
    policy.version = '0.1.8';
    await page.goto(url('school', 'first'));
    await expect(page.getByText('同名老师 · @first', {exact: true})).toBeVisible();
    await expect(page.getByText('同名老师 · @second', {exact: true})).toHaveCount(0);
  } finally { await context.close(); }
});

test('login-before-recovery stays available and OAuth keeps a fixed callback with the account intent in this browser', async ({browser}) => {
  const {page, context, reads} = await open(browser, {capability: true});
  const callbacks = [];
  try {
    await context.route(`${api}/accounts/oauth/providers`, route => route.fulfill({json: {data: [{id: 'isolated', displayName: '隔离 OAuth'}]}}));
    await context.route(url => url.origin === api && url.pathname === '/accounts/oauth/isolated', route => {
      callbacks.push(new URL(route.request().url()).searchParams.get('redirect_uri'));
      return route.fulfill({contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(origin + '/__test/return')})</script>`});
    });
    await context.route(`${origin}/__test/return`, route => route.fulfill({contentType: 'text/html', body:
      `<script>localStorage.setItem('classworks-v2-access-token','admin-token');location.replace('/classworks-admin')</script>`}));
    await page.evaluate(() => {
      localStorage.removeItem('classworks-v2-access-token');
      localStorage.removeItem('classworks-v2-refresh-token');
      localStorage.setItem('npclassworks-admin-context:v1', JSON.stringify({tab: 'accounts', schoolId: 'other'}));
    });
    await page.goto(url('school', 'second'));
    await expect(page.getByRole('button', {name: '忘记 OWNER PIN？使用服务器恢复密钥'})).toBeVisible();
    await page.getByRole('button', {name: '使用 隔离 OAuth 登录', exact: true}).click();
    await expect(guide(page)).toContainText('原学校：甲校');
    await expect(guide(page)).toContainText('原账号编号：second');
    expect(callbacks).toEqual([origin + '/classworks-admin']);
    expect(reads).toEqual([]);
  } finally { await context.close(); }
});
