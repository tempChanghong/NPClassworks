import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

async function openRole(browser, role) {
  const values = {
    "classworks-v2-oobe": JSON.stringify({version: 1, completed: true, roleHint: role}),
    "classworks-v2-access-token": "teacher-token", "classworks-v2-refresh-token": "teacher-refresh",
  };
  const context = await browser.newContext({serviceWorkers: "block", storageState: {cookies: [], origins: [
    {origin, localStorage: Object.entries(values).map(([name, value]) => ({name, value}))},
  ]}});
  return {context, page: await context.newPage()};
}

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  await request.post(`${api}/__test/reset`);
});

test("offline unfavorite survives browser reload and preserves another device's addition", async ({browser}) => {
  const {context, page} = await openRole(browser, "teacher");
  const favorite = {type: "ASSIGNMENT", subjectId: "math", targetWorkspaceIds: ["class-a"], savedAt: "2026-09-10T00:00:00Z"};
  const otherFavorite = {type: "NOTICE", subjectId: null, targetWorkspaceIds: ["class-a"], savedAt: "2026-09-10T01:00:00.000Z"};
  let remote = {favorites: [favorite], recent: []}, unavailable = false, failedRequests = 0;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.route(`${api}/accounts/preferences/teacher-targets`, async route => {
      if (unavailable) { failedRequests++; return route.abort("internetdisconnected"); }
      if (route.request().method() === "PUT") remote = route.request().postDataJSON().preferences;
      return route.fulfill({json: {data: {preferences: remote}}});
    });
    await page.goto(origin);
    const composer = page.locator(".publication-composer");
    const selectMath = async () => {
      await composer.locator(".composer-target-tools summary").click();
      await composer.locator(".v-select").filter({hasText: "科目"}).click();
      await page.getByRole("option", {name: "数学", exact: true}).click();
      await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
      await page.getByRole("option", {name: /高一一班/}).click();
      await page.keyboard.press("Escape");
    };
    await selectMath();
    unavailable = true;
    await composer.getByRole("button", {name: "取消收藏当前目标", exact: true}).click();
    await expect.poll(() => failedRequests).toBeGreaterThan(0);
    await expect(composer.getByRole("button", {name: "收藏当前目标组合", exact: true})).toBeVisible();
    // Reload with the preference endpoint still offline: the local removal is durable.
    await page.reload();
    await selectMath();
    await expect(composer.getByRole("button", {name: "收藏当前目标组合", exact: true})).toBeVisible();
    remote.favorites.push(otherFavorite);
    unavailable = false;
    await page.reload();
    await selectMath();
    await expect(composer.getByRole("button", {name: "收藏当前目标组合", exact: true})).toBeVisible();
    await expect.poll(() => remote.favorites).toEqual([otherFavorite]);
    await composer.getByRole("button", {name: "通知", exact: true}).click();
    await expect(composer.getByRole("button", {name: "取消收藏当前目标", exact: true})).toBeVisible();
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

for (const switchEditor of [false, true]) {
  test(`teacher delayed save preserves ${switchEditor ? "another publication's" : "the same publication's"} later input`, async ({browser, request}) => {
    for (const title of ["隔离测试A", "隔离测试B"]) {
      await request.post(`${api}/api/v2/publications`, {data: {type: "ASSIGNMENT", subjectId: "math", targetWorkspaceIds: ["class-a"],
        title, content: `${title}正文`, status: "PUBLISHED", priority: "NORMAL"}});
    }
    const {context, page} = await openRole(browser, "teacher");
    let release = () => {}, started = false;
    const gate = new Promise(resolve => { release = resolve; });
    try {
      await page.route(`${api}/api/v2/publications/pub-1`, async route => {
        if (route.request().method() === "PATCH" && !started) {
          started = true;
          await gate;
        }
        await route.continue();
      });
      await page.goto(origin);
      const composer = page.locator(".publication-composer");
      const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
      const edit = async title => {
        await page.locator(".publication-list-item").filter({hasText: title}).getByRole("button").last().click();
        await page.getByText("编辑", {exact: true}).click();
        await expect(body).toHaveValue(`${title}正文`);
      };
      await edit("隔离测试A");
      await body.fill("A本次提交");
      await composer.getByRole("button", {name: "保存修改", exact: true}).click();
      await expect.poll(() => started).toBe(true);
      if (switchEditor) await edit("隔离测试B");
      await body.fill("之后输入，仍需保存");
      release();
      await expect(composer.getByRole("button", {name: "保存修改", exact: true})).toBeEnabled();
      await expect(body).toHaveValue("之后输入，仍需保存");
      await expect(page.getByRole("dialog")).not.toBeVisible();
      let items = (await (await request.get(`${api}/__test/state`)).json()).data.items;
      expect(items[0].content).toBe("A本次提交");
      expect(items[1].content).toBe("隔离测试B正文");
      await page.getByRole("button", {name: "知道了", exact: true}).click();
      await composer.getByRole("button", {name: "保存修改", exact: true}).click();
      await expect.poll(async () => {
        items = (await (await request.get(`${api}/__test/state`)).json()).data.items;
        return items[switchEditor ? 1 : 0].content;
      }).toBe("之后输入，仍需保存");
      expect(items[switchEditor ? 1 : 0].revision).toBe(switchEditor ? 2 : 3);
    } finally { release(); await context.close(); }
  });
}

for (const [button, status] of [["保存草稿", "DRAFT"], ["核对并发布", "PUBLISHED"]]) {
  test(`${status}: empty publication time is explained, preserves input and allows correction`, async ({browser, request}) => {
    const {context, page} = await openRole(browser, "teacher");
    try {
      await page.goto(origin);
      const composer = page.locator(".publication-composer");
      await composer.locator(".v-select").filter({hasText: "科目"}).click();
      await page.getByRole("option", {name: "数学", exact: true}).click();
      await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
      await page.getByRole("option", {name: /高一一班/}).click();
      await page.keyboard.press("Escape");
      const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
      await body.fill("时间填错也应保留的作业正文");
      await composer.locator("summary").filter({hasText: "时间与优先级"}).click();
      const time = composer.locator('input[type="datetime-local"]').first();
      await time.fill("");
      await composer.getByRole("button", {name: button, exact: true}).click();
      await expect(composer).toContainText("请填写有效的发布时间");
      await expect(body).toHaveValue("时间填错也应保留的作业正文");
      expect((await (await request.get(`${api}/__test/state`)).json()).data.items).toHaveLength(0);
      await time.fill("2026-09-09T08:30");
      const saved = page.waitForResponse(response => response.url() === `${api}/api/v2/publications`
        && response.request().method() === "POST");
      await composer.getByRole("button", {name: button, exact: true}).click();
      if (status === "PUBLISHED") await page.getByRole("button", {name: "正式发布", exact: true}).click();
      const response = await saved;
      expect(response.ok()).toBe(true);
      expect(response.request().postDataJSON().status).toBe(status);
      await expect(body).toHaveValue("");
      const items = (await (await request.get(`${api}/__test/state`)).json()).data.items;
      expect(items).toHaveLength(1);
      expect(items[0].content).toBe("时间填错也应保留的作业正文");
    } finally { await context.close(); }
  });
}

test("published homework succeeds even when saving recent targets exceeds local storage quota", async ({browser, request}) => {
  const {context, page} = await openRole(browser, "teacher");
  try {
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (String(key).startsWith("classworks-v2-teacher-targets:")) throw new window.DOMException("Quota exceeded", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await page.goto(origin);
    const composer = page.locator(".publication-composer");
    await composer.locator(".v-select").filter({hasText: "科目"}).click();
    await page.getByRole("option", {name: "数学", exact: true}).click();
    await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
    await page.getByRole("option", {name: /高一一班/}).click();
    await page.keyboard.press("Escape");
    const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
    await body.fill("偏好存储失败也必须正常发布");
    await composer.getByRole("button", {name: "核对并发布", exact: true}).click();
    await page.getByRole("button", {name: "正式发布", exact: true}).click();
    await expect(body).toHaveValue("");
    await expect(page.getByRole("button", {name: "知道了", exact: true})).toBeVisible();
    const items = (await (await request.get(`${api}/__test/state`)).json()).data.items;
    expect(items).toHaveLength(1);
    expect(items[0].content).toBe("偏好存储失败也必须正常发布");
  } finally { await context.close(); }
});

test("opening settings during a pending favorite sync recovers and manual sync remains usable", async ({browser}) => {
  const {context, page} = await openRole(browser, "teacher");
  let release = () => {}, block = false, started = false, writes = 0;
  const gate = new Promise(resolve => { release = resolve; });
  let remote = {favorites: [], recent: []};
  try {
    await page.route(`${api}/accounts/preferences/teacher-targets`, async route => {
      if (route.request().method() === "GET" && block) {
        block = false; started = true; await gate;
      }
      if (route.request().method() === "PUT") { remote = route.request().postDataJSON().preferences; writes++; }
      await route.fulfill({json: {data: {preferences: remote}}});
    });
    await page.goto(origin);
    const composer = page.locator(".publication-composer");
    await composer.locator(".v-select").filter({hasText: "科目"}).click();
    await page.getByRole("option", {name: "数学", exact: true}).click();
    await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
    await page.getByRole("option", {name: /高一一班/}).click();
    await page.keyboard.press("Escape");
    block = true;
    await composer.locator(".composer-target-tools summary").click();
    await composer.getByRole("button", {name: "收藏当前目标组合", exact: true}).click();
    await expect.poll(() => started).toBe(true);
    const profile = page.waitForResponse(response => response.url() === `${api}/accounts/profile`);
    await page.getByRole("button", {name: "设置", exact: true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "放弃修改"}).click();
    await profile;
    release();
    // Teacher settings should load its own context without requesting student selection.
    await expect(page.getByRole("dialog").filter({hasText: "选择我的班级"})).toHaveCount(0);
    await page.locator(".settings-nav").getByText("教师账号", {exact: true}).click();
    const sync = page.getByRole("button", {name: "立即同步", exact: true});
    await expect(sync).toBeEnabled();
    await expect.poll(() => remote.favorites.length).toBe(1);
    const before = writes;
    await sync.click();
    await expect.poll(() => writes).toBeGreaterThan(before);
    await expect(sync).toBeEnabled();
  } finally { release(); await context.close(); }
});
