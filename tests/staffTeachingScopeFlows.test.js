import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {nextTick} from "vue";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";

let h;
const base = "/api/v2/admin/schools";
const panels = [
  {name: "staff", component: "StaffResponsibilityManager", endpoint: "staff-responsibilities"},
  {name: "teaching", component: "TeachingRelationshipOverview", endpoint: "teaching-relationships"},
];
const snapshot = (school = "school", term = "term") => ({
  marker: `${school}:${term}`, school: {gradeLeaderMustBeHomeroom: true, gradeLeaderMustTeach: true, homeroomMustTeach: true},
  people: [], teacherAccounts: [{id: "teacher", name: "教师甲"}], subjects: [{id: "math", name: "数学"}],
  grades: [{id: "grade", name: "高一"}], administrativeClasses: [{id: "class", gradeId: "grade", name: "一班", code: "C1",
    subjectRules: [{subjectId: "math", deliveryMode: "ADMIN_CLASS"}], assignments: []}], courseGroups: [], diagnostics: [],
});
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => {
  h.reset(); h.newStore(); h.api.saveAccountTokens({accessToken: "admin-token", refreshToken: "admin-refresh"});
  for (const panel of panels) for (const school of ["school", "other-school"])
    h.routes.set(`GET ${base}/${school}/${panel.endpoint}`, (req, reply) => reply(snapshot(school, req.query.get("termId"))));
});
async function open(panel) {
  const m = await h.openComponent(`/src/components/admin/${panel.component}.vue`, {schoolId: "school", termId: "term"});
  await eventually(() => {
    assert.equal(m.state.overview.value?.marker, "school:term");
    assert.equal(m.state.loading.value, false);
  });
  return m;
}

for (const panel of panels) {
  for (const outcome of ["success", "failure"]) test(`${panel.name}: an old scope's late ${outcome} cannot replace a new scope's pending load`, async () => {
    const {state: s, props} = await open(panel);
    const started = deferred(), release = deferred(), nextStarted = deferred(), nextRelease = deferred();
    h.routes.set(`GET ${base}/school/${panel.endpoint}`, async (_req, reply) => {
      started.resolve(); await release.promise;
      reply(outcome === "success" ? snapshot() : {message: "旧范围读取失败"}, outcome === "success" ? 200 : 503);
    });
    h.routes.set(`GET ${base}/other-school/${panel.endpoint}`, async (_req, reply) => {
      nextStarted.resolve(); await nextRelease.promise; reply(snapshot("other-school"));
    });
    const oldLoad = s.loadOverview(); await started.promise;
    props.schoolId = "other-school";
    try {
      await nextStarted.promise;
      release.resolve(); await oldLoad;
      assert.equal(s.overview.value, null);
      assert.equal(s.loading.value, true);
      assert.doesNotMatch(s.errorMessage.value, /旧范围读取失败/);
    } finally { release.resolve(); nextRelease.resolve(); }
    await eventually(() => assert.equal(s.overview.value?.marker, "other-school:term"));
  });

  test(`${panel.name}: overlapping refreshes keep the latest successful snapshot`, async () => {
    const {state: s} = await open(panel), started = deferred(), release = deferred();
    const path = `GET ${base}/school/${panel.endpoint}`;
    h.routes.set(path, async (_req, reply) => { started.resolve(); await release.promise; reply(snapshot()); });
    const oldLoad = s.loadOverview(); await started.promise;
    h.routes.set(path, (_req, reply) => reply({...snapshot(), marker: "newest"}));
    try { await s.loadOverview(); }
    finally { release.resolve(); await oldLoad; }
    assert.equal(s.overview.value?.marker, "newest");
  });

  for (const outcome of ["success", "failure"]) test(`${panel.name}: closing the panel ignores a late read ${outcome}`, async () => {
    const {state: s, unmount} = await open(panel), started = deferred(), release = deferred();
    const known = s.overview.value;
    h.routes.set(`GET ${base}/school/${panel.endpoint}`, async (_req, reply) => {
      started.resolve(); await release.promise;
      reply(outcome === "success" ? {...snapshot(), marker: "closed"} : {message: "关闭后的错误"}, outcome === "success" ? 200 : 503);
    });
    const load = s.loadOverview(); await started.promise;
    unmount(); release.resolve(); await load;
    assert.equal(s.overview.value, known);
    assert.doesNotMatch(s.errorMessage.value, /关闭后的错误/);
  });

  test(`${panel.name}: changing terms withdraws the previous editor and undo`, async () => {
    const {state: s, props} = await open(panel);
    if (panel.name === "staff") { s.openGradeDialog(); s.gradeForm.value.accountId = "teacher"; }
    else s.openAssignmentDialog({id: "class", name: "一班"}, {id: "math", name: "数学"}, []);
    s.offerUndo({message: "old term", undo: async () => assert.fail("old undo must not run")});
    props.termId = "next-term"; await nextTick();
    await eventually(() => assert.equal(s.loading.value, false));
    assert.equal(s.undoOffer.value, null);
    assert.equal((panel.name === "staff" ? s.gradeDialog : s.assignmentDialog).value, false);
    assert.equal(s.overview.value?.marker, "school:next-term");
  });
}

const leadership = {id: "role", account: {name: "教师甲"}, accountId: "teacher", gradeId: "grade",
  administrativeClassId: "class", position: "PRIMARY"};
const assignment = {id: "assignment", account: {name: "教师甲"}, accountId: "teacher", workspaceId: "class", subjectId: "math", position: "PRIMARY"};
for (const action of ["grade", "class", "teaching"]) test(`${action}: a successful removal still restores the original relation on undo`, async () => {
  const panel = panels[action === "teaching" ? 1 : 0], {state: s} = await open(panel);
  const endpoint = action === "teaching" ? "teaching-assignments" : `${action}-leaderships`;
  h.routes.set(`DELETE ${base}/school/${endpoint}/${action === "teaching" ? "assignment" : "role"}`, (_req, reply) => reply({}));
  h.routes.set(`PUT ${base}/school/${endpoint}`, (_req, reply) => reply({}));
  const pending = action === "grade" ? s.removeGradeRole(leadership, "高一")
    : action === "class" ? s.removeClassRole(leadership, "一班") : s.removeAssignment(assignment, "一班");
  await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true));
  h.dialogs.settleActionDialog(true); await pending;
  assert.ok(s.undoOffer.value);
  await s.undoLastRemoval();
  const restore = h.requests.find(req => req.method === "PUT");
  assert.equal(restore.path, `${base}/school/${endpoint}`);
  assert.equal(restore.body.accountId, "teacher");
  assert.equal(restore.body[action === "grade" ? "gradeId" : action === "class" ? "administrativeClassId" : "workspaceId"], action === "grade" ? "grade" : "class");
  assert.equal(s.undoOffer.value, null);
  assert.equal(s.errorMessage.value, "");
});
for (const action of ["grade", "class", "teaching"]) for (const change of ["school", "term", "close"]) {
  test(`${action}: ${change} change while confirming a removal sends no write`, async () => {
    const panel = panels[action === "teaching" ? 1 : 0], m = await open(panel), s = m.state;
    const pending = action === "grade" ? s.removeGradeRole(leadership, "高一")
      : action === "class" ? s.removeClassRole(leadership, "一班") : s.removeAssignment(assignment, "一班");
    await eventually(() => assert.equal(h.dialogs.actionDialogState.open, true));
    if (change === "close") m.unmount();
    else if (change === "school") m.props.schoolId = "other-school";
    else m.props.termId = "next-term";
    await nextTick(); h.dialogs.settleActionDialog(true); await pending;
    assert.deepEqual(h.requests.filter(req => req.method !== "GET"), []);
  });
}

const writes = [
  {name: "grade", panel: panels[0], endpoint: "grade-leaderships", prepare(s) {
    s.openGradeDialog(); Object.assign(s.gradeForm.value, {accountId: "teacher", gradeId: "grade"});
  }, run: s => s.saveGradeRole(), busy: s => s.saving.value},
  {name: "class", panel: panels[0], endpoint: "class-leaderships", prepare(s) {
    s.openClassDialog(); Object.assign(s.classForm.value, {accountId: "teacher", administrativeClassId: "class"});
  }, run: s => s.saveClassRole(), busy: s => s.saving.value},
  {name: "single assignment", panel: panels[1], endpoint: "teaching-assignments", prepare(s) {
    s.openAssignmentDialog({id: "class", name: "一班"}, {id: "math", name: "数学"}, []);
    s.singleForm.value.accountId = "teacher";
  }, run: s => s.saveSingleAssignment(), busy: s => s.savingAssignment.value},
  {name: "batch assignment", panel: panels[1], endpoint: "teaching-assignments/bulk", async prepare(s) {
    Object.assign(s.batchForm.value, {accountId: "teacher", subjectId: "math"});
    await nextTick(); s.batchForm.value.workspaceIds = ["class"];
  }, run: s => s.saveBatchAssignments(), busy: s => s.savingAssignment.value},
];
for (const action of writes) for (const outcome of ["success", "failure"]) {
  test(`${action.name}: an old school's save ${outcome} does not affect the next school's pending save`, async () => {
    const {state: s, props} = await open(action.panel);
    const started = deferred(), release = deferred(), nextStarted = deferred(), nextRelease = deferred();
    h.routes.set(`PUT ${base}/school/${action.endpoint}`, async (_req, reply) => {
      started.resolve(); await release.promise;
      reply(outcome === "success" ? {count: 1} : {message: "旧学校保存失败"}, outcome === "success" ? 200 : 503);
    });
    h.routes.set(`PUT ${base}/other-school/${action.endpoint}`, async (_req, reply) => {
      nextStarted.resolve(); await nextRelease.promise; reply({count: 1});
    });
    await action.prepare(s);
    const oldSave = action.run(s); await started.promise;
    let nextSave;
    try {
      props.schoolId = "other-school";
      await eventually(() => assert.equal(s.overview.value?.marker, "other-school:term"));
      await action.prepare(s); nextSave = action.run(s); await nextStarted.promise;
      release.resolve(); await oldSave;
      assert.equal(action.busy(s), true);
      assert.equal(s.overview.value?.marker, "other-school:term");
      assert.equal(s.successMessage.value, "");
      assert.doesNotMatch(s.errorMessage.value, /旧学校保存失败/);
    } finally { release.resolve(); nextRelease.resolve(); await oldSave; await nextSave; }
    assert.equal(action.busy(s), false);
    assert.match(s.successMessage.value, /已/);
  });
}

for (const action of writes.filter(item => ["grade", "class"].includes(item.name))) {
  test(`${action.name}: saving does not close a later edited role form`, async () => {
    const {state: s} = await open(action.panel), started = deferred(), release = deferred();
    h.routes.set(`PUT ${base}/school/${action.endpoint}`, async (_req, reply) => {
      started.resolve(); await release.promise; reply({});
    });
    await action.prepare(s);
    const save = action.run(s); await started.promise;
    const form = action.name === "grade" ? s.gradeForm : s.classForm;
    form.value.accountId = "teacher-next";
    release.resolve(); await save;
    assert.equal(form.value.accountId, "teacher-next");
    assert.equal((action.name === "grade" ? s.gradeDialog : s.classDialog).value, true);
    assert.match(s.successMessage.value, /之后输入的修改仍未保存/);
  });
}

test("a single assignment's completion preserves an editor opened for another class", async () => {
  const action = writes.find(item => item.name === "single assignment"), {state: s} = await open(action.panel), started = deferred(), release = deferred();
  h.routes.set(`PUT ${base}/school/${action.endpoint}`, async (_req, reply) => {
    started.resolve(); await release.promise; reply({});
  });
  await action.prepare(s);
  const save = action.run(s); await started.promise;
  s.openAssignmentDialog({id: "next-class", name: "二班"}, {id: "math", name: "数学"}, []);
  s.singleForm.value.accountId = "teacher-next";
  release.resolve(); await save;
  assert.equal(s.assignmentDialog.value, true);
  assert.equal(s.editingTarget.value.workspaceId, "next-class");
  assert.equal(s.singleForm.value.accountId, "teacher-next");
  assert.match(s.successMessage.value, /一班的数学任课关系已保存/);
  assert.match(s.successMessage.value, /之后输入的修改仍未保存/);
});

test("a batch assignment's completion preserves the next teacher and workspace selection", async () => {
  const action = writes.find(item => item.name === "batch assignment"), {state: s} = await open(action.panel), started = deferred(), release = deferred();
  let input;
  h.routes.set(`PUT ${base}/school/${action.endpoint}`, async (req, reply) => {
    input = req.body; started.resolve(); await release.promise; reply({count: 1});
  });
  await action.prepare(s);
  const save = action.run(s); await started.promise;
  s.batchForm.value.accountId = "teacher-next"; s.batchForm.value.workspaceIds = ["next-class"];
  release.resolve(); await save;
  assert.equal(s.batchForm.value.accountId, "teacher-next");
  assert.deepEqual(s.batchForm.value.workspaceIds, ["next-class"]);
  assert.equal(input.accountId, "teacher"); assert.deepEqual(input.workspaceIds, ["class"]);
  assert.match(s.successMessage.value, /已为教师甲添加 1 项任课关系/);
  assert.match(s.successMessage.value, /之后输入的修改仍未保存/);
});

const policyPath = school => `${base}/${school}/staff-responsibility-policy`;
const policy = school => ({schoolId: school, term: {id: "term"}, scopeVersion: school,
  policies: {gradeLeaderMustBeHomeroom: true, gradeLeaderMustTeach: true, homeroomMustTeach: true}});
async function openPolicy() {
  for (const school of ["school", "other-school"]) {
    h.routes.set(`GET ${policyPath(school)}`, (_req, reply) => reply(policy(school)));
    h.routes.set(`POST ${policyPath(school)}/preview`, (_req, reply) =>
      reply({state: "READY", version: school, current: policy(school), added: [], removed: []}));
  }
  const m = await h.openComponent("/src/components/admin/SchoolStaffPolicyEditor.vue", {schoolId: "school", termId: "term"});
  await eventually(() => assert.equal(m.state.baseline.value?.schoolId, "school"));
  return m;
}
for (const success of [false, true]) test(`a late policy save (success=${success}) leaves the other school's pending save intact`, async () => {
  const m = await openPolicy(), s = m.state;
  const first = deferred(), second = deferred();
  for (const [school, gate] of [["school", first], ["other-school", second]]) {
    h.routes.set(`PUT ${policyPath(school)}`, async (req, reply) => {
      await gate.promise;
      if (school === "school" && !success) return reply({message: "原校操作过期"}, 409);
      const current = policy(school);
      Object.assign(current.policies, req.body.changes);
      reply({state: "APPLIED", current, receipt: {requestId: req.body.requestId, policies: current.policies, changedFields: Object.keys(req.body.changes)}});
    });
  }
  async function submit() {
    s.form.value.gradeLeaderMustTeach = false;
    await s.run(s.check);
    return s.run(s.save);
  }
  const oldSave = submit();
  await eventually(() => assert.ok(s.pending.value?.requestId));
  m.props.schoolId = "other-school";
  await eventually(() => assert.equal(s.baseline.value?.schoolId, "other-school"));
  const newSave = submit();
  try {
    await eventually(() => assert.ok(s.pending.value?.requestId));
    const nextId = s.pending.value.requestId;
    first.resolve(); await oldSave;
    assert.equal(s.pending.value?.requestId, nextId);
    assert.equal(s.busy.value, true);
    assert.equal(s.message.value, "");
  } finally { first.resolve(); second.resolve(); await Promise.all([oldSave, newSave]); }
  assert.equal(s.baseline.value.schoolId, "other-school");
  assert.equal(s.form.value.gradeLeaderMustTeach, false);
  assert.match(s.message.value, /本账号的保存回执/);
});

test("a policy recheck preserves the draft while adopting a newer server snapshot", async () => {
  const {state: s} = await openPolicy();
  const current = policy("school");
  current.policies.homeroomMustTeach = false;
  h.routes.set(`POST ${policyPath("school")}/preview`, (_req, reply) => reply({state: "STALE", current}));
  s.form.value.gradeLeaderMustTeach = false;
  await s.run(s.check);
  assert.equal(s.comparison.value.policies.homeroomMustTeach, false);
  s.acceptComparison();
  assert.equal(s.form.value.homeroomMustTeach, false);
  assert.equal(s.form.value.gradeLeaderMustTeach, false);
  assert.equal(s.dirty.value, true);
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 0);
});
