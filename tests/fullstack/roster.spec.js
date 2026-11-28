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

test("admin roster commits, refreshes a screen, rejects its stale draft and preserves attendance", async ({classroom}) => {
  const {prisma, school, workspace, account} = classroom;
  await prisma.schoolMember.update({where: {schoolId_accountId: {schoolId: school.id, accountId: account.id}}, data: {role: "ADMIN"}});
  const initial = [];
  for (const [name, number] of [["张三", "01"], ["李四", "02"]]) {
    initial.push(await prisma.administrativeClassStudent.create({data: {administrativeClassId: workspace.id, name, studentNumber: number, sortOrder: initial.length}}));
  }
  const historical = await prisma.classAttendanceDay.create({data: {administrativeClassId: workspace.id,
    attendanceDate: new Date("2025-01-01T00:00:00Z"), attendance: {absent: [initial[1].id], late: [], excluded: []}}});
  const admin = await classroom.open("teacher");
  await admin.page.goto(`${origin}/classworks-admin?section=students&school=${school.id}&term=${workspace.termId}`);
  const manager = admin.page.locator(".class-roster-manager");
  await expect(manager.getByLabel("姓名 1", {exact: true})).toHaveValue("张三");
  const screen = await classroom.open("screen");
  await screen.page.getByRole("button", {name: "课堂工具", exact: true}).first().click();
  await screen.page.locator(".tool-entry").filter({hasText: "考勤"}).click();
  await screen.page.getByRole("button", {name: "编辑学生名单", exact: true}).click();
  const editor = screen.page.getByRole("dialog").filter({hasText: "编辑行政班学生名单"}).last();
  await expect(editor.getByLabel("姓名 1", {exact: true})).toHaveValue("张三");
  await editor.getByLabel("姓名 1", {exact: true}).fill("大屏未保存输入");

  await manager.getByLabel("姓名 1", {exact: true}).fill("张小三");
  await manager.getByRole("button", {name: "移出第 2 人", exact: true}).click();
  await manager.getByRole("button", {name: "批量粘贴", exact: true}).click();
  await manager.getByLabel("粘贴名单", {exact: true}).fill("03\t王五");
  await manager.getByRole("button", {name: "预览导入", exact: true}).click();
  await admin.page.getByRole("button", {name: "确认保存名单", exact: true}).click();
  await expect(manager).toContainText("名单已保存");
  await expect.poll(() => screen.frames.some(frame => frame.includes("classroom.roster.updated") && frame.includes(workspace.id))).toBe(true);
  await expect(editor.getByLabel("姓名 1", {exact: true})).toHaveValue("大屏未保存输入");
  const saved = await prisma.administrativeClassStudent.findMany({where: {administrativeClassId: workspace.id}, orderBy: {sortOrder: "asc"}});
  expect(saved.find(s => s.id === initial[0].id).name).toBe("张小三");
  expect(saved.find(s => s.id === initial[1].id).isActive).toBe(false);
  expect(saved.filter(s => s.isActive).map(s => s.name)).toEqual(["张小三", "王五"]);

  // The screen loaded before the admin save; its real PUT must fail atomically.
  await editor.getByRole("button", {name: "保存名单", exact: true}).click();
  const rejected = screen.page.waitForResponse(response => response.url() === `${api}/api/v2/classroom-screens/students` && response.request().method() === "PUT");
  await screen.page.getByRole("button", {name: "确认保存名单", exact: true}).click();
  expect((await rejected).status()).toBe(409);
  await expect(editor.getByLabel("姓名 1", {exact: true})).toHaveValue("大屏未保存输入");
  expect(await prisma.administrativeClassStudent.findMany({where: {administrativeClassId: workspace.id}, orderBy: {sortOrder: "asc"}})).toEqual(saved);
  expect(await prisma.classAttendanceDay.findUnique({where: {administrativeClassId_attendanceDate: {administrativeClassId: workspace.id, attendanceDate: historical.attendanceDate}}})).toEqual(historical);
  const audits = await prisma.auditLog.findMany({where: {entityId: workspace.id, action: "CLASS_ROSTER_SAVED"}});
  expect(audits).toHaveLength(1);
  expect(audits[0].metadata.before.map(s => s.id)).toEqual(initial.map(s => s.id));
  expect(audits[0].metadata.after.map(s => s.name)).toEqual(["张小三", "王五"]);

  await editor.getByRole("button", {name: "重新载入名单与考勤", exact: true}).click();
  await screen.page.getByRole("button", {name: "重新载入", exact: true}).click();
  await screen.page.getByRole("button", {name: "编辑学生名单", exact: true}).click();
  await expect(editor.getByLabel("姓名 1", {exact: true})).toHaveValue("张小三");
  await expect(editor.getByLabel("姓名 2", {exact: true})).toHaveValue("王五");
  expect(admin.errors).toEqual([]);
  expect(screen.errors).toEqual([]);
});
