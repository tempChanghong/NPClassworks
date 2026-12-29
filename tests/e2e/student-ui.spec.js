import {test, expect} from "@playwright/test";
import {api, origin} from "./environment.js";

const date = "2026-10-03";
const fixed = new Date("2026-10-03T08:00:00+08:00");
const subjects = ["语文", "数学", "英语", "物理", "化学", "生物"]
  .map((name, index) => ({id: `subject-${index}`, name, code: `S${index}`}));
const school = {id: "school", code: "E2E", name: "示例中学", teacherAuthMode: "PERSONAL_PIN"};
const classroom = {
  id: "class-a", code: "C1", name: "高一（1）班", type: "ADMIN_CLASS",
  subjectRules: subjects.map(subject => ({subjectId: subject.id, deliveryMode: "ADMIN_CLASS"})),
};

async function seedBoard(request, {missingSubject = ""} = {}) {
  await request.post(`${api}/__test/reset`);
  for (const subject of subjects) {
    if (subject.name === missingSubject) continue;
    const response = await request.post(`${api}/api/v2/publications`, {data: {
      boardDate: date, subjectId: subject.id, title: `${subject.name}今日练习`,
      content: `完成${subject.name}练习，订正错题并写出步骤。`,
      contentJson: subject.name === "数学"
        ? {preparation: {date: "2026-10-04", text: "直尺、草稿本"}} : null,
      publishAt: "2026-10-01T00:00:00Z",
    }});
    expect(response.ok()).toBe(true);
    const publication = (await response.json()).data;
    const update = await request.patch(`${api}/api/v2/publications/${publication.id}`, {
      headers: {"If-Match": '"1"'}, data: {subject, subjectId: subject.id, isCertified: true},
    });
    expect(update.ok()).toBe(true);
  }
}

async function openBoard(browser, width, height, {empty = false, settings = null, feedRoute} = {}) {
  const storage = {
    "classworks-v2-oobe": JSON.stringify({version: 1, completed: true, roleHint: "student"}),
    "classworks-v2-screen-display:old": JSON.stringify({columns: 1, fontScale: 200}),
    "classworks-v2-student-selection": JSON.stringify({
      schoolId: school.id, administrativeClassId: classroom.id,
      administrativeClassName: classroom.name, courseGroupIds: {}, declinedSubjectIds: [],
    }),
    ...(settings ? {Classworks_settings: JSON.stringify(settings)} : {}),
  };
  const context = await browser.newContext({
    viewport: {width, height}, serviceWorkers: "block", timezoneId: "Asia/Shanghai",
    hasTouch: true, isMobile: true,
    storageState: {cookies: [], origins: [{origin, localStorage: Object.entries(storage)
      .map(([name, value]) => ({name, value}))}]},
  });
  const reply = (route, data) => route.fulfill({json: {data}});
  if (feedRoute) await context.route(`${api}/api/v2/publications/feed?**`, feedRoute);
  await context.route(`${api}/api/v2/catalog/schools`, route => reply(route, [school]));
  await context.route(`${api}/api/v2/catalog/subjects?**`, route => reply(route, subjects));
  await context.route(`${api}/api/v2/catalog/workspaces?**`, route => reply(route, [classroom]));
  await context.route(`${api}/api/v2/catalog/administrative-classes/class-a/course-options`, route => reply(route, {
    administrativeClass: classroom,
    subjects: subjects.map(subject => ({
      subject, deliveryMode: "ADMIN_CLASS", courseGroups: [], requiresSelection: false,
    })),
  }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(fixed);
  await page.goto(origin);
  await page.locator(empty ? ".student-empty-state" : ".publication-card").first().waitFor();
  return {context, page, errors};
}

test("student reads 105 assignments in batches with global filters, completion and export", async ({browser, request}) => {
  await seedBoard(request);
  const rows = Array.from({length: 105}, (_, i) => {
    const subject = subjects[i === 104 ? 1 : 0];
    return {id: "paper-" + String(i).padStart(3, "0"), subjectId: subject.id, subject, revision: 1,
      status: "PUBLISHED", type: "ASSIGNMENT", boardDate: date, isCertified: true, priority: i === 104 ? "MINOR" : "NORMAL",
      content: "测试习题第" + i + "份", publishAt: fixed.toISOString(), updatedAt: fixed.toISOString(),
      targets: [{workspaceId: classroom.id, workspace: classroom}]};
  });
  const requests = [];
  const feedRoute = async route => {
    const query = new URL(route.request().url()).searchParams;
    const ids = query.get("detailIds")?.split(",");
    if (ids) {
      requests.push(ids);
      return route.fulfill({json: {data: {items: rows.filter(row => ids.includes(row.id)).reverse()}}});
    }
    expect(query.get("studentView")).toBe("summary");
    const start = query.get("afterId") ? 100 : 0;
    const items = rows.slice(start, start + 100).map(row => ({...row, content: undefined, summaryOnly: true}));
    return route.fulfill({json: {data: {items, generatedAt: fixed.toISOString(), nextAfterId: start ? null : items.at(-1).id}}});
  };
  const {page, context, errors} = await openBoard(browser, 390, 844, {feedRoute});
  try {
    const cards = page.locator(".publication-card");
    await expect(cards).toHaveCount(24);
    expect(requests.map(batch => batch.length)).toEqual([24]);
    await page.getByRole("button", {name: /加载更多/}).click();
    await expect(cards).toHaveCount(48);
    expect(requests.flat()).not.toContain("paper-104");
    await page.locator(".student-filter-disclosure > summary").click();
    await page.locator(".feed-control-select").first().click();
    await page.getByRole("option", {name: "数学"}).click();
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("测试习题第104份");
    expect(requests.at(-1)).toEqual(["paper-104"]);
    await cards.getByRole("button", {name: "标记完成"}).click();
    await expect(page.locator(".student-filter-disclosure > summary")).toContainText("本机已完成 1/105");
    await page.getByRole("button", {name: "更多", exact: true}).click();
    await page.getByText("复制文字清单", {exact: true}).click();
    const preview = page.locator(".homework-print-dialog textarea").first();
    await expect(preview).toHaveValue(/测试习题第104份/);
    await expect(preview).toHaveValue(/测试习题第90份/);
    expect(requests.every(batch => batch.length <= 24)).toBe(true);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});

test("student mobile reaches homework and retains tools and completion", async ({browser, request}) => {
  await seedBoard(request);
  const {context, page, errors} = await openBoard(browser, 390, 844);
  try {
    await expect(page.locator(".publication-card")).toHaveCount(6);
    await expect(page.locator(".selection-summary__description")).toHaveText("全科随行政班");
    await expect(page.locator(".student-mobile-context .preparation-summary")).toContainText("需带物品");
    await expect.poll(() => page.locator(".publication-card").first()
      .evaluate(element => Math.round(element.getBoundingClientRect().top))).toBeLessThan(430);
    await expect(page.getByRole("button", {name: "看作业"})).toBeVisible();

    await page.getByRole("button", {name: "更多"}).click();
    await expect(page.getByText("一周总览", {exact: true})).toBeVisible();
    await expect(page.getByText("打印清单", {exact: true})).toBeVisible();
    await page.getByText("一周总览", {exact: true}).click();
    await expect(page.locator(".homework-week-dialog")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", {name: "更多"}).click();
    await page.getByText("复制文字清单", {exact: true}).click();
    await expect(page.getByRole("dialog").filter({hasText: "作业清单预览"}))
      .toContainText("文字清单预览");
    await page.keyboard.press("Escape");

    await page.locator(".student-filter-disclosure > summary").click();
    await expect(page.locator(".student-filter-disclosure")).toHaveAttribute("open", "");
    await expect(page.locator(".feed-control-select").first()).toBeVisible();
    await page.locator(".student-filter-disclosure > summary").click();

    await page.locator(".publication-card").first().getByRole("button", {name: "标记完成"}).click();
    await expect(page.locator(".student-filter-disclosure > summary")).toContainText("本机已完成 1/6");
    await page.reload();
    await expect(page.locator(".student-filter-disclosure > summary")).toContainText("本机已完成 1/6");

    await page.locator(".subject-status-summary").click();
    await expect(page.locator(".subject-status--compact")).toContainText("6 项有作业");
    await page.setViewportSize({width: 320, height: 720});
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole("button", {name: "看作业"})).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("student mobile surfaces an unentered subject before the feed", async ({browser, request}) => {
  await seedBoard(request, {missingSubject: "物理"});
  const {context, page, errors} = await openBoard(browser, 390, 844);
  try {
    await expect(page.locator(".student-mobile-context .subject-status-summary"))
      .toContainText("尚未录入");
    await expect(page.locator(".subject-status-summary")).toHaveCount(1);
    const attention = page.locator(".student-mobile-context .subject-status--compact");
    const firstCard = page.locator(".publication-card").first();
    await expect.poll(async () => {
      const [a, b] = await Promise.all([attention.boundingBox(), firstCard.boundingBox()]);
      return Boolean(a && b && a.y + a.height < b.y);
    }).toBe(true);
    await attention.locator("summary").click();
    await expect(attention).toContainText("物理");
    await expect(attention).toContainText("尚未录入");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

for (const theme of ["dark", "light"]) {
  test(`student empty board keeps date controls and status readable on narrow phones (${theme})`, async ({browser, request}, testInfo) => {
    await request.post(`${api}/__test/reset`);
    const wallpaper = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="390" height="844"><rect width="390" height="844" fill="#d8c3bb"/><circle cx="310" cy="520" r="180" fill="#a5bfd4"/></svg>');
    const {context, page, errors} = await openBoard(browser, 390, 844, {empty: true,
      settings: {"theme.mode": theme, "background.enabled": true, "background.imageData": wallpaper,
        "background.blur": 0, "background.opacity": 0}});
    try {
      // The empty placeholder can appear before student context and date controls
      // finish mounting. Read geometry only after the required controls are ready.
      await expect(page.locator(".selection-summary")).toBeVisible();
      await page.getByLabel("选择日期").fill("2026-10-01");
      await expect(page.getByLabel("选择日期")).toHaveValue("2026-10-01");
      await expect(page.getByRole("button", {name: "回到今天", exact: true})).toBeVisible();
      await expect(page.locator(".subject-status-summary")).toHaveCount(1);
      await expect(page.locator(".student-empty-state")).toBeVisible();

      await expect(page.locator(".app-background-image")).toBeVisible();
      expect(await page.locator(".app-background-image").evaluate(element =>
        window.getComputedStyle(element).backgroundImage)).toContain(wallpaper);

      for (const width of [320, 390, 430, 480]) {
        await page.setViewportSize({width, height: 844});
        await expect(page.locator(".board-date-navigator")).toBeVisible();
        await expect(page.locator(".subject-status--compact")).toBeVisible();
        await expect(page.locator(".student-empty-state")).toBeVisible();
        for (const selector of [".board-date-stepper", ".board-date-today", ".board-date-input", ".board-date-title", ".selection-summary"]) {
          await expect(page.locator(selector)).toBeVisible();
        }
        const layout = await page.evaluate(() => {
          const bounds = selector => document.querySelector(selector).getBoundingClientRect();
          const nav = bounds(".board-date-navigator");
          const stepper = bounds(".board-date-stepper");
          const today = bounds(".board-date-today");
          const field = bounds(".board-date-input");
          const title = document.querySelector(".board-date-title");
          const empty = bounds(".student-empty-state");
          const surfaceAlpha = selector => {
            const color = window.getComputedStyle(document.querySelector(selector)).backgroundColor;
            return color.startsWith("rgba") ? Number(color.match(/,\s*([\d.]+)\)$/)[1]) : 1;
          };
          return {navRight: nav.right, stepperBottom: stepper.bottom, todayRight: today.right,
            fieldLeft: field.left, fieldRight: field.right, fieldTop: field.top,
            titleFits: title.scrollWidth <= title.clientWidth, emptyHeight: empty.height,
            viewportFits: document.documentElement.scrollWidth <= window.innerWidth,
            surfaces: [".selection-summary", ".board-date-navigator", ".subject-status--compact", ".student-empty-state"]
              .map(surfaceAlpha)};
        });
        expect(layout.titleFits, `${width}px date label`).toBe(true);
        expect(layout.fieldTop, `${width}px date row`).toBeGreaterThan(layout.stepperBottom);
        expect(layout.fieldLeft, `${width}px date input`).toBeGreaterThan(layout.todayRight);
        expect(layout.fieldRight, `${width}px date input`).toBeLessThanOrEqual(layout.navRight - 8);
        expect(layout.emptyHeight, `${width}px empty state`).toBeLessThan(220);
        expect(layout.viewportFits, `${width}px horizontal overflow`).toBe(true);
        expect(layout.surfaces.every(alpha => alpha >= 0.9), `${width}px surfaces over wallpaper`).toBe(true);
        await expect(page.locator(".md3-enter-active")).toHaveCount(0);
        await page.screenshot({path: testInfo.outputPath(`student-empty-${width}.png`)});
      }

      await page.getByRole("button", {name: "回到今天"}).click();
      await expect(page.getByLabel("选择日期")).toHaveValue(date);
      await expect(page.locator(".board-date-today")).toHaveCount(0);
      const todayField = await page.locator(".board-date-input").boundingBox();
      const stepper = await page.locator(".board-date-stepper").boundingBox();
      expect(Math.abs(todayField.width - stepper.width)).toBeLessThan(1);
      await page.getByTitle("前一天", {exact: true}).click();
      await expect(page.getByLabel("选择日期")).toHaveValue("2026-10-02");
      await page.getByTitle("后一天", {exact: true}).click();
      await expect(page.getByLabel("选择日期")).toHaveValue(date);
      await expect(page.locator(".subject-status-summary")).toHaveCount(1);
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}

test("student columns follow the viewport and ignore legacy classroom font settings", async ({browser, request}) => {
  await seedBoard(request);
  const {context, page, errors} = await openBoard(browser, 1280, 820);
  try {
    const grid = page.locator(".homework-feed-grid").first();
    const columns = () => grid.evaluate(el => window.getComputedStyle(el).gridTemplateColumns.split(" ").length);
    await expect.poll(columns).toBeGreaterThan(1);
    await page.setViewportSize({width: 390, height: 780});
    await expect.poll(columns).toBe(1);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
