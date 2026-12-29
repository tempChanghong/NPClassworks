import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";

let h;
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => {
  h.reset();
  navigator.onLine = true;
  document.visibilityState = "visible";
});

const validate = "POST /api/v2/catalog/administrative-classes/class-a/student-selection/validate";
const feed = "GET /api/v2/publications/feed";
const history = "GET /api/v2/publications";
const unavailable = (_req, reply) => reply({message: "服务暂不可用"}, 503);
function student() {
  const store = h.newStore();
  store.selection = {schoolId: "school", administrativeClassId: "class-a", courseGroupIds: {}, declinedSubjectIds: []};
  const ok = (path, result) => h.routes.set("GET /api/v2/catalog/" + path, (_req, reply) => reply(result));
  ok("schools", [{id: "school"}]);
  ok("terms/current", {id: "term"});
  ok("grades", []);
  ok("workspaces", [{id: "class-a"}]);
  ok("administrative-classes/class-a/course-options", {administrativeClass: {id: "class-a"}, subjects: []});
  h.routes.set(validate, (_req, reply) => reply({normalized: {courseGroupIds: {}, declinedSubjectIds: []}, confirmedAt: "now"}));
  h.publications.push({id: "visible", revision: 1, targets: [{workspaceId: "class-a"}]});
  return store;
}

test("selection outage preserves the class and board until online revalidation", async () => {
  const store = student();
  const normal = h.routes.get(validate);
  h.routes.set(validate, unavailable);
  await store.bootstrapStudent();
  assert.equal(store.feed[0]?.id, "visible");
  assert.equal(store.selectionNeedsConfirmation, false);
  assert.equal(store.selectionDialog, false);
  assert.match(store.studentRecovery, /保留原选择/);
  await assert.rejects(store.commitStudentSelection(store.selection));
  assert.equal(store.selectionNeedsConfirmation, false);
  h.routes.set(validate, normal);
  store.startRealtime();
  window.dispatchEvent(new globalThis.Event("online"));
  await eventually(() => assert.equal(store.selection.confirmedAt, "now"));
  assert.equal(store.studentRecovery, "");
});

test("authoritative selection errors still require a decision or clear the missing class", async () => {
  const store = student();
  h.routes.set(validate, (_req, reply) => reply({code: "STUDENT_SELECTION_INVALID", data: {issues: ["subject"]}}, 422));
  await store.bootstrapStudent();
  assert.equal(store.selectionNeedsConfirmation, true);
  assert.equal(store.selectionDialog, true);
  h.routes.set(validate, (_req, reply) => reply({code: "ADMIN_CLASS_NOT_FOUND"}, 404));
  await store.bootstrapStudent();
  assert.deepEqual(store.selection, {});
  assert.deepEqual(store.feed, []);
});

test("a background recheck cannot dismiss an open selector with invalid choices", async () => {
  const store = student();
  store.selectionDialog = true;
  h.routes.set(validate, (_req, reply) => reply({code: "STUDENT_SELECTION_INVALID", data: {issues: ["subject"]}}, 422));
  await store.bootstrapStudent({promptForSelection: false});
  assert.equal(store.selectionDialog, true);
  assert.equal(store.selectionNeedsConfirmation, true);
});

test("automatic selection refresh keeps verified homework and current class names when storage is full", async () => {
  const store = student();
  store.selection.administrativeClassName = "旧班名";
  h.routes.set("GET /api/v2/catalog/workspaces", (_req, reply) => reply([{id: "class-a", name: "高二一班"}]));
  const write = h.storage.setItem;
  h.storage.setItem = () => { throw new Error("storage full"); };
  try {
    await store.bootstrapStudent();
    assert.equal(store.feed[0]?.id, "visible");
    assert.equal(store.selectedClassName, "高二一班");
    assert.equal(store.studentError, "");
    assert.ok(store.selectionStorageFailed);
  } finally {
    h.storage.setItem = write;
  }
  await store.bootstrapStudent();
  assert.equal(store.selectionStorageFailed, false);
  assert.equal(JSON.parse(h.storage.getItem("classworks-v2-student-selection")).administrativeClassName, "高二一班");
});

test("a refused storage write leaves the active class and editor intact", async () => {
  const store = student();
  await store.bootstrapStudent();
  const selection = store.selection, board = store.feed;
  store.selectionDialog = true;
  const write = h.storage.setItem;
  h.storage.setItem = () => { throw new Error("storage full"); };
  try {
    await assert.rejects(store.commitStudentSelection(selection), /storage full/);
  } finally {
    h.storage.setItem = write;
  }
  assert.equal(store.selection, selection);
  assert.equal(store.feed, board);
  assert.equal(store.selectionDialog, true);
});

test("the selector closes after saving even if a recheck supersedes the room join", async () => {
  const store = student();
  await store.bootstrapStudent();
  store.selectionDialog = true;
  h.realtime.leaveWorkspaces();
  h.realtime.setConnected(true);
  const saving = store.commitStudentSelection(store.selection);
  await eventually(() => assert.ok(h.realtime.rooms.has("class-a")));
  assert.equal(store.selectionDialog, false);
  const recheck = store.bootstrapStudent({promptForSelection: false});
  h.realtime.emitServerEvent("workspaces-joined", {workspaceIds: ["class-a"]});
  await Promise.all([saving, recheck]);
  assert.equal(store.selectionDialog, false);
});

test("late validation cannot restore a selection cleared by the student", async () => {
  const store = student();
  const started = deferred(), release = deferred();
  h.routes.set(validate, async (_req, reply) => {
    started.resolve(); await release.promise;
    reply({normalized: {courseGroupIds: {}, declinedSubjectIds: []}, confirmedAt: "old"});
  });
  const pending = store.bootstrapStudent();
  await started.promise;
  store.clearStudentSelection();
  release.resolve();
  await pending;
  assert.deepEqual(store.selection, {});
  assert.equal(store.studentLoading, false);
  assert.equal(h.storage.getItem("classworks-v2-student-selection"), null);
});

test("only same-scope transient failures retain a student snapshot", async () => {
  const store = student();
  const normal = h.routes.get(feed);
  await store.loadStudentFeed();
  const readAt = store.studentFeedReadAt;
  h.routes.set(feed, unavailable);
  await store.loadStudentFeed();
  assert.ok(readAt);
  assert.equal(store.studentFeedReadAt, readAt);
  assert.equal(store.feed[0]?.id, "visible");
  assert.ok(store.feedLoadError);
  for (const change of [
    () => { store.selection.administrativeClassId = "class-b"; },
    () => { store.selection.courseGroupIds = {physics: "group"}; },
    () => { store.term = {id: "next"}; },
    () => { store.boardDate = "2030-06-01"; },
  ]) {
    h.routes.set(feed, normal);
    await store.loadStudentFeed();
    assert.equal(store.feed[0]?.id, "visible");
    change();
    h.routes.set(feed, unavailable);
    await store.loadStudentFeed();
    assert.deepEqual(store.feed, []);
    assert.equal(store.studentFeedReadAt, null);
  }
  h.routes.set(feed, normal);
  await store.loadStudentFeed();
  h.routes.set(feed, (_req, reply) => reply({}, 403));
  await store.loadStudentFeed();
  assert.deepEqual(store.feed, []);
});

test("trash receipts and confirmed empty results supersede stale and in-flight reads", async () => {
  const store = student();
  await store.loadStudentFeed();
  const normal = h.routes.get(feed);
  const started = deferred(), release = deferred();
  h.routes.set(feed, async (_req, reply) => {
    started.resolve(); await release.promise; reply({items: h.publications});
  });
  const pending = store.loadStudentFeed();
  await started.promise;
  h.routes.set(feed, unavailable);
  await store.refreshAfterTrash({action: "TRASH", publicationId: "visible", revision: 1, workspaceId: "class-a"});
  release.resolve();
  await pending;
  assert.deepEqual(store.feed, []);
  h.routes.set(feed, normal);
  await store.loadStudentFeed();
  h.publications.length = 0;
  await store.loadStudentFeed();
  assert.equal(store.feedLoadError, "");
  h.routes.set(feed, unavailable);
  await store.loadStudentFeed();
  assert.deepEqual(store.feed, []);
});

for (const [route, key, retry] of [
  [history, "teacherHistoryError", "refreshTeacherPublications"],
  ["GET /api/v2/publications/action-required", "teacherActionsError", "refreshTeacherActionCenter"],
]) {
  test(route + " failure isolates the list and retry preserves the verified session", async () => {
    const store = student();
    h.api.saveAccountTokens({accessToken: "teacher"});
    const normal = h.routes.get(route);
    h.routes.set(route, unavailable);
    await store.bootstrapTeacher();
    assert.equal(store.isTeacherSignedIn, true);
    assert.equal(store.teacherWorkspaces.length, 1);
    assert.equal(store.teacherSubjects[0]?.id, "math");
    assert.equal(store.teacherError, "");
    assert.ok(store[key]);
    const version = store.teacherSessionVersion;
    h.routes.set(route, normal);
    await store[retry]();
    assert.equal(store[key], "");
    assert.equal(store.teacherSessionVersion, version);
  });
}

for (const selected of [false, true]) {
  test("teacher offline startup recovers once on a burst of resume events, student selection " + selected, async () => {
    const store = selected ? student() : h.newStore();
    h.api.saveAccountTokens({accessToken: "teacher"});
    const profile = "GET /accounts/profile";
    h.routes.set(profile, unavailable);
    await store.bootstrapTeacher();
    assert.equal(store.teacherRecovery, true);
    assert.equal(store.isTeacherSignedIn, false);
    let attempts = 0;
    h.routes.set(profile, (_req, reply) => { attempts++; reply({id: "teacher"}); });
    store.startRealtime({activeRole: () => "teacher"});
    window.dispatchEvent(new globalThis.Event("online"));
    window.dispatchEvent(new globalThis.Event("visibilitychange"));
    h.realtime.emitServerEvent("connect");
    await eventually(() => assert.equal(store.teacherRecovery, false));
    assert.equal(store.isTeacherSignedIn, true);
    assert.equal(attempts, 1);
    await store.signOutTeacher();
    window.dispatchEvent(new globalThis.Event("online"));
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(attempts, 1);
    assert.equal(store.account, null);
  });
}

test("revoked permissions clear protected teacher state instead of offering offline access", async () => {
  const store = student();
  h.api.saveAccountTokens({accessToken: "teacher"});
  await store.bootstrapTeacher();
  assert.equal(store.teacherPublications.length, 1);
  h.routes.set("GET /api/v2/me/workspaces", (_req, reply) => reply({}, 403));
  await store.bootstrapTeacher();
  assert.equal(store.teacherRecovery, false);
  assert.equal(store.account, null);
  assert.deepEqual(store.memberships, []);
  assert.deepEqual(store.teacherPublications, []);
});

test("list recovery also removes the error left by an explicit refresh", async () => {
  const store = student();
  h.api.saveAccountTokens({accessToken: "teacher"});
  await store.bootstrapTeacher();
  const normal = h.routes.get(history);
  h.routes.set(history, unavailable);
  await store.refreshTeacherPublications();
  assert.ok(store.teacherHistoryError);
  h.routes.set(history, normal);
  await store.refreshTeacherPublications();
  assert.equal(store.teacherHistoryError, "");
  assert.equal(store.teacherError, "");
});

test("one early online event can recover when the API becomes reachable a little later", async () => {
  const store = h.newStore();
  h.api.saveAccountTokens({accessToken: "teacher"});
  let attempts = 0;
  h.routes.set("GET /accounts/profile", (_req, reply) => {
    if (++attempts <= 2) unavailable(_req, reply);
    else reply({id: "teacher"});
  });
  await store.bootstrapTeacher();
  store.startRealtime({activeRole: () => "teacher"});
  window.dispatchEvent(new globalThis.Event("online"));
  await eventually(() => assert.equal(store.isTeacherSignedIn, true));
  assert.equal(attempts, 3);
  assert.equal(h.requests.filter(req => req.method === "POST").length, 0);
});

test("a slow class directory does not delay validation or expose unchecked rooms", async () => {
  const store = student();
  const release = deferred(), started = deferred();
  h.routes.set("GET /api/v2/catalog/workspaces", async (_req, reply) => {
    started.resolve();
    await release.promise;
    reply([]);
  });
  const loading = store.bootstrapStudent();
  try {
    await started.promise;
    await eventually(() => assert.ok(h.requests.some(req => req.path.endsWith("/student-selection/validate"))));
    assert.deepEqual(store.realtimeWorkspaceIds, []);
    await store.loadStudentFeed();
    assert.equal(h.requests.some(req => req.path.endsWith("/feed")), false);
  } finally { release.resolve(); await loading; }
  assert.deepEqual(store.selection, {});
  assert.equal(h.requests.some(req => req.path.endsWith("/feed")), false);
});

test("parallel validation cannot add a group missing from the class options", async () => {
  const store = student();
  h.routes.set(validate, (_req, reply) => reply({
    normalized: {courseGroupIds: {math: "unavailable"}, declinedSubjectIds: []},
  }));
  await store.bootstrapStudent();
  assert.ok(store.studentRecovery);
  assert.deepEqual(store.realtimeWorkspaceIds, []);
  assert.equal(h.requests.some(req => req.path.endsWith("/feed")), false);
});

test("leaving the login surface before a response prevents saving credentials", async () => {
  const release = deferred(), started = deferred();
  h.routes.set("POST /accounts/local/login", async (_req, reply) => {
    started.resolve();
    await release.promise;
    reply({access_token: "late", refresh_token: "late", account: {id: "teacher"}});
  });
  let current = true;
  const login = h.api.loginWithSchoolAccount({schoolCode: "school", username: "test", password: "test"}, () => current);
  await started.promise;
  current = false;
  release.resolve();
  await assert.rejects(login, {code: "ERR_CANCELED"});
  assert.ok(!h.api.getAccountTokens().accessToken);
});

test("an invalidation during the initial feed waits for it and replaces the outdated result", async () => {
  const store = student();
  const started = deferred(), release = deferred();
  let reads = 0;
  h.routes.set(feed, async (_req, reply) => {
    const id = ++reads === 1 ? "initial" : "new";
    if (id === "initial") { started.resolve(); await release.promise; }
    reply({items: [{id}]});
  });
  const startup = store.bootstrapStudent();
  store.startRealtime({startup});
  try {
    await started.promise;
    h.realtime.emitServerEvent("publication.updated");
    h.realtime.emitServerEvent("publication.created");
    assert.equal(reads, 1);
    release.resolve();
    await startup;
    await eventually(() => assert.equal(store.feed[0]?.id, "new"));
    assert.equal(reads, 2);
  } finally { release.resolve(); store.stopRealtime(); }
});

for (const late of [false, true]) {
  test("joining the class " + (late ? "after HTTP reconciles the gap once" : "before HTTP needs only one read"), async () => {
    const store = student();
    h.realtime.setConnected(true);
    let reads = 0;
    h.routes.set(feed, (_req, reply) => reply({items: [{id: ++reads}]}));
    const startup = store.bootstrapStudent();
    store.startRealtime({startup});
    await eventually(() => assert.ok(h.realtime.rooms.has("class-a")));
    if (late) await startup;
    else assert.equal(reads, 0);
    h.realtime.emitServerEvent("workspaces-joined", {workspaceIds: ["other"]});
    for (let i = 0; i < 3; i++) h.realtime.emitServerEvent("workspaces-joined", {workspaceIds: ["class-a"]});
    await startup;
    await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(reads, late ? 2 : 1);
    assert.equal(store.feed[0].id, reads);
  });
}

for (const role of ["student", "teacher"]) {
  test(role + " shares manual reads but rechecks changes received during a slow response", async () => {
    const store = student();
    store.feedAudience = role;
    if (role === "teacher") {
      h.api.saveAccountTokens({accessToken: "teacher"});
      await store.bootstrapTeacher();
    }
    const release = deferred();
    let reads = 0;
    h.routes.set(role === "student" ? feed : history, async (_req, reply) => {
      const id = ++reads;
      if (id === 1) await release.promise;
      reply({items: [{id}]});
    });
    store.startRealtime();
    const read = () => role === "student" ? store.loadStudentFeed() : store.refreshTeacherPublications();
    const pending = Promise.all([read(), read(), read()]);
    try {
      await eventually(() => assert.equal(reads, 1));
      for (const type of ["restored", "updated", "withdrawn", "updated"]) {
        h.realtime.emitServerEvent("publication." + type);
      }
      await new Promise(resolve => setTimeout(resolve, 350));
      assert.equal(reads, 1);
      h.realtime.emitServerEvent("publication.feed.changed");
      release.resolve();
      await pending;
      await eventually(() => assert.equal((role === "student" ? store.feed : store.teacherPublications)[0]?.id, 2));
      assert.equal(reads, 2);
    } finally { release.resolve(); store.stopRealtime(); }
  });
}

test("confirmed writes resolve before list responses, with independent failure and retry state", async () => {
  const store = h.newStore();
  store.feedAudience = "teacher";
  h.api.saveAccountTokens({accessToken: "teacher"});
  await store.bootstrapTeacher();
  const release = deferred();
  const fail = async (req, reply) => { await release.promise; unavailable(req, reply); };
  h.routes.set(history, fail);
  h.routes.set(history + "/action-required", fail);
  let saved;
  try {
    void store.publish({status: "PUBLISHED", content: "只提交一次"}).then(result => { saved = result; });
    await eventually(() => assert.equal(saved?.id, "publication-1"));
    assert.ok(store.teacherPublicationsLoading && store.teacherActionCenterLoading);
  } finally { release.resolve(); }
  await eventually(() => assert.ok(store.teacherHistoryError && store.teacherActionsError));
  assert.equal(store.teacherError, "");
  h.routes.set(history, (_req, reply) => reply({items: h.publications}));
  await store.refreshTeacherPublications();
  assert.equal(store.teacherHistoryError, "");
  assert.equal(store.teacherPublications.length, 1);
  assert.equal(h.publications.length, 1);
});

test("a malformed or unrelated receipt and a generic 404 never authorize another POST", async () => {
  const store = h.newStore();
  store.feedAudience = "teacher";
  h.api.saveAccountTokens({accessToken: "teacher"});
  await store.bootstrapTeacher();
  let writes = 0, key;
  h.routes.set("POST /api/v2/publications", (req, reply) => {
    writes++;
    key = req.body.clientRequestId;
    h.routes.set(history + "/receipts/" + key, unavailable);
    reply({}, 504);
  });
  const input = {status: "PUBLISHED", content: "仅一次"};
  await assert.rejects(store.publish(input));
  for (const [status, body] of [[200, {}], [200, {clientRequestId: "other", publicationId: "a", publication: {id: "a"}}],
    [404, {code: "NOT_FOUND"}], [403, {}]]) {
    h.routes.set(history + "/receipts/" + key, (_req, reply) => reply(body, status));
    await assert.rejects(store.publish(input));
    assert.equal(writes, 1);
    assert.match(store.teacherError, /核对/);
  }
  h.routes.set(history + "/receipts/" + key, (_req, reply) => reply({
    clientRequestId: key, publicationId: "accepted", publication: {id: "accepted", revision: 1},
  }));
  assert.equal((await store.publish(input)).id, "accepted");
  assert.equal(writes, 1);
});

test("trash refresh removes only a confirmed target and preserves newer revisions", async () => {
  const store = student();
  store.selection.courseGroupIds = {math: "class-b"};
  h.publications[0].targets.push({workspaceId: "class-b"});
  await store.loadStudentFeed();
  h.routes.set(feed, unavailable);
  const op = {action: "TRASH", workspaceId: "class-a", publicationId: "visible", revision: 1, boardDate: store.boardDate};
  await store.refreshAfterTrash(op, {confirmed: false});
  assert.equal(store.feed[0].targets.length, 2);
  await store.refreshAfterTrash(op);
  assert.deepEqual(store.feed[0].targets, [{workspaceId: "class-b"}]);
  store.feed[0].revision = 3;
  await store.refreshAfterTrash({...op, workspaceId: "class-b"});
  assert.equal(store.feed[0].revision, 3);
});

test("a socket connecting just after discovery joins before the first scan without duplicating it", async () => {
  const store = student();
  h.realtime.setConnected(false);
  let reads = 0;
  h.routes.set(feed, (_req, reply) => reply({items: [{id: ++reads}]}));
  const startup = store.bootstrapStudent();
  store.startRealtime({startup});
  await eventually(() => assert.equal(store.selection.confirmedAt, "now"));
  assert.equal(reads, 0);
  h.realtime.setConnected(true);
  h.realtime.emitServerEvent("connect");
  assert.ok(h.realtime.rooms.has("class-a"));
  h.realtime.emitServerEvent("workspaces-joined", {workspaceIds: ["class-a"]});
  await startup;
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(reads, 1);
});

test("a hidden student page defers changes and reconciles once when shown", async () => {
  const store = student();
  let reads = 0;
  h.routes.set(feed, (_req, reply) => reply({items: [{id: ++reads}]}));
  store.startRealtime();
  document.visibilityState = "hidden";
  for (let i = 0; i < 5; i++) h.realtime.emitServerEvent("publication.updated");
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(reads, 0);
  document.visibilityState = "visible";
  window.dispatchEvent(new globalThis.Event("visibilitychange"));
  await eventually(() => assert.equal(store.feed[0]?.id, 1));
  assert.equal(reads, 1);
});
