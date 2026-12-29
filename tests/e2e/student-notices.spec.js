import {test, expect} from "@playwright/test";
import {api, origin} from "./environment.js";
import {STUDENT_PAGE_SIZE} from "../../src/utils/studentFeedPage.js";

for (const count of [10, 100]) {
  test(`student progressive rendering with ${count} notices`, async ({browser, request}, testInfo) => {
    await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
    await request.post(`${api}/__test/reset`);
    for (let index = 0; index < count; index++) await request.post(`${api}/api/v2/publications`, {data: {
      targetWorkspaceIds: ["class-a"], type: "NOTICE", priority: "MINOR", content: `通知${index}：${"完整通知正文。".repeat(40)}`, contentJson: {popupEnabled: false},
    }});
    const context = await browser.newContext({serviceWorkers: "block", viewport: {width: 1440, height: 1000},
      storageState: {cookies: [], origins: [{origin, localStorage: [
        {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "student"})},
        {name: "classworks-v2-student-selection", value: JSON.stringify({schoolId: "school", administrativeClassId: "class-a",
          courseGroupIds: {}, declinedSubjectIds: []})},
      ]}]}});
    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.noticeMeasurements = 0;
        const measure = window.Element.prototype.getBoundingClientRect;
        window.Element.prototype.getBoundingClientRect = function(...args) {
          if (this.classList.contains("publication-card") && this.closest(".feed-notices")) window.noticeMeasurements++;
          return measure.apply(this, args);
        };
      });
      await page.goto(origin);
      const bar = page.locator(".feed-notices");
      await expect(bar.locator(".publication-card")).toHaveCount(Math.min(count, STUDENT_PAGE_SIZE));
      const settle = () => page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
      const sample = () => page.evaluate(() => ({nodes: document.querySelectorAll(".feed-notices *").length, measurements: window.noticeMeasurements}));
      await settle();
      const firstPage = await sample();
      // Repeated resizes exercise ResizeObserver without changing notice versions.
      for (const width of [1280, 1440, 1280, 1440]) {
        await page.setViewportSize({width, height: 1000});
        await settle();
      }
      const resized = await sample();
      const more = page.getByRole("button", {name: /加载更多/});
      for (let size = STUDENT_PAGE_SIZE; size < count; size += STUDENT_PAGE_SIZE) {
        await more.click();
        await expect(bar.locator(".publication-card")).toHaveCount(Math.min(size + STUDENT_PAGE_SIZE, count));
      }
      await expect(more).toHaveCount(0);
      const result = {count, firstPage, resizeMeasurements: resized.measurements - firstPage.measurements, all: await sample()};
      await testInfo.attach("student-notice-measurements", {body: JSON.stringify(result, null, 2), contentType: "application/json"});
    } finally { await context.close(); }
  });
}
