import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

async function studentBrowser(browser) {
  const context = await browser.newContext({timezoneId: "Asia/Shanghai", serviceWorkers: "block", storageState: {
    cookies: [], origins: [{origin, localStorage: [
      {name: "classworks-v2-student-selection", value: JSON.stringify({schoolId: "school", administrativeClassId: "class-a",
        administrativeClassName: "高一一班", courseGroupIds: {}, declinedSubjectIds: []})},
      {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "student"})},
    ]}],
  }});
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  return {context, page, errors};
}

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
});

test("date navigation updates at midnight and after sleep without changing the selected historical date", async ({browser}) => {
  const s = await studentBrowser(browser);
  try {
    await s.page.clock.install({time: new Date("2026-09-08T23:59:40+08:00")});
    await s.page.goto(origin);
    const nav = s.page.locator(".board-date-navigator");
    await expect(nav.getByText(/^今天 /)).toBeVisible();
    await s.page.clock.fastForward(25000);
    await expect(nav.getByText(/^昨天 /)).toBeVisible();
    await expect(nav.getByLabel("选择日期")).toHaveValue("2026-09-08");
    await nav.getByRole("button", {name: "回到今天", exact: true}).click();
    await expect(nav.getByLabel("选择日期")).toHaveValue("2026-09-09");
    await nav.getByLabel("选择日期").fill("2026-09-07");
    await s.page.clock.setSystemTime(new Date("2026-09-11T08:00:00+08:00"));
    await s.page.evaluate(() => window.dispatchEvent(new window.PageTransitionEvent("pageshow", {persisted: true})));
    await expect(nav.getByLabel("选择日期")).toHaveValue("2026-09-07");
    await nav.getByRole("button", {name: "回到今天", exact: true}).click();
    await expect(nav.getByLabel("选择日期")).toHaveValue("2026-09-11");
    await expect(nav.getByText(/^今天 /)).toBeVisible();
    expect(s.errors).toEqual([]);
  } finally { await s.context.close(); }
});

test("student keeps an active filter clearable when a feed update leaves only one subject", async ({browser, request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
  const rows = [];
  for (const [subjectId, name] of [["math", "数学"], ["english", "英语"]]) {
    const response = await request.post(`${api}/api/v2/publications`, {data: {
      type: "ASSIGNMENT", subjectId: "math", content: `${name}筛选回归`,
    }});
    expect(response.ok()).toBe(true);
    const row = (await response.json()).data;
    const updated = await request.patch(`${api}/api/v2/publications/${row.id}`, {
      headers: {"If-Match": `"${row.revision}"`}, data: {subjectId, subject: {id: subjectId, name}},
    });
    expect(updated.ok()).toBe(true);
    rows.push((await updated.json()).data);
  }
  const context = await browser.newContext({serviceWorkers: "block", storageState: {cookies: [], origins: [{origin, localStorage: [
      {name: "classworks-v2-student-selection", value: JSON.stringify({schoolId: "school", administrativeClassId: "class-a",
        administrativeClassName: "高一一班", courseGroupIds: {}, declinedSubjectIds: []})},
      {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "student"})},
  ]}]}});
  try {
    const page = await context.newPage();
    await page.route("**/publications/feed?*", async route => {
      const response = await route.fetch(), json = await response.json();
      json.data.items = json.data.items.filter(item => item.status === "PUBLISHED");
      await route.fulfill({response, json});
    });
    await page.goto(origin);
    const filters = page.locator(".student-filter-disclosure");
    await filters.locator("summary").click();
    const subjectSelect = filters.locator(".feed-control-select").filter({hasText: "科目"});
    await subjectSelect.locator(".v-field").click();
    await page.getByRole("option", {name: "数学", exact: true}).click();
    await expect(filters.locator("summary")).toContainText("已启用筛选");
    await expect(page.locator(".publication-grid-item")).toHaveCount(1);
    const removed = rows[1];
    const refresh = page.waitForResponse(response => response.url().includes("/publications/feed"));
    expect((await request.patch(`${api}/api/v2/publications/${removed.id}`, {
      headers: {"If-Match": `"${removed.revision}"`}, data: {status: "WITHDRAWN"},
    })).ok()).toBe(true);
    await refresh;
    await expect(subjectSelect).toBeHidden();
    await expect(filters.locator("summary")).toContainText("已启用筛选");
    await filters.getByRole("button", {name: "清除", exact: true}).click();
    await expect(page.locator(".publication-grid-item")).toHaveCount(1);
    await expect(page.getByText("已启用筛选", {exact: false})).toHaveCount(0);
  } finally { await context.close(); }
});
