import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: 'previous'}});
  await request.post(`${api}/__test/reset`);
});

for (const width of [1440, 390]) for (const edit of [false, true]) test(`screen admin ${edit ? 'edit' : 'create'} keeps text entered during a slow save at ${width}px`, async ({browser}) => {
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const sent = new Promise(resolve => { started = resolve; });
  const writes = [];
  const path = `${api}/api/v2/admin/schools/school/${edit ? 'classroom-screens/screen-a' : 'classroom-screen-accounts'}`;
  const s = await openAdmin(browser, width, 'OWNER', {}, 'screens', async context => {
    await context.route(path, async route => {
      writes.push(route.request().postDataJSON()); started();
      await gate; await route.fulfill({json: {data: {id: edit ? 'screen-a' : 'created', ...writes.at(-1)}}});
    });
  });
  try {
    if (edit) {
      const row = s.page.locator('.admin-entity-list .v-list-item').filter({hasText: '一班大屏'});
      if (width >= 960) await row.getByRole('button', {name: '编辑', exact: true}).click();
      else {
        await row.getByRole('button', {name: '大屏操作'}).click();
        await s.page.getByText('编辑账号', {exact: true}).click();
      }
    } else await s.page.getByRole('button', {name: '创建大屏账号', exact: true}).click();
    const dialog = s.page.getByRole('dialog').filter({hasText: edit ? '编辑大屏账号' : '创建大屏账号'});
    await dialog.getByLabel('设备名称', {exact: true}).fill('本次提交的设备名称');
    if (!edit) {
      await dialog.getByLabel('大屏短账号', {exact: true}).fill('new-screen');
      await dialog.getByLabel('大屏 PIN', {exact: true}).fill('1234');
      await dialog.locator('.v-select').filter({hasText: '绑定行政班'}).click();
      await s.page.getByRole('option', {name: '一班 · C1', exact: true}).click();
    }
    await dialog.getByRole('button', {name: edit ? '保存' : '创建账号', exact: true}).click();
    await sent;
    await dialog.getByLabel('设备名称', {exact: true}).fill('之后继续输入的设备名称');
    const completed = s.page.waitForResponse(response => response.url() === path && response.request().method() !== 'GET');
    release(); await completed;
    await expect(s.page.locator('.v-alert').filter({hasText: '之后输入的修改仍未保存'})).toBeVisible();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('设备名称', {exact: true})).toHaveValue('之后继续输入的设备名称');
    expect(writes).toHaveLength(1); expect(writes[0].name).toBe('本次提交的设备名称');
    expect(s.errors).toEqual([]);
  } finally { release(); await s.context.close(); }
});
