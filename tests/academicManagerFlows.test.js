import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {nextTick} from "vue";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";

let h;
let profile;
let structure;
const base = "/api/v2/admin/schools/school";
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => {
  h.reset();
  h.api.saveAccountTokens({accessToken: "admin-token", refreshToken: "admin-refresh"});
  profile = {id: "school", name: "测试学校", teacherAuthMode: "LOCAL_PIN", allowOAuthTeacherLogin: false, updatedAt: "v1"};
  structure = {
    grades: [{id: "grade", name: "高一", code: "G1"}],
    subjects: [{id: "math", name: "数学", code: "MATH", category: "CORE"}],
    administrativeClasses: [{id: "class-a", gradeId: "grade", name: "一班", code: "C1", isActive: true,
      isStudentSelectable: true, updatedAt: "v1", subjectRules: [{subjectId: "math", deliveryMode: "ADMIN_CLASS"}]}],
    courseGroups: [],
  };
  h.routes.set(`GET ${base}/academic-structure`, (_req, reply) => reply(structure));
  h.routes.set(`GET ${base}/profile`, (_req, reply) => reply(profile));
  h.routes.set(`POST ${base}/profile/preview`, (_req, reply) => reply({fingerprint: 'preview-v1', impact: {summary: {}, rows: []}}));
  h.routes.set(`PATCH ${base}/profile`, (req, reply) => {
    const {expectedUpdatedAt, name, teacherAuthMode, allowOAuthTeacherLogin} = req.body;
    if (expectedUpdatedAt !== profile.updatedAt) return reply({code: "ORGANIZATION_VERSION_CONFLICT"}, 409);
    profile = {...profile, name, teacherAuthMode, allowOAuthTeacherLogin, updatedAt: "v3"};
    reply(profile);
  });
});

async function openManager() {
  const manager = await h.openAcademicManager();
  await eventually(() => {
    assert.equal(manager.state.loading.value, false);
    assert.equal(manager.state.schoolProfile.value?.id, "school");
  });
  return manager;
}

function observeStructureLoads() {
  const pending = [], original = {};
  for (const name of ['managedAcademicStructure', 'managedSchoolProfile']) {
    original[name] = h.api.classworksV2Api[name];
    h.api.classworksV2Api[name] = (...args) => {
      const promise = original[name](...args);
      pending.push({schoolId: args[0], promise});
      return promise;
    };
  }
  return {pending, restore() { Object.assign(h.api.classworksV2Api, original); }};
}

test("academic manager keeps reactive school/term inputs and class rules after extraction", async () => {
  const {state, props, unmount} = await openManager();
  assert.equal(state.selectedClassId.value, "class-a");
  const serveRules = (school, term, classroom, mode) => {
    h.routes.set(`GET /api/v2/admin/schools/${school}/administrative-classes/${classroom}/subject-rules`, (req, reply) => {
      assert.equal(req.query.get("termId"), term);
      reply({term: {id: term, status: "ACTIVE"}, rows: [{subjectId: "math", mode, compulsory: true}], version: classroom});
    });
  };
  serveRules("school", props.termId, "class-a", "ADMIN_CLASS");
  const rules = await h.openComponent("/src/components/admin/ClassSubjectRulesEditor.vue",
    {schoolId: props.schoolId, termId: props.termId, classId: state.selectedClassId.value, active: true});
  await eventually(() => assert.equal(rules.state.draft.value.math?.mode, "ADMIN_CLASS"));
  h.routes.set("GET /api/v2/admin/schools/other/academic-structure", (req, reply) => {
    assert.equal(req.query.get("termId"), "next-term");
    reply({...structure, administrativeClasses: [{...structure.administrativeClasses[0], id: "class-b",
      subjectRules: [{subjectId: "math", deliveryMode: "COURSE_GROUP"}]}]});
  });
  h.routes.set("GET /api/v2/admin/schools/other/profile", (_req, reply) => reply({...profile, id: "other", name: "另一所学校"}));
  Object.assign(props, {schoolId: "other", termId: "next-term"});
  await eventually(() => assert.equal(state.schoolForm.value.name, "另一所学校"));
  assert.equal(state.selectedClassId.value, "class-b");
  serveRules("other", "next-term", "class-b", "COURSE_GROUP");
  Object.assign(rules.props, {schoolId: props.schoolId, termId: props.termId, classId: state.selectedClassId.value});
  await eventually(() => assert.equal(rules.state.draft.value.math?.mode, "COURSE_GROUP"));
  rules.unmount();
  unmount();
  const count = h.requests.length;
  props.termId = "after-unmount";
  await nextTick();
  assert.equal(h.requests.length, count, "unmounted component must stop watching props");
});

for (const fail of [false, true]) test(`a late academic-structure ${fail ? 'failure' : 'result'} cannot replace the newly selected school`, async () => {
  const first = deferred(), second = deferred();
  h.routes.set(`GET ${base}/academic-structure`, async (_req, reply) => {
    await first.promise; reply(fail ? {message: '原学校的加载错误'} : structure, fail ? 503 : 200);
  });
  h.routes.set('GET /api/v2/admin/schools/other/academic-structure', async (_req, reply) => {
    await second.promise;
    reply({...structure, administrativeClasses: [{...structure.administrativeClasses[0], id: 'class-b', name: '另一校的班级'}]});
  });
  h.routes.set('GET /api/v2/admin/schools/other/profile', (_req, reply) => reply({...profile, id: 'other', name: '另一所学校'}));
  const observed = observeStructureLoads();
  const m = await h.openAcademicManager(), s = m.state;
  try {
    await eventually(() => assert.ok(h.requests.some(r => r.path === `${base}/academic-structure`)));
    Object.assign(m.props, {schoolId: 'other', termId: 'next-term'});
    await eventually(() => assert.ok(h.requests.some(r => r.path === '/api/v2/admin/schools/other/academic-structure')));
    first.resolve();
    await Promise.allSettled(observed.pending.filter(r => r.schoolId === 'school').map(r => r.promise)); await nextTick();
    assert.equal(s.loading.value, true);
    assert.equal(s.structure.value, null);
    assert.equal(s.schoolProfile.value, null);
    assert.equal(s.errorMessage.value, '');
    second.resolve();
    await eventually(() => assert.equal(s.loading.value, false));
    assert.equal(s.schoolProfile.value.id, 'other');
    assert.equal(s.selectedClassId.value, 'class-b');
  } finally {
    first.resolve(); second.resolve(); await Promise.allSettled(observed.pending.map(r => r.promise)); observed.restore();
  }
});

test('changing academic scope withdraws loaded data immediately and ignores replies after unmount', async () => {
  const m = await openManager(), s = m.state, gate = deferred();
  const observed = observeStructureLoads();
  h.routes.set('GET /api/v2/admin/schools/other/academic-structure', async (_req, reply) => { await gate.promise; reply(structure); });
  h.routes.set('GET /api/v2/admin/schools/other/profile', (_req, reply) => reply({...profile, id: 'other'}));
  try {
    m.props.schoolId = 'other';
    assert.equal(s.structure.value, null);
    assert.equal(s.schoolProfile.value, null);
    await eventually(() => assert.ok(h.requests.some(r => r.path === '/api/v2/admin/schools/other/academic-structure')));
    m.unmount(); gate.resolve();
    await Promise.allSettled(observed.pending.map(r => r.promise)); await nextTick();
    assert.equal(s.structure.value, null); assert.equal(s.schoolProfile.value, null);
  } finally { gate.resolve(); await Promise.allSettled(observed.pending.map(r => r.promise)); observed.restore(); }
});

test("academic manager previews policy changes and sends the password only on confirmed save", async () => {
  const {state} = await openManager();
  state.schoolForm.value.name = "新校名";
  state.schoolForm.value.teacherAuthMode = "SHARED_PASSWORD";
  state.schoolForm.value.sharedPassword = "test-password";
  await state.saveSchoolProfile();
  assert.equal(h.requests.find(req => req.path.endsWith("/preview")).body.sharedPassword, undefined);
  assert.equal(h.requests.some(req => req.method === "PATCH"), false);
  await state.saveSchoolProfile();
  const request = h.requests.find(req => req.method === "PATCH");
  assert.equal(request.headers.authorization, "Bearer admin-token");
  assert.equal(request.body.expectedUpdatedAt, "v1");
  assert.equal(request.body.expectedFingerprint, "preview-v1");
  assert.equal(request.body.sharedPassword, "test-password");
  assert.equal(profile.name, "新校名");
  assert.equal(state.schoolProfile.value.updatedAt, "v3");
  assert.equal(state.schoolForm.value.sharedPassword, "");
  assert.equal(state.errorMessage.value, "");
  assert.match(state.successMessage.value, /已保存/);
});

test('school-profile saving preserves a newer password and name entered while the request is pending', async () => {
  const {state: s} = await openManager(), gate = deferred();
  s.schoolForm.value.teacherAuthMode = 'SHARED_PASSWORD';
  s.schoolForm.value.name = '提交的校名'; s.schoolForm.value.sharedPassword = 'submitted-password';
  h.routes.set(`PATCH ${base}/profile`, async (req, reply) => {
    await gate.promise;
    reply({...profile, name: req.body.name, teacherAuthMode: req.body.teacherAuthMode, updatedAt: 'v3'});
  });
  await s.saveSchoolProfile();
  const pending = s.saveSchoolProfile();
  try {
    await eventually(() => assert.ok(h.requests.some(r => r.method === 'PATCH')));
    assert.equal(s.schoolForm.value.sharedPassword, '');
    s.schoolForm.value.name = '之后输入的校名'; s.schoolForm.value.sharedPassword = 'later-password';
    gate.resolve(); await pending;
    assert.equal(s.schoolForm.value.name, '之后输入的校名');
    assert.equal(s.schoolForm.value.sharedPassword, 'later-password');
    assert.equal(s.schoolProfile.value.name, '提交的校名');
    assert.equal(s.schoolProfile.value.updatedAt, 'v3');
    assert.match(s.successMessage.value, /未保存/);
  } finally { gate.resolve(); await pending; }
});

test("academic manager preserves local input on request failure and isolates each mounted editor", async () => {
  const first = await openManager();
  const second = await openManager();
  first.state.schoolForm.value.name = "尚未保存";
  first.state.schoolForm.value.teacherAuthMode = "SHARED_PASSWORD";
  first.state.schoolForm.value.sharedPassword = "retained-password";
  h.routes.set(`PATCH ${base}/profile`, (_req, reply) => reply({message: "暂时不可用"}, 503));
  await first.state.saveSchoolProfile();
  await first.state.saveSchoolProfile();
  assert.equal(first.state.schoolForm.value.name, "尚未保存");
  assert.equal(first.state.schoolForm.value.sharedPassword, "");
  assert.equal(first.state.loading.value, false);
  assert.match(first.state.errorMessage.value, /暂时无法核对保存结果/);
  assert.ok(h.requests.some(req => req.method === "GET" && req.path.startsWith(`${base}/profile/requests/`)));
  assert.equal(first.state.successMessage.value, "");
  assert.equal(second.state.schoolForm.value.name, "测试学校");
  assert.equal(second.state.errorMessage.value, "");
});

test("academic manager restores a conflicting local draft and retries against the latest version", async () => {
  const {state} = await openManager();
  state.schoolForm.value.name = "本地校名";
  profile = {...profile, name: "他人已修改", updatedAt: "v2"};
  await state.saveSchoolProfile();
  assert.equal(state.conflictDialog.value, true);
  assert.equal(state.organizationConflict.value.local.name, "本地校名");
  assert.equal(state.organizationConflict.value.current.name, "他人已修改");
  assert.equal(profile.name, "他人已修改");
  state.keepOrganizationLocalDraft();
  assert.equal(state.schoolForm.value.name, "本地校名");
  assert.equal(state.conflictDialog.value, false);
  await state.saveSchoolProfile();
  assert.deepEqual(h.requests.filter(req => req.method === "PATCH").map(req => req.body.expectedUpdatedAt), ["v1", "v2"]);
  assert.equal(profile.name, "本地校名");
});

test("academic manager can accept the server version without writing the conflicting draft", async () => {
  const {state} = await openManager();
  state.schoolForm.value.name = "未采用的校名";
  profile = {...profile, name: "保留服务器", updatedAt: "v2"};
  await state.saveSchoolProfile();
  state.acceptOrganizationServerVersion();
  assert.equal(state.conflictDialog.value, false);
  assert.equal(state.organizationConflict.value, null);
  assert.equal(state.schoolForm.value.name, "保留服务器");
  assert.equal(h.requests.filter(req => req.method === "PATCH").length, 1);
});

test("class deactivation requires impact confirmation, supports undo, and cleans up on unmount", async () => {
  h.routes.set(`GET ${base}/workspaces/class-a/change-impact`, (_req, reply) => reply({requiresConfirmation: true}));
  h.routes.set(`PATCH ${base}/administrative-classes/class-a`, (req, reply) => {
    const current = structure.administrativeClasses[0];
    assert.equal(req.body.expectedUpdatedAt, current.updatedAt);
    Object.assign(current, req.body, {updatedAt: req.body.isActive ? "v3" : "v2"});
    reply(current);
  });
  const {state, unmount} = await openManager();
  const deactivate = async () => {
    state.openAdministrativeClassDialog("grade", state.structure.value.administrativeClasses[0]);
    state.administrativeClassForm.value.isActive = false;
    await state.saveAdministrativeClass();
  };
  await deactivate();
  assert.equal(state.impactDialog.value, true);
  assert.equal(h.requests.some(req => req.method === "PATCH"), false);
  await state.confirmImpactChange();
  assert.equal(h.requests.find(req => req.method === "PATCH").body.confirmImpact, true);
  assert.equal(structure.administrativeClasses[0].isActive, false);
  assert.equal(state.impactDialog.value, false);
  assert.ok(state.undoOffer.value);
  assert.ok(state.remainingSeconds.value > 0);
  await state.undoLastDeactivation();
  assert.equal(structure.administrativeClasses[0].isActive, true);
  assert.equal(state.undoOffer.value, null);
  await deactivate();
  await state.confirmImpactChange();
  assert.ok(state.undoOffer.value);
  unmount();
  assert.equal(state.undoOffer.value, null);
  assert.equal(state.remainingSeconds.value, 0);
});
