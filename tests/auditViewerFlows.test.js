import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {nextTick} from "vue";
import {createFlowHarness, eventually} from "./helpers/flowHarness.js";

let h;
const auditPage = "/src/components/admin/AuditLogViewer.vue";
const schoolRoute = "GET /api/v2/admin/schools/school/audit-logs";
before(async () => { h = await createFlowHarness(); });
beforeEach(() => {
  h.reset();
  h.newStore();
  h.api.saveAccountTokens({accessToken: "admin-token", refreshToken: "refresh"});
});
after(async () => { await h?.close(); });

test("switching audit school and filters discards responses even when cancellation arrives too late", async t => {
  const calls = [];
  t.mock.method(h.api.classworksV2Api, "auditLogs", (school, query, signal) =>
    new Promise((resolve, reject) => calls.push({school, query, signal, resolve, reject})));
  const {state, props} = await h.openComponent(auditPage, {schoolId: "first"});
  props.schoolId = "second";
  await nextTick();
  state.resultFilter.value = "FAILED";
  await nextTick();
  assert.deepEqual(calls.map(call => [call.school, call.query.success]), [
    ["first", undefined], ["second", undefined], ["second", false],
  ]);
  assert.ok(calls[0].signal.aborted && calls[1].signal.aborted);
  calls[2].resolve({items: [{id: "new"}], nextCursor: "new-page"});
  await eventually(() => assert.equal(state.items.value[0]?.id, "new"));
  state.openDetails(state.items.value[0]);
  calls[0].resolve({items: [{id: "old"}], nextCursor: "old-page"});
  calls[1].reject(Object.assign(new Error("old authorization"), {response: {status: 403}}));
  await nextTick();
  assert.deepEqual(state.items.value.map(row => row.id), ["new"]);
  assert.equal(state.selectedItem.value.id, "new");
  assert.equal(state.nextCursor.value, "new-page");
  assert.equal(state.error.value, "");
  props.schoolId = "";
  await nextTick();
  assert.deepEqual(state.items.value, []);
  assert.equal(state.selectedItem.value, null);
  assert.equal(state.detailsDialog.value, false);
});

test("losing audit access on the next page closes open details and clears the original result", async () => {
  h.routes.set(schoolRoute, (req, reply) => req.query.has("cursor")
    ? reply({message: "学校管理权限已撤回"}, 403)
    : reply({items: [{id: "first-row"}], nextCursor: "next"}));
  const {state} = await h.openComponent(auditPage, {schoolId: "school"});
  await eventually(() => assert.equal(state.nextCursor.value, "next"));
  state.openDetails(state.items.value[0]);
  await state.load(false);
  assert.deepEqual(state.items.value, []);
  assert.equal(state.nextCursor.value, null);
  assert.equal(state.detailsDialog.value, false);
  assert.equal(state.selectedItem.value, null);
  assert.match(state.error.value, /学校管理权限已撤回/);
});

test("audit dates cover the selected local day for both API versions and a new query drops the cursor", async () => {
  const queries = [];
  h.routes.set(schoolRoute, (req, reply) => {
    queries.push(req.query);
    reply(req.query.has("cursor") ? {items: [{id: "older"}], nextCursor: null} : {items: [{id: "recent"}], nextCursor: "page-two"});
  });
  const {state} = await h.openComponent(auditPage, {schoolId: "school"});
  await eventually(() => assert.equal(state.nextCursor.value, "page-two"));
  await state.load(false);
  assert.deepEqual(state.items.value.map(row => row.id), ["recent", "older"]);
  state.openDetails(state.items.value[1]);
  state.fromDate.value = state.toDate.value = "2026-11-23";
  state.actorType.value = "ACCOUNT";
  await eventually(() => assert.deepEqual(state.items.value.map(row => row.id), ["recent"]));
  const query = queries.at(-1);
  const midnight = new Date(2026, 10, 24);
  assert.equal(query.get("before"), midnight.toISOString());
  assert.equal(query.get("to"), new Date(midnight.getTime() - 1).toISOString());
  assert.equal(query.get("from"), new Date(2026, 10, 23).toISOString());
  assert.equal(query.get("actorType"), "ACCOUNT");
  assert.equal(query.has("cursor"), false);
  assert.equal(state.detailsDialog.value, false);
  assert.equal(state.selectedItem.value, null);
});
