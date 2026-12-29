import {test, expect} from "./fixture.js";
import {api} from "../e2e/environment.js";
import {io} from "socket.io-client";

test("restoring notice targets refreshes both the removed student and the retained classroom", async ({classroom, request}) => {
  const other = await classroom.prisma.workspace.create({data: {termId: classroom.workspace.termId,
    code: "C2", name: "二班", type: "ADMIN_CLASS", members: {create: {accountId: classroom.account.id, role: "TEACHER"}}}});
  const headers = {Authorization: `Bearer ${classroom.credentials.accessToken}`};
  const created = await request.post(`${api}/api/v2/publications`, {headers, data: {
    type: "NOTICE", status: "PUBLISHED", content: "恢复后只保留在二班的通知", targetWorkspaceIds: [other.id],
  }});
  expect(created.status()).toBe(201);
  const original = (await created.json()).data;
  const edited = await request.patch(`${api}/api/v2/publications/${original.id}`, {headers: {...headers, "If-Match": '"1"'},
    data: {targetWorkspaceIds: [classroom.workspace.id, other.id]}});
  expect(edited.status()).toBe(200);
  const student = await classroom.open("student");
  await expect(student.page.locator(".publication-card").filter({hasText: original.content})).toContainText(original.content);
  const socket = io(api, {autoConnect: false, auth: {accessToken: classroom.credentials.accessToken}});
  let joined = false;
  const restoredEvents = [];
  socket.on("workspaces-joined", event => { joined ||= event.workspaceIds.includes(other.id); });
  socket.on("publication.restored", event => restoredEvents.push(event));
  try {
    socket.connect();
    await expect.poll(() => socket.connected).toBe(true);
    socket.emit("join-workspaces", {workspaceIds: [other.id]});
    await expect.poll(() => joined).toBe(true);
    const refreshCount = student.frames.filter(frame => frame.includes("publication.feed.changed")).length;
    const restored = await request.post(`${api}/api/v2/publications/${original.id}/restore`, {
      headers: {...headers, "If-Match": '"2"'}, data: {sourceRevision: 1},
    });
    expect(restored.status()).toBe(200);
    await expect.poll(() => restoredEvents.some(event => event.content.publicationId === original.id)).toBe(true);
    await expect.poll(() => student.frames.filter(frame => frame.includes("publication.feed.changed")).length).toBeGreaterThan(refreshCount);
    await expect(student.page.locator(".publication-card").filter({hasText: original.content})).not.toBeVisible();
    const stored = await classroom.prisma.publicationTarget.findMany({where: {publicationId: original.id}});
    expect(stored.map(target => target.workspaceId)).toEqual([other.id]);
    expect(student.errors).toEqual([]);
  } finally { socket.disconnect(); }
});

test("complete daily feeds show an older urgent notice beyond the first hundred records", async ({classroom, request}) => {
  const now = Date.now();
  const notices = Array.from({length: 105}, (_, i) => ({
    id: `${classroom.binding.id}-${String(i).padStart(3, "0")}`,
    type: "NOTICE", status: "PUBLISHED", isCertified: true, authorAccountId: classroom.account.id,
    title: `分页通知 ${i}`, content: i === 104 ? "超过一百条仍必须看到的紧急通知" : `次要通知 ${i}`,
    priority: i === 104 ? "URGENT" : "MINOR", contentJson: {popupEnabled: i === 104},
    publishAt: new Date(now - (i + 1) * 1000), expiresAt: new Date(now + 3600000),
  }));
  await classroom.prisma.publication.createMany({data: notices});
  await classroom.prisma.publicationTarget.createMany({data: notices.map(row => ({publicationId: row.id, workspaceId: classroom.workspace.id}))});
  // The legacy API stays paginated; both new public and screen routes accept stable cursors.
  const legacy = await request.get(`${api}/api/v2/publications/feed`, {params: {workspaceIds: classroom.workspace.id}});
  expect((await legacy.json()).data.items).toHaveLength(50);
  for (const screen of [false, true]) {
    const ids = [];
    let afterId = "";
    do {
      const response = await request.get(`${api}/api/v2/${screen ? "classroom-screens" : "publications"}/feed`, {
        headers: screen ? {"X-Classworks-Screen-Token": classroom.screenToken} : {},
        params: {afterId, limit: 50, ...(screen ? {} : {workspaceIds: classroom.workspace.id})},
      });
      expect(response.ok()).toBe(true);
      const page = (await response.json()).data;
      ids.push(...page.items.map(row => row.id));
      afterId = page.nextAfterId;
      expect(ids.length).toBeLessThanOrEqual(105);
    } while (afterId !== null);
    expect(ids).toEqual(notices.map(row => row.id));
  }
  const student = await classroom.open("student");
  await expect(student.page.getByText(notices.at(-1).content, {exact: true})).toBeVisible();
  expect(student.errors).toEqual([]);
});

test("teacher notice edits and history restore stay confirmed while revoked writers remain blocked", async ({classroom, request}) => {
  const headers = {Authorization: `Bearer ${classroom.credentials.accessToken}`};
  const create = () => request.post(`${api}/api/v2/publications`, {headers, data: {
    type: "NOTICE", status: "PUBLISHED", content: "任课教师发布的通知", targetWorkspaceIds: [classroom.workspace.id],
  }});
  const created = await create();
  expect(created.status()).toBe(201);
  const initial = (await created.json()).data;
  expect(initial.isCertified).toBe(true);
  const edited = await request.patch(`${api}/api/v2/publications/${initial.id}`, {headers: {...headers, "If-Match": '"1"'}, data: {priority: "MINOR"}});
  expect(edited.status()).toBe(200);
  const minor = (await edited.json()).data;
  expect(minor.priority).toBe("MINOR");
  expect(minor.isCertified).toBe(true);
  const restored = await request.post(`${api}/api/v2/publications/${initial.id}/restore`, {headers: {...headers, "If-Match": '"2"'}, data: {sourceRevision: 1}});
  expect(restored.status()).toBe(200);
  expect((await restored.json()).data.isCertified).toBe(true);
  const revisions = await classroom.prisma.publicationRevision.findMany({where: {publicationId: initial.id}});
  expect(revisions).toHaveLength(3);
  expect(revisions.every(row => row.isCertified && row.certifiedByAccountId === classroom.account.id)).toBe(true);
  await classroom.prisma.workspaceMember.deleteMany({where: {accountId: classroom.account.id}});
  await classroom.prisma.teachingAssignment.deleteMany({where: {accountId: classroom.account.id}});
  expect((await create()).status()).toBe(403);
  const blocked = await request.patch(`${api}/api/v2/publications/${initial.id}`, {headers: {...headers, "If-Match": '"3"'}, data: {content: "无权限的修改"}});
  expect(blocked.status()).toBe(403);
  expect((await classroom.prisma.publication.findUnique({where: {id: initial.id}})).revision).toBe(3);
});

test("teacher notice priorities and popup choices are saved and notices reach the student", async ({classroom}) => {
  test.setTimeout(90000);
  const teacher = await classroom.open("teacher");
  const student = await classroom.open("student");
  const composer = teacher.page.locator(".publication-composer");
  for (const [label, priority, popup] of [["次要", "MINOR", false], ["次要", "MINOR", true], ["普通", "NORMAL", true], ["重要", "IMPORTANT", true], ["紧急", "URGENT", true]]) {
    const refreshCount = student.frames.filter(frame => frame.includes("publication.feed.changed")).length;
    await composer.getByRole("button", {name: "通知", exact: true}).click();
    await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
    await teacher.page.getByRole("option", {name: /高一一班/}).click();
    await teacher.page.keyboard.press("Escape");
    const prioritySelect = composer.locator(".v-select").filter({hasText: "优先级"});
    if (!await prioritySelect.isVisible()) await composer.locator("summary").filter({hasText: "时间与优先级"}).click();
    await prioritySelect.click();
    await teacher.page.getByRole("option", {name: label, exact: true}).click();
    const toggle = composer.getByRole("checkbox", {name: "NPEduTools 弹窗提示", exact: true});
    if (priority === "MINOR") {
      await expect(toggle).toBeEnabled();
      await toggle.setChecked(popup);
    } else {
      await expect(toggle).toBeDisabled();
      await expect(toggle).toBeChecked();
    }
    const content = `${label}通知弹窗=${popup}`;
    await composer.getByRole("textbox", {name: "正文 正文", exact: true}).fill(content);
    const created = teacher.page.waitForResponse(response => response.url() === `${api}/api/v2/publications` && response.request().method() === "POST");
    await composer.getByRole("button", {name: "核对并发布", exact: true}).click();
    await composer.page().locator(".publication-preview").getByRole("button", {name: "正式发布", exact: true}).click();
    const response = await created;
    expect(response.status()).toBe(201);
    const row = (await response.json()).data;
    expect(row.priority).toBe(priority);
    expect(row.isCertified).toBe(true);
    expect(row.certifiedByAccountId).toBe(classroom.account.id);
    const revision = await classroom.prisma.publicationRevision.findUnique({where: {
      publicationId_revision: {publicationId: row.id, revision: row.revision},
    }});
    expect(revision.isCertified).toBe(true);
    expect(row.contentJson.popupEnabled).toBe(popup);
    await teacher.page.getByRole("button", {name: "完成", exact: true}).click();
    await expect.poll(() => student.frames.filter(frame => frame.includes("publication.feed.changed")).length).toBeGreaterThan(refreshCount);
    await expect(student.page.getByText(content, {exact: true})).toBeVisible();
  }
  expect(teacher.errors).toEqual([]);
  expect(student.errors).toEqual([]);
});

test("teacher publish commits a revision and reaches the student through real Socket.IO", async ({classroom}) => {
  const teacher = await classroom.open("teacher");
  const student = await classroom.open("student");
  await expect.poll(() => student.frames.some(frame => frame.includes('"workspaces-joined"'))).toBe(true);
  await teacher.page.locator(".v-select").filter({hasText: "科目"}).first().click();
  await teacher.page.getByRole("option", {name: "数学", exact: true}).click();
  await teacher.page.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
  await teacher.page.getByRole("option", {name: /高一一班/}).click();
  await teacher.page.keyboard.press("Escape");
  const content = "真实数据库：完成数学第十页";
  await teacher.page.getByRole("textbox", {name: "正文 正文", exact: true}).fill(content);
  const created = teacher.page.waitForResponse(response => response.url() === `${api}/api/v2/publications` && response.request().method() === "POST");
  await teacher.page.getByRole("button", {name: "核对并发布", exact: true}).click();
  await teacher.page.locator(".publication-preview").getByRole("button", {name: "正式发布", exact: true}).click();
  expect((await created).status()).toBe(201);
  const rows = await classroom.rows();
  expect(rows).toHaveLength(1);
  expect(rows[0].content).toBe(content);
  expect(rows[0].revisions).toHaveLength(1);
  await expect.poll(() => student.frames.some(frame => frame.includes('"publication.feed.changed"') && !frame.includes(rows[0].id))).toBe(true);
  await expect(student.page.getByText(content, {exact: true})).toBeVisible();
  expect(teacher.errors).toEqual([]);
  expect(student.errors).toEqual([]);
});

test("a lost teacher response is reconciled by the KV receipt without a second write", async ({classroom}) => {
  const {page} = await classroom.open("teacher");
  const path = `${api}/api/v2/publications`;
  const posts = [];
  await page.route(path, async route => {
    if (route.request().method() !== "POST") return route.continue();
    posts.push(route.request().postDataJSON().clientRequestId);
    const committed = await route.fetch();
    expect(committed.status()).toBe(201);
    await route.abort("failed");
  });
  const composer = page.locator(".publication-composer");
  await composer.locator(".v-select").filter({hasText: "科目"}).first().click();
  await page.getByRole("option", {name: "数学", exact: true}).click();
  await composer.getByRole("combobox", {name: "发布到 发布到", exact: true}).click();
  await page.getByRole("option", {name: /高一一班/}).click();
  await page.keyboard.press("Escape");
  const body = composer.getByRole("textbox", {name: "正文 正文", exact: true});
  await body.fill("响应中断后核对本次作业");
  const receipt = page.waitForResponse(response => response.url().startsWith(path + "/receipts/"));
  await composer.getByRole("button", {name: "核对并发布", exact: true}).click();
  await composer.page().locator(".publication-preview").getByRole("button", {name: "正式发布", exact: true}).click();
  const response = await receipt;
  expect(response.status()).toBe(200);
  expect(posts).toEqual([(await response.json()).data.clientRequestId]);
  await expect(body).toHaveValue("");
  const rows = await classroom.rows();
  expect(rows).toHaveLength(1);
  expect(rows[0].revisions).toHaveLength(1);
  expect(rows[0].content).toBe("响应中断后核对本次作业");
});
