import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});

const deployment = '/.well-known/npclassworks-deployment.json';
const releases = '/downloads/npeduconsole/';
const sample = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
const filename = 'NPEduConsole-0.1.0-win-x64.zip';
const release = {schemaVersion: 1, platform: 'win-x64', version: '0.1.0', fileName: filename, sizeBytes: sample.length,
  sha256: createHash('sha256').update(sample).digest('hex')};
const row = {id: 'audit-pilot-test', summary: '试点验收记录', actorType: 'ACCOUNT', action: 'ADMIN_CLASS_UPDATED', entityType: 'WORKSPACE',
  entityId: 'class-a', success: true, createdAt: '2026-11-24T03:00:00Z', requestMethod: 'PATCH', requestPath: '/test', statusCode: 200};

async function openPilot(browser, {width, section = 'screens', flag, packageMode = 'missing'}) {
  const trace = {releaseRequests: [], audits: []};
  const opened = await openAdmin(browser, width, 'ADMIN', {}, section, async context => {
    await context.addCookies([{name: 'synthetic-browser-cookie', value: 'local-only', url: origin}]);
    await context.route(origin + deployment, route => route.fulfill({json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: true, adminAuditNavigationPilot: flag()}}));
    await context.route(origin + releases + '**', async route => {
      const request = route.request();
      trace.releaseRequests.push({method: request.method(), url: request.url(), cookie: await request.headerValue('cookie')});
      if (request.url() === origin + releases + 'console-release.json') return route.fulfill({json: release});
      if (packageMode === 'missing') return route.fulfill({status: 404, contentType: 'text/html', body: '<h1>No ZIP</h1>'});
      const body = packageMode === 'altered' ? Buffer.from(sample).fill(255, sample.length - 1) : sample;
      return route.fulfill({contentType: 'application/zip', headers: {'Content-Length': String(sample.length)},
        ...(request.method() === 'GET' && {body})});
    });
    await context.route(url => url.origin === api && url.pathname.endsWith('/audit-logs'), route => {
      trace.audits.push(new URL(route.request().url()).pathname);
      return route.fulfill({json: {data: {items: [row], nextCursor: null}}});
    });
  });
  return {...opened, trace};
}

for (const width of [1440, 390]) test(`audit moves to keyboard-accessible compatibility navigation at ${width}px and rolls back`, async ({browser}, testInfo) => {
  let enabled = true;
  const session = await openPilot(browser, {width, flag: () => enabled});
  const {page, trace} = session;
  const mainList = page.locator('.admin-navigation .v-list');
  const picker = page.locator('.admin-mobile-page-switcher');
  const compatibility = page.locator(width >= 960 ? '.admin-navigation-panel' : '.admin-mobile-page-switcher');
  const summary = compatibility.locator('summary').filter({hasText: '网页版兼容'});
  const fallback = compatibility.getByRole('button', {name: '审计记录（网页版）', exact: true});
  const results = page.getByRole('region', {name: '网页版审计查询'});
  const auditOption = page.getByRole('option', {name: '运维与安全 · 审计记录', exact: true});
  try {
    await expect(summary).toBeVisible();
    await expect(fallback).toBeHidden();
    if (width >= 960) await expect(mainList.getByText('审计记录', {exact: true})).toHaveCount(0);
    else {
      const field = picker.locator('.v-field');
      await field.click();
      await expect(page.getByRole('option', {name: '运维与安全 · 学期运维', exact: true})).toBeVisible();
      await expect(auditOption).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    await summary.press('Enter');
    await expect(fallback).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(fallback).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/section=audit/);
    await expect(results.getByText(row.summary, {exact: true})).toBeVisible();
    await expect(compatibility.getByRole('button', {name: '审计记录（网页版）', exact: true})).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('本站暂未提供可校验的 Windows x64 下载。', {exact: true})).toBeVisible();
    await expect(page.getByRole('button', {name: '获取 Windows 管理端'})).toHaveCount(0);
    await expect(page.getByRole('button', {name: '创建大屏账号', exact: true})).toBeHidden();
    await page.screenshot({path: testInfo.outputPath('audit-pilot.png'), fullPage: true, animations: 'disabled'});
    await page.getByRole('button', {name: '继续使用网页版', exact: true}).press('Enter');
    await expect(results).toBeFocused();
    await expect(results.getByText(row.summary, {exact: true})).toBeVisible();
    expect(trace.audits).toEqual(['/api/v2/admin/schools/school/audit-logs']);

    const priorProbes = trace.releaseRequests.length;
    enabled = false;
    await page.reload();
    await expect(page).toHaveURL(/section=audit/);
    await expect(results.getByText(row.summary, {exact: true})).toBeVisible();
    await expect(summary).toHaveCount(0);
    await expect(page.getByText('网页版仍可办理查询。', {exact: false})).toBeVisible();
    if (width >= 960) await expect(mainList.getByText('审计记录', {exact: true})).toBeVisible();
    else {
      await picker.locator('.v-field').click();
      await expect(auditOption).toBeVisible();
    }
    expect(trace.releaseRequests).toHaveLength(priorProbes);
    expect(session.errors).toEqual([]);
  } finally { await session.context.close(); }
});

test('a missing deployment flag keeps the original audit menu and never probes the installer', async ({browser}) => {
  const session = await openPilot(browser, {width: 1440, section: 'audit', flag: () => undefined});
  try {
    await expect(session.page.locator('.admin-navigation .v-list').getByText('审计记录', {exact: true})).toBeVisible();
    await expect(session.page.getByText(row.summary, {exact: true})).toBeVisible();
    await expect(session.page.getByText('网页版兼容', {exact: true})).toHaveCount(0);
    expect(session.trace.releaseRequests).toEqual([]);
  } finally { await session.context.close(); }
});

for (const packageMode of ['valid', 'altered']) test(`a direct audit bookmark handles the ${packageMode} same-site ZIP`, async ({browser}, testInfo) => {
  const session = await openPilot(browser, {width: 1440, section: 'audit', flag: () => true, packageMode});
  const {page, trace} = session;
  try {
    const results = page.getByRole('region', {name: '网页版审计查询'});
    await expect(results.getByText(row.summary, {exact: true})).toBeVisible();
    const download = page.getByRole('button', {name: '获取 Windows 管理端', exact: true});
    await expect(download).toBeVisible();
    if (packageMode === 'valid') {
      const seen = page.waitForEvent('download');
      await download.press('Enter');
      const file = await seen;
      expect(file.suggestedFilename()).toBe(filename);
      const path = testInfo.outputPath(filename);
      await file.saveAs(path);
      expect(await readFile(path)).toEqual(sample);
      await expect(page.getByRole('status').filter({hasText: '文件校验通过'})).toBeVisible();
    } else {
      const unexpected = [];
      page.on('download', event => unexpected.push(event));
      await download.click();
      await expect(page.getByRole('status').filter({hasText: '文件校验未完成'})).toBeVisible();
      expect(unexpected).toEqual([]);
    }
    await expect(results.getByText(row.summary, {exact: true})).toBeVisible();
    const manifest = origin + releases + 'console-release.json';
    const archive = origin + releases + filename;
    expect(trace.releaseRequests.map(item => [item.method, item.url, item.cookie])).toEqual([
      ['GET', manifest, null], ['HEAD', archive, null],
      ['GET', manifest, null], ['GET', archive, null],
      ...(packageMode === 'valid' ? [['GET', manifest, null]] : []),
    ]);
    expect(session.errors).toEqual([]);
  } finally { await session.context.close(); }
});
