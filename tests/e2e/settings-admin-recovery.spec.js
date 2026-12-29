import {test, expect} from "@playwright/test";
import {api, origin} from "./environment.js";

test.use({serviceWorkers: "block"});
test.beforeEach(async ({request}) => {
  await request.post(origin + "/__test/release", {data: {release: "previous"}});
  await request.post(api + "/__test/reset");
});

test("old settings bookmarks preserve the selected student role and expose one device scope", async ({page}, testInfo) => {
  await page.setViewportSize({width: 320, height: 568});
  await page.addInitScript(() => {
    localStorage.setItem("classworks-v2-oobe", JSON.stringify({version: 1, completed: true, roleHint: "student"}));
    localStorage.setItem("classworks-v2-student-selection", JSON.stringify({
      schoolId: "school", administrativeClassId: "class-a", courseGroupIds: {}, declinedSubjectIds: [],
    }));
    localStorage.setItem("classworks-v2-access-token", "teacher-token");
  });
  const profile = [];
  page.on("request", request => { if (request.url().includes("/accounts/profile")) profile.push(request.url()); });
  await page.goto("/settings?context=screen&section=screen");
  await expect(page.getByText("学生 · 仅此设备", {exact: true})).toBeVisible();
  await expect(page.locator(".settings-mobile-nav")).toContainText("常用设置");
  await expect(page.locator(".settings-nav")).not.toBeVisible();
  await expect(page.locator(".settings-panel__heading")).not.toBeVisible();
  await expect(page.getByRole("checkbox", {name: "自定义背景"})).toBeVisible();
  await expect(page.getByRole("button", {name: "浅色"})).toBeInViewport();
  await page.getByRole("button", {name: "浅色"}).click();
  await expect(page.getByRole("button", {name: "浅色"})).toHaveClass(/v-btn--active/);
  await expect(page.locator(".md3-enter-active")).toHaveCount(0);
  await page.screenshot({animations: "disabled", path: testInfo.outputPath("settings320.png")});
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({width: 1280, height: 800});
  await expect(page.locator(".settings-nav")).toBeVisible();
  await expect(page.locator(".settings-nav")).not.toContainText("教师账号");
  await page.getByText("我的班级", {exact: true}).first().click();
  await expect(page.getByRole("button", {name: "修改选班"})).toBeVisible();
  await page.getByRole("button", {name: "返回作业板"}).click();
  await expect(page).toHaveURL(/mode=student/);
  expect(profile).toEqual([]);
});

test("a teacher can return from teacher settings and a failed storage estimate does not hide settings", async ({page}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.storage, "estimate", {value: async () => { throw new Error("unavailable"); }});
  });
  await page.goto("/settings?context=teacher&section=teacher");
  await expect(page.getByText("教师 · 账号与权限")).toBeVisible();
  await expect(page.locator(".settings-nav")).not.toContainText("我的班级");
  await page.locator(".settings-nav").getByText("设备与维护", {exact: true}).click();
  await expect(page.getByText("浏览器未提供存储统计")).toBeVisible();
  await page.getByRole("button", {name: "返回作业板"}).click();
  await expect(page).toHaveURL(/mode=teacher/);
});

for (const retry of [true, false]) {
  test("management chunk failure still offers " + (retry ? "retry" : "return") + " after dismissing global recovery", async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    let blocked = true;
    await page.route(/\/assets\/LegacySchoolManagement-[^/]+\.js$/, route => blocked ? route.abort() : route.continue());
    await page.goto("/classworks-admin?access=1");
    const dialog = page.getByRole("dialog").filter({hasText: "新版页面资源载入失败"});
    await dialog.getByRole("button", {name: "暂时关闭"}).click();
    await expect(dialog).not.toBeVisible();
    await expect(page.getByText("学校管理页面加载失败")).toBeVisible();
    if (retry) {
      blocked = false;
      await page.getByRole("button", {name: "重试", exact: true}).click();
      await expect(page.locator(".admin-page")).toBeVisible();
      await expect(page).toHaveURL(/classworks-admin\?access=1/);
    } else {
      await page.getByRole("link", {name: "返回作业板"}).click();
      await expect(page).toHaveURL(origin + "/");
      await expect(page.locator(".oobe-shell")).toBeVisible();
    }
  });
}

test("a closed management bookmark stays on the guide with a short return path", async ({page}) => {
  await page.route("/.well-known/npclassworks-deployment.json", route => route.fulfill({
    json: {schemaVersion: 1, apiBaseUrl: api, adminLegacyManagementEnabled: false},
  }));
  await page.goto("/classworks-admin?school=original");
  const guide = page.getByRole("region", {name: "学校管理办理去向"});
  await expect(guide).toContainText("原学校编号：original");
  await guide.getByRole("link", {name: "返回作业板"}).click();
  await expect(page).toHaveURL(origin + "/");
});
