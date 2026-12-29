import {test, expect} from "./fixture.js";

for (const selected of [false, true]) {
  test(`offline PWA reload restores the teacher without logging in again (saved class: ${selected})`, async ({classroom}) => {
    const {page, context, errors} = await classroom.open("teacher");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    if (!selected) await page.evaluate(() => localStorage.removeItem("classworks-v2-student-selection"));
    await context.setOffline(true);
    await page.reload({waitUntil: "domcontentloaded"});
    await expect(page.getByText(/暂时无法验证教师身份/)).toBeVisible();
    await expect(page.getByText("登录教师工作台")).toHaveCount(0);
    await expect(page.getByText("已授权 1 个教学空间")).toHaveCount(0);
    await context.setOffline(false);
    await expect(page.getByText("已授权 1 个教学空间", {exact: true})).toBeVisible({timeout: 3000});
    await expect(page.getByText(/暂时无法验证教师身份/)).toHaveCount(0);
    await expect(page.locator(".publication-composer textarea:not([readonly])").first()).toBeEditable();
    expect(errors).toEqual([]);
  });
}
