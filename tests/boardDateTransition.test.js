import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {createFlowHarness, deferred} from "./helpers/flowHarness.js";

let h;
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => h.reset());

test("switching board dates clears prior day feed immediately and discards late stale responses", async () => {
  const store = h.newStore({screen: true});
  store.boardDate = "2026-12-04";

  const dayBGate = deferred();
  const dayCGate = deferred();

  h.routes.set("GET /api/v2/classroom-screens/feed", async (req, reply) => {
    const boardDate = req.query.get("boardDate");
    if (boardDate === "2026-12-05") await dayBGate.promise;
    if (boardDate === "2026-12-06") await dayCGate.promise;
    reply({
      boardDate,
      generatedAt: "2026-12-06T08:00:00.000Z",
      nextAfterId: null,
      items: [
        {
          id: `hw-${boardDate}`,
          type: "ASSIGNMENT",
          revision: 1,
          status: "PUBLISHED",
          boardDate,
          title: `作业-${boardDate}`,
          content: `内容-${boardDate}`,
          contentJson: {preparation: {text: `需带-${boardDate}`, date: boardDate}},
          subject: {id: "math", name: "数学"},
          targets: [{workspaceId: "class-a"}],
        },
      ],
      preparations: [
        {id: `prep-${boardDate}`, date: boardDate, text: `需带-${boardDate}`, subjectName: "数学", targets: ["高一一班"]},
      ],
    });
  });

  await store.loadScreenFeed();
  assert.equal(store.feedBoardDate, "2026-12-04");
  assert.equal(store.isFeedForCurrentDate, true);
  assert.equal(store.feed[0].id, "hw-2026-12-04");
  assert.equal(store.feedPreparations[0].id, "hw-2026-12-04");

  // Switch A -> B: old A snapshot disappears immediately while B is loading.
  const navB = store.setBoardDate("2026-12-05");
  assert.equal(store.boardDate, "2026-12-05");
  assert.equal(store.isFeedForCurrentDate, false);
  assert.deepEqual(store.feed, []);
  assert.deepEqual(store.feedPreparations, []);

  // Rapidly switch B -> C before B responds.
  const navC = store.setBoardDate("2026-12-06");
  assert.equal(store.boardDate, "2026-12-06");
  assert.equal(store.isFeedForCurrentDate, false);

  // Release B late, then release C: stale B response must be discarded.
  dayBGate.resolve();
  await navB;
  assert.equal(store.boardDate, "2026-12-06");
  assert.equal(store.isFeedForCurrentDate, false);
  assert.deepEqual(store.feed, []);

  dayCGate.resolve();
  await navC;
  assert.equal(store.boardDate, "2026-12-06");
  assert.equal(store.feedBoardDate, "2026-12-06");
  assert.equal(store.isFeedForCurrentDate, true);
  assert.equal(store.feed[0].id, "hw-2026-12-06");

  // Same-day refresh keeps existing C snapshot while reloading.
  const refreshGate = deferred();
  h.routes.set("GET /api/v2/classroom-screens/feed", async (_req, reply) => {
    await refreshGate.promise;
    reply({
      boardDate: "2026-12-06",
      generatedAt: "2026-12-06T08:05:00.000Z",
      nextAfterId: null,
      items: [
        {
          id: "hw-2026-12-06-v2",
          type: "ASSIGNMENT",
          revision: 2,
          status: "PUBLISHED",
          boardDate: "2026-12-06",
          title: "更新作业",
          content: "更新内容",
          subject: {id: "math", name: "数学"},
          targets: [{workspaceId: "class-a"}],
        },
      ],
      preparations: [],
    });
  });
  const refreshPromise = store.loadScreenFeed();
  assert.equal(store.feedLoading, true);
  assert.equal(store.isFeedForCurrentDate, true);
  assert.equal(store.feed[0].id, "hw-2026-12-06");
  refreshGate.resolve();
  await refreshPromise;
  assert.equal(store.feed[0].id, "hw-2026-12-06-v2");
});
