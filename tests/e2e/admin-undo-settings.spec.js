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

for (const width of [1440, 540]) for (const outcome of ['success', 'failure']) {
  test(`account undo retains the newer operation after late ${outcome} at ${width}px`, async ({browser}) => {
    const started = deferred(), release = deferred();
    const accounts = [
      {id: 'first', name: '教师甲', username: 'teacher-a', disabled: false, workspaces: []},
      {id: 'second', name: '教师乙', username: 'teacher-b', disabled: false, workspaces: []},
    ];
    const writes = [];
    const s = await openAdmin(browser, width, 'OWNER', {}, 'accounts', async context => {
      await context.route(url => url.origin === api && (url.pathname === '/api/v2/admin/schools/school/local-accounts'
        || url.pathname.startsWith('/api/v2/admin/schools/school/local-accounts/')), async route => {
        const req = route.request();
        if (req.method() === 'GET') return route.fulfill({json: {data: accounts}});
        const account = accounts.find(item => req.url().endsWith(`/${item.id}`));
        const body = req.postDataJSON(); writes.push({id: account.id, body});
        if (account.id === 'first' && body.disabled === false) {
          started.resolve(); await release.promise;
          if (outcome === 'failure') return route.fulfill({status: 409, json: {message: '原撤销失败'}});
        }
        Object.assign(account, body);
        return route.fulfill({json: {data: {}}});
      });
    });
    try {
      const row = name => s.page.locator('.admin-entity-list .v-list-item').filter({hasText: `@${name}`});
      const disable = async name => {
        if (width >= 960) await row(name).getByRole('button', {name: '停用', exact: true}).click();
        else {
          await row(name).getByRole('button', {name: '账号操作'}).click();
          await s.page.locator('.v-menu.v-overlay--active').getByText('停用账号', {exact: true}).click();
        }
        await s.page.getByRole('dialog').getByRole('button', {name: '停用', exact: true}).click();
        await expect(row(name)).toContainText('已停用');
      };
      await disable('teacher-a');
      const notice = s.page.locator('.v-snackbar');
      await notice.getByRole('button', {name: '撤销', exact: true}).click();
      await started.promise;
      await disable('teacher-b');
      await expect(notice).toContainText('教师乙');
      release.resolve();
      await expect(notice.getByRole('button', {name: '撤销', exact: true})).toBeEnabled();
      await expect(notice).toContainText('教师乙');
      if (outcome === 'failure') await expect(s.page.locator('.v-alert').filter({hasText: '原撤销失败'})).toBeVisible();
      await notice.getByRole('button', {name: '撤销', exact: true}).click();
      await expect(row('teacher-b')).toContainText('可登录');
      expect(writes.map(item => [item.id, item.body.disabled])).toEqual([
        ['first', true], ['first', false], ['second', true], ['second', false],
      ]);
      expect(s.errors).toEqual([]);
    } finally { release.resolve(); await s.context.close(); }
  });

  test(`quick settings navigation preserves the pending save's ${outcome} at ${width}px`, async ({browser}) => {
    const started = deferred(), release = deferred();
    let reads = 0;
    const settings = {
      quickDeadlines: [{label: '明早', dayOffset: 1, time: '07:30'}],
      quickInputs: [{label: '练习', text: '完成练习', group: '常用', subjectIds: [], insertMode: 'INLINE'}],
    };
    const s = await openAdmin(browser, width, 'OWNER', settings, 'screens', async context => {
      await context.route(`${api}/api/v2/admin/schools/school/homework-settings`, async route => {
        if (route.request().method() === 'GET') {
          reads++;
          return route.fulfill({json: {data: settings}});
        }
        started.resolve(); await release.promise;
        if (outcome === 'failure') return route.fulfill({status: 503, json: {message: '本次保存失败'}});
        return route.fulfill({json: {data: route.request().postDataJSON()}});
      });
    });
    try {
      const card = s.page.locator('.v-card').filter({has: s.page.locator('.v-card-title', {hasText: '作业快捷截止时间'})});
      await expect(card.getByLabel('按钮名称', {exact: true})).toHaveValue('明早');
      const originalReads = reads;
      await card.getByRole('button', {name: '保存全校配置', exact: true}).click(); await started.promise;
      await navigate(s.page, '教师分配');
      await expect(s.page.locator('.v-card-title', {hasText: '作业快捷输入'})).toBeVisible();
      await navigate(s.page, '大屏设备');
      await expect(card.getByRole('button', {name: '保存全校配置', exact: true})).toHaveClass(/v-btn--loading/);
      expect(reads).toBe(originalReads);
      release.resolve();
      await expect(s.page.locator('.v-alert').filter({hasText: outcome === 'success' ? '全校作业快捷时间和快捷词已保存' : '本次保存失败'})).toBeVisible();
      await expect(card.getByRole('button', {name: '保存全校配置', exact: true})).not.toHaveClass(/v-btn--loading/);
      expect(s.errors).toEqual([]);
    } finally { release.resolve(); await s.context.close(); }
  });
}
