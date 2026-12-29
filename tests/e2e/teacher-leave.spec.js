import {test, expect} from "@playwright/test";
import {origin, api} from "./environment.js";

test.use({serviceWorkers: "block", viewport: {width: 390, height: 844}});
test.beforeEach(async ({request}) => {
  await request.post(origin + "/__test/release", {data: {release: "previous"}});
  await request.post(api + "/__test/reset");
});

const schoolList = api + "/api/v2/catalog/schools";
const publications = api + "/api/v2/publications";
const settings = page => page.locator(".classworks-app-bar__settings");
const student = page => page.locator(".classworks-mode-nav button[value=student]");
const leaveDialog = page => page.getByRole("dialog").filter({hasText: "还有修改未保存"});
const saveAndLeave = page => leaveDialog(page).getByRole("button", {name: "保存草稿并离开"});
const bodyInput = page => page.locator(".publication-composer").getByRole("textbox", {name: "正文 正文", exact: true});

test("welcome and teacher login retry a failed or empty catalog in place", async ({page}) => {
  let response = "html";
  await page.route(schoolList, route => {
    if (response === "html") return route.fulfill({contentType: "text/html", body: "<html></html>"});
    if (response === "empty") return route.fulfill({json: {success: true, data: []}});
    if (response === "offline") return route.abort();
    return route.continue();
  });
  await page.goto(origin);
  await expect(page.getByText(/收到网页/)).toBeVisible();
  const retry = page.getByRole("button", {name: "重新加载学校"});
  response = "empty";
  await retry.click();
  await expect(page.getByText(/尚未配置学校/)).toBeVisible();
  await page.locator(".oobe-role-card").filter({hasText: "教师工作台"}).click();
  const login = page.getByRole("button", {name: "登录", exact: true});
  await expect(login).toBeDisabled();
  const user = page.locator('input[autocomplete="username"]');
  await user.fill("account");
  response = "offline";
  await retry.click();
  await expect(page.getByText(/暂时无法连接学校服务/)).toBeVisible();
  await expect(login).toBeDisabled();
  response = "success";
  await retry.click();
  await expect(login).toBeEnabled();
  await expect(user).toHaveValue("account");
  await expect(retry).toHaveCount(0);
});

test.describe("teacher editor", () => {
  test.use({storageState: {cookies: [], origins: [{origin, localStorage: [
    {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "teacher"})},
    {name: "classworks-v2-access-token", value: "teacher-token"},
    {name: "classworks-v2-refresh-token", value: "teacher-refresh"},
  ]}]}});

  async function start(page, select = true) {
    await page.goto(origin);
    await page.locator(".teacher-task-nav button[value=compose]").click();
    const composer = page.locator(".publication-composer");
    await expect(composer.getByRole("button", {name: "保存草稿", exact: true})).toBeEnabled();
    if (select) {
      await composer.locator(".v-select").first().click();
      await page.getByRole("option", {name: /数学/}).click();
      await composer.locator(".v-autocomplete input").first().click();
      await page.getByRole("option", {name: /高一一班/}).click();
      await page.keyboard.press("Escape");
    }
    await bodyInput(page).fill("尚未提交的数学作业");
  }

  test("role, settings and logout keep incomplete input until explicitly discarded", async ({page}) => {
    await start(page, false);
    await bodyInput(page).evaluate(input => input.setSelectionRange(2, 5));
    await student(page).click();
    await leaveDialog(page).getByRole("button", {name: "继续编辑"}).click();
    await expect(bodyInput(page)).toHaveValue("尚未提交的数学作业");
    expect(await bodyInput(page).evaluate(input => [input.selectionStart, input.selectionEnd])).toEqual([2, 5]);
    await settings(page).click();
    await saveAndLeave(page).click();
    await expect(page.locator(".publication-composer")).toContainText("作业必须选择科目");
    await expect(page).not.toHaveURL(/settings/);
    await page.getByRole("button", {name: "账号", exact: true}).click();
    await page.getByText("退出教师账号").click();
    await leaveDialog(page).getByRole("button", {name: "继续编辑"}).click();
    await expect(bodyInput(page)).toHaveValue("尚未提交的数学作业");
    await student(page).click();
    await leaveDialog(page).getByText("放弃修改").click();
    await expect(page.locator(".publication-composer")).toHaveCount(0);
    await expect(student(page)).toHaveClass(/v-btn--active/);
  });

  test("a failed new draft resumes as a creation, never as an update to the next item", async ({page, request}) => {
    await request.post(publications, {data: {subjectId: "math", content: "已发布的另一份作业"}});
    await start(page);
    let fail;
    await page.route(publications, route => {
      if (route.request().method() !== "POST" || fail) return route.continue();
      fail = () => route.fulfill({status: 422, json: {message: "未保存草稿"}});
    });
    const save = page.getByRole("button", {name: "保存草稿", exact: true});
    await save.click();
    await expect.poll(() => Boolean(fail)).toBe(true);
    await page.locator(".teacher-task-nav button[value=records]").click();
    await page.locator(".publication-list-item").first().getByRole("button").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await expect(bodyInput(page)).toHaveValue("已发布的另一份作业");
    await fail();
    await page.getByRole("button", {name: "找回上次输入"}).click();
    await expect(bodyInput(page)).toHaveValue("尚未提交的数学作业");
    await save.click();
    await expect(bodyInput(page)).toHaveValue("");
    const items = (await (await request.get(api + "/__test/state")).json()).data.items;
    expect(items).toMatchObject([
      {content: "已发布的另一份作业", revision: 1},
      {content: "尚未提交的数学作业", status: "DRAFT", targetWorkspaceIds: ["class-a"]},
    ]);
  });

  test("save and leave switches roles only after the draft is persisted", async ({page, request}) => {
    await start(page);
    await student(page).click();
    await saveAndLeave(page).click();
    await expect(student(page)).toHaveClass(/v-btn--active/);
    await expect(page.locator(".publication-composer")).toHaveCount(0);
    const draft = await request.get(publications + "/pub-1");
    expect((await draft.json()).data).toMatchObject({
      status: "DRAFT", subjectId: "math", targetWorkspaceIds: ["class-a"], content: "尚未提交的数学作业",
    });
  });

  test("save a draft before leaving, preserve new input during slow saves without duplicate writes", async ({page}) => {
    await start(page);
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    const writes = [];
    await page.route(publications, async route => {
      if (route.request().method() === "POST") {
        writes.push(route.request().postDataJSON());
        await hold;
      }
      await route.continue();
    });
    try {
      await settings(page).click();
      await saveAndLeave(page).click();
      await expect.poll(() => writes.length).toBe(1);
      await bodyInput(page).fill("保存过程中追加的题目");
      await student(page).click();
      await expect(page.getByText("请等待当前操作完成")).toBeVisible();
      await expect(leaveDialog(page)).toHaveCount(0);
    } finally { release(); }
    await expect(page.locator(".publication-composer")).toContainText("之后输入的修改仍未保存");
    await expect(bodyInput(page)).toHaveValue("保存过程中追加的题目");
    await expect(page).not.toHaveURL(/settings/);
    expect(writes[0]).toMatchObject({status: "DRAFT", content: "尚未提交的数学作业"});
    const update = page.waitForRequest(r => r.url().startsWith(publications + "/pub-") && r.method() !== "GET" && r.method() !== "OPTIONS");
    await settings(page).click();
    await saveAndLeave(page).click();
    await expect(page).toHaveURL(/settings/);
    expect((await update).postDataJSON()).toMatchObject({status: "DRAFT", content: "保存过程中追加的题目"});
    expect(writes).toHaveLength(1);
  });

  test("back navigation and cancel editing cannot discard or downgrade a published item", async ({page, request}) => {
    await request.post(publications, {data: {subjectId: "math", title: "原作业", content: "保持发布", boardDate: "2026-10-03"}});
    await page.goto(origin + "/settings?context=teacher");
    await page.getByTitle("返回作业板").click();
    await page.locator(".teacher-publication-manager .publication-list-item").first().locator(".v-btn").last().click();
    await page.getByText("编辑", {exact: true}).click();
    await bodyInput(page).fill("未提交的新版本");
    await page.goBack();
    await expect(leaveDialog(page)).toBeVisible();
    await expect(saveAndLeave(page)).toHaveCount(0);
    await leaveDialog(page).getByRole("button", {name: "继续编辑"}).click();
    await expect(page).not.toHaveURL(/settings/);
    await expect(bodyInput(page)).toHaveValue("未提交的新版本");
    await page.getByRole("button", {name: "取消编辑"}).click();
    await leaveDialog(page).getByRole("button", {name: "放弃修改"}).click();
    await expect(bodyInput(page)).toHaveValue("");
    const original = await request.get(publications + "/pub-1");
    expect((await original.json()).data).toMatchObject({content: "保持发布", status: "PUBLISHED", revision: 1});
  });

  test("server refusal keeps the teacher in the editor", async ({page}) => {
    await start(page);
    await page.route(publications, route => route.fulfill({status: 400, json: {message: "保存失败，请核对内容"}}));
    await student(page).click();
    await saveAndLeave(page).click();
    await expect(page.locator(".publication-composer")).toContainText("保存失败");
    await expect(bodyInput(page)).toHaveValue("尚未提交的数学作业");
    await expect(page.locator(".teacher-task-nav")).toBeVisible();
  });
});
