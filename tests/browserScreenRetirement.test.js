import {test} from "node:test";
import assert from "node:assert/strict";
import {retireBrowserScreen, hasRetiredWork, recoveryRecords} from "../src/utils/retireBrowserScreen.js";

function storageFixture() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index],
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test("a classroom upgrade does not clear ordinary accounts, class selection, or drafts", () => {
  const local = storageFixture();
  const keep = ["classworks-v2-student-selection", "classworks-v2-access-token",
    "classworks-v2-refresh-token", "classworks-v2-screen-homework-draft:x:new", "npclassworks-device-id"];
  const legacy = ["classworks-v2-screen-token", "classworks-v2-screen-exit-epoch",
    "classworks-v2-screen-feed-cache:x", "classworks-v2-screen-session-cache", "classworks-v2-screen-oobe:x"];
  for (const key of [...keep, ...legacy]) local.setItem(key, "original");
  let logouts = 0;
  retireBrowserScreen(local, () => logouts++);
  assert.equal(logouts, 0);
  for (const key of keep) assert.equal(local.getItem(key), "original");
  for (const key of legacy) assert.equal(local.getItem(key), null);
  local.setItem("classworks-v2-screen-temporary-exit", "lease");
  retireBrowserScreen(local, () => logouts++);
  retireBrowserScreen(local, () => logouts++);
  assert.equal(logouts, 1);
});

test("a damaged queue entry does not hide valid drafts or export unrelated records", () => {
  const local = storageFixture();
  const queue = "classworks-v2-screen-publication-queue:room";
  const draft = "classworks-v2-screen-homework-draft:";
  assert.equal(hasRetiredWork(local), false);
  local.setItem(queue, JSON.stringify([null, {input: {content: "题一", clientRequestId: "request", pin: "never"}}]));
  local.setItem(draft + "room:new:tab:x", "{");
  local.setItem(draft + "room:new:tab:y", JSON.stringify({content: "题二"}));
  local.setItem(draft + "room2:new", JSON.stringify({content: "never"}));
  local.setItem(draft + "unbound:new", JSON.stringify({content: "never"}));
  assert.equal(hasRetiredWork(local), true);
  const {records, damaged, unbound} = recoveryRecords("room", local);
  assert.deepEqual(records.map(x => x.content), ["题一", "题二"]);
  assert.equal(records[0].clientRequestId, "request");
  assert.doesNotMatch(JSON.stringify(records), /never/);
  assert.equal(damaged, 2);
  assert.equal(unbound, true);
  assert.equal(local.length, 5);
  assert.throws(() => recoveryRecords("", local));
});
