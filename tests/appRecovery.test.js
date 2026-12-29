import assert from "node:assert/strict";
import test from "node:test";
import {appRecoveryState, clearApplicationResourceCaches, clearResourcesAndReload, dismissAppRecovery, isApplicationResourceCache} from "../src/utils/appRecovery.js";

test("只识别可重新生成的应用资源缓存", () => {
  assert.equal(isApplicationResourceCache("workbox-precache-v2-https://newfires.top/"), true);
  assert.equal(isApplicationResourceCache("npclassworks-sound-cache"), true);
  assert.equal(isApplicationResourceCache("js-cache"), true);
  assert.equal(isApplicationResourceCache("user-offline-data"), false);
});

test("清理资源缓存时保留其他缓存", async () => {
  const deleted = [];
  const cacheStorage = {
    async keys() {
      return ["workbox-precache-v2", "other-resources", "user-offline-data"];
    },
    async delete(name) {
      deleted.push(name);
      return true;
    },
  };
  const cleared = await clearApplicationResourceCaches(cacheStorage);
  assert.deepEqual(cleared, ["workbox-precache-v2", "other-resources"]);
  assert.deepEqual(deleted, cleared);
  deleted.length = 0;
  await clearApplicationResourceCaches(cacheStorage, {keepPrecache: true});
  assert.deepEqual(deleted, ["other-resources"]);
  assert.equal(isApplicationResourceCache("other-app-workbox-precache-v2"), false);
});
test("an offline recovery preserves the running PWA's resources and does not reload", async t => {
  t.after(dismissAppRecovery);
  let removed = 0, reloaded = 0;
  const cacheStorage = {keys: async () => ["workbox-precache-v2", "assets-cache"], delete: async () => { removed++; }};
  await clearResourcesAndReload({online: false, cacheStorage, location: {reload: () => { reloaded++; }}});
  assert.equal(removed, 0);
  assert.equal(reloaded, 0);
  assert.match(appRecoveryState.message, /离线/);
});
