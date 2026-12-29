import assert from "node:assert/strict";
import test from "node:test";
import {resolveStudentPage, studentPageItems} from "../src/utils/studentFeedPage.js";
import {splitPreparationFeed} from "../src/utils/homeworkPreparation.js";
import {organizePublicationFeed} from "../src/utils/publicationFeed.js";

const index = Array.from({length: 105}, (_, i) => ({
  id: String(i), type: "ASSIGNMENT", status: "PUBLISHED", revision: 2, summaryOnly: true, boardDate: "2026-10-03",
  priority: i === 104 ? "URGENT" : "NORMAL", subjectId: i === 103 ? "math" : "chinese",
}));
const details = ids => ({items: ids.map(id => ({...index[Number(id)], summaryOnly: false, content: id})).reverse()});

test("student sorts and filters across the full index, then prints every batch in order", async () => {
  assert.equal(studentPageItems(organizePublicationFeed(index), 24)[0].id, "104");
  assert.deepEqual(studentPageItems(organizePublicationFeed(index, {subjectId: "math"}), 24), [index[103]]);
  const batches = [];
  const rows = await resolveStudentPage(index, ids => { batches.push(ids.length); return details(ids); }, () => true);
  assert.deepEqual(batches, [24, 24, 24, 24, 9]);
  assert.deepEqual(rows.map(row => row.content), index.map(row => row.id));
});

test("student rejects delayed replies after class changes and refuses incomplete or stale bodies", async () => {
  let current = true;
  let calls = 0;
  await assert.rejects(resolveStudentPage(index, async ids => {
    calls++;
    current = false;
    return details(ids);
  }, () => current), /已更新/);
  assert.equal(calls, 1);
  for (const items of [[], [index[0]], [{...details(["0"]).items[0], revision: 3}]]) {
    await assert.rejects(resolveStudentPage([index[0]], () => ({items}), () => true), /已变化/);
  }
});

test("preparations outside the chosen date remain separate from the daily index", () => {
  const preparation = {text: "直尺", date: "2026-10-04"};
  const earlier = {...index[1], boardDate: "2026-10-02", contentJson: {preparation}};
  const result = splitPreparationFeed({items: [index[0], earlier], includesPreparations: true}, "2026-10-03");
  assert.deepEqual(result.items, [index[0]]);
  assert.deepEqual(result.preparations, [earlier]);
});
