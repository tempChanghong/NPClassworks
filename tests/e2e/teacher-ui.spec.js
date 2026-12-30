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
    await expect(center).toBeHidden();
    await expect(manager).toBeVisible();
    await expect(composer).toBeHidden();
    await nav.getByRole("button", {name: /待处理/}).click();
    await expect(center).toBeVisible();
    await expect(manager).toBeHidden();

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
    const confirmation = page.getByRole("dialog").filter({hasText: "还有修改未保存"});
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole("button", {name: "继续编辑"}).click();
    await nav.getByRole("button", {name: "新建发布"}).click();
    await expect(body).toHaveValue("这段本机输入不能直接丢失");
    await nav.getByRole("button", {name: "发布记录"}).click();
    await manager.locator(".publication-list-item").first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await confirmation.getByRole("button", {name: "放弃修改"}).click();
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
        items: items.slice(skip, skip + limit), total: items.length,
      }}});
    });
    await page.goto(origin);
    return page.locator(".teacher-publication-manager");
  }

  test("teacher pages use global counts, a cursor, date-specific reuse and full edit details", async ({page, request}) => {
    const full = "完整作业".repeat(55) + "正文末尾";
    const day = "2026-10-03";
    const saved = await request.post(api + "/api/v2/publications", {data: {
      title: "深页记录", content: full, boardDate: day, subjectId: "math",
    }});
    const row = {...(await saved.json()).data, content: "摘要…"};
    const reads = [];
    await page.route(api + "/api/v2/publications?*", route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams);
      reads.push(params);
      const {view, query, boardDate} = params, skip = Number(params.skip), limit = Number(params.limit);
      const total = query || boardDate ? 1 : 1000;
      const items = total === 1 ? [row] : Array.from({length: limit}, (_, i) => ({
        ...row, id: "list-" + (skip + i), title: "记录 " + (skip + i),
      }));
      return route.fulfill({json: {data: {items, view, limit, skip, total,
        stats: {all: 1000, published: 1000}, options: {subjects: [], workspaces: []},
        latestReuseDate: day, nextCursor: skip + limit < total ? "after-" + (skip + limit) : null}}});
    });
    await page.goto(origin);
    const manager = page.locator(".teacher-publication-manager");
    const rows = manager.locator(".publication-list-item");
    await expect(manager).toContainText("1000 / 1000");
    await expect(rows).toHaveCount(20);
    expect(reads).toHaveLength(1);
    await manager.getByLabel("下一页").click();
    await expect(rows.first()).toContainText("记录 20");
    expect(reads.at(-1)).toMatchObject({cursor: "after-20", skip: "20"});
    await manager.getByLabel("最后一页").click();
    await expect(rows.last()).toContainText("记录 999");
    await manager.getByRole("button", {name: "复用历史作业"}).click();
    await expect(page.locator(".homework-reuse-dialog")).toContainText("深页记录");
    expect(reads.at(-1)).toMatchObject({boardDate: day, skip: "0", type: "ASSIGNMENT"});
    await page.getByTitle("关闭历史复用").click();
    await manager.getByRole("textbox", {name: "搜索标题、正文、科目或班级"}).fill("正文末尾");
    await expect(manager).toContainText("1 / 1000");
    await expect(rows).toHaveCount(1);
    expect(reads.at(-1)).toMatchObject({query: "正文末尾", skip: "0"});
    await rows.first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await expect(page.locator(".publication-composer").getByRole("textbox", {name: "正文 正文", exact: true})).toHaveValue(full);
  });

  test("today's action counts and reasons cover records outside the current page", async ({page}) => {
    const reads = [];
    await page.route(api + "/api/v2/publications/action-required?*", route => {
      const params = Object.fromEntries(new URL(route.request().url()).searchParams);
      reads.push(params);
      const skip = Number(params.skip), limit = Number(params.limit);
      const total = params.reason ? 1 : 21;
      const items = Array.from({length: Math.min(limit, total - skip)}, (_, i) => {
        const id = params.reason ? "20" : String(skip + i);
        return {id, severity: "LOW", reason: id === "20" ? "CREATED_BY_SCREEN" : "OTHER_UNCERTIFIED",
          publication: {id, content: "任务 " + id, type: "ASSIGNMENT", boardDate: params.boardDate, updatedAt: new Date()}};
      });
      return route.fulfill({json: {data: {view: params.view, items, limit, skip, total,
        summary: {total: 21, createdByScreen: 1, other: 20}}}});
    });
    await page.goto(origin);
    const center = page.locator(".teacher-action-center");
    await expect(center.locator(".action-item")).toHaveCount(20);
    expect(reads[0].boardDate).toMatch(/^\d{4}-\d\d-\d\d$/);
    await center.getByRole("button", {name: "下一页"}).click();
    await expect(center.locator(".action-item")).toHaveCount(1);
    await center.getByText("大屏新录入 1", {exact: true}).click();
    await expect.poll(() => reads.at(-1).reason).toBe("CREATED_BY_SCREEN");
    expect(reads.at(-1).skip).toBe("0");
    await expect(center).toContainText("21 项");
    await expect(center).toContainText("任务 20");
    await expect(center.getByRole("navigation")).toHaveCount(0);
  });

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
    await expect(manager.getByRole("button", {name: "作业回收站"})).toBeVisible();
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

test.describe("compact teacher publishing", () => {
  test.use({storageState, serviceWorkers: "block", viewport: {width: 390, height: 844}});

  test("repeating an invalid publish returns focus to the validation message", async ({page}) => {
    await page.setViewportSize({width: 320, height: 568});
    await page.goto(origin);
    await page.locator(".teacher-task-nav").getByText("新建发布").click();
    const card = page.locator(".publication-composer");
    const error = card.locator('.v-alert[tabindex="-1"]');
    for (let i = 0; i < 2; i++) {
      await page.evaluate(() => window.scrollTo({top: 0, behavior: "instant"}));
      await card.getByText("核对并发布").click();
      await expect(error).toBeFocused();
      await expect(error).toBeInViewport();
    }
  });

  for (const width of [320, 390, 768]) test("first screen and keyboard at " + width, async ({page}, testInfo) => {
    const height = width === 320 ? 568 : 844;
    await page.setViewportSize({width, height});
    await page.goto(origin);
    await page.locator(".teacher-task-nav").getByText("新建发布").click();
    const card = page.locator(".publication-composer");
    const body = card.locator(".composer-body textarea").first();
    await expect(card).toContainText("先选科目，再选班级");
    await page.evaluate(async () => {
      await document.fonts.ready;
      window.scrollTo({top: 0, behavior: "instant"});
      await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
    });
    await page.screenshot({path: testInfo.outputPath("editor-" + width + ".png"), animations: "disabled"});
    const save = await card.getByText("保存草稿", {exact: true}).boundingBox();
    const publish = await card.getByText("核对并发布", {exact: true}).boundingBox();
    expect(publish.x).toBeGreaterThan(save.x);
    expect(publish.y).toBeCloseTo(save.y, 0);
    expect(publish.y + publish.height).toBeLessThanOrEqual(height);
    expect((await body.boundingBox()).y + 32).toBeLessThan(publish.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await body.fill("键盘弹出后保留正文");
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", {configurable: true, value: 350});
      window.visualViewport.dispatchEvent(new window.Event("resize"));
    });
    await expect.poll(async () => {
      const box = await card.locator(".composer-actions").boundingBox();
      return box.y + box.height;
    }).toBeLessThanOrEqual(351);
    const input = await body.boundingBox();
    expect(input.y + input.height).toBeLessThanOrEqual((await card.locator(".composer-actions").boundingBox()).y);
  });

  test("teacher tools open from More without resetting the current editor", async ({page}) => {
    await page.goto(origin);
    await page.locator(".teacher-task-nav").getByText("新建发布").click();
    const body = page.locator(".composer-body textarea").first();
    await body.fill("稍后再写");
    for (const [label, dialog] of [["明日核对", "tomorrow"], ["放假作业", "holiday"]]) {
      await page.locator(".teacher-session-summary").getByText("更多").click();
      await page.getByText(label, {exact: true}).click();
      const card = page.locator(".homework-" + dialog + "-dialog");
      await expect(card).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toBeHidden();
      await expect(body).toHaveValue("稍后再写");
    }
  });

  test("review includes every class and is reversible until confirmed", async ({page}, testInfo) => {
    const longName = "高一数学拓展走班实验课程第二组";
    await page.route("**/api/v2/me/workspaces**", async route => {
      const response = await route.fetch(), payload = await response.json();
      const a = payload.data[0];
      payload.data.push({...a, workspace: {...a.workspace, id: "class-b", name: longName, code: "B"}});
      await route.fulfill({response, json: payload});
    });
    const writes = [];
    page.on("request", r => {
      if (r.method() === "POST" && r.url() === api + "/api/v2/publications") writes.push(r.postDataJSON());
    });
    await page.goto(origin);
    await page.locator(".teacher-task-nav").getByText("新建发布").click();
    const card = page.locator(".publication-composer");
    await card.locator(".v-select").first().click();
    await page.getByRole("option", {name: "数学", exact: true}).click();
    for (const name of ["高一一班", longName]) {
      await card.locator(".v-autocomplete input").first().fill(name);
      await page.getByRole("option").filter({hasText: name}).first().click();
      await page.keyboard.press("Escape");
    }
    await card.locator(".composer-context summary").click();
    await expect(card.locator(".composer-context ul")).toContainText(longName);
    const body = card.locator(".composer-body textarea").first();
    await body.fill("第 12 页");
    await card.getByText("核对并发布").click();
    const review = page.locator(".publication-preview");
    await expect(review).toContainText(longName);
    await expect(review).toContainText("高一一班");
    await page.screenshot({path: testInfo.outputPath("review.png"), animations: "disabled"});
    await review.getByText("返回修改").click();
    await expect(body).toHaveValue("第 12 页");
    expect(writes).toHaveLength(0);
    await body.fill("第 13 页");
    await card.getByText("核对并发布").click();
    await review.getByText("正式发布").click();
    await expect(body).toHaveValue("");
    expect(writes).toMatchObject([{content: "第 13 页", targetWorkspaceIds: ["class-a", "class-b"], status: "PUBLISHED"}]);
  });

  test("a failed background edit can be recovered without overwriting the next editor", async ({page, request}) => {
    await page.setViewportSize({width: 1440, height: 1000});
    for (const title of ["作业甲", "作业乙"]) {
      await request.post(api + "/api/v2/publications", {data: {
        type: "ASSIGNMENT", subjectId: "math", targetWorkspaceIds: ["class-a"], title, content: title + "正文",
      }});
    }
    let reject;
    await page.route(api + "/api/v2/publications/pub-1", route => {
      if (route.request().method() !== "PATCH" || reject) return route.continue();
      reject = () => route.fulfill({status: 422, json: {message: "未能保存第一份修改"}});
    });
    await page.goto(origin);
    const card = page.locator(".publication-composer");
    const body = card.locator(".composer-body textarea").first();
    async function edit(title) {
      await page.locator(".publication-list-item").filter({hasText: title}).getByRole("button").last().click();
      await page.getByText("编辑", {exact: true}).click();
      await expect(body).toHaveValue(title + "正文");
    }
    await edit("作业甲");
    await body.fill("甲的未保存修改");
    const save = card.getByRole("button", {name: "保存修改", exact: true});
    await save.click();
    await expect.poll(() => Boolean(reject)).toBe(true);
    await edit("作业乙");
    await body.fill("乙的新输入");
    await reject();
    const recover = page.getByRole("button", {name: "找回上次输入"});
    await expect(recover).toBeVisible();
    await page.locator(".classworks-app-bar__settings").click();
    await page.getByRole("button", {name: "返回工作台", exact: true}).click();
    await expect(page).not.toHaveURL(/settings/);
    await expect(body).toHaveValue("乙的新输入");
    await recover.click();
    await page.getByRole("button", {name: "继续编辑"}).click();
    await expect(body).toHaveValue("乙的新输入");
    await recover.click();
    await page.getByRole("button", {name: "放弃修改"}).click();
    await expect(body).toHaveValue("甲的未保存修改");
    await expect(recover).toHaveCount(0);
    const saved = page.waitForResponse(r => r.request().method() === "PATCH" && r.url() === api + "/api/v2/publications/pub-1");
    await save.click();
    expect((await (await saved).json()).data.content).toBe("甲的未保存修改");
    expect((await (await request.get(api + "/api/v2/publications/pub-2")).json()).data.content).toBe("作业乙正文");
  });

  test("reopening a newer record compares the unsaved revision before any write", async ({page, request}) => {
    await request.post(api + "/api/v2/publications", {data: {subjectId: "math", content: "原始正文"}});
    const writes = [];
    page.on("request", r => { if (r.method() === "PATCH") writes.push(r.url()); });
    await page.goto(origin);
    const nav = page.locator(".teacher-task-nav");
    const card = page.locator(".publication-composer");
    const edit = async content => {
      await page.locator(".publication-list-item").filter({hasText: content}).getByRole("button").last().click();
      await page.getByText("编辑", {exact: true}).click();
    };
    await edit("原始正文");
    await card.locator(".composer-body textarea").first().fill("本机尚未保存");
    await nav.locator("button[value=records]").click();
    await request.post(api + "/__test/concurrent-edit", {data: {id: "pub-1", content: "异地更正"}});
    await request.post(api + "/__test/invalidation-burst");
    await edit("异地更正");
    await expect(card.locator(".conflict-comparison")).toContainText("本机尚未保存");
    await expect(card.locator(".conflict-comparison")).toContainText("异地更正");
    expect(writes).toEqual([]);
  });

  test("late certification cannot reopen a previous teacher's receipt after logout", async ({page, context, request}) => {
    const path = api + "/api/v2/publications";
    const saved = await request.post(path, {data: {subjectId: "math", content: "旧会话正文"}});
    const publication = {...(await saved.json()).data, isCertified: false};
    await page.route(path + "/action-required?*", route => route.fulfill({json: {data: {
      view: "teacher", items: [{id: publication.id, severity: "LOW", reason: "OTHER_UNCERTIFIED", publication}],
      limit: 20, skip: 0, total: 1, summary: {total: 1, other: 1},
    }}}));
    let finish;
    await page.route(path + "/pub-1/certify", route => {
      finish = () => route.fulfill({json: {data: {...publication, revision: 2, isCertified: true}}});
    });
    await page.goto(origin);
    await page.locator(".teacher-action-center").getByText("修改并确认").click();
    const card = page.locator(".publication-composer");
    await card.locator(".composer-body textarea").first().fill("旧会话修改");
    await card.getByText("保存修改并确认", {exact: true}).click();
    await expect.poll(() => Boolean(finish)).toBe(true);
    const other = await context.newPage();
    await other.goto(origin + "/?oobe=1");
    await other.evaluate(() => localStorage.clear());
    await expect(page.getByText("登录教师工作台", {exact: true})).toBeVisible();
    await Promise.all([page.waitForResponse(path + "/pub-1/certify"), finish()]);
    await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
    await expect(page.getByText("作业发布结果", {exact: true})).toHaveCount(0);
    await expect(page.getByText("修改已保存并通过教师确认", {exact: true})).toHaveCount(0);
  });

  test("resuming an edit keeps typed text and follows the latest confirmation choice", async ({page, request}) => {
    const saved = await request.post(api + "/api/v2/publications", {
      data: {title: "等待确认", content: "原始正文", boardDate: "2026-10-03"},
    });
    const publication = {...(await saved.json()).data, isCertified: false};
    await page.route(api + "/api/v2/publications/action-required?*", route => route.fulfill({json: {data: {
      view: "teacher", items: [{id: publication.id, severity: "LOW", reason: "OTHER_UNCERTIFIED", publication}],
      limit: 20, skip: 0, total: 1, summary: {total: 1, other: 1},
    }}}));
    await page.goto(origin);
    const nav = page.locator(".teacher-task-nav");
    const card = page.locator(".publication-composer");
    const editAndConfirm = page.locator(".teacher-action-center").getByText("修改并确认");
    await editAndConfirm.click();
    const body = card.locator(".composer-body textarea").first();
    await body.fill("保留当前输入");
    await nav.locator("button[value=records]").click();
    await page.locator(".teacher-publication-manager .publication-list-item").first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await expect(body).toHaveValue("保留当前输入");
    await expect(card).not.toContainText("保存修改并确认");
    await nav.locator("button[value=actions]").click();
    await editAndConfirm.click();
    await expect(body).toHaveValue("保留当前输入");
    await expect(card).toContainText("保存修改并确认");
  });

  test("initial pending work selects actions, live updates respect manual navigation", async ({page, request}) => {
    let total = 1;
    await page.route(api + "/api/v2/publications/action-required?*", route => {
      const params = new URL(route.request().url()).searchParams;
      const items = total ? [{id: "a", severity: "LOW", reason: "OTHER_UNCERTIFIED",
        publication: {id: "a", content: "仅一项", type: "ASSIGNMENT", boardDate: params.get("boardDate"), updatedAt: new Date()}}] : [];
      return route.fulfill({json: {data: {view: "teacher", items, limit: 20, skip: 0, total, summary: {total, other: total}}}});
    });
    await page.goto(origin);
    await expect(page.locator(".teacher-action-center")).toContainText("仅一项");
    const nav = page.locator(".teacher-task-nav");
    await nav.getByText("发布记录").click();
    for (const count of [0, 1, 0]) {
      total = count;
      await request.post(api + "/__test/invalidation-burst");
      await expect(nav.locator(".v-badge")).toHaveCount(count);
      await expect(page.locator(".teacher-publication-manager")).toBeVisible();
      await expect(page.locator(".teacher-action-center")).toBeHidden();
    }
  });
});
