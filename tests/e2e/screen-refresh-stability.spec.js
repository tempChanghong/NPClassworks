// These two spec paths are also run by the NPEduTools three-repository driver.
import {test, expect} from "@playwright/test";
import {api, origin} from "./environment.js";
import {queue, useRetiredScreen} from "./browser-retirement-fixture.js";

useRetiredScreen(test);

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
