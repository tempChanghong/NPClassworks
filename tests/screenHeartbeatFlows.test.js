import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {createFlowHarness, deferred, eventually} from "./helpers/flowHarness.js";
import {nextTick} from "vue";

let h;
const heartbeat = "POST /api/v2/classroom-screens/heartbeat";
const ack = "POST /api/v2/classroom-screens/commands/reload/ack";
const pause = () => new Promise(resolve => setTimeout(resolve, 50));

test("remote reload waits for an editor even when draft storage fails", async t => {
  const reload = t.mock.method(window.location, "reload", () => {});
  const store = h.newStore({screen: true});
  const editor = await h.openComposer();
  const write = t.mock.method(h.storage, "setItem", () => { throw new Error("quota full"); });
  editor.state.form.content = "不能被远程重载丢掉的输入";
  await nextTick();
  assert.equal(editor.state.draftSaveFailed.value, true);
  editor.state.requestVisibility(false);
  assert.equal(editor.events.some(([name, value]) => name === "update:modelValue" && value === false), false);
  h.routes.set(heartbeat, (_req, reply) => reply({commands: [{id: "reload", type: "RELOAD_APP"}]}));
  h.routes.set(ack, (_req, reply) => reply({}));
  store.initializeScreenSync();
  await pause(); await pause();
  assert.equal(h.requests.filter(x => x.path.includes("/commands/")).length, 0);
  assert.equal(reload.mock.callCount(), 0);
  assert.equal(editor.state.form.content, "不能被远程重载丢掉的输入");
  write.mock.restore();
  editor.state.requestVisibility(false);
  assert.equal(editor.state.draftSaveFailed.value, false);
  editor.props.modelValue = false;
  await nextTick(); await store.sendScreenHeartbeat();
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(reload.mock.callCount(), 1);
});

test("remote reload remains deferred if editing begins during its acknowledgement", async t => {
  const response = deferred(); const timers = [];
  const realTimer = window.setTimeout;
  t.mock.method(window, "setTimeout", (fn, ms) => {
    if (![300, 1000].includes(ms)) return realTimer(fn, ms);
    timers.push(fn); return fn;
  });
  const reload = t.mock.method(window.location, "reload", () => {});
  h.routes.set(heartbeat, (_req, reply) => reply({commands: [{id: "reload", type: "RELOAD_APP"}]}));
  h.routes.set(ack, async (_req, reply) => { await response.promise; reply({}); });
  const store = h.newStore({screen: true}); store.initializeScreenSync();
  await eventually(() => assert.ok(h.requests.some(x => x.path.includes("/commands/"))));
  const editor = await h.openComposer();
  response.resolve(); await eventually(() => assert.equal(timers.length, 1));
  timers.shift()(); assert.equal(reload.mock.callCount(), 0);
  editor.props.modelValue = false; await nextTick();
  timers.shift()(); assert.equal(reload.mock.callCount(), 1);
});

test("an in-flight submission blocks reload even without an open editor", async () => {
  const response = deferred();
  h.routes.set("POST /api/v2/classroom-screens/publications", async (_req, reply) => { await response.promise; reply({id: "saved"}); });
  h.routes.set(heartbeat, (_req, reply) => reply({commands: [{id: "reload", type: "RELOAD_APP"}]}));
  h.routes.set(ack, (_req, reply) => reply({}));
  const store = h.newStore({screen: true});
  const saving = store.saveScreenPublication({content: "提交中"});
  store.initializeScreenSync(); await pause();
  assert.equal(h.requests.filter(x => x.path.includes("/commands/")).length, 0);
  response.resolve(); await saving;
  await store.sendScreenHeartbeat();
  assert.equal(h.requests.filter(x => x.path.includes("/commands/")).length, 1);
});
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => {
  h.reset(); navigator.onLine = true; document.visibilityState = "visible";
  window.location.reload = () => {};
});

test("slow heartbeat absorbs foreground bursts until its command acknowledgement finishes", async () => {
  const response = deferred();
  const acknowledgement = deferred();
  h.routes.set(heartbeat, async (_req, reply) => {
    await response.promise;
    reply({receivedAt: "current", commands: [{id: "unknown", type: "UNSUPPORTED"}]});
  });
  h.routes.set("POST /api/v2/classroom-screens/commands/unknown/ack", async (_req, reply) => {
    await acknowledgement.promise; reply({});
  });
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.length, 1));
    for (let i = 0; i < 15; i++) window.dispatchEvent(new globalThis.Event("visibilitychange"));
    await pause();
    assert.equal(h.requests.length, 1);
    response.resolve();
    await eventually(() => assert.equal(h.requests.length, 2));
    for (let i = 0; i < 15; i++) void store.sendScreenHeartbeat();
    await pause();
    assert.equal(h.requests.length, 2, "command execution is part of the heartbeat's single flight");
  } finally {
    store.stopScreenSync(); response.resolve(); acknowledgement.resolve(); await pause();
  }
});

for (const replacement of ["binding", "same-binding-restart", "token", "stop"]) {
  test(`late heartbeat cannot apply state or execute commands after ${replacement}`, async () => {
    const response = deferred();
    h.routes.set(heartbeat, async (_req, reply) => {
      await response.promise; reply({receivedAt: "old", commands: [{id: "reload", type: "RELOAD_APP"}]});
    });
    h.routes.set(ack, (_req, reply) => reply({}));
    const store = h.newStore({screen: true});
    store.initializeScreenSync();
    try {
      await eventually(() => assert.equal(h.requests.length, 1));
      store.screenHeartbeatAt = "new";
      if (replacement === "binding") store.screenSession = {binding: {id: "screen-b"}, workspaces: []};
      if (replacement === "token") h.api.saveClassroomScreenToken("new-token");
      if (replacement === "stop") store.stopScreenSync();
      if (replacement === "same-binding-restart") {
        h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "new", commands: []}));
        store.initializeScreenSync();
        await eventually(() => assert.equal(h.requests.length, 2));
      }
      response.resolve(); await pause();
      assert.equal(store.screenHeartbeatAt, "new");
      assert.equal(h.requests.filter(req => req.path.includes("/commands/")).length, 0);
    } finally { store.stopScreenSync(); response.resolve(); await pause(); }
  });
}

test("refresh command's late session cannot overwrite a replacement binding or start its feed request", async () => {
  const response = deferred();
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "old", commands: [{id: "refresh", type: "REFRESH_DATA"}]}));
  h.routes.set("GET /api/v2/classroom-screens/session", async (_req, reply) => {
    await response.promise; reply({binding: {id: "screen-a"}, workspaces: []});
  });
  h.routes.set("GET /api/v2/classroom-screens/feed", async (_req, reply) => {
    await response.promise; reply({items: [{id: "old-content"}]});
  });
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.length, 2));
    store.screenSession = {binding: {id: "screen-b"}, workspaces: []};
    store.feed = [{id: "new-content"}];
    store.screenLoading = false; store.feedLoading = false;
    h.api.saveClassroomScreenToken("screen-b-token");
    store.stopScreenSync();
    response.resolve(); await pause();
    assert.equal(store.screenSession.binding.id, "screen-b");
    assert.equal(store.feed[0].id, "new-content");
    assert.equal(store.screenLoading, false);
    assert.equal(store.feedLoading, false);
    assert.equal(h.storage.getItem("classworks-v2-screen-session-cache"), null);
    assert.equal(h.requests.filter(req => req.path.endsWith("/feed")).length, 0);
    assert.equal(h.requests.filter(req => req.path.includes("/commands/")).length, 0);
  } finally { store.stopScreenSync(); response.resolve(); await pause(); }
});

test("reload command is acknowledged once, works in its session, and cancels on stop", async (t) => {
  const timers = new Map();
  const reload = t.mock.method(window.location, "reload", () => {});
  const schedule = window.setTimeout;
  const cancel = window.clearTimeout;
  t.mock.method(window, "setTimeout", (callback, delay) => {
    if (delay !== 300) return schedule(callback, delay);
    const id = {}; timers.set(id, callback); return id;
  });
  t.mock.method(window, "clearTimeout", id => { if (!timers.delete(id)) cancel(id); });
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "now", commands: [{id: "reload", type: "RELOAD_APP"}]}));
  h.routes.set(ack, (_req, reply) => reply({}));
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(timers.size, 1));
    const [id, callback] = timers.entries().next().value;
    timers.delete(id); callback();
    assert.equal(reload.mock.callCount(), 1);
    await store.sendScreenHeartbeat();
    assert.equal(timers.size, 1);
    const staleCallback = [...timers.values()][0];
    store.stopScreenSync();
    assert.equal(timers.size, 0);
    staleCallback();
    assert.equal(reload.mock.callCount(), 1);
    assert.equal(h.requests.filter(req => req.path.includes("/commands/")).length, 2);
  } finally { store.stopScreenSync(); }
});

test("failed heartbeat releases the running guard for the next attempt", async () => {
  h.routes.set(heartbeat, (_req, reply) => reply({message: "temporary failure"}, 503));
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.length, 1));
    await pause();
    h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "recovered", commands: []}));
    await store.sendScreenHeartbeat();
    assert.equal(store.screenHeartbeatAt, "recovered");
    assert.equal(h.requests.length, 2);
  } finally { store.stopScreenSync(); }
});

test("healthy refresh command updates configuration and content before acknowledging success", async () => {
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "now", commands: [{id: "refresh", type: "REFRESH_DATA"}]}));
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({binding: {id: "screen-a"}, workspaces: [], marker: "updated"}));
  h.publications.push({id: "latest"});
  const store = h.newStore({screen: true});
  h.routes.set("GET /api/v2/classroom-screens/feed", (_req, reply) => {
    assert.equal(store.screenSession.marker, "updated", "feed must start after applying the new configuration");
    reply({items: h.publications, generatedAt: new Date().toISOString()});
  });
  h.routes.set("POST /api/v2/classroom-screens/commands/refresh/ack", (req, reply) => {
    assert.equal(store.screenSession.marker, "updated");
    assert.equal(store.feed[0].id, "latest");
    assert.equal(req.body.success, true);
    assert.equal(req.body.result.serverDataRead, true);
    reply({});
  });
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.filter(req => req.path.includes("/commands/")).length, 1));
    await pause();
    assert.equal(store.screenLoading, false);
    assert.equal(store.feedLoading, false);
    assert.equal(JSON.parse(h.storage.getItem("classworks-v2-screen-session-cache")).value.marker, "updated");
  } finally { store.stopScreenSync(); }
});

test("an unavailable feed cannot produce a successful refresh receipt", async () => {
  h.routes.set(heartbeat, (_req, reply) => reply({commands: [{id: "refresh-failed", type: "REFRESH_DATA"}]}));
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({binding: {id: "screen-a"}, workspaces: []}));
  h.routes.set("GET /api/v2/classroom-screens/feed", (_req, reply) => reply({message: "unavailable"}, 503));
  const acknowledgements = [];
  h.routes.set("POST /api/v2/classroom-screens/commands/refresh-failed/ack", (req, reply) => {
    acknowledgements.push(req.body.success);
    reply({});
  });
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try { await eventually(() => assert.deepEqual(acknowledgements, [false])); }
  finally { store.stopScreenSync(); }
});

test("a received reload checks its binding again before navigating", async t => {
  const reload = t.mock.method(window.location, "reload", () => {});
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: new Date().toISOString(), commands: [
    {id: "reload", type: "RELOAD_APP", bindingRevision: 2, credentialVersion: 4, expiresAt},
  ]}));
  h.routes.set(ack, (_req, reply) => reply({}));
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({
    binding: {id: "screen-a", npepBindingRevision: 3, credentialVersion: 4}, workspaces: [],
  }));
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.ok(h.requests.some(req => req.path.endsWith("/session"))));
    await pause();
    assert.equal(reload.mock.callCount(), 0);
  } finally { store.stopScreenSync(); }
});

test("a reload acknowledgement arriving after stop cannot schedule a page reload", async () => {
  const response = deferred();
  let reloads = 0;
  window.location.reload = () => { reloads++; };
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "now", commands: [{id: "reload", type: "RELOAD_APP"}]}));
  h.routes.set(ack, async (_req, reply) => { await response.promise; reply({}); });
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.length, 2));
    store.stopScreenSync();
    response.resolve();
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(reloads, 0);
  } finally { response.resolve(); store.stopScreenSync(); }
});

test("stopping a refresh during its feed step clears loading without applying late content", async () => {
  const response = deferred();
  h.routes.set(heartbeat, (_req, reply) => reply({receivedAt: "now", commands: [{id: "refresh", type: "REFRESH_DATA"}]}));
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => {
    reply({binding: {id: "screen-a"}, workspaces: [h.workspace], marker: "updated"});
  });
  h.routes.set("GET /api/v2/classroom-screens/feed", async (_req, reply) => {
    await response.promise; reply({items: [{id: "late"}]});
  });
  const store = h.newStore({screen: true});
  store.initializeScreenSync();
  try {
    await eventually(() => assert.equal(h.requests.filter(req => req.path.endsWith("/feed")).length, 1));
    const requestCount = h.requests.length;
    assert.equal(store.screenLoading, false);
    assert.equal(store.feedLoading, true);
    store.stopScreenSync(); response.resolve();
    await eventually(() => {
      assert.equal(store.screenLoading, false);
      assert.equal(store.feedLoading, false);
    });
    assert.equal(store.screenSession.marker, "updated");
    assert.equal(store.feed.length, 0);
    assert.equal(h.requests.length, requestCount);
    assert.equal(h.requests.filter(req => req.path.includes("/commands/")).length, 0);
  } finally { response.resolve(); store.stopScreenSync(); }
});

test("a newer session bootstrap owns its state even if an older request completes last", async () => {
  const response = deferred();
  let calls = 0;
  h.routes.set("GET /api/v2/classroom-screens/session", async (_req, reply) => {
    const call = ++calls;
    if (call === 1) await response.promise;
    reply({binding: {id: "screen-a"}, marker: call});
  });
  const store = h.newStore({screen: true});
  const old = store.bootstrapClassroomScreen();
  try {
    await eventually(() => assert.equal(calls, 1));
    await store.bootstrapClassroomScreen();
    response.resolve(); await old;
    assert.equal(store.screenSession.marker, 2);
    assert.equal(store.screenLoading, false);
  } finally { response.resolve(); await old; }
});

test("screen bootstrap fills and caches the bound school's catalog without requiring subjects in the session response", async () => {
  const session = {binding: {id: "screen-a", schoolId: "school-a"}, workspaces: []};
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply(session));
  h.routes.set("GET /api/v2/catalog/subjects", (req, reply) => {
    assert.equal(req.query.get("schoolId"), "school-a");
    reply([{id: "physics", name: "物理"}]);
  });
  const store = h.newStore({screen: true});
  await store.bootstrapClassroomScreen();
  assert.deepEqual(store.screenSession.subjects, [{id: "physics", name: "物理"}]);
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({message: "offline"}, 503));
  await store.bootstrapClassroomScreen();
  assert.equal(store.screenSession.subjects[0].name, "物理");
});

test("catalog failures retain only the same binding's names and never reject a valid screen session", async () => {
  let id = "screen-a";
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({binding: {id, schoolId: "school-a"}}));
  h.routes.set("GET /api/v2/catalog/subjects", (_req, reply) => reply({message: "temporarily unavailable"}, 503));
  const store = h.newStore({screen: true});
  store.screenSession = {binding: {id, schoolId: "school-a"}, subjects: [{id: "physics", name: "物理"}]};
  await store.bootstrapClassroomScreen();
  assert.equal(store.screenSession.subjects[0].name, "物理");
  assert.equal(store.screenError, "");
  id = "screen-b";
  await store.bootstrapClassroomScreen();
  assert.equal(store.screenSession.binding.id, "screen-b");
  assert.deepEqual(store.screenSession.subjects, []);
});

test("malformed success never replaces the current screen credential or the offline binding", async () => {
  const path = "GET /api/v2/classroom-screens/session";
  const original = {binding: {id: "screen-a"}, workspaces: []};
  h.routes.set(path, (_req, reply) => reply(original));
  const store = h.newStore({screen: true});
  await store.bootstrapClassroomScreen();
  const cache = h.storage.getItem("classworks-v2-screen-session-cache");
  h.routes.set(path, (_req, reply) => reply({binding: {id: "screen-a"}, workspaces: {items: []}}));
  await store.bootstrapClassroomScreen();
  assert.deepEqual(store.screenSession, original);
  assert.equal(h.storage.getItem("classworks-v2-screen-session-cache"), cache);
  assert.match(store.screenError, /上次同步/);
  h.routes.set("POST /api/v2/classroom-screens/login", (_req, reply) => reply({token: {message: "upstream"}}));
  await assert.rejects(h.api.classworksV2Api.loginClassroomScreen({}), /大屏登录/);
  assert.equal(h.api.getClassroomScreenToken(), "screen-a-token");
});

test("an offline bootstrap after a credential replacement never loads the previous binding", async () => {
  const path = "GET /api/v2/classroom-screens/session";
  h.routes.set(path, (_req, reply) => reply({binding: {id: "screen-a"}, workspaces: []}));
  const store = h.newStore({screen: true});
  await store.bootstrapClassroomScreen();
  assert.equal(store.screenSession.binding.id, "screen-a");
  h.api.saveClassroomScreenToken("screen-b-token");
  h.routes.set(path, (_req, reply) => reply({message: "offline"}, 503));
  await store.bootstrapClassroomScreen();
  assert.equal(store.screenSession, null);
  assert.equal(h.storage.getItem("classworks-v2-screen-session-cache"), null);
  assert.equal(h.api.getClassroomScreenToken(), "screen-b-token");
});

test("a late catalog response cannot overwrite a newer screen binding", async () => {
  const gate = deferred();
  let id = "school-a", waiting = false;
  h.routes.set("GET /api/v2/classroom-screens/session", (_req, reply) => reply({binding: {id, schoolId: id}}));
  h.routes.set("GET /api/v2/catalog/subjects", async (req, reply) => {
    const school = req.query.get("schoolId");
    if (school === "school-a") { waiting = true; await gate.promise; }
    reply([{id: school, name: school}]);
  });
  const store = h.newStore({screen: true});
  const old = store.bootstrapClassroomScreen();
  try {
    await eventually(() => assert.equal(waiting, true));
    id = "school-b";
    await store.bootstrapClassroomScreen();
    gate.resolve(); await old;
    assert.equal(store.screenSession.binding.id, "school-b");
    assert.equal(store.screenSession.subjects[0].name, "school-b");
  } finally { gate.resolve(); await old; }
});
