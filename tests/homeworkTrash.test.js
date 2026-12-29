import test from "node:test";
import assert from "node:assert/strict";
import {
  matchesPeer, matchesReceipt, nextBeijingMidnight, pendingTrash, rememberTrash,
  screenTrashCandidate, trashOperation, trashScope, trashTargets,
} from "../src/utils/homeworkTrash.js";
import {canReuseHomework} from "../src/utils/homeworkReuse.js";
import {invalidateTrashCache, screenFeedCacheKey} from "../src/utils/screenOfflineCache.js";

function storage() {
  const data = new Map();
  return {
    get length() { return data.size; },
    key: i => [...data.keys()][i],
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  };
}
const publication = {
  id: "p", type: "ASSIGNMENT", status: "PUBLISHED", revision: 3, subjectId: "math",
  boardDate: "2026-11-01T00:00:00Z", publishAt: "2020-01-01T00:00:00Z",
  content: "private", targets: [{workspaceId: "a"}, {workspaceId: "b"}],
};
const op = trashOperation(publication, "a", "request");
const receipt = {...op, trashId: "deleted", deletedRevision: 4, acceptedRevision: 4, expiresAt: "2026-12-30T16:00:00Z"};

test("removal is per original writable destination and screens exclude teacher publications", () => {
  assert.deepEqual(trashTargets(publication, [{id: "b"}, {id: "c"}]), [{id: "b"}]);
  const session = {binding: {id: "here"}, publicationTrash: true, workspaces: [{id: "a", type: "ADMIN_CLASS"}]};
  assert.ok(screenTrashCandidate(publication, session));
  assert.ok(!screenTrashCandidate({...publication, latestScreenBindingId: "another"}, session));
  assert.ok(!screenTrashCandidate(publication, {...session, publicationTrash: false}));
  assert.ok(!screenTrashCandidate(publication, {...session, workspaces: [{id: "a", type: "COURSE_GROUP", sourceClasses: [{}, {}]}]}));
  for (const change of [{isCertified: true}, {authorAccountId: "t"}, {latestActorType: "ACCOUNT"}, {status: "WITHDRAWN"}]) {
    assert.ok(!screenTrashCandidate({...publication, ...change}, session));
  }
  assert.ok(canReuseHomework(publication));
  assert.ok(!canReuseHomework({...publication, status: "WITHDRAWN", targets: []}));
});

test("receipts require an exact identity and revision, including split restores", () => {
  assert.ok(matchesReceipt(op, receipt));
  for (const key of ["publicationId", "subjectId", "boardDate", "workspaceId", "clientRequestId", "action", "acceptedRevision", "deletedRevision"]) {
    assert.ok(!matchesReceipt(op, {...receipt, [key]: "wrong"}));
  }
  const restore = trashOperation(receipt, "a", "second");
  const restored = {...receipt, action: "RESTORE", clientRequestId: "second", acceptedRevision: 5};
  assert.ok(matchesReceipt(restore, restored));
  assert.ok(!matchesReceipt(restore, {...restored, trashId: "other"}));
  assert.ok(!matchesReceipt(restore, {...restored, acceptedRevision: 1}));
  assert.ok(matchesReceipt(restore, {...restored, publicationId: "split", acceptedRevision: 1}));
});

test("a restore review cannot silently accept a moved or changed peer", () => {
  const expected = {id: "p", revision: 3};
  assert.ok(matchesPeer(op, expected, publication));
  for (const change of [{id: "other"}, {targets: []}, {boardDate: "2026-11-02"}, {revision: 4}, {subjectId: "english"}]) {
    assert.ok(!matchesPeer(op, expected, {...publication, ...change}));
  }
});

test("pending operations survive reload without content or credentials and are scoped to actor and school", () => {
  const db = storage();
  const binding = {id: "screen", schoolId: "school", administrativeClassId: "class", administrativeClass: {termId: "term"}};
  const scope = trashScope("server", "screen", null, binding);
  rememberTrash(db, scope, op);
  assert.doesNotMatch(db.getItem(scope + "request"), /private|content|token|review/i);
  assert.deepEqual(pendingTrash(db, scope), JSON.parse(JSON.stringify(op)));
  assert.throws(() => rememberTrash(db, scope, op));
  assert.equal(pendingTrash(db, trashScope("server", "teacher", {id: "screen"})), null);
  assert.equal(pendingTrash(db, trashScope("server", "screen", null, {...binding, schoolId: "other"})), null);
  assert.equal(pendingTrash(db, trashScope("server", "screen", null, {...binding, administrativeClass: {termId: "other"}})), null);
  db.setItem(scope + "request", "{");
  assert.equal(pendingTrash(db, scope).damagedKey, scope + "request");
});

test("cache invalidation covers preparations on other dates and leaves unrelated classes intact", () => {
  const db = storage();
  for (const [binding, day, id] of [["s", op.boardDate, "x"], ["s", "tomorrow", "p"], ["s", "other", "q"], ["s2", "tomorrow", "p"]]) {
    db.setItem(screenFeedCacheKey(binding, day), JSON.stringify({value: {preparations: [{id}]}}));
  }
  invalidateTrashCache("s", op, db);
  assert.equal(db.length, 2);
  assert.ok(db.getItem(screenFeedCacheKey("s", "other")));
  assert.ok(db.getItem(screenFeedCacheKey("s2", "tomorrow")));
});

test("the deletion day ends at Beijing midnight irrespective of the board date", () => {
  const midnight = Date.parse("2027-01-01T00:00:00+08:00");
  assert.equal(nextBeijingMidnight(midnight - 1), midnight);
  assert.equal(nextBeijingMidnight(midnight), midnight + 86400000);
});
