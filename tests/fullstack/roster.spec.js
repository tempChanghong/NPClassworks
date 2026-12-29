import {test, expect} from "./fixture.js";
import {origin, api} from "../e2e/environment.js";

test("two browser editors reconcile by student ID and recover a committed roster after the gateway drops its reply", async ({classroom}, testInfo) => {
  const {prisma, school, workspace, account} = classroom;
  await prisma.schoolMember.update({where: {schoolId_accountId: {schoolId: school.id, accountId: account.id}}, data: {role: "ADMIN"}});
  const original = await prisma.administrativeClassStudent.create({data: {administrativeClassId: workspace.id, studentNumber: "001", name: "周同学", sortOrder: 0}});
  const active = () => prisma.administrativeClassStudent.findMany({where: {administrativeClassId: workspace.id, isActive: true}, orderBy: {sortOrder: "asc"}});
  const saves = () => prisma.auditLog.count({where: {entityId: workspace.id, action: "CLASS_ROSTER_SAVED"}});
  const editors = [];
  for (const width of [840, 1160]) {
    const {page} = await classroom.open("teacher", {serviceWorkers: "block", viewport: {width, height: width === 840 ? 480 : 780}});
    await page.goto(`${origin}/classworks-admin?section=students&school=${school.id}&term=${workspace.termId}`);
    const panel = page.locator(".class-roster-manager");
    await expect(panel.getByLabel("姓名 1", {exact: true})).toHaveValue("周同学");
    editors.push({page, panel});
  }
  const [first, other] = editors;
  const path = `${api}/api/v2/admin/schools/${school.id}/administrative-classes/${workspace.id}/students`;
  async function add(panel, number, name) {
    await panel.getByRole("button", {name: "添加学生"}).click();
    await panel.getByLabel("学号 2", {exact: true}).fill(number);
    await panel.getByLabel("姓名 2", {exact: true}).fill(name);
  }
  async function save({panel, page}) {
    await panel.getByRole("button", {name: "预览并保存"}).click();
    await page.getByRole("button", {name: "确认保存名单"}).click();
  }
  await first.panel.getByLabel("姓名 1", {exact: true}).fill("周一");
  await add(first.panel, "003", "周同学");
  await first.panel.getByRole("button", {name: "批量粘贴"}).click();
  const paste = first.panel.getByLabel("粘贴名单", {exact: true});
  await paste.fill("004\t待核对");
  await first.page.route(path, route => route.fulfill({status: 503, json: {message: "暂时读不到名单"}}), {times: 1});
  await first.panel.getByRole("button", {name: "重新载入", exact: true}).click();
  await first.page.getByRole("button", {name: "放弃并继续"}).click();
  await expect(first.panel).toContainText("暂时读不到名单");
  await expect(paste).toHaveValue("004\t待核对");
  await expect(first.panel.getByLabel("姓名 1", {exact: true})).toHaveValue("周一");
  await paste.fill("");
  await add(other.panel, "002", "周同学");
  await save(other);
  await expect(other.panel).toContainText("名单已保存");
  const concurrent = (await active())[1];
  await save(first);
  const check = first.panel.getByRole("button", {name: "核对服务器名单"});
  await expect(check).toBeVisible();
  await first.page.route(path, route => route.fulfill({status: 503, json: {message: "读取暂不可用"}}), {times: 1});
  await check.click();
  await expect(first.panel).toContainText("读取暂不可用");
  await expect(first.panel.getByLabel("学号 2", {exact: true})).toHaveValue("003");
  await check.click();
  await expect(first.panel).toContainText(/服务器当前：.*002.*周同学/);
  const recheck = first.panel.getByRole("button", {name: "以当前名单重新预览"});
  await expect(recheck).toBeDisabled();
  const screenshot = testInfo.outputPath("roster-conflict.png");
  await first.panel.getByRole("button", {name: "采用服务器此项"}).scrollIntoViewIfNeeded();
  await first.page.screenshot({path: screenshot});
  await first.panel.getByRole("button", {name: "采用服务器此项"}).click();
  await recheck.click();
  const dialog = first.page.getByRole("dialog").filter({hasText: "核对名单变更"});
  await expect(dialog).toContainText("003 周同学");
  expect(await saves()).toBe(1);
  let lost = 0;
  await first.page.route(path, async route => {
    if (route.request().method() !== "PUT") return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    lost++;
    await route.fulfill({status: 502, json: {message: "网关未收到保存响应"}});
  });
  await dialog.getByRole("button", {name: "确认保存名单"}).click();
  await expect(check).toBeVisible();
  await check.click();
  await expect(first.panel).toContainText("服务器当前名单与提交内容一致");
  expect(lost).toBe(1);
  expect(await saves()).toBe(2);
  const saved = await active();
  expect(saved.map(s => [s.studentNumber, s.name])).toEqual([["001", "周一"], ["002", "周同学"], ["003", "周同学"]]);
  expect(saved[0].id).toBe(original.id);
  expect(saved[1].id).toBe(concurrent.id);
  await expect(first.panel.getByRole("button", {name: "预览并保存"})).toBeDisabled();
  await first.page.unroute(path);
  await first.panel.getByLabel("姓名 3", {exact: true}).fill("周三");
  await prisma.workspace.update({where: {id: workspace.id}, data: {isActive: false}});
  await save(first);
  const checkClass = first.panel.getByRole("button", {name: "核对班级状态和名单"});
  await checkClass.click();
  await expect(first.panel.getByLabel("姓名 3", {exact: true})).toBeDisabled();
  await expect(first.panel.getByLabel("姓名 3", {exact: true})).toHaveValue("周三");
  await prisma.workspace.update({where: {id: workspace.id}, data: {isActive: true}});
  await checkClass.click();
  await expect(first.panel.getByLabel("姓名 3", {exact: true})).toBeEnabled();
  expect(await saves()).toBe(2);
  await save(first);
  await expect(first.panel).toContainText("名单已保存");
  expect((await active())[2].id).toBe(saved[2].id);
});
