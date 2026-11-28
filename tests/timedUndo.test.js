import assert from "node:assert/strict";
import {afterEach, test} from "node:test";
import {createRenderer} from "vue";
import {useTimedUndo} from "../src/composables/useTimedUndo.js";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalNow = Date.now;
const mounted = [];
const renderer = createRenderer({
  createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
});
function open(duration = 10000) {
  Object.defineProperty(globalThis, "window", {configurable: true, value: {setInterval, clearInterval}});
  let state;
  const app = renderer.createApp({setup() { state = useTimedUndo(duration); return () => null; }});
  app.mount({}); mounted.push(app);
  return state;
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
afterEach(() => {
  for (const app of mounted.splice(0)) app.unmount();
  Date.now = originalNow;
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else delete globalThis.window;
});

for (const outcome of ["success", "failure"]) test(`a previous undo's late ${outcome} preserves the newer offer`, async () => {
  const s = open(), gate = deferred();
  s.offerUndo({message: "first", undo: async () => {
    await gate.promise;
    if (outcome === "failure") throw new Error("first failed");
  }});
  const first = s.executeUndo();
  let restored = 0;
  s.offerUndo({message: "second", undo: async () => { restored++; }});
  const second = s.undoOffer.value;
  assert.equal(s.undoBusy.value, true);
  assert.equal(await s.executeUndo(), false, "do not start two undo requests concurrently");
  gate.resolve();
  if (outcome === "failure") await assert.rejects(first, /first failed/);
  else assert.equal(await first, true);
  assert.equal(s.undoBusy.value, false);
  assert.equal(s.undoOffer.value, second);
  assert.equal(await s.executeUndo(), true);
  assert.equal(restored, 1);
  assert.equal(s.undoOffer.value, null);
});

test("a failed current undo is withdrawn without leaving an unusable action", async () => {
  const s = open();
  s.offerUndo({message: "failed", undo: async () => { throw new Error("conflict"); }});
  await assert.rejects(s.executeUndo(), /conflict/);
  assert.equal(s.undoOffer.value, null);
  assert.equal(s.undoBusy.value, false);
  assert.equal(s.remainingSeconds.value, 0);
});

test("an undo already expired between timer ticks sends no request", async () => {
  let now = 1000, calls = 0;
  Date.now = () => now;
  const s = open();
  s.offerUndo({message: "expired", undo: async () => { calls++; }});
  now += 10001;
  assert.equal(await s.executeUndo(), false);
  assert.equal(calls, 0);
  assert.equal(s.undoOffer.value, null);
});

test("a replacement that expired while another undo failed is withdrawn on completion", async () => {
  let now = 1000;
  Date.now = () => now;
  const s = open(), gate = deferred();
  s.offerUndo({message: "first", undo: async () => { await gate.promise; throw new Error("conflict"); }});
  const first = s.executeUndo();
  s.offerUndo({message: "second", undo: async () => { assert.fail("expired replacement must not execute"); }});
  now += 10001;
  gate.resolve(); await assert.rejects(first, /conflict/);
  assert.equal(s.undoOffer.value, null);
  assert.equal(s.undoBusy.value, false);
});
