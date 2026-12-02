import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test, expect} from '@playwright/test';
import {api, origin} from './environment.js';
import {retireableAdminSections} from '../../src/utils/consoleRelease.js';
import {adminScopeReturnKey, termOperationStorageKey} from '../../src/utils/schoolManagementEntry.js';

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
  const trace = {deployments: 0, releases: [], business: [], errors: []};
  context.on('request', request => {
    if (request.url().startsWith(api + '/api/v2/admin/')) trace.business.push(request.url());
  });
  await context.route(origin + deploymentFile, route => {
    trace.deployments++;
    if (policy.declarationError) return route.fulfill({status: policy.declarationError, body: ''});
    if (policy.html) return route.fulfill({contentType: 'text/html', body: '<p>Unsupported declaration</p>'});
    return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminManagementHandoffPilot: true, ...policy.declaration}});
  });
  await context.route(origin + directory + '**', async route => {
    const path = new URL(route.request().url()).pathname;
    trace.releases.push([route.request().method(), path]);
    if (path.endsWith('console-release.json') && policy.manifestError) return route.fulfill({status: policy.manifestError, body: ''});
    if (path.endsWith('console-release.json')) return route.fulfill({json: policy.release ?? release});
    if (policy.missing) return route.fulfill({status: 404, body: ''});
    const get = route.request().method() === 'GET';
    if (get && policy.beforeDownload) await policy.beforeDownload();
    if (get && policy.downloadError === 404) return route.fulfill({status: 404, body: ''});
    const body = policy.downloadError === 'hash' ? Buffer.alloc(bytes.length) : bytes;
    return route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(bytes.length)},
      ...(get && {body})});
  });
  await context.route(api + '/api/v2/setup/status', route => policy.statusError
    ? route.fulfill({status: policy.statusError, body: ''})
    : route.fulfill({json: {data: policy.status || {state: 'COMPLETED', supportsDesktopSetup: true}}}));
  await context.route(api + '/accounts/local/status', route => route.fulfill({json: {data: {bootstrapRequired: false}}}));
  await context.route(api + '/api/v2/catalog/schools', route => route.fulfill({json: {data: schools}}));
  await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route => route.fulfill({json: {data: policy.memberRows ?? memberRows}}));
  await context.route(api + '/accounts/profile*', route => policy.profileError ? route.fulfill({status: policy.profileError, body: ''})
    : route.fulfill({json: {data: {id: 'handoff-owner'}}}));
  const page = await context.newPage();
  page.on('pageerror', error => trace.errors.push(error.message));
  return {context, page, trace};
}

function fullRetirement(downloadError) {
  return {
    declaration: {adminRetiredSections: retireableAdminSections},
    release: {...release, version: '0.1.14', fileName: 'NPEduConsole-0.1.14-win-x64.zip'},
    status: {state: 'COMPLETED', supportsDesktopSetup: true, supportsOrganizationRetirement: true,
      supportsSchoolMigrationExport: true, supportsDesktopTermManagement: true, supportsDesktopManagementAccounts: true,
      supportsDesktopStructure: true, supportsDesktopTeacherAllocation: true, supportsDesktopScreenDutyHistory: true,
      supportsDesktopDeviceConnections: true, supportsDesktopManagementOverview: true},
    downloadError,
  };
}

const regularWeb = page => page.getByRole('link', {name: /继续使用网页版|查看网页版可办栏目/});

for (const [name, configuration] of [
  ['old defaults', {declaration: {adminLegacyManagementEnabled: undefined, adminManagementHandoffPilot: false, adminRetiredSections: []}}],
  ['old partial pilot', {declaration: {adminLegacyManagementEnabled: undefined, adminRetiredSections: ['students']}}],
  ['old declaration missing', {declarationError: 404}],
  ['unavailable declaration', {declarationError: 503}],
  ['string opt-in', {declaration: {adminLegacyManagementEnabled: 'true'}}],
  ['opt-in for a different KV', {declaration: {apiBaseUrl: 'https://other.example.test'}}],
]) test(`default web management closes both entrances with ${name}`, async ({browser}, info) => {
  const policy = {...configuration, status: {state: 'COMPLETED'}, missing: true};
  const {context, page, trace} = await prepare(browser, {policy, width: 390});
  try {
    const guide = page.getByRole('region', {name: '学校管理办理去向'});
    await page.goto(origin + '/classworks-admin?section=students&school=alpha&term=archive');
    await expect(guide).toContainText('学校管理请使用 Windows 管理端');
    await expect(guide).toContainText('原学校编号：alpha');
    await expect(guide).toContainText('原学期编号：archive');
    await expect(guide).toContainText('本站暂未提供可校验的安装包');
    await expect(page.getByText('管理员登录', {exact:true})).toHaveCount(0);
    await expect(regularWeb(page)).toHaveCount(0);
    await expect(guide.getByRole('button', {name: '获取 Windows 管理端'})).toHaveCount(0);
    await expect(page).toHaveURL(/classworks-admin\?section=students&school=alpha&term=archive$/);
    await page.screenshot({path: info.outputPath('closed-bookmark.png')});
    await page.goto(origin + '/school-management');
    await expect(guide).toContainText('学校管理请使用 Windows 管理端');
    await expect(page).toHaveURL(origin + '/school-management');
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('default management keeps an explicit OWNER recovery entry without opening edit screens', async ({browser}) => {
  const policy = {declaration: {adminLegacyManagementEnabled: undefined}, missing: true};
  const {context, page, trace} = await prepare(browser, {policy});
  try {
    await page.goto(origin + '/classworks-admin?section=overview&school=alpha');
    const access = page.getByRole('link', {name: '管理员登录与 OWNER 恢复'});
    await expect(access).toHaveAttribute('href', /school=alpha&access=1$/);
    await access.click();
    await expect(page.getByText('管理员登录', {exact:true})).toBeVisible();
    await page.getByRole('button', {name: /使用服务器恢复密钥/}).click();
    await expect(page.getByRole('button', {name: '恢复 OWNER PIN'})).toBeVisible();
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('closed web management shows the public school code without a bookmark or installer', async ({browser}) => {
  const {context, page, trace} = await prepare(browser, {width: 390, policy: {
    declaration: {adminLegacyManagementEnabled: false}, manifestError: 404,
  }});
  await context.route(api + '/api/v2/catalog/schools', route => {
    return route.fulfill({json: {data: [alpha]}});
  });
  try {
    await page.goto(origin + '/school-management');
    await expect(page.getByText('学校代码', {exact: false}).filter({hasText: alpha.code})).toBeVisible();
    await expect(page.getByRole('link', {name: '管理员登录与 OWNER 恢复'})).toBeVisible();
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('closed web management retries a failed school lookup without leaving the page', async ({browser}) => {
  const {context, page} = await prepare(browser, {policy: {
    declaration: {adminLegacyManagementEnabled: false}, manifestError: 404,
  }});
  await context.route(api + '/api/v2/catalog/schools', route => route.fulfill({status: 503}), {times: 1});
  try {
    await page.goto(origin + '/school-management');
    await expect(page.getByText('暂时无法查询学校代码。')).toBeVisible();
    await page.getByRole('button', {name: '重试查询学校'}).click();
    await chooseSchool(page, alpha, true);
    await expect(page).toHaveURL(origin + '/school-management');
  } finally { await context.close(); }
});

test('closed web management lists only schools the signed-in account can manage', async ({browser}) => {
  const {context, page, trace} = await prepare(browser, {localStorage: teacherStorage, policy: {
    declaration: {adminLegacyManagementEnabled: false}, manifestError: 404,
  }});
  try {
    await page.goto(origin + '/school-management');
    await chooseSchool(page, beta);
    await expect(page.getByText('学校代码', {exact: false}).filter({hasText: beta.code})).toBeVisible();
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('a saved OAuth scope does not replace a newly opened default bookmark', async ({browser}) => {
  const policy = {declaration: {adminLegacyManagementEnabled: undefined}, missing: true};
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  await page.addInitScript(key => sessionStorage.setItem(key, JSON.stringify({section: 'accounts', schoolId: 'beta',
    expiresAt: Date.now() + 60_000})), adminScopeReturnKey);
  try {
    await page.goto(origin + '/classworks-admin?section=students&school=alpha&term=archive');
    const guide = page.getByRole('region', {name: '学校管理办理去向'});
    await expect(guide).toContainText('原学校编号：alpha');
    await expect(guide).toContainText('原学期编号：archive');
    await expect(page).toHaveURL(/section=students&school=alpha&term=archive$/);
    await expect(page.getByRole('button', {name: '刷新', exact: true})).toHaveCount(0);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

for (const when of ['before the first click', 'during the first transfer']) test(`withdrawal ${when} cannot save the old Console ZIP`, async ({browser}) => {
  const policy = fullRetirement();
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  try {
    await page.goto(origin + '/school-management?school=alpha');
    const firstDownload = page.getByRole('button', {name: '获取 Windows 管理端'});
    await expect(firstDownload).toBeVisible();
    let saved = 0;
    page.on('download', () => saved++);
    if (when === 'before the first click') policy.manifestError = 410;
    else policy.beforeDownload = () => { policy.manifestError = 410; };

    await firstDownload.click();
    await expect(page.getByRole('button', {name: '重新检查 Windows 管理端'})).toBeVisible();
    expect(saved).toBe(0);
    expect(trace.releases.filter(([method, path]) => method === 'GET' && path.endsWith('.zip')))
      .toHaveLength(when === 'before the first click' ? 0 : 1);
  } finally { await context.close(); }
});

for (const error of [404, 'hash']) test(`failed ZIP GET (${error}) at a fully retired site leaves no false web fallback`, async ({browser}, info) => {
  const policy = fullRetirement(error);
  const {context, page, trace} = await prepare(browser, {policy, width: error === 404 ? 1440 : 390, localStorage: teacherStorage});
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    await expect(regularWeb(page)).toHaveCount(0);
    const downloads = [];
    page.on('download', file => downloads.push(file.suggestedFilename()));
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('本站的网页版管理栏目均已停办');
    await expect(regularWeb(page)).toHaveCount(0);
    await expect(page.getByRole('link', {name: '浏览器故障诊断'})).toBeVisible();
    expect(trace.releases.filter(([, path]) => path.endsWith('.zip')).map(([method]) => method)).toEqual(['HEAD', 'GET', 'HEAD']);
    expect(downloads).toEqual([]);
    expect(trace.business).toEqual([]);
    await page.screenshot({path: info.outputPath('download-failed.png'), fullPage: true, animations: 'disabled'});
    policy.downloadError = null;
    const saved = page.waitForEvent('download');
    await page.getByRole('button', {name: '重试下载 Windows 管理端'}).click();
    expect((await saved).suggestedFilename()).toBe(policy.release.fileName);
    await expect(page.getByRole('status')).toContainText('文件校验通过');
  } finally { await context.close(); }
});

for (const failure of ['statusError', 'manifestError', 'declarationError']) test(`failed ZIP keeps verified retirement when ${failure} blocks rechecking`, async ({browser}) => {
  const policy = fullRetirement(404);
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    await expect(regularWeb(page)).toHaveCount(0);
    policy.beforeDownload = () => { policy[failure] = 503; };
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('暂时无法核对本站的网页版办理范围');
    await expect(regularWeb(page)).toHaveCount(0);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

for (const legacy of [true, false]) test(`a removed manifest blocks old ZIP retries until verified publication (compatibility ${legacy})`, async ({browser}) => {
  const policy = fullRetirement('hash');
  if (!legacy) policy.declaration.adminLegacyManagementEnabled = undefined;
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  const zipGets = () => trace.releases.filter(([method, path]) => method === 'GET' && path.endsWith('.zip'));
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    policy.beforeDownload = () => { policy.manifestError = 404; };
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    const unavailable = legacy ? '本站暂未提供发行包' : '本站暂未提供可校验的安装包';
    await expect(page.getByRole('status')).toContainText(unavailable);
    if (legacy) await expect(regularWeb(page)).toHaveAttribute('href', /\/classworks-admin\?section=entry&school=alpha$/);
    else await expect(regularWeb(page)).toHaveCount(0);
    expect(zipGets()).toEqual([['GET', directory + policy.release.fileName]]);

    policy.downloadError = null;
    policy.beforeDownload = null;
    const recheck = page.getByRole('button', {name: '重新检查 Windows 管理端'});
    await recheck.click();
    await expect(page.getByRole('status')).toContainText(unavailable);
    expect(zipGets()).toHaveLength(1);
    await expect(page.getByRole('button', {name: '重试下载 Windows 管理端'})).toHaveCount(0);

    policy.release = {...policy.release, version: '0.1.15', fileName: 'NPEduConsole-0.1.15-win-x64.zip'};
    policy.manifestError = null;
    await recheck.click();
    await expect(page.getByRole('status')).toContainText('已重新核对本站发行包');
    await expect(regularWeb(page)).toHaveCount(0);
    const saved = page.waitForEvent('download');
    await page.getByRole('button', {name: '重试下载 Windows 管理端'}).click();
    expect((await saved).suggestedFilename()).toBe(policy.release.fileName);
    expect(zipGets()).toHaveLength(2);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('compatibility retry checks publication after the earlier manifest check failed', async ({browser}) => {
  const policy = fullRetirement('hash');
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  const zipGets = () => trace.releases.filter(([method, path]) => method === 'GET' && path.endsWith('.zip'));
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    policy.beforeDownload = () => { policy.manifestError = 503; };
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('暂时无法核对本站的网页版办理范围');
    expect(zipGets()).toHaveLength(1);

    policy.manifestError = 404;
    policy.downloadError = null;
    policy.beforeDownload = null;
    const retry = page.getByRole('button', {name: '重试下载 Windows 管理端'});
    await retry.click();
    const recheck = page.getByRole('button', {name: '重新检查 Windows 管理端'});
    await expect(recheck).toBeVisible();
    expect(zipGets()).toHaveLength(1);

    policy.release = {...policy.release, version: '0.1.15', fileName: 'NPEduConsole-0.1.15-win-x64.zip'};
    policy.manifestError = null;
    await recheck.click();
    await expect(page.getByRole('status')).toContainText('已重新核对本站发行包');
    const saved = page.waitForEvent('download');
    await retry.click();
    expect((await saved).suggestedFilename()).toBe(policy.release.fileName);
    expect(zipGets().map(([, path]) => path)).toEqual([
      directory + 'NPEduConsole-0.1.14-win-x64.zip', directory + policy.release.fileName,
    ]);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('failed ZIP rechecks a single restored section and links to the selected original school', async ({browser}, info) => {
  const policy = fullRetirement(404);
  const {context, page, trace} = await prepare(browser, {policy, width: 390, localStorage: teacherStorage});
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    await expect(regularWeb(page)).toHaveCount(0);
    policy.declaration.adminRetiredSections = retireableAdminSections.filter(section => section !== 'audit');
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('甲校（A100）');
    await expect(regularWeb(page)).toHaveAttribute('href', /\/classworks-admin\?section=entry&school=alpha$/);
    await page.screenshot({path: info.outputPath('restored-audit.png'), fullPage: true, animations: 'disabled'});
    await regularWeb(page).click();
    const entry = page.getByRole('region', {name: '学校管理办理入口'});
    await expect(entry.getByRole('button', {name: '审计记录', exact: true})).toBeVisible();
    await expect(entry.getByRole('button', {name: '学生名单', exact: true})).toHaveCount(0);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('failed ZIP leaves the original retired term operation available for its owner to read once', async ({browser}) => {
  const policy = fullRetirement('hash');
  policy.profileError = 503;
  const term = {id: 'alpha-archive', name: '秋季归档', academicYear: 2025, semester: 1, status: 'ARCHIVED'};
  policy.memberRows = [{role: 'OWNER', school: {...alpha, terms: [term]}}, roles[1]];
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  const requestId = 'fb7f84e9-052b-4d63-a813-b849bbd9183e';
  const receiptPath = `/api/v2/admin/schools/alpha/term-preparation/status-receipts/${requestId}`;
  const methods = [];
  await context.route(api + receiptPath, route => {
    methods.push(route.request().method());
    return route.fulfill({status: 404, json: {code: 'TERM_STATUS_RECEIPT_NOT_FOUND'}});
  });
  await page.addInitScript(({key, operation}) => sessionStorage.setItem(key, JSON.stringify(operation)), {
    key: termOperationStorageKey(api, 'handoff-owner', alpha.id), operation: {kind: 'status', school: alpha.id,
      term: term.id, label: '秋季归档 · 学期状态', body: {action: 'ARCHIVE', requestId, rebindScreens: false}},
  });
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('本站的网页版管理栏目均已停办');
    await expect(regularWeb(page)).toHaveCount(0);
    const pending = page.getByRole('link', {name: '核对原网页学期操作'});
    await expect(pending).toHaveCount(0);
    policy.profileError = null;
    await page.getByRole('button', {name: '重新核对本人学期操作'}).click();
    await expect(pending).toHaveAttribute('href', /\/classworks-admin\?section=terms&school=alpha&term=alpha-archive$/);
    await pending.click();
    await expect(page.getByText(/待核对：秋季归档/)).toBeVisible();
    await page.getByRole('button', {name: '只读核对原操作'}).click();
    await expect(page.getByText(/本站学期运维只可在网页核对/)).toBeVisible();
    await expect(page.getByRole('button', {name: '按原编号重试'})).toHaveCount(0);
    expect(methods).toEqual(['GET']);
    expect(trace.business).toEqual([api + receiptPath]);
  } finally { await context.close(); }
});

test('revocation during download clears the original school and leaves other schools unselected', async ({browser}) => {
  const policy = fullRetirement(404);
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await expect(page.getByText('A100', {exact: true})).toBeVisible();
    policy.memberRows = [roles[1]];
    policy.declaration.adminRetiredSections = retireableAdminSections.filter(section => section !== 'audit');
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(page.getByRole('status')).toContainText('原学校已不可访问');
    await expect(page.locator('.management-entry__context strong')).toHaveCount(0);
    await expect(regularWeb(page)).toHaveCount(0);
    await chooseSchool(page, beta);
    await expect(regularWeb(page)).toHaveAttribute('href', /\/classworks-admin\?section=entry&school=beta$/);
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('a late ZIP failure cannot publish a fallback for a different school or account', async ({browser}) => {
  const policy = fullRetirement(404);
  const {context, page, trace} = await prepare(browser, {policy, localStorage: teacherStorage});
  let finishDownload, startDownload;
  const started = new Promise(resolve => { startDownload = resolve; });
  const hold = new Promise(resolve => { finishDownload = resolve; });
  policy.beforeDownload = () => { startDownload(); return hold; };
  try {
    await page.goto(origin + '/school-management?school=alpha');
    await page.getByRole('button', {name: '获取 Windows 管理端'}).click();
    await started;
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
      path: '/school-management', query: {school: 'beta'},
    }));
    await expect(page.getByText('B200', {exact: true})).toBeVisible();
    const otherTab = await context.newPage();
    await otherTab.route(origin + '/__test/session-switch', route => route.fulfill({contentType: 'text/html', body: '<title>session switch</title>'}));
    await otherTab.goto(origin + '/__test/session-switch');
    policy.memberRows = [roles[0]];
    await otherTab.evaluate(() => {
      localStorage.setItem('classworks-v2-access-token', 'other-user');
      localStorage.setItem('classworks-v2-refresh-token', 'other-session');
    });
    await expect(page.getByText('原学校不可访问。请选择你可以管理的学校。')).toBeVisible();
    finishDownload();
    await expect(page.getByRole('status').filter({hasText: /下载未完成/})).toHaveCount(0);
    await expect(regularWeb(page)).toHaveCount(0);
    expect(trace.business).toEqual([]);
  } finally { finishDownload(); await context.close(); }
});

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
    await page.getByRole('link', {name: '查看管理入口', exact: true}).click();
    await expect(page).toHaveURL(origin + '/school-management');
    await chooseSchool(page, alpha);

    await page.goto(origin + '/setup');
    await page.getByRole('link', {name: '查看管理入口', exact: true}).click();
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
    await expect(page.getByRole('link', {name: '查看管理入口', exact: true})).toHaveCount(0);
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
