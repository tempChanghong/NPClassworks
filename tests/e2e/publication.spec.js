import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

async function openRole(browser, role, {time, serviceWorkers = "allow"} = {}) {
  const values = {
    "classworks-v2-oobe": JSON.stringify({version: 1, completed: true, roleHint: role}),
    ...(role === "teacher" ? {"classworks-v2-access-token": "teacher-token", "classworks-v2-refresh-token": "teacher-refresh"}
      : {"classworks-v2-student-selection": JSON.stringify({schoolId: "school", administrativeClassId: "class-a",
        administrativeClassName: "高一一班", courseGroupIds: {}, declinedSubjectIds: []})}),
  };
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, serviceWorkers,
    storageState: {cookies: [], origins: [{origin, localStorage: Object.entries(values).map(([name, value]) => ({name, value}))}]}});
  const page = await context.newPage();
  if (time) await page.clock.install({time});
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin);
  await expect(page.getByRole("button", {name: role === "student" ? /修改选班/ : "账号"}).first()).toBeVisible();
  return {page, context, errors};
}

test.beforeEach(async ({request}) => {
  expect((await request.post(`${origin}/__test/release`, {data: {release: "previous"}})).ok()).toBe(true);
  expect((await request.post(`${api}/__test/reset`)).ok()).toBe(true);
});

async function activateNextRelease(page, request) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await request.post(`${origin}/__test/release`, {data: {release: "next"}});
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect(page.getByRole("button", {name: "立即刷新", exact: true})).toBeVisible();
}

test("batch four: actual PWA update refuses dirty teacher input and a pending save, then refreshes after completion", async ({browser, request}) => {
  const teacher = await openRole(browser, "teacher");
  try {
    const page = teacher.page;
    await page.locator(".v-select").filter({hasText: "科目"}).first().click();
    await page.getByRole("option", {name: "数学", exact: true}).click();
    await page.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
    await page.getByRole("option", {name: /高一一班/}).click();
    await page.keyboard.press("Escape");
    const input = page.getByRole("textbox", {name: "正文 正文", exact: true});
    await input.fill("刷新也不能丢失的教师输入");
    await activateNextRelease(page, request);
    await page.getByRole("button", {name: "立即刷新", exact: true}).click();
    await expect(page.getByText(/教师编辑器中有未保存的内容/)).toBeVisible();
    await expect(input).toHaveValue("刷新也不能丢失的教师输入");
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route(`${api}/api/v2/publications`, async route => {
      if (route.request().method() === "POST") await gate;
      await route.continue();
    });
    await page.getByRole("button", {name: "核对并发布", exact: true}).click();
    await page.getByRole("button", {name: "正式发布", exact: true}).click();
    await page.getByRole("button", {name: "立即刷新", exact: true}).click();
    await expect(page.getByText(/正在保存或载入发布内容/)).toBeVisible();
    release();
    await expect(input).toHaveValue("");
    // Activation can retire a not-yet-imported old result-dialog chunk. The
    // existing resource recovery UI must also allow refresh after durable save.
    const dismiss = page.getByRole("dialog").getByRole("button", {name: /^(完成|暂时关闭)$/});
    await dismiss.click();
    await Promise.all([page.waitForNavigation(), page.getByRole("button", {name: "立即刷新", exact: true}).click()]);
    await expect(page.getByText("刷新也不能丢失的教师输入", {exact: true})).toBeVisible();
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("teacher sees popup setting conflicts before explicitly saving the local choice", async ({browser, request}) => {
  const created = await request.post(`${api}/api/v2/publications`, {data: {
    type: "NOTICE", content: "弹窗开关冲突", priority: "MINOR", contentJson: {popupEnabled: false},
  }});
  const notice = (await created.json()).data;
  const teacher = await openRole(browser, "teacher");
  try {
    const page = teacher.page;
    const row = page.locator(".publication-list-item").filter({hasText: notice.content});
    await row.locator("button").filter({has: page.locator(".mdi-dots-vertical")}).click();
    await page.getByText("编辑", {exact: true}).click();
    const composer = page.locator(".publication-composer");
    await expect(composer).toBeVisible();
    expect((await request.patch(`${api}/api/v2/publications/${notice.id}`, {
      headers: {"If-Match": '"1"'}, data: {contentJson: {popupEnabled: true}},
    })).ok()).toBe(true);
    await composer.getByRole("button", {name: "保存修改", exact: true}).click();
    const difference = composer.locator(".conflict-comparison__row").filter({hasText: "大屏弹窗"});
    await expect(difference).toContainText("服务器：是");
    await expect(difference).toContainText("我的：否");
    await composer.getByRole("button", {name: "以我的输入生成新版本"}).click();
    await page.getByRole("button", {name: "保存新版本", exact: true}).click();
    await expect(composer.getByRole("button", {name: "核对并发布"})).toBeVisible();
    await expect(composer.locator(".conflict-comparison")).toHaveCount(0);
    const saved = (await (await request.get(`${api}/api/v2/publications/${notice.id}`)).json()).data;
    expect(saved.revision).toBe(3);
    expect(saved.contentJson.popupEnabled).toBe(false);
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("teacher expiry status updates while open and existing publication types are locked", async ({browser, request}) => {
  const now = Date.parse("2026-09-09T04:00:00Z");
  for (const [content, expiry] of [["已过期测试通知", now - 60000], ["即将到期测试通知", now + 60000]]) {
    await request.post(`${api}/api/v2/publications`, {data: {type: "NOTICE", content,
      publishAt: new Date(now - 3600000).toISOString(), expiresAt: new Date(expiry).toISOString()}});
  }
  const teacher = await openRole(browser, "teacher", {time: new Date(now)});
  try {
    const page = teacher.page;
    const filters = page.locator(".manager-more-states");
    await filters.locator("summary").click();
    await expect(filters).toContainText("已过期 1");
    await page.clock.fastForward(61000);
    await expect(filters).toContainText("已过期 2");
    await filters.getByText("已过期 2", {exact: true}).click();
    await expect(page.locator(".publication-list-item")).toHaveCount(2);
    const row = page.locator(".publication-list-item").filter({hasText: "已过期测试通知"});
    await row.locator("button").filter({has: page.locator(".mdi-dots-vertical")}).click();
    await page.getByText("编辑", {exact: true}).click();
    const composer = page.locator(".publication-composer");
    await expect(composer.getByRole("button", {name: "作业", exact: true})).toBeDisabled();
    await expect(composer.getByRole("button", {name: "通知", exact: true})).toBeDisabled();
    const warning = composer.locator("summary").filter({hasText: "时间与优先级"});
    await expect(warning).toBeVisible();
    await expect(warning).toContainText("保存后不会显示");
    await composer.getByRole("button", {name: "保存修改", exact: true}).click();
    await expect(page.getByRole("dialog").filter({hasText: "通知发布结果"})).toContainText("已过期");
    await expect(composer.getByRole("button", {name: "通知", exact: true})).toBeEnabled();
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("teacher publishes using the UI and a separate student receives a real Socket.IO invalidation", async ({browser, request}) => {
  const teacher = await openRole(browser, "teacher");
  const student = await openRole(browser, "student");
  try {
    await expect.poll(async () => (await (await request.get(`${api}/__test/state`)).json()).data.roomJoins).toBeGreaterThanOrEqual(2);
    await teacher.page.locator(".v-select").filter({hasText: "科目"}).first().click();
    await teacher.page.getByRole("option", {name: "数学", exact: true}).click();
    await teacher.page.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
    await teacher.page.getByRole("option", {name: /高一一班/}).click();
    await teacher.page.keyboard.press("Escape");
    await teacher.page.getByRole("textbox", {name: "正文 正文", exact: true}).fill("浏览器测试：完成数学第十页");
    await teacher.page.getByRole("button", {name: "核对并发布", exact: true}).click();
    await teacher.page.getByRole("button", {name: "正式发布", exact: true}).click();
    await expect(student.page.getByText("浏览器测试：完成数学第十页", {exact: true})).toBeVisible();
    const state = (await (await request.get(`${api}/__test/state`)).json()).data;
    expect(state.items).toHaveLength(1);
    expect(state.socketEvents).toBe(1);
    expect(teacher.errors).toEqual([]); expect(student.errors).toEqual([]);
  } finally { await teacher.context.close(); await student.context.close(); }
});

test("lazy history and delivery dialogs fetch their data on the first opening", async ({browser, request}) => {
  expect((await request.post(`${api}/api/v2/publications`, {data: {type: "NOTICE", content: "异步弹窗验证通知"}})).ok()).toBe(true);
  const teacher = await openRole(browser, "teacher");
  try {
    const menu = teacher.page.getByRole("button").filter({has: teacher.page.locator(".mdi-dots-vertical")});
    await menu.click();
    const history = teacher.page.waitForResponse(response => new URL(response.url()).pathname.endsWith("/publications/pub-1/revisions"));
    await teacher.page.getByText("版本历史与恢复", {exact: true}).click();
    expect((await history).ok()).toBe(true);
    await expect(teacher.page.getByText("不可删除的版本历史", {exact: true})).toBeVisible();
    await teacher.page.getByRole("button", {name: "关闭", exact: true}).click();
    await menu.click();
    const delivery = teacher.page.waitForResponse(response => response.url().endsWith("/publications/pub-1/screen-deliveries"));
    await teacher.page.getByText("查看大屏送达状态", {exact: true}).click();
    expect((await delivery).ok()).toBe(true);
    await expect(teacher.page.getByText("没有目标班级大屏", {exact: true})).toBeVisible();
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("a legacy oversize notice is editable and explains its NPEduTools delivery status", async ({browser, request}) => {
  const original = "完整正文" + "长".repeat(7996) + "末尾";
  const limit = {
    status: "UNAVAILABLE", reason: "NOTICE_ITEM_LIMIT_EXCEEDED", titleLimit: 160, contentLimit: 8000,
  };
  for (const [title, content] of [["超长旧通知", original], ["一般通知", "普通正文"], ["超长草稿", original]]) {
    expect((await request.post(`${api}/api/v2/publications`, {data: {type: "NOTICE", title, content}})).ok()).toBe(true);
  }
  const teacher = await openRole(browser, "teacher", {serviceWorkers: "block"});
  try {
    const page = teacher.page;
    await page.route(/\/api\/v2\/publications(?:\?.*)?$/, async route => {
      const response = await route.fetch();
      const payload = await response.json();
      const legacy = payload.data.items.find(item => item.id === "pub-1" && item.revision === 1);
      if (legacy) legacy.nativeNoticeDelivery = limit;
      const draft = payload.data.items.find(item => item.id === "pub-3");
      Object.assign(draft, {status: "DRAFT", nativeNoticeDelivery: limit});
      await route.fulfill({response, json: payload});
    });
    let currentRevision = 1;
    await page.route("**/publications/pub-1/screen-deliveries", route => route.fulfill({json: {data: {
      revision: currentRevision,
      ...(currentRevision === 1 ? {nativeNoticeDelivery: limit} : {}),
      screens: [{binding: {id: "screen-a", name: "网页大屏"},
        delivery: {revision: currentRevision, acknowledgedAt: new Date().toISOString()}}],
      npepDevices: [{deviceId: "native-a", name: "课堂设备", className: "测试班",
        receivedAt: null, displayedAt: null, dismissedAt: null},
      {deviceId: "native-b", name: "已有回执的设备", className: "另一班",
        receivedAt: new Date().toISOString(), displayedAt: null, dismissedAt: null}],
    }}}));
    await page.route("**/api/v2/publications/pub-1", route => {
      if (route.request().method() !== "PATCH" || route.request().postDataJSON()?.content?.length <= limit.contentLimit) {
        return route.continue();
      }
      return route.fulfill({status: 422, json: {message: "发布内容无效", details: {
        errors: [{path: "content", code: "NATIVE_NOTICE_CONTENT_TOO_LONG", message: "大屏通知正文最多 8000 个字符，部分表情按 2 个字符计。"}],
      }}});
    });
    await page.getByTitle("刷新发布记录").click();
    const legacyRow = page.locator(".publication-list-item").filter({hasText: "超长旧通知"});
    const normalRow = page.locator(".publication-list-item").filter({hasText: "一般通知"});
    await expect(legacyRow).toContainText("NPEduTools 大屏未投递");
    await expect(normalRow).not.toContainText("NPEduTools 大屏未投递");
    await expect(page.locator(".publication-list-item").filter({hasText: "超长草稿"}))
      .toContainText("发布到 NPEduTools 大屏前需缩短");
    const menu = legacyRow.locator("button").filter({has: page.locator(".mdi-dots-vertical")});
    await menu.click();
    await page.getByText("查看大屏送达状态", {exact: true}).click();
    const delivery = page.getByRole("dialog").filter({hasText: "大屏送达状态"});
    await expect(delivery).toContainText("未投递到 NPEduTools 大屏");
    await expect(delivery).toContainText("当前版本已由大屏确认");
    await expect(delivery).toContainText("已有回执的设备");
    await expect(delivery).not.toContainText("接收：未回执");
    currentRevision = 2;
    await delivery.getByRole("button", {name: "刷新", exact: true}).click();
    await expect(delivery).toContainText("接收：未回执");
    await expect(delivery).not.toContainText("未投递到 NPEduTools 大屏");
    await page.keyboard.press("Escape");
    await expect(delivery).toBeHidden();
    await menu.click();
    await page.getByText("编辑", {exact: true}).click();
    const composer = page.locator(".publication-composer");
    const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
    const save = composer.getByRole("button", {name: "保存修改", exact: true});
    await expect(composer).toContainText("当前版本未投递到 NPEduTools 大屏");
    await expect.poll(async () => await body.inputValue() === original).toBe(true);
    await save.click();
    await expect(composer).toContainText("大屏通知正文最多 8000 个字符");
    await expect.poll(async () => await body.inputValue() === original).toBe(true);
    await body.fill("缩短后的完整通知");
    await save.click();
    await expect(legacyRow).toContainText("版本 2");
    await expect(legacyRow).not.toContainText("NPEduTools 大屏未投递");
    const saved = (await (await request.get(`${api}/api/v2/publications/pub-1`)).json()).data;
    expect(saved.content).toBe("缩短后的完整通知");
    expect(saved.revision).toBe(2);
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("history opens one page, loads older versions and restores one from the last page", async ({browser, request}) => {
  await request.post(`${api}/api/v2/publications`, {data: {content: "历史分页测试"}});
  await request.post(`${api}/__test/history`);
  const teacher = await openRole(browser, "teacher");
  try {
    await teacher.page.getByRole("button").filter({has: teacher.page.locator(".mdi-dots-vertical")}).click();
    await teacher.page.getByText("版本历史与恢复", {exact: true}).click();
    const dialog = teacher.page.getByRole("dialog").filter({hasText: "不可删除的版本历史"});
    await expect(dialog.locator(".history-entry")).toHaveCount(20);
    await dialog.getByRole("button", {name: "加载更早版本"}).click();
    await expect(dialog.locator(".history-entry")).toHaveCount(40);
    await dialog.getByRole("button", {name: "加载更早版本"}).click();
    await expect(dialog.locator(".history-entry")).toHaveCount(45);
    await expect(dialog.getByRole("button", {name: "加载更早版本"})).toHaveCount(0);
    await dialog.locator(".history-entry").last().getByRole("button", {name: "恢复此版本"}).click();
    await expect(dialog.locator(".history-entry")).toHaveCount(20);
    await expect(dialog.getByText("版本 46", {exact: true})).toBeVisible();
    const state = (await (await request.get(`${api}/__test/state`)).json()).data;
    expect(state.historyRequests).toEqual([{limit:20,before:null},{limit:20,before:26},{limit:20,before:6},{limit:20,before:null}]);
    expect(state.items[0].content).toBe("历史正文1");
    expect(teacher.errors).toEqual([]);
  } finally { await teacher.context.close(); }
});

test("offline resource recovery leaves the active PWA and its class selection available", async ({browser}) => {
  const student = await openRole(browser, "student");
  try {
    await expect.poll(() => student.page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cacheNames = () => student.page.evaluate(async () => (await window.caches.keys()).sort());
    const before = await cacheNames();
    expect(before.some(name => name.includes("workbox-precache"))).toBe(true);
    await student.context.setOffline(true);
    await student.page.evaluate(() => {
      const script = document.createElement("script");
      script.src = "/assets/unavailable-recovery-fixture.js";
      document.body.appendChild(script);
    });
    const recovery = student.page.getByRole("dialog").filter({hasText: "新版页面资源载入失败"});
    await recovery.getByRole("button", {name: "清理缓存并重新加载"}).click();
    await expect(student.page.getByText("离线时暂不能清理资源", {exact: true})).toBeVisible();
    await student.page.getByRole("button", {name: "暂时关闭"}).click();
    await expect(student.page.getByText("离线时暂不能清理资源", {exact: true})).toBeHidden();
    expect(await cacheNames()).toEqual(before);
    expect(await student.page.evaluate(() => JSON.parse(localStorage.getItem("classworks-v2-student-selection")).administrativeClassId)).toBe("class-a");
  } finally { await student.context.close(); }
});

test("PWA old tab keeps its draft when the next release retires an unopened async panel", async ({browser, request}) => {
  const {page, context} = await openRole(browser, "teacher");
  try {
    const input = page.getByRole("textbox", {name: "正文 正文", exact: true});
    await input.fill("仍在上个版本中编辑");
    await activateNextRelease(page, request);
    await context.setOffline(true);
    await page.getByRole("button", {name: "复用历史作业"}).click();
    const recovery = page.getByRole("dialog").filter({hasText: "新版页面资源载入失败"});
    await expect(recovery).toBeVisible();
    await recovery.getByRole("button", {name: "重新加载", exact: true}).click();
    await expect(page.getByRole("dialog").getByText(/教师编辑器中有未保存的内容/)).toBeVisible();
    await page.getByRole("button", {name: "暂时关闭"}).click();
    await expect(input).toHaveValue("仍在上个版本中编辑");
    await expect(page.locator("html")).toHaveAttribute("data-e2e-release", "previous");
  } finally { await context.close(); }
});

test("PWA keeps core pages offline and downloads legacy management only on demand", async ({browser}) => {
  const {page, context} = await openRole(browser, "teacher");
  try {
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const cached = () => page.evaluate(async () => {
      const keys = await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()));
      return keys.flat().map(request => new URL(request.url).pathname);
    });
    const before = await cached();
    expect(before.some(path => path.includes("LegacySchoolManagement"))).toBe(false);
    expect(before.some(path => path.endsWith(".woff2"))).toBe(true);
    await context.setOffline(true);
    await page.goto("/settings?section=device");
    const icon = page.locator(".mdi-cached").first();
    await expect(icon).toBeVisible();
    expect(await icon.evaluate(async element => {
      const glyph = window.getComputedStyle(element, "::before").content;
      const fonts = await document.fonts.load('24px "Material Design Icons"', glyph.slice(1, -1));
      return glyph !== "none" && fonts.some(font => font.status === "loaded");
    })).toBe(true);
    await page.getByRole("button", {name: "清理缓存", exact: true}).click();
    await expect(page.getByText(/请联网后再清理缓存/)).toBeVisible();
    expect((await cached()).sort()).toEqual(before.sort());
    await page.goto("/classworks-admin?access=1");
    const recovery = page.getByRole("dialog").filter({hasText: "新版页面资源载入失败"});
    await expect(recovery).toBeVisible();
    await context.setOffline(false);
    await Promise.all([page.waitForNavigation(), recovery.getByRole("button", {name: "重新加载", exact: true}).click()]);
    await expect.poll(async () => (await cached()).some(path => /LegacySchoolManagement-.*\.js$/.test(path))).toBe(true);
    expect((await cached()).some(path => path.includes("/api/"))).toBe(false);
  } finally { await context.close(); }
});

test("PWA sign-out never restores teacher publications from worker caches", async ({browser, request}) => {
  await request.post(api + "/api/v2/publications", {data: {title: "退出前的记录", content: "仅供教师查看", boardDate: "2026-10-03"}});
  const {page, context} = await openRole(browser, "teacher");
  try {
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(page.getByText("退出前的记录", {exact: true}).first()).toBeVisible();
    await page.getByRole("button", {name: "账号", exact: true}).first().click();
    await page.getByText("退出教师账号", {exact: true}).click();
    await expect(page.getByText("退出前的记录", {exact: true})).toHaveCount(0);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText("登录教师工作台", {exact: true}).first()).toBeVisible();
    await expect(page.getByText("退出前的记录", {exact: true})).toHaveCount(0);
    expect(await page.evaluate(async () => {
      for (const name of await caches.keys()) {
        if ((await (await caches.open(name)).keys()).some(request => new URL(request.url).pathname.startsWith("/api/"))) return true;
      }
      return false;
    })).toBe(false);
  } finally { await context.close(); }
});

test("student survives repeated transport loss and browser freezing without accumulating subscriptions or missing updates", async ({browser, request}) => {
  test.setTimeout(120000);
  const student = await openRole(browser, "student");
  const cdp = await student.context.newCDPSession(student.page);
  const state = async () => (await (await request.get(`${api}/__test/state`)).json()).data;
  try {
    await expect.poll(async () => (await state()).classroomSubscribers).toBe(1);
    // Let initial bootstrap/connect refreshes finish before measuring steady state.
    await student.page.waitForTimeout(600);
    for (let cycle = 1; cycle <= 8; cycle++) {
      const freeze = cycle % 2 === 0;
      await student.context.setOffline(true);
      if (freeze) await cdp.send("Page.setWebLifecycleState", {state: "frozen"});
      expect((await request.post(`${api}/__test/drop-connections`)).ok()).toBe(true);
      await expect.poll(async () => (await state()).connections).toBe(0);
      const disconnected = await state();
      expect(disconnected.classroomSubscribers).toBe(0);
      const content = `第 ${cycle} 次断线期间的新作业`;
      const published = await request.post(`${api}/api/v2/publications`, {data: {content}});
      expect(published.ok()).toBe(true);
      const item = (await published.json()).data;
      if (freeze) await cdp.send("Page.setWebLifecycleState", {state: "active"});
      await student.context.setOffline(false);
      await expect.poll(async () => (await state()).classroomSubscribers).toBe(1);
      await expect(student.page.getByText(content, {exact: true})).toBeVisible();
      await student.page.waitForTimeout(600);
      const recovered = await state();
      expect(recovered.connections).toBe(1);
      expect(recovered.roomJoins - disconnected.roomJoins).toBe(1);
      // Online recovery and a later Socket.IO connect may each request a fresh
      // snapshot. Neither count should grow with successive reconnect cycles.
      expect(recovered.studentFeedRequests - disconnected.studentFeedRequests).toBeGreaterThanOrEqual(1);
      expect(recovered.studentFeedRequests - disconnected.studentFeedRequests).toBeLessThanOrEqual(2);
      const edited = `第 ${cycle} 次恢复后的最新版`;
      expect((await request.post(`${api}/__test/concurrent-edit`, {data: {id: item.id, content: edited}})).ok()).toBe(true);
      expect((await request.post(`${api}/__test/invalidation-burst`)).ok()).toBe(true);
      await expect(student.page.getByText(edited, {exact: true})).toBeVisible();
      await student.page.waitForTimeout(350);
      expect((await state()).studentFeedRequests - recovered.studentFeedRequests).toBe(1);
    }
    expect(student.errors).toEqual([]);
  } finally {
    await cdp.send("Page.setWebLifecycleState", {state: "active"}).catch(() => {});
    await student.context.close();
  }
  // Polling transports may require the normal Socket.IO heartbeat timeout after
  // their browser disappears; do not forcibly clear the server for this assertion.
  await expect.poll(async () => (await state()).connections, {timeout: 50000}).toBe(0);
  expect((await state()).classroomSubscribers).toBe(0);
});
