import {readFile} from 'node:fs/promises';
import {expect, test} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api} from './environment.js';

test.use({channel: 'msedge', headless: true});

for (const revisit of [false, true]) test(`late teacher import ignores a ${revisit ? 'later visit to the same' : 'different'} school`, async ({browser}) => {
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  const schools = ['school', 'other'].map((id, index) => ({role: 'OWNER', school: {id, code: 'T' + index,
    name: index ? '乙校' : '甲校', teacherAuthMode: 'LOCAL_PIN',
    terms: [{id: index ? 'term-b' : 'term', name: '春季', status: 'ACTIVE'}]}}));
  let writes = 0;
  const path = '/api/v2/admin/local-teachers/import';
  const session = await openAdmin(browser, 1440, 'OWNER', {}, 'teachers', async context => {
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route => route.fulfill({json: {data: schools}}));
    await context.route(api + path + '*', async route => {
      const dryRun = new URL(route.request().url()).searchParams.get('dryRun') === 'true';
      const {termId} = route.request().postDataJSON();
      if (!dryRun && ++writes === 1) await paused;
      await route.fulfill({json: {data: {valid: true, errors: [], warnings: [], dryRun, imported: !dryRun,
        term: {id: termId, name: '春季'}, result: {createdAccounts: 1, memberships: 1}}}});
    });
  });
  const {page} = session;
  const section = page.locator('.v-window-item--active').filter({has: page.getByLabel('批量 JSON 模式')});
  const submit = section.getByRole('button', {name: '确认分配', exact: true});
  const download = section.getByRole('button', {name: /(?:下载本次凭据|另存本次教师分配凭据)/});
  async function changeSchool(name) {
    const selector = section.locator('.v-select').filter({has: page.locator('label', {hasText: /^学校$/})}).first();
    await selector.locator('.v-field').click();
    await page.getByRole('option', {name: name + ' · 所有者'}).click();
    const discard = page.getByRole('button', {name: '放弃并离开'});
    await Promise.race([discard.waitFor({state: 'visible'}), expect(selector).toContainText(name)]);
    if (await discard.isVisible()) await discard.click();
    await expect(selector).toContainText(name);
  }
  async function fillBatch(username, pin) {
    if (!await section.getByLabel('教师分配 JSON').isVisible()) await section.getByLabel('批量 JSON 模式').check();
    await section.getByLabel('教师分配 JSON').fill(JSON.stringify({assignments: [
      {username, pin, name: '周,"老师"', workspaceCodes: ['C1'], role: 'TEACHER'}
    ]}));
    await section.getByRole('button', {name: '预检', exact: true}).click();
    await expect(submit).toBeEnabled();
  }
  try {
    await fillBatch('scope-a', '000031');
    await submit.click();
    await expect.poll(() => writes).toBe(1);
    await changeSchool('乙校');
    await expect(download).toBeHidden();
    if (revisit) await changeSchool('甲校');
    const next = JSON.stringify({assignments: [{username: 'new-draft'}]});
    await section.getByLabel('教师分配 JSON').fill(next);
    const finished = page.waitForResponse(res => res.url().includes(path + '?dryRun=false'));
    release();
    await finished;
    await expect(section.getByLabel('教师分配 JSON')).toHaveValue(next);
    await expect(download).toBeHidden();
    if (revisit) await changeSchool('乙校');
    await fillBatch('scope-b', '000042');
    await submit.click();
    const file = page.waitForEvent('download');
    await download.click();
    const csv = await readFile(await (await file).path(), 'utf8');
    expect(csv).toContain('"乙校","周,""老师""","scope-b","000042"');
    expect(csv).not.toContain('scope-a');
    expect(writes).toBe(2);
    expect(session.errors).toEqual([]);
  } finally {
    release();
    await session.context.close();
  }
});
