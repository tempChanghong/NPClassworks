import {test, expect} from "@playwright/test";
import {api, origin} from "./environment.js";

test.use({viewport: {width: 390, height: 844}, serviceWorkers: "block",
  storageState: {cookies: [], origins: [{origin, localStorage: [
    {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "student"})},
    {name: "classworks-v2-student-selection", value: JSON.stringify({
      schoolId: "school", administrativeClassId: "class-a", courseGroupIds: {}, declinedSubjectIds: [],
    })},
    {name: "classworks-v2-access-token", value: "teacher-token"},
    {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
  ]}]},
});

test.beforeEach(async ({request}) => {
  await request.post(origin + "/__test/release", {data: {release: "previous"}});
  await request.post(api + "/__test/reset");
});

function requests(page) {
  const paths = [];
  page.on("request", request => {
    if (request.method() !== "OPTIONS") paths.push(new URL(request.url()).pathname);
  });
  return paths;
}

test("confirming the same class finishes onboarding and drops an obsolete role on reload", async ({page}) => {
  let offline = true;
  await page.route(api + "/api/v2/catalog/terms/current?**", route => offline
    ? route.fulfill({status: 503, json: {message: "暂时无法加载学期"}}) : route.continue());
  await page.goto(origin + "/?oobe=1&mode=teacher&keep=1");
  await page.getByRole("button", {name: /学生看作业/}).click();
  const retry = page.getByRole("button", {name: "重新核对", exact: true});
  await expect(retry).toBeVisible();
  offline = false;
  await retry.click();
  await page.getByRole("dialog").getByRole("button", {name: "保存并查看作业"}).click();
  await expect(page).toHaveURL(origin + "/?keep=1");
  await page.reload();
  await expect(page.locator(".oobe-shell")).toHaveCount(0);
  await expect(page.locator(".student-empty-state")).toBeVisible();
});

test("manual homework refresh retries a failed catalog check before reading the saved class", async ({page}) => {
  let offline = true;
  const paths = requests(page);
  // Keep reconnect and timer retries from masking an inert manual action.
  await page.addInitScript(() => Object.defineProperty(navigator, "onLine", {value: false}));
  await page.route("**/socket.io/**", route => route.abort());
  await page.routeWebSocket("**/socket.io/**", socket => socket.close());
  await page.route(api + "/api/v2/catalog/terms/current?**", route => offline
    ? route.fulfill({status: 503, json: {message: "暂时无法加载学期"}}) : route.continue());
  await page.goto(origin + "/?mode=student");
  const retry = page.getByRole("button", {name: "重新核对", exact: true});
  await expect(retry).toBeVisible();
  expect(paths).not.toContain("/api/v2/publications/feed");
  offline = false;
  await page.getByRole("button", {name: "更多", exact: true}).click();
  await page.getByText("刷新作业", {exact: true}).click();
  await expect(page.locator(".student-empty-state")).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(paths).toContain("/api/v2/publications/feed");
});

test("first selection retries missing schools and course options without reopening the dialog", async ({page}) => {
  await page.addInitScript(() => localStorage.clear());
  let empty = true, offline = true;
  await page.route(api + "/api/v2/catalog/schools", route => empty
    ? route.fulfill({json: {data: []}}) : route.continue());
  await page.route(api + "/api/v2/catalog/administrative-classes/class-a/course-options", route => offline
    ? route.fulfill({status: 503, json: {message: "走班查询失败"}}) : route.continue());
  await page.goto(origin + "/?mode=student");
  const dialog = page.getByRole("dialog");
  const retry = dialog.getByRole("button", {name: "重新加载"});
  await expect(retry).toBeVisible();
  empty = false;
  await retry.click();
  await dialog.locator(".v-select").filter({hasText: "行政班"}).locator(".v-field").click();
  await page.getByRole("option", {name: "高一一班"}).click();
  const save = dialog.getByRole("button", {name: "保存并查看作业"});
  await expect(retry).toBeVisible();
  await expect(save).toBeDisabled();
  offline = false;
  await retry.click();
  await save.click();
  await expect(dialog).not.toBeVisible();
});

test("student startup and resume skip teacher APIs even with a saved teacher session", async ({page}) => {
  const paths = requests(page);
  await page.goto(origin);
  await expect(page.locator(".student-empty-state")).toBeVisible();
  const feed = "/api/v2/publications/feed";
  const count = () => paths.filter(path => path === feed).length;
  const before = count();
  await page.evaluate(() => window.dispatchEvent(new window.Event("online")));
  await expect.poll(count).toBeGreaterThan(before);
  expect(paths).not.toContain("/accounts/profile");
  expect(paths).not.toContain("/accounts/oauth/providers");
  expect(paths).not.toContain("/api/v2/publications");
  expect(paths).not.toContain("/api/v2/publications/action-required");
  await page.locator(".classworks-mode-nav button[value=teacher]").click();
  await expect(page.locator(".teacher-task-nav")).toBeVisible();
  await expect.poll(() => paths).toContain("/api/v2/publications");
});

test("teacher can type before rules and history arrive, and save once rules are known", async ({page}) => {
  const paths = requests(page);
  let releaseRules, releaseHistory;
  const rules = new Promise(resolve => { releaseRules = resolve; });
  const history = new Promise(resolve => { releaseHistory = resolve; });
  await page.route(api + "/api/v2/publications?**", async route => { await history; await route.continue(); });
  await page.route(api + "/api/v2/catalog/schools/*/homework-settings", async route => {
    await rules;
    await route.continue();
  });
  try {
    await page.goto(origin + "/?mode=teacher");
    await page.locator(".teacher-task-nav button[value=compose]").click();
    const composer = page.locator(".publication-composer");
    const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
    await body.fill("保留正在输入的正文");
    const save = composer.getByRole("button", {name: "保存草稿", exact: true});
    await expect(save).toBeDisabled();
    releaseRules();
    await expect(save).toBeEnabled();
    expect(paths).toContain("/api/v2/publications");
    expect(paths.some(path => path.includes("student-selection") || path.endsWith("/feed"))).toBe(false);
    releaseHistory();
    await expect(body).toHaveValue("保留正在输入的正文");
  } finally { releaseRules(); releaseHistory(); }
});

test("a late student validation cannot trigger a feed read after switching to teacher", async ({page}) => {
  const paths = requests(page);
  const validation = api + "/api/v2/catalog/administrative-classes/class-a/student-selection/validate";
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(validation, async route => { await gate; await route.continue(); });
  try {
    await page.goto(origin);
    await expect.poll(() => paths).toContain(new URL(validation).pathname);
    const teacherList = response => response.request().method() === "GET" &&
      response.url().split("?")[0] === api + "/api/v2/publications";
    const initialList = page.waitForResponse(teacherList);
    await page.locator(".classworks-mode-nav button[value=teacher]").click();
    await expect(page.locator(".teacher-task-nav")).toBeVisible();
    expect((await initialList).ok()).toBe(true);
    const response = page.waitForResponse(res => res.url() === validation && res.request().method() !== "OPTIONS");
    release();
    await response;
    // Arm the listener first: a fast reconnect can finish before evaluate resolves.
    const [refreshed] = await Promise.all([
      page.waitForResponse(teacherList),
      page.evaluate(() => window.dispatchEvent(new window.Event("online"))),
    ]);
    expect(refreshed.ok()).toBe(true);
    expect(paths).not.toContain("/api/v2/publications/feed");
    await page.locator(".classworks-mode-nav button[value=student]").click();
    await expect(page.locator(".student-empty-state")).toBeVisible();
  } finally { release(); }
});

test("a rejected teacher session restores the school and OAuth login choices", async ({page}) => {
  await page.route(api + "/accounts/profile", route => route.fulfill({status: 403, json: {message: "拒绝访问"}}));
  await page.route(api + "/api/v2/catalog/schools", route => route.fulfill({json: {data: [
    {id: "school", name: "学校登录测试", teacherAuthMode: "OAUTH_EMAIL"},
  ]}}));
  await page.route(api + "/accounts/oauth/providers", route =>
    route.fulfill({json: {data: [{id: "school", displayName: "统一认证"}]}}));
  await page.goto(origin + "/?mode=teacher");
  await expect(page.getByText("登录教师工作台", {exact: true})).toBeVisible();
  await expect(page.getByRole("button", {name: "使用 统一认证 登录"})).toBeVisible();
  await expect(page.locator(".teacher-task-nav")).toHaveCount(0);
});

test("forced onboarding loads the school picker without restoring either role", async ({page}) => {
  const paths = requests(page);
  await page.goto(origin + "/?oobe=1");
  await expect(page.locator(".oobe-shell")).toBeVisible();
  await expect.poll(() => paths).toContain("/api/v2/catalog/schools");
  expect(paths).not.toContain("/accounts/profile");
  expect(paths).not.toContain("/api/v2/publications/feed");
  await page.getByText("学生看作业", {exact: true}).click();
  await expect(page.getByRole("dialog").filter({hasText: "选择我的班级"})).toBeVisible();
});

test("first selection returns to roles and keeps confirmation reachable with eight streamed subjects", async ({page}, testInfo) => {
  await page.setViewportSize({width: 320, height: 568});
  await page.addInitScript(() => localStorage.clear());
  await page.route(api + "/api/v2/catalog/schools", route => route.fulfill({json: {data: [{id: "school", name: "示例学校"}]}}));
  await page.route(api + "/api/v2/catalog/workspaces?**", route => route.fulfill({json: {data: [{id: "class-a", type: "ADMIN_CLASS", name: "一班"}]}}));
  await page.route(api + "/api/v2/catalog/administrative-classes/class-a/course-options", route => route.fulfill({json: {data: {
    administrativeClass: {id: "class-a", name: "一班"},
    subjects: Array.from({length: 8}, (_, i) => ({
      subject: {id: "s" + i, name: "选科" + i}, requiresCourseGroupSelection: true,
      courseGroups: [{id: "g" + i, name: "教学班" + i}],
    })),
  }}}));
  await page.goto(origin);
  const student = page.getByRole("button", {name: /学生看作业/});
  await expect(page.getByRole("button", {name: /教师工作台/})).toBeInViewport({ratio: 1});
  await expect(page.locator(".md3-enter-active")).toHaveCount(0);
  await page.screenshot({path: testInfo.outputPath("welcome.png")});
  const dialog = page.getByRole("dialog");
  for (const escape of [true, false]) {
    await student.click();
    const back = dialog.getByRole("button", {name: "返回选择身份"});
    await expect(back).toBeVisible();
    if (escape) await page.keyboard.press("Escape");
    else await back.click();
    await expect(student).toBeVisible();
  }
  await student.click();
  await dialog.locator(".v-select").filter({hasText: "行政班"}).locator(".v-field").click();
  await page.getByRole("option", {name: "一班"}).click();
  await expect(dialog.locator(".selection-actions")).toContainText("选科0");
  const save = dialog.getByRole("button", {name: "保存并查看作业"});
  await expect(save).toBeDisabled();
  for (const [width, height] of [[320, 568], [640, 360], [390, 844]]) {
    await page.setViewportSize({width, height});
    if (width === 390) await page.evaluate(() => { document.documentElement.style.fontSize = "125%"; });
    await dialog.locator(".v-select").last().scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport({ratio: 1});
    await expect(dialog.locator(".v-select").last()).toBeInViewport();
    await page.screenshot({path: testInfo.outputPath("select-" + width + ".png")});
  }
});
