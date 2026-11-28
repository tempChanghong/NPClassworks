import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {nextTick} from "vue";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";

let h;
before(async () => { h = await createFlowHarness(); });
beforeEach(() => h.reset());
after(async () => { await h?.close(); });

test("roster load failure disables editing and a late old-school response cannot replace the current class", async () => {
  h.newStore();
  const gate = deferred();
  let fail = true;
  h.routes.set("GET /api/v2/admin/schools/a/academic-structure", async (_req, reply) => {
    await gate.promise;
    reply({grades: [{id: "ga"}], administrativeClasses: [{id: "ca", gradeId: "ga"}]});
  });
  h.routes.set("GET /api/v2/admin/schools/b/academic-structure", (_req, reply) => reply({
    grades: [{id: "gb"}], administrativeClasses: [{id: "cb", gradeId: "gb"}],
  }));
  h.routes.set("GET /api/v2/admin/schools/b/administrative-classes/cb/students", (_req, reply) =>
    fail ? reply({message: "暂时不能读取"}, 503) : reply({students: [{id: "b1", name: "乙校学生"}], revision: "b1"}));
  const {state, props} = await h.openComponent("/src/components/admin/ClassRosterManager.vue", {schoolId: "a", termId: "ta"});
  props.schoolId = "b"; props.termId = "tb";
  await nextTick();
  await eventually(() => assert.match(state.error.value, /暂时不能读取/));
  assert.equal(state.revision.value, null);
  assert.equal(state.rows.value.length, 0);
  gate.resolve();
  fail = false;
  await state.reload();
  assert.equal(state.classId.value, "cb");
  assert.equal(state.rows.value[0].name, "乙校学生");
  assert.equal(state.revision.value, "b1");
});

test("screen roster save arriving after a binding switch cannot populate the new binding", async () => {
  const store = h.newStore({screen: true});
  const gate = deferred();
  h.routes.set("PUT /api/v2/classroom-screens/students", async (_req, reply) => { await gate.promise; reply([{id: "old", name: "旧班学生"}]); });
  const saving = store.replaceClassroomStudents([{id: "old", name: "旧班学生"}], "old-version");
  store.screenSession = {binding: {id: "new-binding", credentialVersion: 1}};
  store.classroomStudents = [{id: "new", name: "新班学生"}];
  store.classroomRosterRevision = "new-version";
  gate.resolve(); await saving;
  assert.equal(store.classroomStudents[0].name, "新班学生");
  assert.equal(store.classroomRosterRevision, "new-version");
});

async function openRoster() {
  const path = "/api/v2/admin/schools/school/administrative-classes/class-a/students";
  let snapshot = {revision: "v1", students: [{id: "s1", studentNumber: "001", name: "小周"}]};
  h.newStore();
  h.routes.set("GET /api/v2/admin/schools/school/academic-structure", (_req, reply) => reply({
    grades: [{id: "g1"}], administrativeClasses: [{id: "class-a", gradeId: "g1"}, {id: "class-b", gradeId: "g1"}],
  }));
  h.routes.set("GET " + path, (_req, reply) => reply(snapshot));
  const component = await h.openComponent("/src/components/admin/ClassRosterManager.vue", {schoolId: "school", termId: "term"});
  await eventually(() => assert.equal(component.state.revision.value, "v1"));
  return {...component, path, publish(data) { snapshot = data; }};
}

test("a failed same-class reload keeps the original edit, pasted cells and revision until a successful read", async () => {
  const {state, path} = await openRoster();
  state.rows.value[0].name = "待保存姓名";
  state.pasteText.value = "002\t待预览";
  h.routes.set("GET " + path, (_req, reply) => reply({message: "暂时不可用"}, 503));
  const refresh = state.reload();
  h.dialogs.settleActionDialog(true);
  await refresh;
  assert.equal(state.rows.value[0]?.name, "待保存姓名");
  assert.equal(state.pasteText.value, "002\t待预览");
  assert.equal(state.revision.value, "v1");
  assert.equal(state.dirty.value, true);
});

test("a discard confirmation from a former term cannot select its class in the new term", async () => {
  const {state, props} = await openRoster();
  state.rows.value[0].name = "草稿";
  const choice = state.chooseClass("class-b");
  h.routes.set("GET /api/v2/admin/schools/school/academic-structure", (_req, reply) => reply({
    grades: [{id: "g2"}], administrativeClasses: [{id: "spring", gradeId: "g2"}],
  }));
  h.routes.set("GET /api/v2/admin/schools/school/administrative-classes/spring/students", (_req, reply) => reply({revision: "spring", students: []}));
  props.termId = "spring-term";
  await eventually(() => assert.equal(state.revision.value, "spring"));
  h.dialogs.settleActionDialog(true);
  await choice;
  assert.equal(state.classId.value, "spring");
  assert.equal(state.revision.value, "spring");
  assert.equal(h.requests.some(r => r.path.includes("/class-b/students")), false);
});

test("a roster conflict can retain a draft and a server-added student by ID, with a new preview before writing", async () => {
  const {state, path, publish} = await openRoster();
  const concurrent = {id: "s2", studentNumber: "002", name: "小周"};
  publish({revision: "v2", students: [...state.baseline.value, concurrent]});
  const writes = [];
  h.routes.set("PUT " + path, (req, reply) => {
    writes.push(req.body);
    if (req.body.expectedRevision === "v1") return reply({code: "CLASS_ROSTER_CONFLICT"}, 409);
    reply({revision: "v3", students: req.body.students});
  });
  state.rows.value[0].name = "周同学";
  state.previewSave();
  await state.save();
  await state.checkCurrent();
  assert.equal(state.rows.value[0].name, "周同学");
  state.adoptServerRow("s2");
  state.reviewAgainstCurrent();
  assert.equal(state.previewOpen.value, true);
  assert.equal(writes.length, 1);
  await state.save();
  assert.deepEqual(writes[1], {expectedRevision: "v2", students: [
    {id: "s1", studentNumber: "001", name: "周同学"}, concurrent,
  ]});
});

test("after an ambiguous save, a read can recover actual new student IDs without replaying the write", async () => {
  const {state, path, publish} = await openRoster();
  state.rows.value.push({studentNumber: "002", name: "小周"});
  state.previewSave();
  h.routes.set("PUT " + path, (req, reply) => {
    publish({revision: "v2", students: [req.body.students[0], {...req.body.students[1], id: "allocated"}]});
    reply({message: "网关没有收到回包"}, 502);
  });
  await state.save();
  await state.checkCurrent();
  assert.equal(state.revision.value, "v2");
  assert.equal(state.rows.value[1].id, "allocated");
  assert.equal(state.dirty.value, false);
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 1);
  assert.match(state.message.value, /一致/);
});

test("a coincident new student number only acquires the server ID after the administrator chooses it", async () => {
  const {state, path, publish} = await openRoster();
  state.rows.value.push({name: "草稿姓名", studentNumber: "002"});
  publish({revision: "v2", students: [...state.baseline.value, {id: "server-id", studentNumber: "002", name: "服务器姓名"}]});
  h.routes.set("PUT " + path, (_req, reply) => reply({code: "CLASS_ROSTER_CONFLICT"}, 409));
  state.previewSave();
  await state.save();
  await state.checkCurrent();
  assert.equal(state.rows.value[1].id, undefined);
  assert.equal(state.unreviewed.value, true);
  state.keepDraftRow(state.remoteChanges.value.find(item => item.id === "server-id"));
  state.reviewAgainstCurrent();
  assert.deepEqual(state.submitted.value[1], {name: "草稿姓名", studentNumber: "002", id: "server-id"});
  assert.match(state.changes.value.join("\n"), /修改：002 服务器姓名 → 002 草稿姓名/);
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 1);
});

test("a previous school's pending save cannot lock the new class or unlock its in-flight save", async () => {
  const {state, props, path} = await openRoster();
  const previous = deferred(), current = deferred(), second = "/api/v2/admin/schools/b/administrative-classes/cb/students";
  h.routes.set("PUT " + path, async (_req, reply) => {await previous.promise; reply({code: "SCHOOL_ADMIN_REQUIRED"}, 403);});
  h.routes.set("GET /api/v2/admin/schools/b/academic-structure", (_req, reply) => reply({grades: [{id: "gb"}], administrativeClasses: [{id: "cb", gradeId: "gb"}]}));
  h.routes.set("GET " + second, (_req, reply) => reply({students: [], revision: "other"}));
  h.routes.set("PUT " + second, async (req, reply) => {await current.promise; reply({students: [{...req.body.students[0], id: "b2"}], revision: "other-2"});});
  state.rows.value[0].name = "另存";
  state.previewSave();
  const firstSave = state.save();
  try {
    props.schoolId = "b";
    await eventually(() => assert.equal(state.revision.value, "other"));
    assert.equal(state.busy.value, false);
    state.rows.value.push({name: "乙班学生", studentNumber: "001"});
    state.previewSave();
    const newSave = state.save();
    previous.resolve();
    await firstSave;
    assert.equal(state.busy.value, true);
    assert.equal(state.rows.value[0].name, "乙班学生");
    assert.equal(state.error.value, "");
    current.resolve();
    await newSave;
    assert.equal(state.rows.value[0].id, "b2");
  } finally { previous.resolve(); current.resolve(); await firstSave; }
});

test("revocation while checking a roster clears student data and both versions", async () => {
  const {state, path} = await openRoster();
  state.rows.value[0].name = "草稿";
  state.previewSave();
  h.routes.set("PUT " + path, (_req, reply) => reply({code: "CLASS_ROSTER_CONFLICT"}, 409));
  await state.save();
  h.routes.set("GET " + path, (_req, reply) => reply({code: "SCHOOL_ADMIN_REQUIRED", message: "本校管理权已撤回"}, 403));
  await state.checkCurrent();
  assert.equal(state.revision.value, null);
  assert.equal(state.currentRoster.value, null);
  assert.deepEqual(state.rows.value, []);
  assert.deepEqual(state.submitted.value, []);
  assert.deepEqual(state.changes.value, []);
  assert.match(state.error.value, /撤回/);
});

test("a concurrent class stop keeps the roster draft read-only until that same class is active again", async () => {
  const {state, path} = await openRoster();
  let active = false;
  h.routes.set("GET /api/v2/admin/schools/school/academic-structure", (_req, reply) => reply({
    grades: [{id: "g1"}], administrativeClasses: [{id: "class-a", gradeId: "g1", isActive: active}],
  }));
  h.routes.set("PUT " + path, (_req, reply) => reply({code: "CLASS_ROSTER_CLASS_INACTIVE", message: "该班已停用"}, 409));
  state.rows.value[0].name = "未保存";
  state.previewSave();
  await state.save();
  await state.checkCurrent();
  assert.equal(state.needsCheck.value, true);
  state.previewSave();
  await state.save();
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 1);
  assert.equal(state.rows.value[0].name, "未保存");
  active = true;
  await state.checkCurrent();
  assert.equal(state.needsCheck.value, false);
  assert.equal(state.dirty.value, true);
  state.previewSave();
  assert.equal(state.previewOpen.value, true);
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 1);
});

test("an incomplete successful response cannot erase a draft or turn server students into new rows", async () => {
  const {state, path} = await openRoster();
  state.rows.value[0].name = "保留姓名";
  h.routes.set("PUT " + path, (_req, reply) => reply({revision: "v2", students: [{name: "保留姓名", studentNumber: "001"}]}));
  state.previewSave();
  await state.save();
  assert.equal(state.needsCheck.value, true);
  assert.equal(state.rows.value[0].id, "s1");
  h.routes.set("GET " + path, (_req, reply) => reply({students: []}));
  await state.checkCurrent();
  assert.equal(state.rows.value[0].name, "保留姓名");
  assert.equal(state.revision.value, "v1");
  assert.equal(state.currentRoster.value, null);
  assert.equal(h.requests.filter(r => r.method === "PUT").length, 1);
});
