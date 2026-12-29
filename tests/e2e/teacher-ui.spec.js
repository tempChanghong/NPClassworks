import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

const storageState = {cookies: [], origins: [{origin, localStorage: [
  {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "teacher"})},
  {name: "classworks-v2-access-token", value: "teacher-token"},
  {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
]}]};

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
});

test("teacher mobile switches tasks without discarding an unsaved publication", async ({browser}) => {
  const context = await browser.newContext({
    viewport: {width: 390, height: 844}, serviceWorkers: "block", storageState,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(origin);
    const nav = page.locator(".teacher-task-nav");
    const center = page.locator(".teacher-action-center");
    const composer = page.locator(".publication-composer");
    const manager = page.locator(".teacher-publication-manager");
    await expect(nav).toBeVisible();
    await expect(center).toBeVisible();
    await expect(manager).toBeVisible();
    await expect(composer).toBeHidden();

    await nav.getByRole("button", {name: "新建发布"}).click();
    await expect(composer).toBeVisible();
    await expect(manager).toBeHidden();
    const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
    await body.fill("未提交的课堂作业内容");
    await nav.getByRole("button", {name: "发布记录"}).click();
    await expect(manager).toBeVisible();
    await nav.getByRole("button", {name: "新建发布"}).click();
    await expect(body).toHaveValue("未提交的课堂作业内容");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("teacher mobile opens record editing in the composer", async ({browser, request}) => {
  const saved = await request.post(`${api}/api/v2/publications`, {
    data: {title: "待改作业", content: "原始正文", boardDate: "2026-10-03"},
  });
  expect(saved.ok()).toBe(true);
  const context = await browser.newContext({
    viewport: {width: 390, height: 844}, serviceWorkers: "block", storageState,
  });
  const page = await context.newPage();
  try {
    await page.goto(origin);
    const manager = page.locator(".teacher-publication-manager");
    const nav = page.locator(".teacher-task-nav");
    await expect(manager).toContainText("待改作业");
    await nav.getByRole("button", {name: "新建发布"}).click();
    const body = page.locator(".publication-composer").getByRole("textbox", {name: "正文 正文", exact: true});
    await body.fill("这段本机输入不能直接丢失");
    await nav.getByRole("button", {name: "发布记录"}).click();
    await manager.locator(".publication-list-item").first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    const confirmation = page.getByRole("dialog").filter({hasText: "切换编辑内容？"});
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", {name: "取消"}).click();
    await nav.getByRole("button", {name: "新建发布"}).click();
    await expect(body).toHaveValue("这段本机输入不能直接丢失");
    await nav.getByRole("button", {name: "发布记录"}).click();
    await manager.locator(".publication-list-item").first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await confirmation.getByRole("button", {name: "放弃输入并编辑"}).click();
    const composer = page.locator(".publication-composer");
    await expect(composer).toBeVisible();
    await expect(nav.getByRole("button", {name: "编辑发布"}))
      .toHaveClass(/v-btn--active/);
    await expect(composer.getByRole("textbox", {name: "正文 正文", exact: true}))
      .toHaveValue("原始正文");
  } finally {
    await context.close();
  }
});

test("conflict during typing compares and saves the latest input even when lists stall", async ({browser, request}) => {
  const path = `${api}/api/v2/publications`;
  await request.post(path, {data: {subjectId: "math", boardDate: "2026-10-03", content: "原始正文"}});
  const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: "block", storageState});
  const page = await context.newPage();
  const patch = Promise.withResolvers(), lists = Promise.withResolvers();
  try {
    await page.goto(origin);
    await page.locator(".publication-list-item").first().getByLabel("发布操作").click();
    await page.getByText("编辑", {exact: true}).click();
    const composer = page.locator(".publication-composer");
    const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
    await expect(body).toHaveValue("原始正文");
    await request.patch(path + "/pub-1", {headers: {"If-Match": '"1"'}, data: {content: "远端版本"}});
    const attempts = [];
    await page.route(path + "/pub-1", async route => {
      if (route.request().method() === "PATCH") {
        attempts.push(route.request().postDataJSON().content);
        await patch.promise;
      }
      await route.continue();
    });
    await body.fill("第一次输入");
    await composer.getByRole("button", {name: "保存修改", exact: true}).click();
    await expect.poll(() => attempts.length).toBe(1);
    await body.fill("等待期间输入");
    patch.resolve();
    await expect(composer.locator(".conflict-comparison")).toContainText("等待期间输入");
    await body.fill("最后核对的正文");
    await expect(composer.locator(".conflict-comparison")).toContainText("最后核对的正文");
    await page.route(path + "?*", async route => {
      await lists.promise;
      await route.fulfill({status: 503, json: {message: "列表暂不可用"}});
    });
    await composer.getByText("以我的输入生成新版本").click();
    await page.getByRole("button", {name: "保存新版本", exact: true}).click();
    await expect(body).toHaveValue("");
    lists.resolve();
    await expect(page.getByText("列表暂未更新", {exact: false})).toBeAttached();
    expect(attempts).toEqual(["第一次输入", "最后核对的正文"]);
    expect((await (await request.get(path + "/pub-1")).json()).data.content).toBe("最后核对的正文");
  } finally {
    patch.resolve(); lists.resolve();
    await context.close();
  }
});

test("teacher desktop retains editor and records side by side", async ({browser}) => {
  const context = await browser.newContext({
    viewport: {width: 1440, height: 1000}, serviceWorkers: "block", storageState,
  });
  const page = await context.newPage();
  try {
    await page.goto(origin);
    await expect(page.locator(".teacher-task-nav")).toHaveCount(0);
    const composer = page.locator(".publication-composer");
    const manager = page.locator(".teacher-publication-manager");
    await expect(composer).toBeVisible();
    await expect(manager).toBeVisible();
    const position = await Promise.all([composer, manager].map(locator =>
      locator.evaluate(element => element.getBoundingClientRect().top)));
    expect(Math.abs(position[0] - position[1])).toBeLessThan(8);
  } finally {
    await context.close();
  }
});

test.describe("bounded publication rendering", () => {
  test.use({serviceWorkers: "block", storageState, viewport: {width: 390, height: 844}});

  async function serveRecords(page, items) {
    await page.route(api + "/api/v2/publications?*", route => {
      const params = new URL(route.request().url()).searchParams;
      const skip = Number(params.get("skip")), limit = Number(params.get("limit"));
      return route.fulfill({json: {data: {
        items: items.slice(skip, skip + limit), total: items.length, publicationTrash: true,
      }}});
    });
    await page.goto(origin);
    return page.locator(".teacher-publication-manager");
  }

  test("large histories preserve the page, reading position and filters without keeping hidden rows", async ({page}) => {
    const items = Array.from({length: 305}, (_, i) => ({
      id: "pub-" + i, title: "练习 " + i, type: "ASSIGNMENT", status: "PUBLISHED", isCertified: true,
      updatedAt: new Date(1700000000000 - i * 1000).toISOString(), revision: 1,
    }));
    const manager = await serveRecords(page, items);
    const rows = manager.locator(".publication-list-item");
    const list = manager.locator(".publication-list");
    const nav = page.locator(".teacher-task-nav");
    const search = manager.getByRole("textbox", {name: "搜索标题、正文、科目或班级"});
    await expect(manager).toContainText("305 / 305");
    await expect(rows).toHaveCount(20);
    await manager.getByLabel("最后一页").click();
    await expect(rows).toHaveCount(5);
    await expect(rows.last()).toContainText("练习 304");
    await search.fill("练习 304");
    await expect(rows).toHaveCount(1);
    await expect(manager).toContainText("1 / 305");
    await search.fill("练习");
    await expect(rows.first()).toContainText("练习 0");
    const next = manager.getByLabel("下一页");
    await next.focus();
    await next.press("Enter");
    await expect(rows.first()).toContainText("练习 20");
    await expect(rows.first().locator(".v-list-item-title")).toBeFocused();
    await manager.locator(".manager-more-states summary").click();
    await list.evaluate(el => { el.scrollTop = 500; });
    const scroll = () => list.evaluate(el => el.scrollTop);
    await expect.poll(scroll).toBe(500);
    await nav.getByRole("button", {name: "新建发布"}).click();
    await expect(rows).toHaveCount(0);
    items.unshift({...items[0], id: "new", title: "练习 新", updatedAt: "2025-02-01T00:00:00Z"});
    const refreshed = page.waitForResponse(response => response.url().includes("/api/v2/publications?") && response.url().includes("skip=300"));
    await page.evaluate(() => window.dispatchEvent(new globalThis.Event("online")));
    await refreshed;
    await nav.getByRole("button", {name: "发布记录"}).click();
    await expect(manager).toContainText("306 / 306");
    await expect(search).toHaveValue("练习");
    await expect(manager.locator(".manager-more-states")).toHaveJSProperty("open", true);
    await expect(rows.first()).toContainText("练习 19");
    await expect.poll(scroll).toBeGreaterThan(500);
    await nav.getByRole("button", {name: "新建发布"}).click();
    await page.setViewportSize({width: 1440, height: 980});
    await expect(rows).toHaveCount(20);
    await expect(page.locator(".publication-composer")).toBeVisible();
    await page.setViewportSize({width: 390, height: 844});
    await expect(rows).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("status, deletion eligibility and expiry track distinct boundaries and catch up on return", async ({page}) => {
    const start = Date.parse("2026-12-01T00:00:00Z");
    await page.clock.install({time: new Date(start)});
    const manager = await serveRecords(page, [
      {id: "scheduled", type: "ASSIGNMENT", status: "PUBLISHED", title: "定时作业",
        isCertified: true, publishAt: new Date(start + 120000).toISOString()},
      {id: "notice", type: "NOTICE", status: "PUBLISHED", title: "短通知",
        isCertified: true, expiresAt: new Date(start + 180000).toISOString()},
    ]);
    const assignment = manager.locator('[data-record-id="scheduled"]');
    const notice = manager.locator('[data-record-id="notice"]');
    await expect(assignment).toContainText("定时发布");
    await page.clock.fastForward(91000);
    await expect(assignment).toContainText("教师已确认");
    await assignment.getByLabel("发布操作").click();
    await expect(page.getByText("编辑", {exact: true})).toBeVisible();
    await expect(page.getByText("删除作业", {exact: true})).toHaveCount(0);
    await page.clock.fastForward(30000);
    await expect(page.getByText("删除作业", {exact: true})).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(notice).toContainText("教师已确认");
    await page.locator('.teacher-task-nav button[value="compose"]').click();
    await expect(notice).toHaveCount(0);
    await page.clock.fastForward(61000);
    await page.locator('.teacher-task-nav button[value="records"]').click();
    await expect(notice).toContainText("已过期");
    await expect(manager.locator(".manager-more-states")).toContainText("已过期 1");
  });
});
