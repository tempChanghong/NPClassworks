import test from "node:test";
import assert from "node:assert/strict";
import {
  clearCompletedSetup,
  hasCompletedSetup,
  rememberCompletedSetup,
  SETUP_STATUS_TIMEOUT_MS,
} from "../src/utils/setupStatusCache.js";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

test("completed setup is remembered only for a completed instance", () => {
  const storage = memoryStorage();
  const api = "https://school.example.com";
  storage.setItem("npclassworks:setup-completed", "true");
  assert.equal(rememberCompletedSetup({state: "NEW"}, api, storage), false);
  assert.equal(hasCompletedSetup(api, storage), false);
  assert.equal(rememberCompletedSetup({state: "COMPLETED"}, api, storage), true);
  assert.equal(hasCompletedSetup(api + "/", storage), true);
  assert.equal(hasCompletedSetup("https://api.example.com", storage), false);
  clearCompletedSetup(api, storage);
  assert.equal(hasCompletedSetup(api, storage), false);
});

test("the route setup probe has a short bounded timeout", () => {
  assert.ok(SETUP_STATUS_TIMEOUT_MS >= 1000);
  assert.ok(SETUP_STATUS_TIMEOUT_MS <= 3000);
});
