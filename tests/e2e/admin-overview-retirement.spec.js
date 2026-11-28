import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

const legacy = origin + '/classworks-admin';
const all = ['overview', 'audit', 'students', 'npep-seating', 'npep-study', 'organization', 'migration', 'terms',
  'accounts', 'structure', 'teachers', 'screens', 'npep-devices'];
const capabilityFields = ['supportsDesktopSetup', 'supportsOrganizationRetirement', 'supportsSchoolMigrationExport',
  'supportsDesktopTermManagement', 'supportsDesktopManagementAccounts', 'supportsDesktopStructure',
  'supportsDesktopTeacherAllocation', 'supportsDesktopScreenDutyHistory', 'supportsDesktopDeviceConnections',
  'supportsDesktopManagementOverview'];
const school = {id: 'school', code: 'E2E', name: '总览试点校', terms: [
  {id: 'term', name: '启用春季', status: 'ACTIVE'}, {id: 'archive', name: '原归档秋季', status: 'ARCHIVED'},
]};

test('a slow declaration never mounts the retired overview and partial and full landing expose real destinations', async ({browser}, info) => {
  const policy = {sections: ['overview'], version: '0.1.13', overview: true, zipAvailable: true, auditPilot: false};
  let settleDeclaration;
  let waitForDeclaration = new Promise(resolve => { settleDeclaration = resolve; });
  const reads = [];
  const reply = (route, data) => route.fulfill({json: {data}});
  const {context, page, errors} = await openAdmin(browser, 1360, 'OWNER', {}, 'overview', async context => {
    await context.route(origin + '/.well-known/npclassworks-deployment.json', async route => {
      await waitForDeclaration;
      await route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.sections,
        adminAuditNavigationPilot: policy.auditPilot, adminManagementHandoffPilot: true}});
    });
    await context.route(api + '/accounts/profile', route => reply(route, {id: 'owner', name: '试点负责人'}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools',
      route => reply(route, [{role: 'OWNER', school}]));
    await context.route(api + '/api/v2/setup/status', route => reply(route, {state: 'COMPLETED',
      ...Object.fromEntries(capabilityFields.map(field => [field, true])), supportsDesktopManagementOverview: policy.overview}));
    await context.route(origin + '/downloads/npeduconsole/**', route => {
      if (route.request().method() === 'HEAD')
        return route.fulfill(policy.zipAvailable ? {contentType: 'application/zip', headers: {'Content-Length': '76800000'}} : {status: 404});
      return route.fulfill({json: {schemaVersion: 1, platform: 'win-x64', version: policy.version,
        fileName: `NPEduConsole-${policy.version}-win-x64.zip`, sizeBytes: 76800000, sha256: 'a'.repeat(64)}});
    });
    await context.route(url => url.origin === api && url.pathname.endsWith('/management-overview'), route => {
      const target = new URL(route.request().url());
      const term = school.terms.find(term => term.id === target.searchParams.get('termId'));
      reads.push([target.pathname, term?.id]);
      return reply(route, {school, term, generatedAt: '2026-11-24T01:00:00Z',
        summary: {healthy: true}, diagnostics: [], screens: []});
    });
  });
  try {
    const retired = page.getByRole('region', {name: '学校管理办理去向'});
    const landing = page.getByRole('region', {name: '学校管理办理入口'});
    await expect(retired).toContainText('正在核对本站的学校管理配置');
    expect(reads).toEqual([]);
    settleDeclaration();
    waitForDeclaration = null;
    await expect(retired.getByRole('heading', {name: '网页版已停止办理管理总览'})).toBeVisible();
    expect(reads).toEqual([]);
    await page.goto(legacy);
    await expect(landing.getByRole('button', {name: '账号与管理员'})).toBeVisible();
    await expect(landing.getByRole('button', {name: '获取 Windows 管理端'})).toBeVisible();
    await expect(page).toHaveURL(legacy);
    await page.screenshot({path: info.outputPath('partial-landed-wide.png'), animations: 'disabled'});
    await page.evaluate(() => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
      path: '/classworks-admin', query: {section: 'overview', school: 'no-longer-authorized', term: 'archive'},
    }));
    await expect(page.getByText(/原学校不可访问/)).toBeVisible();
    await page.goBack();
    await expect(landing.getByRole('button', {name: '账号与管理员'})).toBeVisible();
    await expect(page.getByText(/原学校不可访问/)).toHaveCount(0);
    await page.goto(origin + '/school-management?school=school');
    const available = page.getByRole('link', {name: '查看网页版可办栏目'});
    await expect(available).toHaveAttribute('href', /section=entry.*school=school/);
    await available.click();
    await expect(landing.getByRole('button', {name: '账号与管理员'})).toBeVisible();

    policy.sections = all;
    await page.setViewportSize({width: 390, height: 900});
    await page.goto(legacy);
    await expect(landing.getByText('本站的常规学校管理已迁至 NPEduConsole。')).toBeVisible();
    await expect(page.locator('.v-toolbar-title')).toHaveText('学校管理');
    await expect(page.getByRole('combobox', {name: '管理页面', exact: true})).toHaveCount(0);
    await expect(landing.getByRole('link', {name: '浏览器故障诊断'})).toHaveAttribute('href', /\/settings\?section=diagnostics/);
    await page.screenshot({path: info.outputPath('all-retired-narrow.png'), animations: 'disabled'});
    await page.goto(origin + '/school-management?school=school');
    await expect(page.getByRole('link', {name: '浏览器故障诊断'})).toBeVisible();
    await expect(page.getByRole('link', {name: /继续使用网页版|查看网页版可办栏目/})).toHaveCount(0);

    policy.sections = all.filter(section => section !== 'audit');
    policy.auditPilot = true;
    await page.goto(legacy + '?section=overview&school=school&term=archive');
    await expect(retired.getByText(/原学期：原归档秋季/)).toBeVisible();
    await expect(page.locator('.v-toolbar-title')).toHaveText('学校管理');
    await expect(page.getByRole('combobox', {name: /管理页面/})).toHaveCount(0);
    expect(reads).toEqual([]);

    for (const fallback of [{version: '0.1.12'}, {version: '0.1.13', overview: false}, {overview: true, zipAvailable: false}]) {
      Object.assign(policy, fallback, {sections: ['overview']});
      reads.length = 0;
      await page.reload();
      await expect(page.getByText('运行正常', {exact: true})).toBeVisible();
      await expect(page.locator('.v-toolbar-title')).toContainText('学校与教师配置');
      expect(reads).toEqual([['/api/v2/admin/schools/school/management-overview', 'archive']]);
    }
    expect(errors).toEqual([]);
  } finally {
    settleDeclaration();
    await context.close();
  }
});
