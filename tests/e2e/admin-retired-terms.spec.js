import {test, expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});
const current = {id: 'term', name: '秋季', academicYear: 2026, semester: 1, status: 'ACTIVE'};
const archived = {id: 'archive-a', name: '秋季', academicYear: 2025, semester: 1, status: 'ARCHIVED'};
const archivedB = {...archived, id: 'archive-b', academicYear: 2024};
const school = {id: 'school', name: '甲校', code: 'FIRST', terms: [current, archived, archivedB]};
const other = {id: 'other', name: '乙校', code: 'NEXT', terms: []};
const base = '/api/v2/admin/schools/school/term-preparation';
const zip = new Uint8Array([80, 75, 5, 6]);
const manifest = {schemaVersion: 1, platform: 'win-x64', sizeBytes: zip.length, sha256: createHash('sha256').update(zip).digest('hex')};
const guide = page => page.getByRole('region', {name: '学校管理办理去向'});
const deferred = () => { let release; const wait = new Promise(resolve => { release = resolve; }); return {wait, release}; };

async function visit(page, schoolId, termId) {
  await page.evaluate(query => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({path: '/classworks-admin', query}),
    {section: 'terms', ...(schoolId && {school: schoolId}), ...(termId && {term: termId})});
}

async function open(browser, policy, handler = async route => route.fallback()) {
  const requests = [];
  const session = await openAdmin(browser, 1400, 'ADMIN', {}, 'terms', async context => {
    await context.route(`${api}/accounts/profile`, route => route.fulfill({json: {data: {id: 'operator', name: '测试管理员'}}}));
    await context.route(`${api}/api/v2/setup/status`, route => route.fulfill({json: {data: {state: 'COMPLETED',
      supportsDesktopTermManagement: policy.capable}}}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
      route.fulfill({json: {data: (policy.schools ?? [school, other]).map(row => ({school: row, role: 'ADMIN'}))}}));
    await context.route(`${origin}/.well-known/npclassworks-deployment.json`, async route => {
      await policy.delay?.wait;
      await route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminRetiredSections: policy.retired ?? ['terms']}});
    });
    await context.route(`${origin}/downloads/npeduconsole/**`, route => {
      const version = policy.version ?? '0.1.8', fileName = `NPEduConsole-${version}-win-x64.zip`;
      return route.request().url().endsWith('/console-release.json') ? route.fulfill({json: {...manifest, version, fileName}}) :
        route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(zip.length)}});
    });
    await context.route(url => url.origin === api && /^\/api\/v2\/admin\/(?:terms\/|schools\/[^/]+\/term-preparation\/)/.test(url.pathname), route => {
      requests.push([route.request().method(), new URL(route.request().url()).pathname]);
      return handler(route);
    });
  });
  return {...session, requests};
}

test('terms retirement waits, keeps the exact historical scope, and rolls back independently', async ({browser}, testInfo) => {
  const policy = {capable: true, delay: deferred(), retired: ['terms', 'audit']};
  const {page, context, requests} = await open(browser, policy);
  try {
    await expect(guide(page)).toContainText('正在核对本站的学校管理配置');
    expect(requests).toEqual([]);
    policy.delay.release();
    await expect(guide(page)).toContainText('网页版已停止办理学期运维');
    await visit(page, 'school', archived.id);
    await expect(guide(page)).toContainText('原学期：秋季（编号 archive-a）');
    await page.screenshot({path: testInfo.outputPath('terms-wide.png')});
    await visit(page, 'other');
    await expect(guide(page)).toContainText('原学校：乙校');
    await expect(guide(page)).toContainText('建立空白草稿');
    await page.setViewportSize({width: 390, height: 920});
    await page.screenshot({path: testInfo.outputPath('terms-narrow.png')});
    await page.goBack();
    await expect(guide(page)).toContainText('编号 archive-a');
    await page.goForward();
    await expect(guide(page)).toContainText('原学校：乙校');
    await visit(page, 'school', archived.id);
    policy.schools = [other];
    await page.getByRole('button', {name: '刷新', exact: true}).click();
    await expect(guide(page)).toContainText('原学校不可访问');
    expect(requests).toEqual([]);
    policy.schools = [school, other];
    policy.retired = ['audit'];
    await page.reload();
    await expect(page.getByText('建立下一学期', {exact: true})).toBeVisible();
    await page.goto(`${origin}/classworks-admin?section=audit&school=school`);
    await expect(guide(page)).toContainText('网页版已停止办理审计记录');
    await writeFile(testInfo.outputPath('terms-requests.json'), JSON.stringify(requests, null, 2));
  } finally { policy.delay.release(); await context.close(); }
});

test('legacy terms use the archived bookmark, protect draft edits, and check a lost clone by observed state only', async ({browser}) => {
  const policy = {capable: false};
  const held = deferred();
  let drop = false;
  const {page, context, requests} = await open(browser, policy, async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/preview')) {
      if (drop) await held.wait;
      return route.fulfill({json: {data: {counts: {grades: 1, workspaces: 2, teachingAssignments: 0, gradeLeaderships: 0, classLeaderships: 0}, warnings: []}}}).catch(() => {});
    }
    const target = {...route.request().postDataJSON(), id: 'observed-only', status: 'DRAFT'};
    policy.schools = [{...school, terms: [...school.terms, target]}, other];
    return route.abort('failed');
  });
  try {
    await page.goto(`${origin}/classworks-admin?section=terms&term=${archived.id}`);
    await expect(page.getByText(/这条旧链接未指明学校/)).toBeVisible();
    expect(requests).toEqual([]);
    await visit(page, 'school', archived.id);
    const name = page.getByRole('textbox', {name: /^新学期名称/});
    await expect(name).toHaveValue('2025-2026学年第二学期');
    await name.fill('归档来源练习草稿');
    await page.getByText('未认领的 OAuth 邀请', {exact: true}).click();
    const leaving = visit(page, 'other');
    await page.getByRole('button', {name: '取消', exact: true}).click();
    await leaving;
    await expect(name).toHaveValue('归档来源练习草稿');
    drop = true;
    await page.getByRole('button', {name: '预检迁移内容'}).click();
    await expect.poll(() => requests.length).toBe(1);
    const next = visit(page, 'school', current.id);
    await page.getByRole('button', {name: '放弃并离开'}).click();
    await next;
    held.release();
    await expect(name).toHaveValue('2026-2027学年第二学期');
    await expect(page.getByText(/将复制 1 个年级/)).toHaveCount(0);
    drop = false;
    await visit(page, 'school', archived.id);
    await name.fill('服务器可见的旧草稿');
    await page.getByRole('button', {name: '建立草稿学期'}).click();
    await page.getByRole('button', {name: '创建草稿', exact: true}).click();
    await expect(page.getByText(/旧接口没有本人回执/)).toBeVisible();
    await page.getByRole('button', {name: '只读核对原操作'}).click();
    await expect(page.getByText(/服务器现有学期.*observed-only/)).toBeVisible();
    expect(requests).toEqual([
      ['POST', '/api/v2/admin/terms/archive-a/transition/preview'],
      ['POST', '/api/v2/admin/terms/archive-a/transition/preview'],
      ['POST', '/api/v2/admin/terms/archive-a/transition'],
    ]);
    await page.getByRole('button', {name: '结束核对'}).click();
  } finally { held.release(); await context.close(); }
});

test('an unknown 200 preserves the original request across reload and prevents retry from the other same-name term', async ({browser}) => {
  const policy = {capable: true, version: '0.1.7'};
  let requestId, saved = false;
  const {page, context, requests} = await open(browser, policy, async route => {
    const path = new URL(route.request().url()).pathname;
    const input = route.request().postDataJSON() ?? {};
    const receipt = {requestId, term: {...archived, status: 'ACTIVE'}, operation: 'ACTIVATE', rebindScreens: true};
    if (path.endsWith('/status-preview')) return route.fulfill({json: {data: {schoolId: school.id, term: archived,
      action: 'ACTIVATE', rebindScreens: true, canApply: true, blockingDiagnostics: [], screens: [], proof: {version: 'abc'}}}});
    if (path.endsWith('/status')) {
      if (requestId) expect(input.requestId).toBe(requestId);
      requestId = input.requestId;
      return route.fulfill({json: {data: {state: 'APPLIED', receipt: {...receipt, term: archivedB}}}});
    }
    if (!saved) return route.fulfill({status: 404, json: {code: 'TERM_STATUS_RECEIPT_NOT_FOUND', message: '未找到'}});
    return route.fulfill({json: {data: {receipt}}});
  });
  try {
    await visit(page, 'school', archived.id);
    await page.getByRole('listitem').filter({hasText: '2025 学年'}).getByRole('button', {name: '启用', exact: true}).click();
    await page.getByRole('button', {name: '确认切换学期'}).click();
    await expect(page.getByText(/已保留原编号/)).toBeVisible();
    expect(requestId).toBeTruthy();
    await page.reload();
    await expect(page.getByText(/原学期编号 archive-a/)).toBeVisible();
    await visit(page, 'school', archivedB.id);
    await page.getByRole('button', {name: '只读核对原操作'}).click();
    await expect(page.getByRole('button', {name: '返回原学期核对'})).toBeVisible();
    await expect(page.getByRole('button', {name: '按原编号重试', exact: true})).toHaveCount(0);
    expect(requests.filter(([method, path]) => method === 'POST' && path.endsWith('/status'))).toEqual([['POST', `${base}/terms/archive-a/status`]]);
    saved = true;
    await page.getByRole('button', {name: '只读核对原操作'}).click();
    await expect(page.getByText(/已查到本人的原编号回执/)).toBeVisible();
    expect(requests.filter(([method]) => method === 'GET').map(([, path]) => path)).toEqual(Array(3).fill(`${base}/status-receipts/${requestId}`));
  } finally { await context.close(); }
});

test('a legacy clone with a gateway HTML 200 can only be resolved by reading the school state', async ({browser}) => {
  const policy = {capable: false};
  let valid = false;
  const {page, context, requests} = await open(browser, policy, route => {
    if (route.request().url().endsWith('/preview')) return route.fulfill({json: {data: {
      counts: {grades: 1, workspaces: 2, teachingAssignments: 0, gradeLeaderships: 0, classLeaderships: 0}, warnings: []}}});
    return valid ? route.fulfill({status: 201, json: {data: {id: 'new-draft', status: 'DRAFT',
      name: route.request().postDataJSON().name.trim(), workspaces: 2, teachingAssignments: 1}}}) :
      route.fulfill({contentType: 'text/html', body: '<html>Gateway HTML</html>'});
  });
  try {
    await visit(page, 'school', archived.id);
    await page.getByRole('button', {name: '建立草稿学期'}).click();
    await page.getByRole('button', {name: '创建草稿', exact: true}).click();
    await expect(page.getByText(/旧接口没有本人回执/)).toBeVisible();
    await expect(page.getByText(/已创建草稿学期/)).toHaveCount(0);
    await page.getByRole('button', {name: '只读核对原操作'}).click();
    await expect(page.getByText(/服务器目前未列出对应学期/)).toBeVisible();
    expect(requests.filter(([method, path]) => method === 'POST' && path.endsWith('/transition'))).toEqual([
      ['POST', '/api/v2/admin/terms/archive-a/transition'],
    ]);
    await page.getByRole('button', {name: '结束核对'}).click();
    valid = true;
    await page.getByRole('textbox', {name: /^新学期名称/}).fill('  已核对的草稿  ');
    await page.getByRole('button', {name: '建立草稿学期'}).click();
    await page.getByRole('button', {name: '创建草稿', exact: true}).click();
    await expect(page.getByText(/已创建草稿学期「已核对的草稿」/)).toBeVisible();
    await expect(page.getByRole('button', {name: '只读核对原操作'})).toHaveCount(0);
  } finally { await context.close(); }
});
