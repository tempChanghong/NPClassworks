import {test, expect} from '@playwright/test';
import {origin, api} from './environment.js';
import {todayBoardDate} from '../../src/utils/boardDate.js';

async function openStudent(browser, request, content) {
  await request.post(`${api}/__test/reset`);
  if (content) await request.post(`${api}/api/v2/publications`, {data: {subjectId: 'math', targetWorkspaceIds: ['class-a'],
    type: 'ASSIGNMENT', boardDate: todayBoardDate(), content}});
  const values = {
    'classworks-v2-oobe': JSON.stringify({version: 1, completed: true, roleHint: 'student'}),
    'classworks-v2-student-selection': JSON.stringify({schoolId: 'school', administrativeClassId: 'class-a',
      courseGroupIds: {}, declinedSubjectIds: []}),
  };
  const context = await browser.newContext({serviceWorkers: 'block', storageState: {cookies: [], origins: [
    {origin, localStorage: Object.entries(values).map(([name, value]) => ({name, value}))},
  ]}});
  const page = await context.newPage();
  await page.goto(origin);
  await expect(page.locator(content ? '.publication-card' : '.student-empty-state')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return {page, context};
}

for (const content of ['刷新前的作业', '']) {
  test('student refresh keeps the last verified ' + (content ? 'homework' : 'empty board') + ' readable', async ({browser, request}) => {
    const {page, context} = await openStudent(browser, request, content);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const board = page.locator(content ? '.publication-card' : '.student-empty-state');
    try {
      const menu = page.getByRole('button', {name: '更多', exact: true});
      await menu.click();
      const action = page.getByText('刷新作业', {exact: true});
      await expect(action).toBeVisible();
      const top = (await board.boundingBox()).y;
      const feed = '**/api/v2/publications/feed?**';
      await page.route(feed, async route => {
        await gate;
        await route.continue();
      });
      const refresh = page.waitForRequest(feed);
      await action.click();
      await refresh;
      await expect(page.locator('.v-skeleton-loader')).toHaveCount(0);
      await expect(board).toContainText(content || '今天尚未录入作业');
      expect((await board.boundingBox()).y).toBeCloseTo(top, 0);
      if (content) {
        const edit = await request.post(api + '/__test/concurrent-edit', {data: {id: 'pub-1', content: '修改后立即显示'}});
        expect(edit.ok()).toBe(true);
      }
      const response = page.waitForResponse(feed);
      release();
      expect((await response).ok()).toBe(true);
      if (content) {
        await expect(board).toContainText('修改后立即显示');
        await expect(board).not.toContainText(content);
      }
    } finally { release(); await context.close(); }
  });
}
