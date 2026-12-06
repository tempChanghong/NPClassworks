import test from "node:test";
import assert from "node:assert/strict";
import {createServerClock} from "../src/utils/serverClock.js";

test("server clock advances via monotonic time and ignores manual local clock jumps", () => {
  let mono = 1000;
  let wall = Date.parse("2026-12-06T08:20:00.000Z"); // Local clock is 20 minutes fast.
  const clock = createServerClock({
    monotonicNow: () => mono,
    wallNow: () => wall,
    maxOfflineOffsetAgeMs: 60_000,
  });

  const serverT0 = Date.parse("2026-12-06T08:00:00.000Z");
  clock.record("2026-12-06T08:00:00.000Z");
  assert.equal(clock.nowMs(), serverT0);

  // User changes OS wall clock backward/forward by hours while online: monotonic elapsed decides.
  wall = Date.parse("2026-12-06T12:00:00.000Z");
  mono = 6000;
  assert.equal(clock.nowMs(), serverT0 + 5000);
});

test("server clock offline offset works within bounded TTL and expires cleanly afterward", () => {
  let mono = 100;
  let wall = Date.parse("2026-12-06T08:20:00.000Z");
  const clock = createServerClock({
    monotonicNow: () => mono,
    wallNow: () => wall,
    maxOfflineOffsetAgeMs: 30_000,
  });
  const serverT0 = Date.parse("2026-12-06T08:00:00.000Z");
  clock.record(serverT0);
  clock.clearOnlineAnchor();

  wall += 10_000;
  assert.equal(clock.nowMs({allowOfflineOffset: true}), serverT0 + 10_000);

  wall += 31_000;
  assert.equal(clock.nowMs({allowOfflineOffset: true}), null);
});

test("server clock offline TTL also expires an active in-session anchor and supports restore", () => {
  let mono = 1000;
  let wall = Date.parse("2026-12-06T09:00:00.000Z");
  const clock = createServerClock({
    monotonicNow: () => mono,
    wallNow: () => wall,
    maxOfflineOffsetAgeMs: 60_000,
  });
  clock.record("2026-12-06T09:00:00.000Z");

  // Advance 55m offline (> 60s TTL in test): online anchor still valid if connected, offline expires.
  mono += 90_000;
  assert.equal(clock.nowMs({online: true}), Date.parse("2026-12-06T09:01:30.000Z"));
  assert.equal(clock.nowMs({online: false}), null);

  // Fresh instance after reload restores offset from cache saved 5 minutes earlier (wall clock 20m fast).
  let reloadedWall = Date.parse("2026-12-06T10:15:00.000Z"); // real time 09:55, local clock 20m fast
  const reloaded = createServerClock({
    monotonicNow: () => 50,
    wallNow: () => reloadedWall,
    maxOfflineOffsetAgeMs: 6 * 60 * 60 * 1000,
  });
  const savedAt = Date.parse("2026-12-06T09:20:00.000Z"); // server was 09:00
  reloaded.restoreOfflineOffset(-20 * 60_000, savedAt);
  assert.equal(reloaded.nowMs({online: false}), Date.parse("2026-12-06T09:55:00.000Z"));
});
