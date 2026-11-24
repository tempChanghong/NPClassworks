import assert from "node:assert/strict";
import {after, afterEach, before, beforeEach, test} from "node:test";
import {nextTick} from "vue";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";

let h;
const base = "/api/v2/admin/schools/school";
const nextSchoolId = "other-school";
const nextBase = `/api/v2/admin/schools/${nextSchoolId}`;
const account = {id: "other", name: "教师甲", username: "teacher-a", disabled: false, workspaces: []};
const membership = role => ({role, school: {id: "school", name: "测试学校", code: "TEST", terms: [{id: "term", status: "ACTIVE"}]}});
const heldResponses = new Set();
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
afterEach(() => {
  for (const release of heldResponses) release();
  heldResponses.clear();
});
beforeEach(() => {
  h.reset();
  h.api.saveAccountTokens({accessToken: "admin-token", refreshToken: "admin-refresh"});
  for (const [path, data] of [
    ["/accounts/local/status", {bootstrapRequired: false}], ["/api/v2/catalog/schools", [{id: "school", code: "TEST"}]],
    ["/api/v2/me/schools", [membership("OWNER")]], [`${base}/local-accounts`, [account]],
    [`${base}/workspace-memberships`, {workspaces: []}], [`${base}/classroom-screens`, []],
    [`${base}/homework-settings`, {}],
  ]) h.routes.set(`GET ${path}`, (_req, reply) => reply(data));
});
async function open() {
  const m = await h.openAdminAccounts();
  await eventually(() => {
    assert.equal(m.state.localAccounts.value.length, 1);
    assert.equal(m.state.rosterBusy.value, false);
    assert.equal(m.state.adminMembershipsStatus.value, "loaded");
  });
  return m;
}
async function settle(pending, accepted, pin) {
  await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true));
  if (pin !== undefined) h.dialogs.actionDialogState.value = pin;
  h.dialogs.settleActionDialog(accepted);
  await pending;
}
function prepareSecondSchool(accounts = []) {
  const schools = [membership("OWNER"), {role: "ADMIN", school: {id: nextSchoolId, name: "另一所学校", terms: []}}];
  h.routes.set("GET /api/v2/me/schools", (_req, reply) => reply(schools));
  h.routes.set(`GET ${nextBase}/local-accounts`, (_req, reply) => reply(accounts));
}
async function selectSecondSchool({state, router}, {discardDraft = false} = {}) {
  state.guardedSchoolId.value = nextSchoolId;
  if (discardDraft) {
    await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true, "confirm leaving the old draft"));
    h.dialogs.settleActionDialog(true);
  }
  await eventually(() => {
    assert.equal(router.currentRoute.value.query.section, "accounts");
    assert.equal(router.currentRoute.value.query.school, nextSchoolId);
    assert.equal(state.selectedSchoolId.value, nextSchoolId);
    assert.equal(state.accountWorkspace.value, true);
  });
}
function holdReply() {
  const started = deferred(), release = deferred();
  heldResponses.add(release.resolve);
  return {started, release};
}
async function waitForRequest(started, label) {
  let requested = false;
  void started.promise.then(() => { requested = true; });
  await eventually(() => assert.ok(requested, label));
}
const writes = () => h.requests.filter(req => req.method !== "GET");
const reads = () => h.requests.filter(req => req.method === "GET");

test("administrator creation preserves failed drafts and only generates credentials on success", async () => {
  const {state: s} = await open();
  Object.assign(s.recentCredentials, {value: [{username: "previous"}]});
  s.newAdminUsername.value = "new-admin"; s.newAdminName.value = "新管理员"; s.newAdminPin.value = "1234";
  assert.equal(s.currentSectionHasUnsavedChanges.value, true);
  h.routes.set(`POST ${base}/local-admins`, (_req, reply) => reply({message: "无权限"}, 403));
  await s.createAdministrator();
  assert.equal(s.newAdminPin.value, "1234");
  assert.deepEqual(s.recentCredentials.value, [{username: "previous"}]);
  assert.equal(s.accountBusy.value, false);
  h.routes.set(`POST ${base}/local-admins`, (req, reply) => {
    assert.equal(req.headers.authorization, "Bearer admin-token");
    assert.deepEqual(req.body, {username: "new-admin", name: "新管理员", pin: "1234", role: "ADMIN"}); reply({});
  });
  h.requests.length = 0;
  await s.createAdministrator();
  assert.equal(s.newAdminPin.value, "");
  assert.equal(s.currentSectionHasUnsavedChanges.value, false);
  assert.deepEqual(s.recentCredentials.value, [{school: "测试学校", name: "新管理员", username: "new-admin", pin: "1234", workspaces: "管理员"}]);
  assert.deepEqual(writes().map(req => req.path), [`${base}/local-admins`]);
  assert.deepEqual(reads().map(req => req.path), [`${base}/local-accounts`], "creation refreshes only the account directory");
});

test("cancelled PIN reset, disable and deactivation send no writes; a failed PIN reset retains credentials", async () => {
  const {state: s} = await open();
  for (const action of [() => s.resetAccountPin(account), () => s.setAccountDisabled(account, true), () => s.deactivateAccount(account)])
    await settle(action(), false);
  assert.equal(writes().length, 0);
  s.recentCredentials.value = [{username: "previous"}];
  h.routes.set(`PATCH ${base}/local-accounts/other`, (_req, reply) => reply({message: "禁止修改"}, 403));
  await settle(s.resetAccountPin(account), true, "5678");
  assert.deepEqual(s.recentCredentials.value, [{username: "previous"}]);
  h.routes.set(`PATCH ${base}/local-accounts/other`, (req, reply) => { assert.deepEqual(req.body, {pin: "5678"}); reply({}); });
  await settle(s.resetAccountPin(account), true, "5678");
  assert.equal(s.recentCredentials.value[0].pin, "5678");
  assert.equal(s.recentCredentials.value[0].workspaces, "PIN 已重置");
});

test("disable undo retains the original school; failed writes offer no undo", async () => {
  const page = await open(), s = page.state;
  h.routes.set(`PATCH ${base}/local-accounts/other`, (_req, reply) => reply({message: "禁止修改"}, 403));
  await settle(s.setAccountDisabled(account, true), true);
  assert.equal(s.undoOffer.value, null);
  h.routes.set(`PATCH ${base}/local-accounts/other`, (_req, reply) => reply({}));
  await settle(s.setAccountDisabled(account, true), true);
  const originalMessage = "测试学校（学校代码 TEST） · 已停用账号“教师甲（短账号 teacher-a）”";
  assert.equal(s.undoOffer.value?.message, originalMessage);
  // The shared undo callback must keep the original school even if context later changes.
  const sameAccountAtSecondSchool = {...account, id: "other-school-account"};
  prepareSecondSchool([sameAccountAtSecondSchool]);
  await selectSecondSchool(page);
  await eventually(() => assert.deepEqual(s.localAccounts.value, [sameAccountAtSecondSchool]));
  assert.equal(s.undoOffer.value?.message, originalMessage);
  const count = writes().length;
  await s.undoAdminOperation();
  assert.equal(writes().length, count + 1);
  assert.equal(writes().at(-1).path, `${base}/local-accounts/other`);
  assert.deepEqual(writes().at(-1).body, {disabled: false});
});

for (const outcome of ["success", "failure"]) test(`an older undo's ${outcome} does not dismiss a later account operation's undo`, async () => {
  const {state: s} = await open(), {started, release} = holdReply();
  let restoring = false;
  h.routes.set(`PATCH ${base}/local-accounts/other`, async (req, reply) => {
    if (restoring && req.body.disabled === false) {
      started.resolve(); await release.promise;
      return reply(outcome === "success" ? {} : {message: "原撤销失败"}, outcome === "success" ? 200 : 409);
    }
    reply({});
  });
  h.routes.set(`PATCH ${base}/local-accounts/second`, (_req, reply) => reply({}));
  await settle(s.setAccountDisabled(account, true), true);
  restoring = true;
  const undo = s.undoAdminOperation();
  try {
    await waitForRequest(started, "the original undo write reaches the server");
    await settle(s.setAccountDisabled({...account, id: "second", name: "教师乙"}, true), true);
    assert.match(s.undoOffer.value?.message, /教师乙/);
  } finally { release.resolve(); await undo; }
  assert.match(s.undoOffer.value?.message, /教师乙/);
  assert.equal(s.undoBusy.value, false);
  await s.undoAdminOperation();
  assert.equal(writes().at(-1).path, `${base}/local-accounts/second`);
  assert.deepEqual(writes().at(-1).body, {disabled: false});
});

test("an old school's disable refresh cannot replace the new school's undo", async () => {
  const page = await open(), s = page.state, {started, release} = holdReply();
  h.routes.set(`PATCH ${base}/local-accounts/other`, (_req, reply) => reply({}));
  h.routes.set(`GET ${base}/local-accounts`, async (_req, reply) => {
    started.resolve(); await release.promise; reply([account]);
  });
  const nextAccount = {...account, name: "新学校教师"};
  prepareSecondSchool([nextAccount]);
  h.routes.set(`PATCH ${nextBase}/local-accounts/other`, (_req, reply) => reply({}));
  const pending = s.setAccountDisabled(account, true);
  await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true));
  h.dialogs.settleActionDialog(true);
  let currentOffer;
  try {
    await waitForRequest(started, "the old school's refresh starts after its disable write");
    await selectSecondSchool(page);
    await eventually(() => assert.deepEqual(s.localAccounts.value, [nextAccount]));
    await settle(s.setAccountDisabled(s.localAccounts.value[0], true), true);
    currentOffer = s.undoOffer.value;
    assert.equal(currentOffer?.message, "另一所学校（编号 other-school） · 已停用账号“新学校教师（短账号 teacher-a）”");
  } finally { release.resolve(); await pending; }
  assert.equal(s.undoOffer.value, currentOffer);
  assert.deepEqual(writes().map(req => [req.path, req.body.disabled]),
    [[`${base}/local-accounts/other`, true], [`${nextBase}/local-accounts/other`, true]]);
});

test("deactivation refreshes membership and accounts on success; the roster loads when entering teachers", async () => {
  const {state: s, router} = await open();
  h.routes.set(`DELETE ${base}/local-accounts/other`, (_req, reply) => reply({message: "不能注销"}, 403));
  h.requests.length = 0;
  await settle(s.deactivateAccount(account), true);
  assert.match(s.errorMessage.value, /不能注销/);
  assert.deepEqual(reads(), []);
  h.routes.set(`DELETE ${base}/local-accounts/other`, (_req, reply) => reply({}));
  h.requests.length = 0;
  await settle(s.deactivateAccount(account), true);
  await eventually(() => {
    assert.equal(s.accountsLoaded.value, true);
    for (const path of ["/accounts/profile", "/api/v2/me/schools", `${base}/local-accounts`])
      assert.ok(reads().some(req => req.path === path), `refresh ${path}`);
  });
  assert.deepEqual(writes().map(req => [req.method, req.path]), [["DELETE", `${base}/local-accounts/other`]]);
  assert.ok(!reads().some(req => [`${base}/workspace-memberships`, `${base}/classroom-screens`, `${base}/homework-settings`].includes(req.path)));
  await router.push({path: "/classworks-admin", query: {section: "teachers", school: "school", term: "term"}});
  await eventually(() => assert.ok(reads().some(req => req.path === `${base}/workspace-memberships` && req.query.get("termId") === "term")));
});

test("role options remain reactive, account filters combine, and page instances keep separate drafts", async () => {
  const first = await open(), second = await open(), s = first.state;
  assert.deepEqual(s.adminRoleOptions.value.map(option => option.value), ["ADMIN", "OWNER"]);
  s.newAdminRole.value = "OWNER";
  s.schoolMemberships.value = [membership("ADMIN")];
  await nextTick();
  assert.deepEqual(s.adminRoleOptions.value.map(option => option.value), ["ADMIN"]);
  assert.equal(s.newAdminRole.value, "ADMIN");
  s.localAccounts.value = [account, {...account, id: "disabled", schoolRole: "ADMIN", disabled: true}];
  s.accountSearch.value = "TEACHER-A"; s.accountStatusFilter.value = "DISABLED";
  assert.deepEqual(s.filteredLocalAccounts.value.map(item => item.id), ["disabled"]);
  s.newAdminPin.value = "1234";
  assert.equal(second.state.newAdminPin.value, "");
  assert.equal(second.state.accountSearch.value, "");
  first.unmount();
  s.newAdminRole.value = "OWNER";
  s.schoolMemberships.value = [membership("OWNER")];
  await nextTick();
  s.schoolMemberships.value = [membership("ADMIN")];
  await nextTick();
  assert.equal(s.newAdminRole.value, "OWNER", "unmount stops the role watcher");
});

for (const outcome of ["success", "failure"]) {
  test(`an old school's late ${outcome} cannot replace the current account list or release its load`, async () => {
    const page = await open(), s = page.state;
    const old = holdReply(), next = holdReply();
    h.routes.set(`GET ${base}/local-accounts`, async (_req, reply) => {
      old.started.resolve(); await old.release.promise;
      reply(outcome === "success" ? [account] : {message: "旧学校查询失败"}, outcome === "success" ? 200 : 503);
    });
    const nextAccount = {...account, id: "next-account", name: "另一所学校的教师"};
    prepareSecondSchool();
    h.routes.set(`GET ${nextBase}/local-accounts`, async (_req, reply) => {
      next.started.resolve(); await next.release.promise; reply([nextAccount]);
    });
    const oldLoad = s.loadLocalAccounts();
    try {
      await waitForRequest(old.started, "the original account directory request starts");
      await selectSecondSchool(page);
      await waitForRequest(next.started, "the selected school's account directory request starts");
      old.release.resolve(); await oldLoad;
      assert.deepEqual(s.localAccounts.value, [], "old-school accounts must be withdrawn while the next school loads");
      assert.equal(s.accountBusy.value, true, "old query must not release the new query's loading state");
      assert.doesNotMatch(s.errorMessage.value, /旧学校查询失败/);
    } finally { old.release.resolve(); next.release.resolve(); await oldLoad; }
    await eventually(() => {
      assert.deepEqual(s.localAccounts.value, [nextAccount]);
      assert.equal(s.accountBusy.value, false);
    });
  });
}

test("overlapping account refreshes keep the latest snapshot even when the older request completes last", async () => {
  const {state: s} = await open();
  const {started, release} = holdReply();
  h.routes.set(`GET ${base}/local-accounts`, async (_req, reply) => {
    started.resolve(); await release.promise; reply([account]);
  });
  const oldLoad = s.loadLocalAccounts();
  const updated = {...account, disabled: true};
  try {
    await waitForRequest(started, "the older account directory request starts");
    h.routes.set(`GET ${base}/local-accounts`, (_req, reply) => reply([updated]));
    await s.loadLocalAccounts();
  } finally { release.resolve(); await oldLoad; }
  assert.deepEqual(s.localAccounts.value, [updated]);
  assert.equal(s.accountBusy.value, false);
});

for (const outcome of ["success", "failure"]) {
  test(`closing the account page ignores a late ${outcome} from its pending refresh`, async () => {
    const {state: s, unmount} = await open();
    const {started, release} = holdReply();
    h.routes.set(`GET ${base}/local-accounts`, async (_req, reply) => {
      started.resolve(); await release.promise;
      reply(outcome === "success" ? [{...account, name: "关闭后的返回"}] : {message: "关闭后的错误"}, outcome === "success" ? 200 : 503);
    });
    const loading = s.loadLocalAccounts();
    await waitForRequest(started, "the account directory refresh starts before closing");
    unmount(); release.resolve(); await loading;
    assert.deepEqual(s.localAccounts.value, [account]);
    assert.doesNotMatch(s.errorMessage.value, /关闭后的错误/);
  });
}

test("an account list refresh cannot release the busy state of pending administrator creation", async () => {
  const {state: s} = await open();
  const {started, release} = holdReply();
  h.routes.set(`POST ${base}/local-admins`, async (_req, reply) => {
    started.resolve(); await release.promise; reply({});
  });
  s.newAdminUsername.value = "new-admin"; s.newAdminName.value = "新管理员"; s.newAdminPin.value = "1234";
  const creation = s.createAdministrator();
  try {
    await waitForRequest(started, "the administrator creation starts");
    await s.loadLocalAccounts();
    assert.equal(s.accountBusy.value, true);
  } finally { release.resolve(); await creation; }
  assert.equal(s.accountBusy.value, false);
});

test("administrator credentials describe the submitted fields and preserve edits made while saving", async () => {
  const {state: s} = await open(), {started, release} = holdReply();
  h.routes.set(`POST ${base}/local-admins`, async (_req, reply) => { started.resolve(); await release.promise; reply({}); });
  s.newAdminUsername.value = "submitted-admin"; s.newAdminName.value = "已提交管理员"; s.newAdminPin.value = "1234";
  const pending = s.createAdministrator();
  await waitForRequest(started, "the submitted administrator fields reach the original school");
  s.newAdminUsername.value = "next-admin"; s.newAdminName.value = "后续输入"; s.newAdminPin.value = "5678";
  release.resolve(); await pending;
  assert.deepEqual(s.recentCredentials.value, [{school: "测试学校", name: "已提交管理员", username: "submitted-admin", pin: "1234", workspaces: "管理员"}]);
  assert.equal(s.newAdminUsername.value, "next-admin"); assert.equal(s.newAdminName.value, "后续输入"); assert.equal(s.newAdminPin.value, "5678");
});

for (const outcome of ['success', 'failure']) test(`an administrator creation's late ${outcome} cannot publish credentials or clear drafts in another school`, async () => {
  const page = await open(), s = page.state, {started, release} = holdReply();
  h.routes.set(`POST ${base}/local-admins`, async (_req, reply) => { started.resolve(); await release.promise; reply(outcome === 'success' ? {} : {message: '旧学校创建失败'}, outcome === 'success' ? 200 : 503); });
  prepareSecondSchool();
  s.newAdminUsername.value = 'old-admin'; s.newAdminName.value = '原学校管理员'; s.newAdminPin.value = '1234';
  const pending = s.createAdministrator();
  try {
    await waitForRequest(started, "the old school's creation reaches the server");
    await selectSecondSchool(page, {discardDraft: true});
    assert.equal(s.newAdminPin.value, "");
    s.newAdminUsername.value = 'new-school-admin'; s.newAdminName.value = '新学校草稿'; s.newAdminPin.value = '5678';
  } finally { release.resolve(); await pending; }
  assert.deepEqual(writes().map(req => [req.path, req.body]), [[`${base}/local-admins`, {
    username: "old-admin", name: "原学校管理员", pin: "1234", role: "ADMIN",
  }]]);
  assert.deepEqual(s.recentCredentials.value, []);
  assert.equal(s.newAdminName.value, '新学校草稿'); assert.equal(s.newAdminPin.value, '5678');
  assert.doesNotMatch(s.errorMessage.value, /旧学校创建失败/);
  await eventually(() => assert.equal(s.accountBusy.value, false)); // The new school's independent list query can still be loading.
});

for (const operation of ['reset', 'disable', 'deactivate']) test(`leaving accounts while a ${operation} confirmation waits prevents its abandoned write`, async () => {
  const {state: s, unmount} = await open();
  const pending = operation === 'reset' ? s.resetAccountPin(account) : operation === 'disable' ? s.setAccountDisabled(account, true) : s.deactivateAccount(account);
  await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true));
  unmount();
  if (operation === 'reset') h.dialogs.actionDialogState.value = '5678';
  h.dialogs.settleActionDialog(true); await pending;
  assert.deepEqual(writes(), []);
});
