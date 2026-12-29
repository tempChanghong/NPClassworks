import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: 'previous'}});
  await request.post(`${api}/__test/reset`);
});

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

async function navigate(page, title) {
  if (page.viewportSize().width >= 960) await page.locator('.admin-navigation').getByText(title, {exact: true}).click();
  else {
    await page.locator('.admin-mobile-page-switcher .v-select').click();
    await page.getByRole('option', {name: `日常管理 · ${title}`, exact: true}).click();
  }
}

test('screen deactivation still offers the shared floating undo', async ({browser}) => {
  const {context, page, writes, errors} = await openAdmin(browser, 1440);
  try {
    const row = page.locator('.admin-entity-list .v-list-item').filter({hasText: '一班大屏'});
    await row.getByRole('button', {name: '停用', exact: true}).click();
    await page.getByRole('dialog').getByRole('button', {name: '停用', exact: true}).click();
    const notice = page.locator('.v-snackbar');
    await expect(notice).toContainText('已停用大屏“一班大屏”');
    await expect(page.getByRole('region', {name: '撤销提示'})).toHaveCount(0);
    await notice.getByRole('button', {name: '撤销', exact: true}).click();
    await expect(row).toContainText('已启用');
    expect(writes.map(req => req.body)).toEqual([{isActive: false}, {isActive: true}]);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

for (const width of [1440, 540]) for (const outcome of ['success', 'failure']) {
  test(`account undo retains the newer operation after late ${outcome} at ${width}px`, async ({browser}) => {
    const release = deferred();
    const schoolName = '北区实验学校高中部（新校区教务管理中心）';
    const firstUsername = 'teacher-a-compat-2026-001';
    const secondUsername = 'teacher-b-compat-2026-002';
    const accounts = [
      {id: 'first', name: '教师甲', username: firstUsername, disabled: false, workspaces: []},
      {id: 'second', name: '教师乙', username: secondUsername, disabled: false, workspaces: []},
    ];
    const writes = [];
    const s = await openAdmin(browser, width, 'OWNER', {}, 'accounts', async context => {
      await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route =>
        route.fulfill({json: {data: [{role: 'OWNER', school: {id: 'school', code: 'E2E', name: schoolName, terms: []}}]}}));
      await context.route(url => url.origin === api && (url.pathname === '/api/v2/admin/schools/school/local-accounts'
        || url.pathname.startsWith('/api/v2/admin/schools/school/local-accounts/')), async route => {
        const req = route.request();
        if (req.method() === 'GET') return route.fulfill({json: {data: accounts}});
        const account = accounts.find(item => req.url().endsWith(`/${item.id}`));
        const body = req.postDataJSON(); writes.push({id: account.id, body});
        if (account.id === 'first' && body.disabled === false) {
          await release.promise;
          if (outcome === 'failure') return route.fulfill({status: 409, json: {message: '原撤销失败'}});
        }
        Object.assign(account, body);
        return route.fulfill({json: {data: {}}});
      });
    });
    try {
      const row = name => s.page.locator('.admin-entity-list .v-list-item').filter({hasText: `@${name}`});
      const notice = s.page.getByRole('region', {name: '撤销提示'});
      const disable = async name => {
        if (width >= 960) await row(name).getByRole('button', {name: '停用', exact: true}).click();
        else {
          const menu = row(name).getByRole('button', {name: '账号操作'});
          await menu.scrollIntoViewIfNeeded();
          const footer = await notice.isVisible() ? await notice.boundingBox() : null;
          const button = await menu.boundingBox();
          if (footer && button && button.y + button.height > footer.y) {
            await s.page.mouse.move(width / 2, footer.y / 2);
            await s.page.mouse.wheel(0, button.y + button.height - footer.y + 20);
            await expect.poll(async () => {
              const position = await menu.boundingBox();
              return position && position.y + position.height <= footer.y;
            }).toBe(true);
          }
          await menu.click();
          await s.page.locator('.v-menu.v-overlay--active').getByText('停用账号', {exact: true}).click();
        }
        await s.page.getByRole('dialog').getByRole('button', {name: '停用', exact: true}).click();
        await expect(row(name)).toContainText('已停用');
      };
      await disable(firstUsername);
      await expect(notice).toContainText(`${schoolName}（学校代码 E2E）`);
      await expect(notice).toContainText(firstUsername);
      await notice.getByRole('button', {name: '撤销', exact: true}).click();
      await expect.poll(() => writes.some(write => write.id === 'first' && write.body.disabled === false)).toBe(true);
      await expect(notice.getByText('正在撤销…')).toBeVisible();
      await disable(secondUsername);
      await expect(notice).toContainText('教师乙');
      await expect(notice).toContainText(secondUsername);
      release.resolve();
      await expect(notice.getByRole('button', {name: '撤销', exact: true})).toBeEnabled();
      await expect(notice).toContainText('教师乙');
      if (outcome === 'failure') await expect(s.page.locator('.v-alert').filter({hasText: '原撤销失败'})).toBeVisible();
      await notice.getByRole('button', {name: '撤销', exact: true}).click();
      await expect(row(secondUsername)).toContainText('可登录');
      expect(writes.map(item => [item.id, item.body.disabled])).toEqual([
        ['first', true], ['first', false], ['second', true], ['second', false],
      ]);
      expect(s.errors).toEqual([]);
    } finally { release.resolve(); await s.context.close(); }
  });

  test(`quick settings navigation preserves the pending save's ${outcome} at ${width}px`, async ({browser}) => {
    const started = deferred(), release = deferred();
    let reads = 0;
    const writes = [];
    const settings = {
      schoolId: 'school', versions: {quickDeadlines: 1, quickInputs: 4}, subjects: [],
      quickDeadlines: [{label: '明早', dayOffset: 1, time: '07:30'}],
      quickInputs: [{label: '练习', text: '完成练习', group: '常用', subjectIds: [], insertMode: 'INLINE'}],
    };
    const s = await openAdmin(browser, width, 'OWNER', settings, 'teachers', async context => {
      await context.route(`${api}/api/v2/admin/schools/school/homework-settings`, async route => {
        if (route.request().method() === 'GET') {
          reads++;
          return route.fulfill({json: {data: settings}});
        }
        const body = route.request().postDataJSON();
        writes.push(body);
        started.resolve(); await release.promise;
        if (outcome === 'failure') return route.fulfill({status: 422, json: {message: '本次保存失败'}});
        return route.fulfill({json: {data: {requestId: body.requestId, settings: {...settings,
          quickDeadlines: body.quickDeadlines, versions: {...settings.versions, quickDeadlines: 2}}}}});
      });
    });
    try {
      const card = s.page.locator('.v-card').filter({has: s.page.locator('.v-card-title', {hasText: '作业快捷截止时间'})});
      const label = card.getByLabel('按钮名称', {exact: true});
      const save = card.getByRole('button', {name: '保存截止时间', exact: true});
      await expect(label).toHaveValue('明早');
      await label.fill('新截止时间');
      const originalReads = reads;
      await save.click(); await started.promise;
      expect(writes).toEqual([{requestId: expect.any(String), expectedVersions: {quickDeadlines: 1},
        quickDeadlines: [{label: '新截止时间', dayOffset: 1, time: '07:30'}]}]);
      const confirmLeave = s.page.getByRole('dialog').getByRole('button', {name: '放弃并离开', exact: true});
      await navigate(s.page, '大屏设备');
      await confirmLeave.click();
      await expect(s.page.locator('.admin-entity-list .v-list-item').filter({hasText: '一班大屏'})).toBeVisible();
      await expect(card).toHaveCount(0);
      await navigate(s.page, '教师分配');
      await confirmLeave.click();
      await expect(save).toHaveClass(/v-btn--loading/);
      expect(reads).toBe(originalReads);
      release.resolve();
      await expect(s.page.locator('.v-alert').filter({hasText: outcome === 'success' ? '截止时间已保存' : '本次保存失败'})).toBeVisible();
      await expect(save).not.toHaveClass(/v-btn--loading/);
      await expect(label).toHaveValue('新截止时间');
      expect(writes).toHaveLength(1);
      expect(s.errors).toEqual([]);
    } finally { release.resolve(); await s.context.close(); }
  });
}
