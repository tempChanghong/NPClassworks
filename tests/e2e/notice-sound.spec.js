import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

test("delivery refresh is disabled while loading and recovers after a request failure", async ({browser, request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
  await request.post(`${api}/api/v2/publications`, {data: {type: "NOTICE", content: "送达状态刷新验证"}});
  const context = await browser.newContext({serviceWorkers: "block", storageState: {cookies: [], origins: [{origin, localStorage: [
    {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "teacher"})},
    {name: "classworks-v2-access-token", value: "teacher-token"},
    {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
  ]}]}});
  try {
    const page = await context.newPage();
    const held = [];
    await page.route("**/publications/*/screen-deliveries", route => { held.push(route); });
    await page.goto(origin);
    await page.locator(".publication-list-item button").filter({has: page.locator(".mdi-dots-vertical")}).click();
    await page.getByText("查看大屏送达状态", {exact: true}).click();
    const dialog = page.getByRole("dialog").filter({hasText: "大屏送达状态"});
    const refresh = dialog.getByRole("button", {name: "刷新", exact: true});
    await expect.poll(() => held.length).toBe(1);
    await expect(refresh).toBeDisabled();
    await held[0].fulfill({status: 503, json: {message: "测试临时故障"}});
    await expect(dialog).toContainText("测试临时故障");
    await expect(refresh).toBeEnabled();
    await refresh.click();
    await expect.poll(() => held.length).toBe(2);
    await expect(refresh).toBeDisabled();
    await held[1].fulfill({json: {data: {revision: 1, screens: [{binding: {id: "screen-a", name: "测试大屏"},
      delivery: {revision: 1, acknowledgedAt: new Date().toISOString()},
      banjianDelivery: {revision: 1, receivedAt: new Date().toISOString(), displayedAt: new Date().toISOString()}}],
      npepDevices: [{deviceId: 'npep-test', name: '桌面联调设备', className: '测试班', receivedAt: null,
        displayedAt: null, dismissedAt: new Date().toISOString()}]}}});
    await expect(dialog).toContainText("班笺通知回执");
    await expect(dialog).toContainText("已展示");
    await expect(dialog).toContainText("历史网页 · 当前版本已由大屏确认");
    await expect(dialog).not.toContainText("等待大屏确认");
    await expect(dialog).toContainText("NPEduTools 通知回执");
    const desktop = dialog.locator('.v-list-item').filter({hasText: '桌面联调设备'});
    await expect(desktop).toContainText('接收：未回执');
    await expect(desktop).toContainText('展示：未回执');
    await expect(desktop).not.toContainText('手动关闭：未回执');
    await expect(refresh).toBeEnabled();
  } finally { await context.close(); }
});

test("editing a published normal notice to minor persists the selected priority", async ({browser, request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
  const created = await request.post(`${api}/api/v2/publications`, {data: {
    type: "NOTICE", priority: "NORMAL", content: "需要改为次要的通知", contentJson: {popupEnabled: true},
  }});
  const notice = (await created.json()).data;
  const teacher = await browser.newContext({serviceWorkers: "block", storageState: {cookies: [], origins: [{origin, localStorage: [
    {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "teacher"})},
    {name: "classworks-v2-access-token", value: "teacher-token"},
    {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
  ]}]}});
  try {
    const editor = await teacher.newPage();
    await editor.goto(origin);
    const row = editor.locator(".publication-list-item").filter({hasText: notice.content});
    await row.locator("button").filter({has: editor.locator(".mdi-dots-vertical")}).click();
    await editor.getByText("编辑", {exact: true}).click();
    const composer = editor.locator(".publication-composer");
    await composer.locator(".v-select").filter({hasText: "优先级"}).click();
    await editor.getByRole("option", {name: "次要", exact: true}).click();
    await expect(composer.getByLabel('NPEduTools 弹窗提示')).toBeEnabled();
    const saved = editor.waitForResponse(response => response.url() === `${api}/api/v2/publications/${notice.id}` && response.request().method() === "PATCH");
    await composer.getByRole("button", {name: "保存修改", exact: true}).click();
    const response = await saved;
    expect(response.request().postDataJSON().priority).toBe("MINOR");
    expect((await response.json()).data.priority).toBe("MINOR");
  } finally { await teacher.close(); }
});
