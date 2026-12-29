import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

test.use({viewport: {width: 320, height: 568}, serviceWorkers: "block",
  storageState: {cookies: [], origins: [{origin, localStorage: [
    {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "teacher"})},
    {name: "classworks-v2-access-token", value: "teacher-token"},
    {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
  ]}]}});

test.beforeEach(async ({page, request}) => {
  await request.post(origin + "/__test/release", {data: {release: "previous"}});
  await request.post(api + "/__test/reset");
  await page.route(api + "/accounts/profile", route => route.fulfill({json: {
    data: {id: "teacher", name: "测试教师", provider: "school-local"},
  }}));
});

for (const expired of [false, true]) {
  test("teacher dialogs close when the session ends " + (expired ? "during a read" : "in another tab"), async ({page, context, request}) => {
    await request.post(api + "/api/v2/publications", {data: {type: "NOTICE", title: "旧账号通知", content: "交接测试"}});
    let release;
    if (expired) {
      await page.route(api + "/api/v2/publications/*/screen-deliveries", route => {
        release = () => route.fulfill({status: 401, json: {message: "请重新登录"}});
      });
      await page.route(api + "/accounts/refresh", route => route.fulfill({status: 401, json: {message: "登录失效"}}));
    }
    await page.goto(origin);
    await page.locator(".teacher-task-nav button[value=records]").click();
    await page.locator(".publication-list-item button").filter({has: page.locator(".mdi-dots-vertical")}).click();
    await page.getByText(expired ? "查看大屏送达状态" : "撤回", {exact: true}).click();
    const dialog = page.getByRole("dialog").filter({hasText: expired ? "大屏送达状态" : "撤回发布内容"});
    await expect(dialog).toBeVisible();
    if (expired) {
      await expect.poll(() => Boolean(release)).toBe(true);
      await release();
    } else {
      const other = await context.newPage();
      await other.goto(origin + "/?oobe=1");
      await other.evaluate(() => {
        localStorage.removeItem("classworks-v2-access-token");
        localStorage.removeItem("classworks-v2-refresh-token");
      });
      await other.close();
    }
    await expect(dialog).toBeHidden();
    await expect(page.locator(".teacher-task-nav")).toHaveCount(0);
    await expect(page.getByText("旧账号通知", {exact: true})).toHaveCount(0);
  });
}

test("PIN validation stays in the dialog, supports repeat errors and blocks duplicate submits", async ({page}) => {
  const held = [], errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(api + "/accounts/local/change-pin", route => { held.push(route); });
  await page.goto(origin);
  const account = page.getByRole("button", {name: "账号", exact: true});
  const open = async () => {
    await account.click();
    await page.getByText("修改 PIN", {exact: true}).click();
  };
  await open();
  const dialog = page.getByRole("dialog").filter({hasText: "修改个人 PIN"});
  const oldPin = dialog.getByLabel("当前 PIN");
  const newPin = dialog.getByLabel("新 PIN");
  const submit = dialog.getByRole("button", {name: "确认修改"});
  await oldPin.fill("1111");
  await newPin.fill("2222");
  for (let i = 0; i < 3; i++) {
    await submit.click();
    await expect.poll(() => held.length).toBe(i + 1);
    await expect(submit).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    const invalidNew = i === 2;
    const message = invalidNew ? "新 PIN 需为4至8位数字" : "当前 PIN 不正确";
    await held[i].fulfill({status: invalidNew ? 400 : 401, json: {
      code: invalidNew ? "INVALID_TEACHER_PIN" : "CURRENT_PIN_INCORRECT", message,
    }});
    await expect(dialog.getByText(message, {exact: true})).toBeVisible();
    await expect(invalidNew ? newPin : oldPin).toBeFocused();
    await dialog.getByRole("button", {name: "关闭修改提示"}).click();
    await expect(dialog.getByText(message)).toHaveCount(0);
  }
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await open();
  await expect(oldPin).toHaveValue("");
  await expect(newPin).toHaveValue("");
  expect(errors).toEqual([]);
});

test("long notice delivery keeps close and retry visible on narrow and landscape displays", async ({page, request}) => {
  const title = "需要核实的长通知".repeat(60);
  await request.post(api + "/api/v2/publications", {data: {type: "NOTICE", title, content: "送达状态验证"}});
  let calls = 0;
  await page.route(api + "/api/v2/publications/*/screen-deliveries", route => {
    if (++calls === 1) return route.fulfill({status: 503, json: {message: "临时故障"}});
    return route.fulfill({json: {data: {revision: 1, screens: Array.from({length: 24}, (_, i) => ({
      binding: {id: "screen-" + i, name: "教学设备" + i},
    }))}}});
  });
  await page.goto(origin);
  await page.locator(".teacher-task-nav button[value=records]").click();
  await page.locator(".publication-list-item button").filter({has: page.locator(".mdi-dots-vertical")}).click();
  await page.getByText("查看大屏送达状态", {exact: true}).click();
  const dialog = page.getByRole("dialog").filter({hasText: "大屏送达状态"});
  const refresh = dialog.getByRole("button", {name: "刷新", exact: true});
  const close = dialog.getByRole("button", {name: "关闭", exact: true});
  await expect(dialog.getByText("临时故障")).toBeInViewport();
  await dialog.getByRole("button", {name: "展开"}).click();
  await expect(dialog.getByRole("button", {name: "收起"})).toHaveAttribute("aria-expanded", "true");
  await expect(refresh).toBeInViewport({ratio: 1});
  await refresh.click();
  const lastDevice = dialog.getByText("教学设备23", {exact: true});
  await expect(lastDevice).toHaveCount(1);
  await page.setViewportSize({width: 640, height: 320});
  await lastDevice.scrollIntoViewIfNeeded();
  await expect(lastDevice).toBeInViewport();
  await expect(refresh).toBeInViewport({ratio: 1});
  await expect(close).toBeInViewport({ratio: 1});
  await close.click();
  await expect(dialog).toHaveCount(0);
});
