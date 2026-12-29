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
