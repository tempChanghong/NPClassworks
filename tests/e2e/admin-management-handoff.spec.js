import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test, expect} from '@playwright/test';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true, serviceWorkers: 'block'});

const alpha = {id: 'alpha', name: '甲校', code: 'A100', terms: []};
const beta = {id: 'beta', name: '乙校', code: 'B200', terms: []};
const viewer = {id: 'viewer', name: '普通教师所在校', code: 'C300', terms: []};
const schools = [alpha, beta, viewer];
const roles = [{role: 'OWNER', school: alpha}, {role: 'ADMIN', school: beta}, {role: 'TEACHER', school: viewer}];
const deploymentFile = '/.well-known/npclassworks-deployment.json';
const directory = '/downloads/npeduconsole/';
const fileName = 'NPEduConsole-0.1.0-win-x64.zip';
const bytes = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
const release = {schemaVersion: 1, platform: 'win-x64', version: '0.1.0', fileName, sizeBytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex')};
const teacherStorage = [
  {name: 'classworks-v2-access-token', value: 'teacher-token'},
  {name: 'classworks-v2-refresh-token', value: 'teacher-refresh'},
  {name: 'classworks-v2-oobe', value: JSON.stringify({version: 1, completed: true, roleHint: 'teacher'})},
];
const screenStorage = [
  {name: 'classworks-v2-screen-token', value: 'screen-token'},
  {name: 'classworks-v2-oobe', value: JSON.stringify({version: 1, completed: true, roleHint: 'screen'})},
  {name: 'classworks-v2-screen-oobe:screen-a', value: JSON.stringify({version: 1, completed: true})},
];

async function prepare(browser, {width = 1440, localStorage = [], policy = {}, memberRows = roles} = {}) {
  const context = await browser.newContext({viewport: {width, height: 940}, serviceWorkers: 'block', storageState: {
    cookies: [], origins: [{origin, localStorage}],
  }});
  const trace = {deployments: 0, releases: [], errors: []};
  await context.route(origin + deploymentFile, route => {
    trace.deployments++;
    if (policy.html) return route.fulfill({contentType: 'text/html', body: '<p>Unsupported declaration</p>'});
    return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminManagementHandoffPilot: true, ...policy.declaration}});
  });
  await context.route(origin + directory + '**', route => {
    const path = new URL(route.request().url()).pathname;
    trace.releases.push([route.request().method(), path]);
    if (path.endsWith('console-release.json')) return route.fulfill({json: release});
    if (policy.missing) return route.fulfill({status: 404, body: ''});
    return route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(bytes.length)},
      ...(route.request().method() === 'GET' && {body: bytes})});
  });
  await context.route(api + '/api/v2/setup/status', route => route.fulfill({json: {data: policy.status || {state: 'COMPLETED', supportsDesktopSetup: true}}}));
  await context.route(api + '/accounts/local/status', route => route.fulfill({json: {data: {bootstrapRequired: false}}}));
  await context.route(api + '/api/v2/catalog/schools', route => route.fulfill({json: {data: schools}}));
  await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route => route.fulfill({json: {data: memberRows}}));
  const page = await context.newPage();
  page.on('pageerror', error => trace.errors.push(error.message));
  return {context, page, trace};
}

async function chooseSchool(page, school, allowPublic = false) {
  const picker = page.getByRole('combobox', {name: '选择学校', exact: true});
  await expect(picker).toBeVisible();
  await picker.press('ArrowDown');
  const option = page.getByRole('option', {name: `${school.name}（${school.code}）`, exact: true});
  if (!allowPublic) await expect(page.getByRole('option', {name: `${viewer.name}（${viewer.code}）`, exact: true})).toHaveCount(0);
  await option.click();
  await expect(page.getByText(school.code, {exact: true})).toBeVisible();
}

for (const width of [1440, 390]) test(`home administrator card opens the guide and keeps the selected web fallback at ${width}px`, async ({browser}, testInfo) => {
  const {context, page, trace} = await prepare(browser, {width});
  try {
    await page.goto(origin + '/?oobe=1');
    await page.getByRole('button', {name: /学校管理员/}).press('Enter');
    await expect(page).toHaveURL(origin + '/school-management');
    const download = page.getByRole('button', {name: '获取 Windows 管理端'});
    await expect(download).toBeDisabled();
    await chooseSchool(page, beta, true);
    const loginAddress = page.getByText('Console 登录用 KV 服务地址', {exact: true});
    await expect(loginAddress).toBeVisible();
    await expect(page.getByText(api, {exact: true})).toBeVisible();
    await expect(page.getByText('师生网页地址', {exact: true})).toBeVisible();
    await expect(page.getByText(origin, {exact: true})).toBeVisible();
    await page.screenshot({path: testInfo.outputPath('management-handoff.png'), fullPage: true, animations: 'disabled'});
    if (width === 1440) {
      const event = page.waitForEvent('download');
      await download.press('Enter');
      const saved = await event;
      expect(saved.suggestedFilename()).toBe(fileName);
      const path = testInfo.outputPath(fileName);
      await saved.saveAs(path);
      expect(await readFile(path)).toEqual(bytes);
    }
    await page.getByRole('link', {name: '继续使用网页版', exact: true}).press('Enter');
    await expect(page).toHaveURL(/\/classworks-admin\?school=beta$/);
    await expect(page.getByText('管理员登录', {exact: true})).toBeVisible();
    await expect(page.getByText(/使用服务器恢复密钥/)).toBeVisible();
    expect(trace.errors).toEqual([]);
  } finally { await context.close(); }
});

test('teacher menu, settings and completed setup share the guide and keep the manager school filters', async ({browser}) => {
  const {context, page, trace} = await prepare(browser, {localStorage: teacherStorage});
  try {
    await page.goto(origin + '/?mode=teacher');
    await page.getByRole('button', {name: '账号', exact: true}).click();
    await page.getByText('学校管理', {exact: true}).click();
    await expect(page).toHaveURL(origin + '/school-management');
    await chooseSchool(page, beta);

    await page.goto(origin + '/settings?context=teacher&section=teacher');
    await page.getByRole('link', {name: '进入管理后台', exact: true}).click();
    await expect(page).toHaveURL(origin + '/school-management');
    await chooseSchool(page, alpha);

    await page.goto(origin + '/setup');
    await page.getByRole('link', {name: '进入学校管理', exact: true}).click();
    await expect(page).toHaveURL(origin + '/school-management');
    await chooseSchool(page, beta);
    expect(trace.errors).toEqual([]);
  } finally { await context.close(); }
});

test('a teacher has no new management shortcut and a direct guide exposes no private school choices', async ({browser}) => {
  const {context, page} = await prepare(browser, {localStorage: teacherStorage, memberRows: [roles[2]]});
  try {
    await page.goto(origin + '/?mode=teacher');
    await page.getByRole('button', {name: '账号', exact: true}).click();
    await expect(page.getByText('学校管理', {exact: true})).toHaveCount(0);
    await page.goto(origin + '/settings?context=teacher&section=teacher');
    await expect(page.getByRole('link', {name: '进入管理后台', exact: true})).toHaveCount(0);
    await page.goto(origin + '/school-management');
    await expect(page.getByText(/当前账号没有可管理的学校/)).toBeVisible();
    await expect(page.getByRole('combobox', {name: '选择学校', exact: true})).toHaveCount(0);
  } finally { await context.close(); }
});

test('the deployment switch rolls back independently of audit and direct web bookmarks bypass the guide', async ({browser}) => {
  const policy = {declaration: {adminManagementHandoffPilot: undefined, adminAuditNavigationPilot: true}};
  const {context, page, trace} = await prepare(browser, {policy});
  try {
    await page.goto(origin + '/?oobe=1');
    await page.getByRole('button', {name: /学校管理员/}).click();
    await expect(page).toHaveURL(origin + '/classworks-admin');
    expect(trace.releases).toEqual([]);
    policy.declaration.adminManagementHandoffPilot = true;
    await page.goto(origin + '/classworks-admin?section=audit&school=beta');
    await expect(page.getByText('管理员登录', {exact: true})).toBeVisible();
    await expect(page).toHaveURL(/classworks-admin\?section=audit&school=beta/);
    expect(trace.releases).toEqual([]);

    await page.goto(origin + '/school-management');
    await chooseSchool(page, beta, true);
    policy.declaration.adminManagementHandoffPilot = false;
    await page.reload();
    await expect(page).toHaveURL(origin + '/classworks-admin');
    expect(trace.releases).toHaveLength(2);
  } finally { await context.close(); }
});

const fallbacks = [
  ['mismatched address', {declaration: {apiBaseUrl: 'https://wrong.example.test'}}, /地址无法核对/, 0],
  ['invalid address', {declaration: {apiBaseUrl: {}}}, /地址无法核对/, 0],
  ['old KV', {status: {state: 'COMPLETED'}}, /未报告桌面支持/, 0],
  ['missing ZIP', {missing: true}, /未提供可校验的 Windows x64 发行包/, 2],
];

for (const [name, policy, message, probes] of fallbacks) test(`school management retains web access for ${name}`, async ({browser}) => {
  const {context, page, trace} = await prepare(browser, {policy});
  try {
    await page.goto(origin + '/school-management');
    await expect(page.getByText(message)).toBeVisible();
    await expect(page.getByRole('button', {name: '获取 Windows 管理端'})).toHaveCount(0);
    await expect(page.getByText(api, {exact: true})).toHaveCount(0);
    await page.getByRole('link', {name: '继续使用网页版', exact: true}).click();
    await expect(page).toHaveURL(origin + '/classworks-admin');
    expect(trace.releases).toHaveLength(probes);
    if (name === 'missing ZIP') {
      await page.goto(origin + '/school-management');
      await chooseSchool(page, beta, true);
      await page.getByRole('link', {name: '继续使用网页版', exact: true}).click();
      await expect(page).toHaveURL(origin + '/classworks-admin?school=' + beta.id);
    }
  } finally { await context.close(); }
});

test('a locked screen cannot open the guide and temporary access expires there without losing the binding', async ({browser}) => {
  const {context, page, trace} = await prepare(browser, {localStorage: screenStorage});
  await context.route(api + '/api/v2/classroom-screens/unlock', route => route.fulfill({json: {data: {unlocked: true}}}));
  try {
    await page.goto(origin + '/school-management');
    await expect(page).toHaveURL(origin + '/');
    expect(trace.deployments).toBe(0);
    await page.clock.install({time: new Date('2026-11-24T12:00:00+08:00')});
    await page.getByRole('button', {name: '更多', exact: true}).click();
    await page.getByText('临时退出大屏', {exact: true}).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('本大屏 PIN', {exact: false}).fill('1234');
    await dialog.getByRole('button', {name: '验证并退出'}).click();
    await expect(page.locator('.screen-temporary-unlock')).toBeVisible();
    await page.evaluate(tokens => {
      for (const {name, value} of tokens) localStorage.setItem(name, value);
    }, teacherStorage.slice(0, 2));
    await page.goto(origin + '/school-management');
    await chooseSchool(page, alpha);
    await page.clock.fastForward(16 * 60 * 1000);
    await expect(page).toHaveURL(origin + '/');
    await expect(page.getByRole('button', {name: '录入作业', exact: true}).first()).toBeVisible();
    expect(await page.evaluate(() => ['classworks-v2-access-token', 'classworks-v2-refresh-token', 'classworks-v2-screen-token']
      .map(key => localStorage.getItem(key)))).toEqual([null, null, 'screen-token']);
    expect(trace.errors).toEqual([]);
  } finally { await context.close(); }
});
