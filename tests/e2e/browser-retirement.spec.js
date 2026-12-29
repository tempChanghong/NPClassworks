import {test, expect} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {api, origin} from "./environment.js";

const prefix = "classworks-v2-screen-";
const queue = prefix + "publication-queue:room";
const draft = prefix + "homework-draft:room:new:tab:old";
test.use({serviceWorkers: "block", viewport: {width: 320, height: 740},
  storageState: {cookies: [], origins: [{origin, localStorage: Object.entries({
    "classworks-v2-oobe": JSON.stringify({version: 1, completed: true, roleHint: "screen"}),
    "npclassworks-device-id": "device-old",
    [prefix + "token"]: "old",
    [prefix + "session-cache"]: "old",
    [prefix + "feed-cache:room"]: "old",
    [queue]: JSON.stringify([{input: {content: "第一题", token: "private"}}]),
    [draft]: JSON.stringify({content: "第二题"}),
    [draft + "-broken"]: "{",
    [prefix + "publication-queue:room2"]: JSON.stringify([{input: {content: "其他班"}}]),
  }).map(([name, value]) => ({name, value}))}]},
});

test.beforeEach(async ({request}) => {
  await request.post(origin + "/__test/release", {data: {release: "previous"}});
  await request.post(api + "/__test/reset");
});

test("legacy bookmark retires cached credentials without replay and recovers only validated local work", async ({page}) => {
  const calls = [];
  page.on("request", request => {
    if (request.url().includes("/classroom-screens/") && request.method() !== "OPTIONS") calls.push(request.url());
  });
  await page.goto("/?mode=screen");
  await expect(page.getByText("学生看作业", {exact: true})).toBeVisible();
  await expect(page.locator(".oobe-role-card")).toHaveCount(2);
  expect(page.url()).not.toContain("mode=screen");
  await page.evaluate(() => window.dispatchEvent(new window.Event("online")));
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /screen-(token|session-cache|feed-cache)/.test(k)))).toEqual([]);
  expect(calls).toEqual([]);
  const url = api + "/api/v2/classroom-screens/recover-local";
  await page.route(url, route => route.fulfill({status: 401, json: {success: false}}));
  await page.getByText("核对并导出").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("学校代码").fill("SCHOOL");
  await dialog.getByLabel("大屏账号").fill("ROOM");
  await dialog.getByLabel("大屏 PIN").fill("1234");
  await dialog.getByText("验证并导出").click();
  await expect(dialog.getByText(/未能导出/)).toBeVisible();
  await page.route(url, route => route.fulfill({json: {data: {bindingId: "room"}}}));
  await dialog.getByLabel("大屏 PIN").fill("1234");
  const download = page.waitForEvent("download");
  await dialog.getByText("验证并导出").click();
  const raw = await readFile(await (await download).path(), "utf8");
  expect(JSON.parse(raw).map(x => x.content).sort()).toEqual(["第一题", "第二题"].sort());
  expect(raw).not.toContain("private");
  await expect(dialog.getByText(/部分记录损坏/)).toBeVisible();
  expect(calls).toEqual([url, url]);
  expect(await page.evaluate(key => localStorage.getItem(key), queue)).toContain("第一题");
});

test("old settings and another tab cannot re-lock the selected classroom", async ({page, context}) => {
  await page.goto("/settings?context=screen");
  await expect(page.getByText("设备与维护").first()).toBeAttached();
  expect(page.url()).not.toContain("context=screen");
  await page.evaluate(() => localStorage.setItem("classworks-v2-student-selection", JSON.stringify({
    schoolId: "school", administrativeClassId: "class-a", courseGroupIds: {}, declinedSubjectIds: [],
  })));
  await page.goto("/?mode=screen");
  await expect(page.locator(".student-empty-state")).toContainText("今天尚未录入作业");
  const other = await context.newPage();
  await other.goto("/");
  await other.evaluate(() => localStorage.setItem("classworks-v2-screen-token", "legacy"));
  await expect.poll(() => page.evaluate(() => localStorage.getItem("classworks-v2-screen-token"))).toBeNull();
  await expect(page.locator(".classworks-mode-nav button")).toHaveCount(2);
});

test.describe("installed application", () => {
  test.use({serviceWorkers: "allow"});
  test("offline restart through an old bookmark keeps pending work without restoring the screen", async ({page, context}) => {
    await page.goto("/");
    await expect(page.getByText("核对并导出")).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.evaluate(() => localStorage.setItem("classworks-v2-screen-token", "old-tab"));
    await context.setOffline(true);
    await page.goto("/?mode=screen");
    await expect(page.getByText("学生看作业", {exact: true})).toBeVisible();
    await expect(page.getByText("核对并导出")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("classworks-v2-screen-token"))).toBeNull();
    expect(await page.evaluate(key => localStorage.getItem(key), queue)).toContain("第一题");
  });
});

test("a stale screen binding does not loop between setup and home on an uninitialized instance", async ({browser}) => {
  const context = await browser.newContext({serviceWorkers: 'block'});
  const s = {context, page: await context.newPage(), errors: []};
  s.page.on('pageerror', e => s.errors.push(e.message));
  await s.page.addInitScript(() => localStorage.setItem('classworks-v2-screen-token', 'old'));
  let checks = 0;
  await s.context.route(`${api}/api/v2/setup/status`, r => {
    checks++; return r.fulfill({json: {data: {state: "NEW", canStart: true}}});
  });
  try {
    await s.page.goto(origin);
    await expect(s.page).toHaveURL(/\/setup/);
    await expect(s.page.locator(".v-application").first()).toBeVisible();
    expect(checks).toBeLessThan(5);
    expect(s.errors).toEqual([]);
  } finally { await s.context.close(); }
});
