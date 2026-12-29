import {cpus, totalmem, platform, release} from "node:os";
import {writeFileSync} from "node:fs";
import {performance} from "node:perf_hooks";
import {test, expect} from "../fullstack/fixture.js";
import {api} from "../e2e/environment.js";
import {STUDENT_PAGE_SIZE} from "../../src/utils/studentFeedPage.js";

for (const rate of [1, 4]) test(`student progressive feed and CPU rate ${rate}`, async ({classroom, request, browser}, testInfo) => {
  const headers = {Authorization: `Bearer ${classroom.credentials.accessToken}`};
  for (let i = 0; i < 50; i++) {
    const response = await request.post(`${api}/api/v2/publications`, {headers, data: {
      type: i < 30 ? "ASSIGNMENT" : "NOTICE", status: "PUBLISHED", priority: i < 30 ? "NORMAL" : "MINOR",
      ...(i < 30 ? {subjectId: classroom.subject.id, boardDate: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10), allowDuplicate: true} : {contentJson: {popupEnabled: false}}),
      content: `性能样本 ${i}\n${"请按要求完成练习，并检查步骤和单位。\n".repeat(i < 30 ? 60 : 10)}`,
      targetWorkspaceIds: [classroom.workspace.id],
    }});
    expect(response.status(), await response.text()).toBe(201);
  }

  const {page, context, errors} = await classroom.open("student");
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", {rate});
  await cdp.send("Performance.enable");
  const snapshot = async () => {
    const {metrics} = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.filter(m => ["JSHeapUsedSize", "Nodes", "JSEventListeners", "TaskDuration", "ScriptDuration"].includes(m.name)).map(m => [m.name, m.value]));
  };
  await page.evaluate(() => {
    window.acceptanceLongTasks = [];
    window.acceptanceObserver = new window.PerformanceObserver(list => window.acceptanceLongTasks.push(...list.getEntries().map(e => e.duration)));
    window.acceptanceObserver.observe({type: "longtask"});
  });
  const samples = [];
  await cdp.send("HeapProfiler.collectGarbage");
  const before = await snapshot();

  const cards = page.locator(".publication-card");
  const more = page.getByRole("button", {name: /加载更多/});
  await expect(cards).toHaveCount(STUDENT_PAGE_SIZE);
  for (let count = STUDENT_PAGE_SIZE; count < 50; count += STUDENT_PAGE_SIZE) {
    const start = performance.now();
    await more.click();
    await expect(cards).toHaveCount(Math.min(count + STUDENT_PAGE_SIZE, 50));
    samples.push({cards: await cards.count(), automationLoadMs: Math.round(performance.now() - start), ...await snapshot()});
  }
  await expect(more).toHaveCount(0);
  const after = await snapshot();
  const longTasks = await page.evaluate(() => { window.acceptanceObserver.disconnect(); return window.acceptanceLongTasks; });
  await cdp.send("HeapProfiler.collectGarbage");
  const afterGC = await snapshot();
  const result = {recordedAt: new Date().toISOString(), machine: {os: `${platform()} ${release()}`, cpu: cpus()[0]?.model,
    ramGiB: Number((totalmem() / 2 ** 30).toFixed(1)), browser: browser.version(), channel: process.env.PERFORMANCE_BROWSER_CHANNEL || "bundled Chromium"},
  cpuRate: rate, workload: {assignments: 30, notices: 20},
  before, samples, after, afterGC, longTasks,
  limitations: "Headless development machine, not physical Windows 10 classroom screen. Automation timings include driver and actionability overhead. JS heap is not total browser memory. CPU slowdown does not simulate 8 GB RAM or GPU."};
  const path = testInfo.outputPath("measurements.json");
  writeFileSync(path, JSON.stringify(result, null, 2));
  await testInfo.attach("measurements", {path, contentType: "application/json"});
  // Functional assertions only: gather a baseline before inventing timing limits.

  expect(errors).toEqual([]);
});
