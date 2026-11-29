import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';
import {defaultStudySettings} from '../../src/utils/npepStudySettings.js';

test.use({channel: 'msedge', headless: true});
const declarationPath = '/.well-known/npclassworks-deployment.json';
const releases = '/downloads/npeduconsole/';
const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
const release = {schemaVersion: 1, platform: 'win-x64', version: '0.1.6', fileName: 'NPEduConsole-0.1.6-win-x64.zip',
  sizeBytes: zip.length, sha256: createHash('sha256').update(zip).digest('hex')};
const terms = [{id: 'term', name: '当前春季', status: 'ACTIVE'}, {id: 'old-term', name: '归档秋季', status: 'ARCHIVED'}];
const first = {id: 'school', name: '甲校', code: 'FIRST', terms};
const second = {id: 'school-b', name: '乙校', code: 'SECOND', terms: [{id: 'term-b', name: '乙校启用学期', status: 'ACTIVE'}]};
const noTerm = {id: 'school-empty', name: '无学期学校', code: 'EMPTY', terms: []};
const record = {id: 'audit-exact', summary: '测试审计记录', actorType: 'ACCOUNT', action: 'ADMIN_CLASS_UPDATED',
  entityType: 'WORKSPACE', entityId: 'room-archive', success: true, createdAt: '2026-11-24T03:00:00Z', statusCode: 200};
const adminPath = '/classworks-admin';
const title = {audit: '审计记录', students: '学生名单', 'npep-seating': '自习座位表', 'npep-study': '自习监测', organization: '高级组织批量导入', migration: '服务器迁移'};

function deferred() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return {wait, release};
}

async function visit(page, section, school, term) {
  const query = {section, school, ...(term && {term})};
  await page.evaluate(query => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({path: '/classworks-admin', query}), query);
}

async function openSections(browser, width, section, policy) {
  const trace = {declarations: 0, admin: [], business: [], packages: [], logins: [], npep: [], setup: 0, migration: []};
  let schools = policy.schools ?? [first, second, noTerm];
  const session = await openAdmin(browser, width, 'ADMIN', {}, section, async context => {
    const reply = (route, data) => route.fulfill({json: {data}});
    if (policy.setup) await context.route(`${api}/api/v2/setup/status`, route => { trace.setup++; return reply(route, policy.setup); });
    await context.route(origin + declarationPath, async route => {
      trace.declarations++;
      await policy.wait?.wait;
      if (policy.failure) return route.fulfill(policy.failure);
      return route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, ...policy.declaration}});
    });
    await context.route(origin + releases + '**', async route => {
      const request = route.request();
      trace.packages.push([request.method(), new URL(request.url()).pathname, await request.headerValue('cookie')]);
      if (request.url().endsWith('console-release.json')) {
        const version = policy.releaseVersion ?? release.version;
        return route.fulfill({json: {...release, version, fileName: `NPEduConsole-${version}-win-x64.zip`}});
      }
      if (request.method() === 'GET') await policy.downloadWait?.wait;
      const body = policy.badZip ? Buffer.from(zip).fill(255, zip.length - 1) : zip;
      return route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(zip.length)},
        ...(request.method() === 'GET' && {body})});
    });
    await context.addCookies([{name: 'test-download-cookie', value: 'excluded', url: origin}]);
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', async route => {
      await policy.permissionWait?.wait;
      return reply(route, schools.map(school => ({role: 'ADMIN', school})));
    });
    await context.route(`${api}/api/v2/catalog/schools`, route => reply(route, policy.publicSchools ?? [second, first, noTerm]));
    await context.route(`${api}/accounts/local/login`, route => {
      trace.logins.push(route.request().postDataJSON().schoolCode);
      return reply(route, {access_token: 'test-admin', refresh_token: 'test-refresh'});
    });
    if (policy.npep) await context.route(`${api}/api/v2/npep/**`, route => {
      const req = route.request(), url = new URL(req.url());
      const path = url.pathname;
      trace.npep.push([req.method(), path, url.search]);
      const replyNpep = data => route.fulfill({json: {requestId: req.headers()['x-request-id'],
        protocolVersion: req.headers()['x-npep-version'], serverTime: new Date().toISOString(), data}});
      if (path.endsWith('/info')) return replyNpep({supportedCapabilities: ['device.status']});
      if (path.endsWith('/devices')) return replyNpep({items: [], nextCursor: null});
      if (path.endsWith('/study-settings')) return replyNpep({termId: 'term', terms, grades: [{id: 'g2', name: '高二'}],
        classes: [{id: 'class-a', name: '一班', gradeId: 'g2'}],
        settings: [{targetType: 'GRADE', targetId: 'g2', revision: 1, policy: {mode: 'Override', settings: defaultStudySettings()}}]});
      if (path.endsWith('/seating/catalog')) return replyNpep({termId: 'term', classes: [{id: 'class-a', name: '一班'}]});
      if (path.endsWith('/seating')) return replyNpep({current: {revision: 0, hash: null}, versions: [], receipts: []});
      if (path.endsWith('/study-sessions') || path.endsWith('/study-photos') || path.endsWith('/study-exit-events'))
        return replyNpep({items: [], cursor: null});
      return route.fulfill({status: 404, json: {error: {code: 'NOT_FOUND'}}});
    });
    await context.route(url => url.origin === api && url.pathname.startsWith('/api/v2/admin/'), route => {
      const url = new URL(route.request().url());
      const {pathname} = url;
      trace.admin.push([route.request().method(), pathname, url.search]);
      if (pathname.includes('/migration/')) {
        trace.migration.push([route.request().method(), pathname]);
        if (policy.migrationRoute) return policy.migrationRoute(route, pathname);
        const school = (pathname.includes('/school-b/') ? second : pathname.includes('/school-empty/') ? noTerm : first);
        if (pathname.endsWith('/readiness')) return reply(route, {school, role: 'OWNER', hasActiveTerm: Boolean(school.terms.length), reauthMethod: 'PIN'});
        return route.fulfill({status: 404, json: {message: 'not in this fixture'}});
      }
      if (pathname.endsWith('/organization/template')) return reply(route, {grade: {code: 'G2', name: '高二'}, administrativeClasses: []});
      if (pathname.endsWith('/audit-logs')) {
        trace.business.push(pathname);
        return reply(route, {items: [record], nextCursor: null});
      }
      if (pathname.endsWith('/academic-structure')) {
        const term = url.searchParams.get('termId');
        trace.business.push(`${pathname}?termId=${term}`);
        const roomId = term === 'old-term' ? 'room-archive' : 'room-active';
        return reply(route, {grades: [{id: 'g2', name: '高二'}], administrativeClasses: [
          {id: roomId, gradeId: 'g2', name: '高二八班', code: 'C8', type: 'ADMIN_CLASS', isActive: true},
        ]});
      }
      if (pathname.endsWith('/students')) {
        trace.business.push(pathname);
        const archived = pathname.includes('/room-archive/');
        return reply(route, {revision: 'test-baseline', students: [{id: archived ? 'student-old' : 'student-active',
          name: archived ? '归档学生' : '当前学生', studentNumber: '001'}]});
      }
      return route.fallback();
    });
  });
  return {...session, trace, setSchools: value => { schools = value; }};
}

const heading = (page, section) => page.getByRole('heading', {name: `网页版已停止办理${title[section]}`, exact: true});
const guide = page => page.getByRole('region', {name: '学校管理办理去向'});

for (const [width, section, other] of [[1440, 'audit', 'students'], [390, 'students', 'audit']]) {
  test(`slow declaration prevents early ${section} reads at ${width}px and rolls back one section only`, async ({browser}, testInfo) => {
    const policy = {wait: deferred(), declaration: {adminRetiredSections: ['audit', 'students'], adminAuditNavigationPilot: true}};
    const {page, trace, context, errors} = await openSections(browser, width, section, policy);
    try {
      await expect(guide(page).getByText('正在核对本站的学校管理配置…')).toBeVisible();
      await expect(page.getByText('管理 3 所学校', {exact: true})).toHaveCount(0);
      await expect.poll(() => trace.declarations).toBe(1);
      expect(trace.admin).toEqual([]);
      await expect(page.getByRole('region', {name: '网页版审计查询'})).toHaveCount(0);
      await expect(page.locator('.class-roster-manager')).toHaveCount(0);
      policy.wait.release();
      await expect(heading(page, section)).toBeVisible();
      await expect(guide(page)).toContainText('原学校：甲校（编号 school）');
      await expect(guide(page)).toContainText('原学期：当前春季（编号 term）');
      await expect(page.getByText('网页版兼容', {exact: true})).toHaveCount(0);
      if (width === 1440) {
        for (const name of ['audit', 'students']) await expect(page.locator('.admin-navigation .v-list').getByText(title[name], {exact: true})).toHaveCount(0);
      } else {
        await page.locator('.admin-mobile-page-switcher .v-field').click();
        await expect(page.getByRole('option', {name: /学期运维/})).toBeVisible();
        for (const name of ['audit', 'students']) await expect(page.getByRole('option', {name: new RegExp(` · ${title[name]}$`)})).toHaveCount(0);
        await page.keyboard.press('Escape');
      }
      const download = guide(page).getByRole('button', {name: '获取 Windows 管理端', exact: true});
      await expect(download).toBeVisible();
      await page.screenshot({path: testInfo.outputPath(`retired-${section}-${width}.png`), fullPage: true, animations: 'disabled'});
      const seen = page.waitForEvent('download');
      await download.click();
      const downloaded = await seen;
      expect(downloaded.suggestedFilename()).toBe(release.fileName);
      expect(await readFile(await downloaded.path())).toEqual(zip);
      const manifest = releases + 'console-release.json';
      const archive = releases + release.fileName;
      expect(trace.packages).toEqual([
        ['GET', manifest, null], ['HEAD', archive, null],
        ['GET', manifest, null], ['GET', archive, null], ['GET', manifest, null],
      ]);
      expect(trace.admin).toEqual([]);

      policy.declaration.adminRetiredSections = [other];
      await page.reload();
      if (section === 'audit') {
        await expect(page.getByRole('region', {name: '网页版审计查询'}).getByText(record.summary)).toBeVisible();
        await expect(page.getByRole('button', {name: '审计记录（网页版）', exact: true})).toBeVisible();
      } else await expect(page.getByRole('textbox', {name: /^姓名 1/})).toHaveValue('当前学生');
      const committedReads = trace.business.length;
      await visit(page, other, 'school', 'old-term');
      await expect(heading(page, other)).toBeVisible();
      await expect(guide(page)).toContainText('原学期：归档秋季（编号 old-term）');
      expect(trace.business).toHaveLength(committedReads);
      expect(errors).toEqual([]);
      await writeFile(testInfo.outputPath('requests.json'), JSON.stringify({retiredAdminRequests: 0, rolledBackSection: section, ...trace}, null, 2));
    } finally { policy.wait.release(); await context.close(); }
  });
}

test('original school and term survive forward/back and disappear safely on loss of access', async ({browser}, testInfo) => {
  const policy = {declaration: {adminRetiredSections: ['audit', 'students']}, badZip: true};
  const {page, trace, context, setSchools, errors} = await openSections(browser, 1024, 'students', policy);
  try {
    await expect(guide(page)).toContainText('当前春季');
    await visit(page, 'students', 'school', 'old-term');
    await expect(guide(page)).toContainText('归档秋季');
    await visit(page, 'students', 'school', 'unknown-term');
    await expect(guide(page)).toContainText('原学期不存在或不可访问');
    await expect(guide(page)).toContainText('原学期编号：unknown-term');
    await expect(guide(page)).not.toContainText('当前春季');
    await page.goBack();
    await expect(page).toHaveURL(/term=old-term/);
    await expect(guide(page)).toContainText('归档秋季');
    await page.goForward();
    await expect(guide(page)).toContainText('原学期编号：unknown-term');
    await visit(page, 'audit', 'school-empty');
    await expect(heading(page, 'audit')).toBeVisible();
    await expect(guide(page)).toContainText('按学校查询审计，不需要选择学期');
    await expect(guide(page)).toContainText('无学期学校');
    await guide(page).getByRole('button', {name: '获取 Windows 管理端'}).click();
    await expect(guide(page)).toContainText('下载或文件校验未完成');
    await visit(page, 'students', 'school', 'old-term');
    await expect(guide(page)).toContainText('归档秋季');
    setSchools([second, noTerm]);
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(guide(page)).toContainText('原学校不可访问');
    await expect(page).toHaveURL(/school=school&term=old-term/);
    await expect(guide(page)).not.toContainText('乙校');
    await expect(guide(page).getByRole('button', {name: '获取 Windows 管理端'})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('revoked-original-scope.png'), fullPage: true, animations: 'disabled'});
    expect(trace.admin).toEqual([]);
    expect(errors).toEqual([]);
    await writeFile(testInfo.outputPath('requests.json'), JSON.stringify(trace, null, 2));
  } finally { await context.close(); }
});

test('organization waits for declaration, keeps the archived bookmark, and independently restores the old page', async ({browser}, testInfo) => {
  const policy = {releaseVersion: '0.1.8', wait: deferred(), setup: {state: 'COMPLETED', supportsOrganizationRetirement: true},
    declaration: {adminRetiredSections: ['organization', 'audit']}};
  const {page, trace, context} = await openSections(browser, 1440, 'organization', policy);
  try {
    await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
    expect(trace.admin).toEqual([]);
    policy.wait.release();
    await expect(heading(page, 'organization')).toBeVisible();
    expect(trace.setup).toBeGreaterThan(0);
    await expect(page.locator('.admin-navigation').getByText('高级批量导入', {exact: true})).toHaveCount(0);
    await visit(page, 'organization', 'school', 'old-term');
    await expect(guide(page)).toContainText('原学期：归档秋季（编号 old-term）');
    await expect(guide(page)).toContainText('批量更正');
    await page.screenshot({path: testInfo.outputPath('organization-wide.png')});
    await page.goBack();
    await expect(guide(page)).toContainText('原学期：当前春季');
    await page.setViewportSize({width: 390, height: 900});
    await page.screenshot({path: testInfo.outputPath('organization-narrow.png')});
    expect(trace.admin).toEqual([]);
    policy.declaration.adminRetiredSections = ['audit'];
    await page.reload();
    await expect(page.getByRole('button', {name: '载入七班制模板'})).toBeVisible();
    await page.getByRole('button', {name: '载入七班制模板'}).click();
    await expect.poll(() => trace.admin.some(([, path]) => path.endsWith('/organization/template'))).toBe(true);
    await writeFile(testInfo.outputPath('requests.json'), JSON.stringify(trace, null, 2));
  } finally { policy.wait.release(); await context.close(); }
});

test('organization compatibility keeps both an old KV and login-policy-only edits safe', async ({browser}) => {
  const policy = {releaseVersion: '0.1.8', setup: {state: 'COMPLETED'}, declaration: {adminRetiredSections: ['organization']}};
  const {page, trace, context} = await openSections(browser, 1440, 'organization', policy);
  try {
    await expect(page.getByRole('button', {name: '载入七班制模板'})).toBeVisible();
    const oauth = page.getByLabel('同时保留 OAuth 备用登录', {exact: true});
    await oauth.click();
    await expect(oauth).toBeChecked();
    const navigation = visit(page, 'organization', 'school-b', 'term-b');
    await expect(page.getByText('放弃未保存的修改？', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await navigation;
    await expect(oauth).toBeChecked();
    expect(trace.setup).toBeGreaterThan(0);
    policy.releaseVersion = '0.1.7';
    policy.setup.supportsOrganizationRetirement = true;
    await page.reload();
    await expect(page.getByRole('button', {name: '载入七班制模板'})).toBeVisible();
    expect(trace.packages.some(([, path]) => path.endsWith('0.1.7-win-x64.zip'))).toBe(true);
  } finally { await context.close(); }
});

test('a legacy administrator who has no school can still use the original organization entry', async ({browser}) => {
  const policy = {releaseVersion: '0.1.8', schools: [], publicSchools: [], setup: {state: 'COMPLETED', supportsOrganizationRetirement: true},
    declaration: {adminRetiredSections: ['organization']}};
  const {page, context} = await openSections(browser, 1100, 'organization', policy);
  try {
    await expect(guide(page)).toContainText('原学校不可访问');
    await expect(page.getByRole('button', {name: '载入七班制模板'})).toHaveCount(0);
    await page.goto(origin + adminPath + '?section=organization');
    await expect(page.getByRole('button', {name: '载入七班制模板'})).toBeVisible();
    await expect(page.locator('.admin-navigation').getByText('高级批量导入', {exact: true})).toBeVisible();
    await expect(heading(page, 'organization')).toHaveCount(0);
  } finally { await context.close(); }
});

const migrationPolicy = () => ({releaseVersion: '0.1.8', setup: {state: 'COMPLETED', supportsSchoolMigrationExport: true,
  supportsOrganizationRetirement: true}, declaration: {adminRetiredSections: ['migration']}});

test('migration pilot waits without business requests and remembers the exact source through history, download and revocation', async ({browser}, testInfo) => {
  const policy = {...migrationPolicy(), wait: deferred(), downloadWait: deferred()};
  const {page, trace, context, setSchools} = await openSections(browser, 1440, 'migration', policy);
  const downloads = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  try {
    await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
    expect(trace.migration).toEqual([]);
    policy.wait.release();
    await expect(heading(page, 'migration')).toBeVisible();
    await expect(guide(page)).toContainText('原学校：甲校（编号 school）');
    await expect(guide(page)).toContainText('迁移包按学校导出');
    await expect(guide(page)).not.toContainText('当前春季');
    await expect(page.locator('.admin-navigation').getByText('服务器迁移', {exact: true})).toHaveCount(0);
    await expect(page.locator('.admin-navigation').getByLabel('学期', {exact: true})).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('migration-wide.png')});
    const download = guide(page).getByRole('button', {name: '获取 Windows 管理端'});
    await download.focus();
    await expect(download).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => trace.packages.some(([method, path]) => method === 'GET' && path.endsWith('.zip'))).toBe(true);
    await visit(page, 'migration', 'school-b');
    await expect(guide(page)).toContainText('原学校：乙校');
    policy.downloadWait.release();
    await page.goBack();
    await expect(guide(page)).toContainText('原学校：甲校');
    await page.goForward();
    await expect(guide(page)).toContainText('原学校：乙校');
    await page.goBack();
    await page.setViewportSize({width: 390, height: 980});
    await page.locator('.admin-mobile-page-switcher .v-field').click();
    await expect(page.getByRole('option', {name: /管理总览$/})).toBeVisible();
    await expect(page.getByRole('option', {name: /服务器迁移$/})).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.screenshot({path: testInfo.outputPath('migration-narrow.png')});
    setSchools([second]);
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(guide(page)).toContainText('原学校不可访问');
    await expect(guide(page)).not.toContainText('乙校');
    await expect(download).toHaveCount(0);
    await page.locator('.admin-navigation .v-select').first().locator('.v-field').click();
    await page.getByRole('option', {name: /乙校/}).click();
    await expect(guide(page)).toContainText('原学校：乙校');
    expect(downloads).toEqual([]);
    expect(trace.migration).toEqual([]);
    await writeFile(testInfo.outputPath('requests.json'), JSON.stringify(trace, null, 2));
  } finally { policy.wait.release(); policy.downloadWait.release(); await context.close(); }
});

test('migration compatibility keeps drafts on cancelled navigation, rejects the wrong readiness school and rolls back only its section', async ({browser}) => {
  const policy = migrationPolicy();
  policy.setup.supportsSchoolMigrationExport = false;
  let wrongSchool = false, omitSchoolId = false;
  policy.migrationRoute = (route, path) => {
    const school = wrongSchool || path.includes('/school-b/') ? second : first;
    return route.fulfill({json: {data: {school: omitSchoolId ? {name: school.name, code: school.code} : school,
      role: 'OWNER', hasActiveTerm: true, reauthMethod: 'PIN'}}});
  };
  const {page, context, trace} = await openSections(browser, 1200, 'migration', policy);
  try {
    const phrase = page.getByLabel('迁移密码', {exact: true});
    const pin = page.getByLabel('当前管理员 PIN', {exact: true});
    await phrase.fill('fixture phrase kept only in page');
    await pin.fill('012345');
    const leaving = visit(page, 'migration', 'school-b');
    await expect(page.getByText('放弃未保存的修改？', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await leaving;
    await expect(phrase).toHaveValue('fixture phrase kept only in page');
    await expect(pin).toHaveValue('012345');
    expect(trace.migration).toEqual([['GET', '/api/v2/admin/schools/school/migration/readiness']]);
    const confirmed = visit(page, 'migration', 'school-b');
    await page.getByRole('button', {name: '放弃并离开', exact: true}).click();
    await confirmed;
    await expect(pin).toHaveValue('');
    await expect(phrase).toHaveValue('');
    wrongSchool = true;
    await visit(page, 'migration', 'school');
    await expect(page.getByText(/服务器返回的迁移准备情况与所选源学校不一致/)).toBeVisible();
    await expect(phrase).toHaveCount(0);
    wrongSchool = false;
    omitSchoolId = true;
    policy.setup.supportsSchoolMigrationExport = true;
    policy.releaseVersion = '0.1.7';
    await page.reload();
    await expect(phrase).toBeVisible();
    policy.releaseVersion = '0.1.8';
    policy.declaration.adminRetiredSections = ['audit'];
    await page.reload();
    await expect(phrase).toBeVisible();
    await visit(page, 'audit', 'school');
    await expect(heading(page, 'audit')).toBeVisible();
  } finally { await context.close(); }
});

for (const type of ['PIN', 'OAuth']) {
  test(`migration ${type} preserves an explicit source and asks again for a term-only bookmark`, async ({browser}) => {
    const policy = migrationPolicy();
    policy.setup.supportsSchoolMigrationExport = false;
    const {page, context, trace} = await openSections(browser, 1100, 'migration', policy);
    const returns = [];
    try {
      await page.getByLabel('迁移密码', {exact: true}).waitFor();
      if (type === 'OAuth') {
        await context.route(`${api}/accounts/oauth/providers`, route => route.fulfill({json: {data: [{id: 'isolated', displayName: '隔离 OAuth'}]}}));
        await context.route(url => url.origin === api && url.pathname === '/accounts/oauth/isolated', route => {
          returns.push(new URL(route.request().url()).searchParams.get('redirect_uri'));
          return route.fulfill({contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(origin + '/__test/migration-oauth-return')})</script>`});
        });
        await context.route(`${origin}/__test/migration-oauth-return`, route => route.fulfill({contentType: 'text/html', body: `<script>
          localStorage.setItem('classworks-v2-access-token','test-admin');
          localStorage.setItem('classworks-v2-refresh-token','test-refresh');
          location.replace('/classworks-admin');
          </script>`}));
      }
      for (const scoped of [true, false]) {
        await page.evaluate(() => {
          localStorage.removeItem('classworks-v2-access-token');
          localStorage.removeItem('classworks-v2-refresh-token');
          localStorage.setItem('npclassworks-admin-context:v1', JSON.stringify({tab: 'audit', schoolId: 'school-b', termId: 'term-b'}));
        });
        trace.migration.length = 0;
        await page.goto(`${origin}${adminPath}?section=migration&${scoped ? 'school=school&' : ''}term=old-term`);
        if (type === 'PIN') {
          if (!scoped) {
            await page.locator('.v-select').filter({hasText: '学校'}).first().locator('.v-field').click();
            await page.getByRole('option', {name: '甲校', exact: true}).click();
          }
          await page.getByRole('textbox', {name: /^管理员短账号/}).fill('isolated-admin');
          await page.getByLabel(/^个人 PIN/).fill('012345');
          await page.getByRole('button', {name: '登录', exact: true}).click();
        } else await page.getByRole('button', {name: '使用 隔离 OAuth 登录', exact: true}).click();
        if (scoped) {
          await expect(page.getByLabel('迁移密码', {exact: true})).toBeVisible();
          expect(trace.migration).toEqual([['GET', '/api/v2/admin/schools/school/migration/readiness']]);
        } else {
          await expect(page.getByText(/这条旧链接未指明源学校/)).toBeVisible();
          expect(trace.migration).toEqual([]);
          await page.locator('.admin-navigation .v-select').first().locator('.v-field').click();
          await page.getByRole('option', {name: /乙校/}).click();
          await expect(page.getByLabel('迁移密码', {exact: true})).toBeVisible();
          expect(trace.migration).toEqual([['GET', '/api/v2/admin/schools/school-b/migration/readiness']]);
        }
      }
      if (type === 'PIN') expect(trace.logins).toEqual(['FIRST', 'FIRST']);
      else expect(returns).toEqual([origin + adminPath, origin + adminPath]);
    } finally { await context.close(); }
  });
}

for (const method of ['PIN', 'OAUTH']) {
  test(`leaving legacy migration closes the pending ${method} attempt without saving a late package`, async ({browser}) => {
    const policy = migrationPolicy();
    policy.declaration.adminRetiredSections = [];
    const blocked = deferred();
    const challenge = 'a'.repeat(43);
    policy.migrationRoute = async (route, path) => {
      const reply = data => route.fulfill({json: {data}}).catch(() => {});
      if (path.endsWith('/readiness')) return reply({school: path.includes('/school-b/') ? second : first,
        role: 'OWNER', hasActiveTerm: true, reauthMethod: method});
      if (path.endsWith('/reauth')) {
        await blocked.wait;
        return reply({reauthId: challenge, browserPath: `accounts/oauth/migration/${challenge}`, expiresIn: 60});
      }
      await blocked.wait;
      return route.fulfill({contentType: 'application/vnd.npclassworks.transfer+json', body: '{}'}).catch(() => {});
    };
    const {page, context, trace} = await openSections(browser, 1100, 'migration', policy);
    const downloads = [];
    page.on('download', download => downloads.push(download.suggestedFilename()));
    try {
      await page.getByLabel('迁移密码', {exact: true}).fill('synthetic page-only phrase');
      if (method === 'PIN') await page.getByLabel('当前管理员 PIN', {exact: true}).fill('012345');
      await page.getByRole('checkbox', {name: /我明白该文件包含整校业务数据/}).check();
      const popup = method === 'OAUTH' ? page.waitForEvent('popup') : null;
      await page.getByRole('button', {name: '生成并下载迁移包'}).click();
      const window = popup ? await popup : null;
      await expect.poll(() => trace.migration.some(([verb]) => verb === 'POST')).toBe(true);
      const change = visit(page, 'migration', 'school-b');
      await page.getByRole('button', {name: '放弃并离开', exact: true}).click();
      await change;
      await expect(page.getByLabel('迁移密码', {exact: true})).toHaveValue('');
      if (window) await expect.poll(() => window.isClosed()).toBe(true);
      blocked.release();
      expect(downloads).toEqual([]);
      expect(trace.migration.filter(([verb]) => verb === 'POST').map(([, path]) => path)).toEqual([
        `/api/v2/admin/schools/school/migration/${method === 'PIN' ? 'export' : 'reauth'}`]);
      expect(await page.evaluate(() => JSON.stringify([Object.values(localStorage), Object.values(sessionStorage)]))).not.toContain('synthetic page-only phrase');
    } finally { blocked.release(); await context.close(); }
  });
}

test('an unverified declaration keeps the original scope and does not enable a web editor', async ({browser}) => {
  const policy = {declaration: {apiBaseUrl: 'https://different.example', adminRetiredSections: ['audit']}};
  const {page, trace, context} = await openSections(browser, 1100, 'audit', policy);
  try {
    await expect(guide(page)).toContainText('学校管理请使用 Windows 管理端');
    await expect(guide(page)).toContainText('原学校编号：school');
    expect(trace.admin).toEqual([]);
    policy.failure = {status: 503, body: 'test gateway unavailable'};
    await page.reload();
    await expect(guide(page)).toContainText('学校管理请使用 Windows 管理端');
    expect(trace.admin).toEqual([]);
    await expect(guide(page).getByRole('button', {name: '按兼容方式打开网页版'})).toHaveCount(0);
    expect(trace.business).toEqual([]);
    policy.failure = {status: 200, contentType: 'text/html', body: '<!doctype html><title>Legacy SPA</title>'};
    await page.reload();
    await expect(guide(page)).toContainText('学校管理请使用 Windows 管理端');
    policy.failure = {status: 404, body: 'Legacy site'};
    await page.reload();
    await expect(guide(page)).toContainText('学校管理请使用 Windows 管理端');
    expect(trace.business).toEqual([]);
  } finally { await context.close(); }
});

test('PIN sign-in preserves an explicit historical student bookmark', async ({browser}) => {
  const policy = {declaration: {adminRetiredSections: ['students']}};
  const {page, trace, context} = await openSections(browser, 1100, 'students', policy);
  try {
    await expect(heading(page, 'students')).toBeVisible();
    await page.evaluate(() => {
      localStorage.removeItem('classworks-v2-access-token');
      localStorage.removeItem('classworks-v2-refresh-token');
      localStorage.setItem('npclassworks-admin-context:v1', JSON.stringify({tab: 'audit', schoolId: 'school-b', termId: 'term-b'}));
    });
    await page.goto(`${origin}${adminPath}?section=students&school=school&term=old-term`);
    await expect(page.getByText('管理员登录', {exact: true})).toBeVisible();
    await page.getByRole('textbox', {name: /^管理员短账号/}).fill('isolated-admin');
    await page.getByLabel(/^个人 PIN/).fill('012345');
    await page.getByRole('button', {name: '登录', exact: true}).click();
    await expect(heading(page, 'students')).toBeVisible();
    await expect(guide(page)).toContainText('原学校：甲校（编号 school）');
    await expect(guide(page)).toContainText('原学期：归档秋季（编号 old-term）');
    expect(trace.logins).toEqual(['FIRST']);
    expect(trace.admin).toEqual([]);
  } finally { await context.close(); }
});

test('browser OAuth returns to the fixed URL and recovers the original scoped bookmark', async ({browser}) => {
  const policy = {declaration: {adminRetiredSections: ['students']}};
  const {page, trace, context} = await openSections(browser, 1100, 'students', policy);
  const callbacks = [];
  try {
    await expect(heading(page, 'students')).toBeVisible();
    await context.route(`${api}/accounts/oauth/providers`, route => route.fulfill({json: {data: [{id: 'isolated', displayName: '隔离 OAuth'}]}}));
    await context.route(url => url.origin === api && url.pathname === '/accounts/oauth/isolated', route => {
      callbacks.push(new URL(route.request().url()).searchParams.get('redirect_uri'));
      // A fresh navigation makes both the provider and return documents interceptable.
      return route.fulfill({contentType: 'text/html', body: `<!doctype html><script>
        location.replace(${JSON.stringify(`${origin}/__test/admin-scope-oauth-return`)});
        </script>`});
    });
    await context.route(`${origin}/__test/admin-scope-oauth-return`, route => route.fulfill({contentType: 'text/html', body: `<!doctype html><script>
      localStorage.setItem('classworks-v2-access-token','test-admin');
      localStorage.setItem('classworks-v2-refresh-token','test-refresh');
      location.replace('/classworks-admin');
      </script>`}));
    await page.evaluate(() => {
      localStorage.removeItem('classworks-v2-access-token');
      localStorage.removeItem('classworks-v2-refresh-token');
    });
    await page.goto(`${origin}${adminPath}?section=students&school=school&term=old-term`);
    await page.getByRole('button', {name: '使用 隔离 OAuth 登录', exact: true}).click();
    await expect(heading(page, 'students')).toBeVisible();
    await expect(guide(page)).toContainText('原学期：归档秋季（编号 old-term）');
    await expect(page).toHaveURL(/section=students&school=school&term=old-term/);
    expect(callbacks).toEqual([origin + adminPath]);
    expect(trace.admin).toEqual([]);
  } finally { await context.close(); }
});

test('a rolled-back student page preserves an unsaved roster when the operator declines navigation', async ({browser}) => {
  const policy = {declaration: {adminRetiredSections: ['audit']}};
  const {page, trace, context} = await openSections(browser, 1440, 'students', policy);
  try {
    const student = page.getByRole('textbox', {name: /^姓名 1/});
    await expect(student).toHaveValue('当前学生');
    await student.fill('未保存的春季姓名');
    const reads = trace.business.length;
    const pending = visit(page, 'students', 'school', 'old-term');
    await expect(page.getByText('放弃未保存的修改？', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await pending;
    await expect(student).toHaveValue('未保存的春季姓名');
    await expect(page).toHaveURL(/term=term$/);
    expect(trace.business).toHaveLength(reads);
    const confirm = visit(page, 'students', 'school', 'old-term');
    await page.getByRole('button', {name: '放弃并离开', exact: true}).click();
    await confirm;
    await expect(student).toHaveValue('归档学生');
    expect(trace.business.slice(reads)).toEqual([
      '/api/v2/admin/schools/school/academic-structure?termId=old-term', '/api/v2/admin/schools/school/administrative-classes/room-archive/students',
    ]);
  } finally { await context.close(); }
});

const studySections = ['npep-seating', 'npep-study'];

for (const [width, section, other] of [[1440, ...studySections], [390, ...studySections.toReversed()]]) {
  test(`NPEP waits for policy and rolls back only ${section} at ${width}px`, async ({browser}, testInfo) => {
    const policy = {npep: true, releaseVersion: '0.1.7', wait: deferred(),
      declaration: {adminRetiredSections: ['audit', 'students', ...studySections]}};
    const entry = section === 'npep-study' ? 'npep-noise' : section;
    const {page, trace, context, setSchools, errors} = await openSections(browser, width, entry, policy);
    try {
      await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
      await expect.poll(() => trace.declarations).toBe(1);
      expect(trace.npep).toEqual([]);
      policy.wait.release();
      await expect(heading(page, section)).toBeVisible();
      await expect(guide(page)).toContainText('原学校：甲校（编号 school）');
      await expect(guide(page)).toContainText('原学期：当前春季（编号 term）');
      await expect(guide(page).getByRole('button', {name: '获取 Windows 管理端'})).toBeVisible();
      if (width >= 960) {
        const navigation = page.locator('.admin-navigation');
        await expect(navigation.getByText('大屏互联', {exact: true})).toBeVisible();
        for (const name of studySections) await expect(navigation.getByText(title[name], {exact: true})).toHaveCount(0);
      } else {
        await page.locator('.admin-mobile-page-switcher .v-select').click();
        await expect(page.getByRole('option', {name: 'NPEP · 大屏互联'})).toBeVisible();
        for (const name of studySections) await expect(page.getByRole('option', {name: `NPEP · ${title[name]}`})).toHaveCount(0);
        await page.keyboard.press('Escape');
      }
      await expect(page.locator('.npep-device-manager')).toHaveCount(0);
      expect(trace.npep).toEqual([]);
      await page.screenshot({path: testInfo.outputPath(`${section}-${width}.png`), animations: 'disabled'});

      policy.declaration.adminRetiredSections = ['audit', 'students', other];
      await page.reload();
      if (section === 'npep-seating') {
        const seating = page.locator('.seating-settings');
        await expect(seating).toBeVisible();
        await expect.poll(() => trace.npep.some(([, path]) => path.endsWith('/seating/catalog'))).toBe(true);
        await seating.locator('.v-select').click();
        await page.getByRole('option', {name: '一班', exact: true}).click();
        const image = await page.evaluate(() => {
          const canvas = document.createElement('canvas');
          canvas.width = 1000;
          canvas.height = 600;
          canvas.getContext('2d').fillRect(50, 50, 300, 200);
          return canvas.toDataURL('image/png').split(',')[1];
        });
        await seating.locator('input[type=file]').setInputFiles({name: '座位图.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64')});
        await expect(seating.getByText(/待发布 ·/)).toBeVisible();
        const leave = visit(page, other, 'school', 'term');
        await page.getByRole('dialog').getByRole('button', {name: '取消', exact: true}).click();
        await leave;
        await expect(seating.getByText(/待发布 ·/)).toBeVisible();
        await seating.getByRole('button', {name: '取消新图'}).click();
      } else {
        await expect(page.locator('.study-settings')).toBeVisible();
        await expect.poll(() => trace.npep.some(([, path]) => path.endsWith('/study-settings'))).toBe(true);
        await page.getByRole('button', {name: '报告与照片'}).click();
        await expect(page.locator('.study-photos')).toBeVisible();
        await expect.poll(() => trace.npep.some(([, path]) => path.endsWith('/seating/catalog'))).toBe(true);
        await expect(page.locator('.seating-settings')).toHaveCount(0);
      }
      const liveRequests = trace.npep.length;
      await visit(page, other, 'school', 'old-term');
      await expect(heading(page, other)).toBeVisible();
      await expect(guide(page)).toContainText('原学期：归档秋季（编号 old-term）');
      await expect(guide(page)).toContainText('原学期未启用');
      await visit(page, other, 'school-b', 'term-b');
      await expect(guide(page)).toContainText('原学期：乙校启用学期（编号 term-b）');
      await page.goBack();
      await expect(guide(page)).toContainText('归档秋季');
      await page.goForward();
      await expect(guide(page)).toContainText('乙校启用学期');
      setSchools([first]);
      await page.getByRole('button', {name: '刷新', exact: true}).click();
      await expect(guide(page)).toContainText('原学校不可访问');
      await expect(guide(page)).not.toContainText('甲校');
      expect(trace.npep).toHaveLength(liveRequests);
      expect(errors).toEqual([]);
      await writeFile(testInfo.outputPath('requests.json'), JSON.stringify({rolledBackOnly: section, liveRequests, ...trace}, null, 2));
    } finally { policy.wait.release(); await context.close(); }
  });
}

test('0.1.6 can retire seating only, and a declined seating bookmark leaves the live study draft intact', async ({browser}, testInfo) => {
  const policy = {npep: true, declaration: {adminRetiredSections: studySections}};
  const {page, trace, context, errors} = await openSections(browser, 1440, 'npep-noise', policy);
  const permissionWait = deferred();
  try {
    const settings = page.locator('.study-settings');
    await expect(settings).toBeVisible();
    const object = settings.locator('.v-select').filter({hasText: '自习配置对象'});
    await expect(object).toContainText('高二');
    await settings.locator('.v-select').filter({hasText: '自习启用规则'}).click();
    await page.getByRole('option', {name: '关闭自习展示与拍照', exact: true}).click();
    const draft = settings.getByText('关闭本范围的自习展示与拍照策略', {exact: false});
    await expect(draft).toBeVisible();
    const initialSettingsReads = trace.npep.filter(([, path]) => path.endsWith('/study-settings')).length;
    policy.permissionWait = permissionWait;
    const permissions = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v2/me/schools');
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(page.getByText('正在核验原学校和学期…', {exact: true})).toBeVisible();
    await expect(settings).toBeHidden();
    permissionWait.release();
    await permissions;
    await expect(draft).toBeVisible();

    await visit(page, 'npep', 'school', 'term');
    await expect(page.getByRole('heading', {name: '大屏互联', exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: '刷新互联设备'})).toBeVisible();
    await page.goBack();
    await expect(draft).toBeVisible();
    const before = trace.npep.length;
    const pending = visit(page, 'npep-seating', 'school', 'term');
    await expect(page.getByText('放弃未保存的修改？', {exact: true})).toBeVisible();
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await pending;
    await expect(draft).toBeVisible();
    await expect(page).toHaveURL(/section=npep-(?:noise|study)(?:&|$)/);
    expect(trace.npep.filter(([, path]) => path.endsWith('/study-settings'))).toHaveLength(initialSettingsReads);
    expect(trace.npep).toHaveLength(before);
    const confirm = visit(page, 'npep-seating', 'school', 'term');
    await page.getByRole('button', {name: '放弃并离开', exact: true}).click();
    await confirm;
    await expect(heading(page, 'npep-seating')).toBeVisible();
    await expect(guide(page)).toContainText('Windows x64 · 0.1.6');
    await expect(settings).toHaveCount(0);
    expect(trace.npep).toHaveLength(before);
    expect(errors).toEqual([]);
    await writeFile(testInfo.outputPath('requests.json'), JSON.stringify(trace, null, 2));
  } finally { permissionWait.release(); await context.close(); }
});
