import {test, expect} from "./fixture.js";
import {api} from "../e2e/environment.js";

const button = (page, name) => page.getByRole("button", {name, exact: true});
const dialog = page => page.locator(".trash");
test("empty teacher lists always offer trash and advertise support to older clients", async ({classroom, request}) => {
  const response = await request.get(api + "/api/v2/publications", {
    headers: {Authorization: "Bearer " + classroom.credentials.accessToken},
  });
  expect(response.ok()).toBeTruthy();
  expect((await response.json()).data).toMatchObject({items: [], publicationTrash: true});
  const {page, errors} = await classroom.open("teacher");
  await button(page, "作业回收站").click();
  await expect(dialog(page)).toBeVisible();
  expect(errors).toEqual([]);
});

async function student(request, classroom, date) {
  const response = await request.get(api + "/api/v2/publications/feed", {
    params: {workspaceIds: classroom.workspace.id, boardDate: date, includePreparations: true},
  });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).data.items.map(item => item.content);
}

async function publish(request, classroom, content) {
  const result = await request.post(api + "/api/v2/publications", {
    headers: {Authorization: "Bearer " + classroom.credentials.accessToken},
    data: {type: "ASSIGNMENT", status: "PUBLISHED", subjectId: classroom.subject.id,
      targetWorkspaceIds: [classroom.workspace.id], boardDate: "2026-10-01", publishAt: "2026-10-01T00:00:00Z",
      title: "单班作业", content},
  });
  expect(result.status()).toBe(201);
}

test("teacher deletes a single target, student feed reflects deletion and explicit undo", async ({classroom, request}) => {
  await publish(request, classroom, "核对练习册");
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
  expect(await student(request, classroom, day)).toEqual([]);
  await button(modal, "撤销删除").click();
  await button(modal, "确认恢复").click();
  await expect(modal).toContainText("已恢复作业");
  expect(await student(request, classroom, day)).toEqual(["核对练习册"]);
  expect(errors).toEqual([]);
});

test("a multi-class publication requires an explicit target and leaves the other copy intact", async ({classroom, request}) => {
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

for (const lost of [false, true]) test("teacher trash reviews a replacement before restoring" + (lost ? " after a lost receipt" : ""), async ({classroom, request}) => {
  await publish(request, classroom, "原作业背诵第三段");
  const {page, errors} = await classroom.open("teacher", {serviceWorkers: "block"});
  const modal = dialog(page);
  let writes = 0;
  if (lost) await page.route("**/publications/*/trash", async route => {
    writes++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort();
  });
  await button(page, "发布操作").first().click();
  await page.getByText("删除作业", {exact: true}).click();
  await button(modal, "移入回收站").click();
  if (lost) {
    await expect(modal).toContainText("查询回执");
    await page.reload();
  }
  await expect(modal).toContainText("已删除作业");
  await publish(request, classroom, "完成第六页");
  await button(modal, "撤销删除").click();
  await button(modal, "确认恢复").click();
  await expect(modal.locator(".comparison")).toContainText("完成第六页");
  expect(await student(request, classroom, "2026-10-01")).toEqual(["完成第六页"]);
  await button(modal, "已核对，单独恢复").click();
  await expect(modal).toContainText("已恢复作业");
  expect((await student(request, classroom, "2026-10-01")).sort()).toEqual(["原作业背诵第三段", "完成第六页"].sort());
  if (lost) expect(writes).toBe(1);
  expect(errors).toEqual([]);
});

test("a missing receipt needs explicit review and never retries deletion", async ({classroom, request}) => {
  await publish(request, classroom, "请求未到达");
  const {page, errors} = await classroom.open("teacher", {serviceWorkers: "block"});
  let writes = 0;
  await page.route("**/publications/*/trash", route => { writes++; return route.abort(); });
  await button(page, "发布操作").first().click();
  await page.getByText("删除作业", {exact: true}).click();
  await button(dialog(page), "移入回收站").click();
  await button(dialog(page), "查询回执").click();
  await expect(dialog(page)).toContainText("【原作业】");
  await button(dialog(page), "已核对，结束查询").click();
  await expect(dialog(page)).not.toBeVisible();
  expect(writes).toBe(1);
  expect((await classroom.rows())[0].status).toBe("PUBLISHED");
  expect(errors).toEqual([]);
});
