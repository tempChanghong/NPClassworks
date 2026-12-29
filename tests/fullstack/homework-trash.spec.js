import {test, expect, enterHomework} from "./fixture.js";
import {api} from "../e2e/environment.js";

const enabled = process.env.HOMEWORK_TRASH_ENABLED === "true";
test("feature stays hidden on servers without trash support", async ({classroom}) => {
  test.skip(enabled);
  const {page} = await classroom.open("screen");
  await page.getByTitle("更多", {exact: true}).click();
  await expect(page.getByText("明日要交与需带", {exact: true})).toBeVisible();
  await expect(page.getByText("作业回收站")).toHaveCount(0);
  const teacher = await classroom.open("teacher");
  await expect(button(teacher.page, "复用历史作业")).toBeVisible();
  await expect(button(teacher.page, "作业回收站")).toHaveCount(0);
});

const button = (page, name) => page.getByRole("button", {name, exact: true});
const dialog = page => page.locator(".trash");
async function screenDelete(page) {
  await button(page, "修改").first().click();
  await button(page, "删除作业").click();
  await button(dialog(page), "移入回收站").click();
}
async function student(request, classroom, date) {
  const response = await request.get(api + "/api/v2/publications/feed", {
    params: {workspaceIds: classroom.workspace.id, boardDate: date, includePreparations: true},
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.items.map(item => item.content);
}

test("screen delete, teacher conflict review, student feed and independent restoration", async ({classroom, request}) => {
  test.skip(!enabled);
  const screen = await classroom.open("screen"), teacher = await classroom.open("teacher");
  const page = teacher.page, modal = dialog(page);
  await enterHomework(screen.page, "原作业背诵第三段");
  const [original] = await classroom.rows(), date = original.boardDate.toISOString().slice(0, 10);
  await expect(page.getByText("原作业背诵第三段", {exact: false}).first()).toBeVisible();
  await screenDelete(screen.page);
  await expect(dialog(screen.page)).toContainText("已删除作业");
  expect(await student(request, classroom, date)).toEqual([]);
  await button(dialog(screen.page), "关闭").click();
  await expect(button(screen.page, "修改")).toHaveCount(0);
  await enterHomework(screen.page, "完成第六页");
  await button(page, "作业回收站").click();
  await expect(modal).toContainText("原作业背诵第三段");
  await button(modal, "恢复作业").click();
  await button(modal, "确认恢复").click();
  await expect(modal.locator(".comparison")).toContainText("完成第六页");
  expect(await student(request, classroom, date)).toEqual(["完成第六页"]);
  await button(modal, "已核对，单独恢复").click();
  await expect(modal).toContainText("已恢复作业");
  expect((await student(request, classroom, date)).sort()).toEqual(["原作业背诵第三段", "完成第六页"].sort());
  await expect(screen.page.getByText("原作业背诵第三段").first()).toBeVisible();
  expect([...teacher.errors, ...screen.errors]).toEqual([]);
});

test("lost delete response survives reload and undo never replays the write", async ({classroom}) => {
  test.skip(!enabled);
  const {page, errors} = await classroom.open("screen");
  await enterHomework(page, "仅存一条作业");
  let writes = 0;
  await page.route("**/publications/*/trash", async route => {
    writes++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort();
  });
  await screenDelete(page);
  await expect(dialog(page)).toContainText("查询回执");
  await page.reload();
  await expect(dialog(page)).toContainText("已删除作业");
  await button(dialog(page), "撤销删除").click();
  await button(dialog(page), "确认恢复").click();
  await expect(dialog(page)).toContainText("已恢复作业");
  expect(writes).toBe(1);
  expect(errors).toEqual([]);
});

test("teacher deletes a single target, screen cannot restore teacher deletion or apply a stale edit", async ({classroom, request}) => {
  test.skip(!enabled);
  const screen = await classroom.open("screen");
  await enterHomework(screen.page, "核对练习册");
  await button(screen.page, "修改").click();
  const {page, errors} = await classroom.open("teacher");
  const modal = dialog(page);
  await button(page, "发布操作").first().click();
  await page.getByText("删除作业", {exact: true}).click();
  await expect(modal).toContainText(classroom.workspace.name);
  await button(modal, "移入回收站").click();
  await expect(modal).toContainText("已删除作业");
  const [item] = await classroom.rows(), day = item.boardDate.toISOString().slice(0, 10);
  const listing = await request.get(api + "/api/v2/classroom-screens/publications/trash", {
    headers: {"X-Classworks-Screen-Token": classroom.screenToken}, params: {workspaceId: classroom.workspace.id},
  });
  expect((await listing.json()).data).toEqual([]);
  await button(screen.page, "删除作业").click();
  await button(dialog(screen.page), "移入回收站").click();
  await expect(dialog(screen.page).locator(".v-alert")).toBeVisible();
  expect(await student(request, classroom, day)).toEqual([]);
  await button(modal, "撤销删除").click();
  await button(modal, "确认恢复").click();
  await expect(modal).toContainText("已恢复作业");
  expect(await student(request, classroom, day)).toEqual(["核对练习册"]);
  expect([...screen.errors, ...errors]).toEqual([]);
});

test("a missing receipt needs explicit review and never retries deletion", async ({classroom}) => {
  test.skip(!enabled);
  const {page, errors} = await classroom.open("screen");
  await enterHomework(page, "请求未到达");
  let writes = 0;
  await page.route("**/publications/*/trash", route => { writes++; return route.abort(); });
  await screenDelete(page);
  await button(dialog(page), "查询回执").click();
  await expect(dialog(page)).toContainText("【原作业】");
  await button(dialog(page), "已核对，结束查询").click();
  await expect(dialog(page)).not.toBeVisible();
  expect(writes).toBe(1);
  expect((await classroom.rows())[0].status).toBe("PUBLISHED");
  expect(errors).toEqual([]);
});

test("a multi-class publication requires an explicit target and leaves the other copy intact", async ({classroom, request}) => {
  test.skip(!enabled);
  const {page, errors} = await classroom.open("teacher");
  const second = await classroom.prisma.workspace.create({data: {
    termId: classroom.workspace.termId, gradeId: classroom.workspace.gradeId, code: "C2", name: "高一二班", type: "ADMIN_CLASS",
    subjectRules: {create: {subjectId: classroom.subject.id, deliveryMode: "ADMIN_CLASS"}},
    members: {create: {accountId: classroom.account.id, role: "TEACHER"}},
    teachingAssignments: {create: {accountId: classroom.account.id, subjectId: classroom.subject.id}},
  }});
  const result = await request.post(api + "/api/v2/publications", {
    headers: {Authorization: "Bearer " + classroom.credentials.accessToken},
    data: {type: "ASSIGNMENT", status: "PUBLISHED", subjectId: classroom.subject.id,
      targetWorkspaceIds: [classroom.workspace.id, second.id], boardDate: "2020-01-01", publishAt: "2020-01-01T00:00:00Z",
      title: "两班作业", content: "保留一班的作业"},
  });
  expect(result.status()).toBe(201);
  await page.reload();
  await expect(page.getByText("已授权 2 个教学空间", {exact: true})).toBeVisible();
  await button(page, "发布操作").first().click();
  await page.getByText("删除作业", {exact: true}).click();
  const modal = dialog(page);
  await expect(button(modal, "移入回收站")).toBeDisabled();
  await modal.getByText(second.name, {exact: true}).click();
  await button(modal, "移入回收站").click();
  await expect(modal).toContainText("已删除作业");
  expect(await student(request, classroom, "2020-01-01")).toEqual(["保留一班的作业"]);
  expect(await student(request, {workspace: second}, "2020-01-01")).toEqual([]);
  await button(modal, "撤销删除").click();
  await button(modal, "确认恢复").click();
  await expect(modal).toContainText("已恢复作业");
  expect(await student(request, {workspace: second}, "2020-01-01")).toEqual(["保留一班的作业"]);
  expect((await classroom.rows()).length).toBe(2);
  expect(errors).toEqual([]);
});
