// These two spec paths are also run by the NPEduTools three-repository driver.
import {test, expect} from "@playwright/test";
import {api} from "./environment.js";
import {queue, useRetiredScreen} from "./browser-retirement-fixture.js";
import {readFile} from "node:fs/promises";

useRetiredScreen(test);

test("legacy bookmark retires cached credentials without replay and recovers only validated local work", async ({page}) => {
  const calls = [];
  page.on("request", request => {
    if (request.url().includes("/classroom-screens/") && request.method() !== "OPTIONS") calls.push(request.url());
  });
  await page.goto("/?mode=screen");
  await expect(page.getByText("学生看作业", {exact: true})).toBeVisible();
  await expect(page.locator(".oobe-role-card")).toHaveCount(2);
  expect(page.url()).not.toContain("mode=screen");
  await page.evaluate(() => window.dispatchEvent(new window.Event("online")));
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /screen-(token|session-cache|feed-cache)/.test(k)))).toEqual([]);
  expect(calls).toEqual([]);
  const url = api + "/api/v2/classroom-screens/recover-local";
  await page.route(url, route => route.fulfill({status: 401, json: {success: false}}));
  await page.getByText("核对并导出").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("学校代码").fill("SCHOOL");
  await dialog.getByLabel("大屏账号").fill("ROOM");
  await dialog.getByLabel("大屏 PIN").fill("1234");
  await dialog.getByText("验证并导出").click();
  await expect(dialog.getByText(/未能导出/)).toBeVisible();
  await page.route(url, route => route.fulfill({json: {data: {bindingId: "room"}}}));
  await dialog.getByLabel("大屏 PIN").fill("1234");
  const download = page.waitForEvent("download");
  await dialog.getByText("验证并导出").click();
  const raw = await readFile(await (await download).path(), "utf8");
  expect(JSON.parse(raw).map(x => x.content).sort()).toEqual(["第一题", "第二题"].sort());
  expect(raw).not.toContain("private");
  await expect(dialog.getByText(/部分记录损坏/)).toBeVisible();
  expect(calls).toEqual([url, url]);
  expect(await page.evaluate(key => localStorage.getItem(key), queue)).toContain("第一题");
});
