import {readFile} from 'node:fs/promises';
import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.use({channel: 'msedge', headless: true});
const current = {id: 'term', name: '春季', status: 'ACTIVE'};
const archive = {id: 'archive', name: '秋季', status: 'ARCHIVED'};
const first = {id: 'school', code: 'FIRST', name: '甲校', terms: [current, archive]};
const second = {id: 'other', code: 'SECOND', name: '乙校', terms: [{...current, id: 'other-term'}]};
const empty = {id: 'empty', name: '无学期学校', code: 'EMPTY', terms: []};
const memberships = [first, second, empty].map(school => ({role: 'ADMIN', school}));

async function fixture(browser, width = 1200) {
  const reads = [];
  const state = {memberships};
  const reply = (route, data) => route.fulfill({json: {success: true, data}});
  const session = await openAdmin(browser, width, 'ADMIN', {}, 'overview', async context => {
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools',
      route => reply(route, state.memberships));
    await context.route(api + '/api/v2/catalog/schools', route => reply(route, [second, first, empty]));
    await context.route(api + '/accounts/local/login', route => {
      expect(route.request().postDataJSON().schoolCode).toBe('FIRST');
      return reply(route, {access_token: 'another-token', refresh_token: 'another-refresh'});
    });
    await context.route(url => url.origin === api && url.pathname.endsWith('/management-overview'), async route => {
      const url = new URL(route.request().url()), schoolId = url.pathname.split('/').at(-2), termId = url.searchParams.get('termId');
      reads.push([schoolId, termId]);
      if (state.delay) await state.delay;
      if (state.revoked) return route.fulfill({status: 403, json: {message: '原校管理权限已撤回'}});
      const school = memberships.find(m => m.school.id === schoolId).school;
      const term = school.terms.find(t => t.id === termId);
      return reply(route, {school: {id: school.id, name: school.name}, term: state.mismatch ? current : term,
        generatedAt: '2026-11-24T01:00:00Z', summary: {healthy: true}, diagnostics: [], token: 'excluded-secret'});
    });
  });
  await expect(session.page.getByText('运行正常', {exact: true})).toBeVisible();
  reads.length = 0;
  return {...session, reads, state};
}

async function navigate(page, query) {
  await page.evaluate(q => document.querySelector('#app').__vue_app__.config.globalProperties.$router.push({
    path: '/classworks-admin', query: q,
  }), query);
}

async function choose(page, label, option) {
  await page.locator('.v-select').filter({hasText: label}).locator('.v-field').click();
  await page.getByRole('option', {name: option}).click();
}

for (const method of ['PIN', 'OAuth']) {
  test(method + ' restores the exact archived overview ahead of the last school', async ({browser}) => {
    const {context, page, reads} = await fixture(browser);
    try {
      await page.evaluate(() => {
        localStorage.removeItem('classworks-v2-access-token');
        localStorage.removeItem('classworks-v2-refresh-token');
        localStorage.setItem('npclassworks-admin-context:v1', JSON.stringify({tab: 'terms', schoolId: 'other', termId: 'other-term'}));
      });
      if (method === 'OAuth') {
        await context.route(api + '/accounts/oauth/providers', route => route.fulfill({json: {data: [{id: 'isolated', displayName: '隔离 OAuth'}]}}));
        await context.route(url => url.origin === api && url.pathname === '/accounts/oauth/isolated', route => {
          expect(new URL(route.request().url()).searchParams.get('redirect_uri')).toBe(origin + '/classworks-admin');
          return route.fulfill({contentType: 'text/html', body: '<script>location.replace(' + JSON.stringify(origin + '/__test/overview-return') + ')</script>'});
        });
        await context.route(origin + '/__test/overview-return', route => route.fulfill({contentType: 'text/html',
          body: "<script>localStorage.setItem('classworks-v2-access-token','returned');localStorage.setItem('classworks-v2-refresh-token','returned-refresh');location.replace('/classworks-admin')</script>"}));
      }
      await page.goto(origin + '/classworks-admin?school=school&term=archive');
      if (method === 'PIN') {
        await page.getByRole('textbox', {name: /^管理员短账号/}).fill('school-manager');
        await page.getByLabel(/^个人 PIN/).fill('012345');
        await page.getByRole('button', {name: '登录', exact: true}).click();
      } else await page.getByRole('button', {name: '使用 隔离 OAuth 登录', exact: true}).click();
      await expect(page.getByText('运行正常', {exact: true})).toBeVisible();
      expect(reads).toEqual([['school', 'archive']]);
    } finally { await context.close(); }
  });
}

test('overview history, missing school, revoked scope and zero terms never read a substitute', async ({browser}, info) => {
  const {context, page, reads, state} = await fixture(browser, 390);
  try {
    await navigate(page, {section: 'overview', school: 'empty'});
    await expect(page.getByText(/本校尚无学期/)).toBeVisible();
    await navigate(page, {section: 'overview', term: 'archive'});
    await expect(page.getByText(/总览书签未明确指定学校/)).toBeVisible();
    await navigate(page, {section: 'overview', school: 'other', term: 'archive'});
    await expect(page.getByText(/原学期不存在或不可访问/)).toBeVisible();
    await page.goBack();
    await expect(page.getByText(/总览书签未明确指定学校/)).toBeVisible();
    expect(reads).toEqual([]);
    state.memberships = memberships.slice(1);
    await page.goto(origin + '/classworks-admin?section=overview&school=school&term=archive');
    await expect(page.getByText(/原学校不可访问/)).toBeVisible();
    await page.screenshot({path: info.outputPath('overview-unavailable.png')});
    expect(reads).toEqual([]);
  } finally { await context.close(); }
});

test('a school with only archived terms waits for an explicit choice and keeps its displayed evidence', async ({browser}) => {
  const {context, page, reads, state} = await fixture(browser);
  try {
    state.memberships = [{role: 'ADMIN', school: {...first, terms: [archive]}}];
    await page.goto(origin + '/classworks-admin?section=overview&school=school');
    await expect(page.getByText('请选择要核对的诊断学期。')).toBeVisible();
    expect(reads).toEqual([]);
    await choose(page, '诊断学期', /秋季/);
    await expect(page.getByText('运行正常', {exact: true})).toBeVisible();
    const file = page.waitForEvent('download');
    await page.getByRole('button', {name: '下载诊断包'}).click();
    const {managementOverview} = JSON.parse(await readFile(await (await file).path(), 'utf8'));
    expect(managementOverview.term.id).toBe(archive.id);
    expect(reads).toEqual([[first.id, archive.id], [first.id, archive.id]]);
    state.revoked = true;
    await page.getByRole('button', {name: '下载诊断包'}).click();
    await expect(page.getByText('运行正常', {exact: true})).toHaveCount(0);
    await expect(page.getByRole('alert').filter({hasText: '原校管理权限已撤回'}).first()).toBeVisible();
  } finally { await context.close(); }
});

test('settings exports local-only or an explicitly selected, freshly authorized overview', async ({browser}, info) => {
  const {context, page, reads, state} = await fixture(browser);
  try {
    await page.goto(origin + '/settings?section=diagnostics');
    const save = page.getByRole('button', {name: '下载诊断包'});
    const option = page.getByRole('checkbox', {name: '附加学校管理总览'});
    const downloads = [];
    page.on('download', download => downloads.push(download));
    async function download() {
      const file = page.waitForEvent('download');
      await save.click();
      return JSON.parse(await readFile(await (await file).path(), 'utf8'));
    }
    await expect(option).toBeVisible();
    expect((await download()).managementOverview).toBeNull();
    await option.check();
    await expect(save).toBeDisabled();
    await choose(page, '诊断学校', /甲校/);
    await choose(page, '要附加的学期', /秋季/);
    expect(reads).toEqual([]);
    await page.screenshot({path: info.outputPath('diagnostics-archive-selection.png')});
    const bundle = await download();
    expect(bundle.managementOverview.school.id).toBe(first.id);
    expect(bundle.managementOverview.term.id).toBe(archive.id);
    expect(JSON.stringify(bundle)).not.toContain('excluded-secret');
    state.mismatch = true;
    await save.click();
    await expect(page.getByText(/服务器未返回原学校和学期/)).toBeVisible();
    state.mismatch = false;
    state.revoked = true;
    state.memberships = memberships.slice(1);
    await save.click();
    await expect(page.getByRole('alert').filter({hasText: '原校管理权限已撤回'})).toBeVisible();
    expect(downloads).toHaveLength(2);
    expect(reads).toEqual(Array(3).fill([first.id, archive.id]));
    expect((await download()).managementOverview).toBeNull();
  } finally { await context.close(); }
});

test('changing school while preparing a download discards the previous response', async ({browser}) => {
  const {context, page, reads, state} = await fixture(browser, 840);
  let release;
  try {
    await page.goto(origin + '/settings?section=diagnostics');
    await page.getByRole('checkbox', {name: '附加学校管理总览'}).check();
    await choose(page, '诊断学校', /甲校/);
    await choose(page, '要附加的学期', /秋季/);
    const downloads = [];
    page.on('download', download => downloads.push(download));
    const save = page.getByRole('button', {name: '下载诊断包'});
    state.delay = new Promise(resolve => { release = resolve; });
    await save.click();
    await expect.poll(() => reads).toEqual([['school', 'archive']]);
    await choose(page, '诊断学校', /乙校/);
    release();
    state.delay = null;
    await expect(save).toBeDisabled();
    await choose(page, '要附加的学期', /春季/);
    const saved = page.waitForEvent('download');
    await save.click();
    const {managementOverview} = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
    expect([managementOverview.school.id, managementOverview.term.id]).toEqual(['other', 'other-term']);
    expect(downloads).toHaveLength(1);
  } finally { release?.(); await context.close(); }
});

test('a non-manager and an anonymous browser can both download local diagnostics', async ({browser}) => {
  const {context, page, reads, state} = await fixture(browser);
  try {
    state.memberships = [{role: 'TEACHER', school: first}];
    await page.goto(origin + '/settings?section=diagnostics');
    const option = page.getByRole('checkbox', {name: '附加学校管理总览'});
    await option.check();
    await expect(page.getByText('此账号没有可附加管理总览的学校。')).toBeVisible();
    await option.uncheck();
    for (const anonymous of [false, true]) {
      if (anonymous) {
        await page.evaluate(() => {
          localStorage.removeItem('classworks-v2-access-token');
          localStorage.removeItem('classworks-v2-refresh-token');
        });
        await page.reload();
        await expect(option).toHaveCount(0);
      }
      const file = page.waitForEvent('download');
      await page.getByRole('button', {name: '下载诊断包'}).click();
      expect(JSON.parse(await readFile(await (await file).path(), 'utf8')).managementOverview).toBeNull();
    }
    expect(reads).toEqual([]);
  } finally { await context.close(); }
});
