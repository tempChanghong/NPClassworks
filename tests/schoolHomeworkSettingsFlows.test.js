import assert from "node:assert/strict";
import {after, before, beforeEach, test} from "node:test";
import {createFlowHarness, deferred} from "./helpers/flowHarness.js";
import {resolveHomeworkQuickDeadline} from "../src/utils/homeworkQuickDeadlines.js";
import {filterHomeworkQuickInputs, insertHomeworkQuickInput} from "../src/utils/homeworkQuickInputs.js";

let h;
const path = "/api/v2/admin/schools/school/homework-settings";
const savedSettings = () => ({
  schoolId: "school", versions: {quickInputs: 0, quickDeadlines: 0},
  quickDeadlines: [{label: "明天", dayOffset: 1, time: "07:30"}],
  quickInputs: [{label: "数学练习", text: "完成练习", group: "常用", subjectIds: ["math"], insertMode: "INLINE"}],
});
before(async () => { h = await createFlowHarness(); });
after(async () => { await h?.close(); });
beforeEach(() => {
  h.reset();
  h.api.saveAccountTokens({accessToken: "admin-token", refreshToken: "admin-refresh"});
  h.routes.set(`GET ${path}`, (_req, reply) => reply(savedSettings()));
});
async function openSettings() {
  const manager = await h.openSchoolHomeworkSettings();
  await manager.state.loadSchoolHomeworkSettings();
  return manager;
}

test("both settings panels use one loaded state and saved snapshot", async () => {
  const {state: s, inputPanel, deadlinePanel} = await openSettings();
  assert.equal(inputPanel.homeworkQuickInputs, s.homeworkQuickInputs);
  assert.equal(deadlinePanel.homeworkQuickDeadlines, s.homeworkQuickDeadlines);
  assert.equal(inputPanel.saveSchoolHomeworkSettings, deadlinePanel.saveSchoolHomeworkSettings);
  assert.deepEqual(s.homeworkQuickInputs.value, savedSettings().quickInputs);
  assert.deepEqual(s.homeworkQuickInputSubjects.value, [{id: "math", name: "数学"}]);
  assert.equal(s.homeworkSettingsSnapshot.value, s.homeworkSettingsValue());
  inputPanel.homeworkQuickInputs.value[0].text = "本地修改";
  assert.notEqual(s.homeworkSettingsSnapshot.value, s.homeworkSettingsValue());
});

test("saving a section sends only its version and draft, keeping edits in the other section", async () => {
  const m = await openSettings(), s = m.state;
  const snapshot = s.homeworkSettingsSnapshot.value;
  s.homeworkQuickInputs.value[0].text = " 修改内容 ";
  s.updateQuickDeadlineDateRule(s.homeworkQuickDeadlines.value[0], "next-weekday:1");
  h.routes.set(`PUT ${path}`, (_req, reply) => reply({message: "没有管理权限"}, 403));
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(s.homeworkQuickInputs.value[0].text, " 修改内容 ");
  assert.equal(s.homeworkSettingsSnapshot.value, snapshot);
  assert.equal(s.homeworkSettingsBusy.value, false);
  assert.match(m.errorMessage.value, /没有管理权限/);
  const expected = JSON.parse(s.homeworkSettingsValue());
  h.routes.set(`PUT ${path}`, (req, reply) => {
    assert.equal(req.headers.authorization, "Bearer admin-token");
    assert.deepEqual(req.body.expectedVersions, {quickInputs: 0});
    assert.deepEqual(req.body.quickInputs, expected.quickInputs);
    assert.equal(Object.hasOwn(req.body, "quickDeadlines"), false);
    reply({requestId: req.body.requestId, applied: ["quickInputs"], settings: {...savedSettings(),
      versions: {quickInputs: 1, quickDeadlines: 0}, quickInputs: [{...req.body.quickInputs[0], text: "修改内容"}]}});
  });
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(s.homeworkQuickInputs.value[0].text, "修改内容");
  assert.equal(s.homeworkQuickDeadlines.value[0].dateRule, "next-weekday");
  assert.notEqual(s.homeworkSettingsSnapshot.value, s.homeworkSettingsValue());
  assert.equal(m.errorMessage.value, "");
  assert.match(m.successMessage.value, /已保存/);
});

for (const outcome of ["success", "failure"]) test(`switching panels during a save does not supersede its ${outcome} or erase later edits`, async () => {
  const m = await openSettings(), s = m.state, started = deferred(), release = deferred();
  const snapshot = s.homeworkSettingsSnapshot.value;
  s.homeworkQuickInputs.value[0].text = "本次提交";
  const submitted = JSON.parse(s.homeworkSettingsValue());
  h.routes.set(`PUT ${path}`, async (req, reply) => {
    started.resolve(); await release.promise;
    reply(outcome === "success" ? {requestId: req.body.requestId, applied: ["quickInputs"],
      settings: {...savedSettings(), ...submitted, versions: {quickInputs: 1, quickDeadlines: 0}}}
      : {message: "本次保存失败"}, outcome === "success" ? 200 : 403);
  });
  const save = s.saveSchoolHomeworkSettings("quickInputs"); await started.promise;
  s.homeworkQuickInputs.value[0].text = "之后输入的修改";
  const reads = h.requests.filter(req => req.method === "GET" && req.path === path).length;
  try {
    // The page reloads these shared settings when entering the screen panel.
    await s.loadSchoolHomeworkSettings();
    assert.equal(s.homeworkSettingsBusy.value, true);
    assert.equal(s.homeworkSettingsReady.value, true);
    assert.equal(s.homeworkQuickInputs.value[0].text, "之后输入的修改");
    assert.equal(h.requests.filter(req => req.method === "GET" && req.path === path).length, reads);
  } finally { release.resolve(); await save; }
  assert.equal(s.homeworkSettingsBusy.value, false);
  assert.equal(s.homeworkQuickInputs.value[0].text, "之后输入的修改");
  if (outcome === "success") {
    assert.deepEqual(JSON.parse(s.homeworkSettingsSnapshot.value), submitted);
    assert.match(m.successMessage.value, /之后输入的修改仍未保存/);
  } else {
    assert.equal(s.homeworkSettingsSnapshot.value, snapshot);
    assert.match(m.errorMessage.value, /本次保存失败/);
  }
});

test("invalid deadlines or inputs make no writes, while disabling inputs is saved as an empty array", async () => {
  const m = await openSettings(), s = m.state;
  s.homeworkQuickDeadlines.value[0].time = "25:00";
  await s.saveSchoolHomeworkSettings("quickDeadlines");
  assert.match(m.errorMessage.value, /有效快捷时间/);
  s.homeworkQuickDeadlines.value = savedSettings().quickDeadlines;
  s.homeworkQuickInputs.value[0].text = "";
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.match(m.errorMessage.value, /普通快捷词必须填写/);
  assert.equal(h.requests.filter(req => req.method === "PUT").length, 0);
  h.routes.set(`PUT ${path}`, (req, reply) => reply({requestId: req.body.requestId, applied: ["quickInputs"],
    settings: {...savedSettings(), quickInputs: req.body.quickInputs, versions: {quickInputs: 1, quickDeadlines: 0}}}));
  s.homeworkQuickInputs.value = [];
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.deepEqual(h.requests.at(-1).body.quickInputs, []);
  assert.deepEqual(s.homeworkQuickInputs.value, []);
  assert.equal(s.homeworkSettingsSnapshot.value, s.homeworkSettingsValue());
});

test("failed reload preserves known settings and an empty school resets only this manager", async () => {
  const first = await openSettings(), second = await openSettings();
  first.state.homeworkQuickInputs.value[0].text = "保留草稿";
  const snapshot = first.state.homeworkSettingsSnapshot.value;
  h.routes.set(`GET ${path}`, (_req, reply) => reply({message: "暂时不可用"}, 503));
  await first.state.loadSchoolHomeworkSettings(true);
  assert.equal(first.state.homeworkQuickInputs.value[0].text, "保留草稿");
  assert.equal(first.state.homeworkSettingsSnapshot.value, snapshot);
  assert.match(first.errorMessage.value, /暂时不可用/);
  assert.equal(second.state.homeworkQuickInputs.value[0].text, "完成练习");
  first.selectedSchoolId.value = "";
  const count = h.requests.length;
  await first.state.loadSchoolHomeworkSettings();
  assert.equal(h.requests.length, count);
  assert.deepEqual(first.state.homeworkQuickInputSubjects.value, []);
  assert.equal(first.state.homeworkSettingsSnapshot.value, first.state.homeworkSettingsValue());
  assert.equal(second.state.homeworkQuickInputs.value[0].text, "完成练习");
});

for (const operation of ["reload", "save", "receipt"]) {
  test(`a revoked school becomes unreadable after a denied ${operation} and a fresh read restores access`, async () => {
    const {state: s} = await openSettings();
    s.homeworkQuickInputs.value[0].text = "原学校草稿";
    const deny = (_req, reply) => reply({code: "SCHOOL_ADMIN_REQUIRED", message: "本校管理权限已撤回"}, 403);
    let writes = 0;
    if (operation === "reload") {
      h.routes.set(`GET ${path}`, deny);
      await s.loadSchoolHomeworkSettings(true);
    } else {
      h.routes.set(`PUT ${path}`, (req, reply) => {
        writes++;
        if (operation === "save") return deny(req, reply);
        h.routes.set(`GET ${path}/receipts/${req.body.requestId}`, deny);
        reply({message: "暂时无法确认"}, 503);
      });
      await s.saveSchoolHomeworkSettings("quickInputs");
    }
    assert.equal(s.homeworkSettingsReady.value, false);
    assert.equal(s.homeworkSettingsEditable.value, false);
    assert.equal(s.homeworkSettingsPending.value, null);
    assert.deepEqual(s.homeworkQuickInputs.value, []);
    assert.deepEqual(s.homeworkQuickInputSubjects.value, []);
    await s.checkHomeworkSettings(true);
    await s.saveSchoolHomeworkSettings("quickInputs");
    assert.equal(writes, operation === "reload" ? 0 : 1);
    h.routes.set(`GET ${path}`, (_req, reply) => reply(savedSettings()));
    await s.loadSchoolHomeworkSettings();
    assert.equal(s.homeworkSettingsEditable.value, true);
    assert.equal(s.homeworkQuickInputs.value[0].text, "完成练习");
  });
}

test("deadline rules, add limits and reset preserve existing editor behavior", async () => {
  const {state: s} = await openSettings();
  const preset = s.homeworkQuickDeadlines.value[0];
  s.updateQuickDeadlineDateRule(preset, "next-weekday:0");
  assert.equal(s.quickDeadlineDateValue(preset), "next-weekday:0");
  assert.equal(Object.hasOwn(preset, "dayOffset"), false);
  s.updateQuickDeadlineDateRule(preset, "relative:2");
  assert.equal(s.quickDeadlineDateValue(preset), "relative:2");
  assert.equal(Object.hasOwn(preset, "weekday"), false);
  for (let i = 0; i < 70; i++) { s.addHomeworkQuickDeadline(); s.addHomeworkQuickInput(); }
  assert.equal(s.homeworkQuickDeadlines.value.length, 8);
  assert.equal(s.homeworkQuickInputs.value.length, 64);
  s.resetHomeworkQuickDeadlines(); s.resetHomeworkQuickInputs();
  assert.equal(s.homeworkQuickDeadlines.value.length, 5);
  assert.equal(s.homeworkQuickInputs.value.length, 12);
  assert.notEqual(s.homeworkSettingsSnapshot.value, s.homeworkSettingsValue(), "reset is a draft until saved");
});

test("a lost response reads the exact receipt before displaying the confirmed save", async () => {
  const {state: s, successMessage} = await openSettings();
  let requestId;
  const latest = savedSettings();
  s.homeworkQuickInputs.value[0].text = "读取回执的词条";
  latest.quickInputs[0].text = "读取回执的词条";
  latest.versions.quickInputs++;
  h.routes.set(`PUT ${path}`, (req, reply) => {
    requestId = req.body.requestId;
    h.routes.set(`GET ${path}/receipts/${requestId}`, (_req, receipt) =>
      receipt({requestId, settings: latest, applied: ["quickInputs"]}));
    h.routes.set(`GET ${path}`, (_req, current) => current(latest));
    reply({message: "网关中断"}, 503);
  });
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(h.requests.filter(req => req.method === "PUT").length, 1);
  assert.equal(h.requests.filter(req => req.path === `${path}/receipts/${requestId}`).length, 1);
  assert.equal(s.homeworkSettingsPending.value, null);
  assert.match(successMessage.value, /已保存/);
});

test("a conflict requires reviewing the current version and keeps the other section's draft", async () => {
  const {state: s} = await openSettings();
  s.homeworkQuickInputs.value[0].text = "我的词条";
  s.homeworkQuickDeadlines.value[0].label = "我的时间";
  const latest = savedSettings();
  latest.versions.quickInputs++;
  latest.quickInputs[0].text = "对方的词条";
  h.routes.set(`PUT ${path}`, (_req, reply) => reply({
    code: "HOMEWORK_SETTINGS_CONFLICT", details: {sections: ["quickInputs"], current: latest}
  }, 409));
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(s.homeworkSettingsReviews.value.quickInputs.quickInputs[0].text, "对方的词条");
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(h.requests.filter(req => req.method === "PUT").length, 1);
  s.reviewHomeworkSettings("quickInputs");
  h.routes.set(`PUT ${path}`, (req, reply) => {
    assert.deepEqual(req.body.expectedVersions, {quickInputs: 1});
    reply({requestId: req.body.requestId, settings: {...latest, quickInputs: req.body.quickInputs}, applied: ["quickInputs"]});
  });
  await s.saveSchoolHomeworkSettings("quickInputs");
  assert.equal(s.homeworkQuickInputs.value[0].text, "我的词条");
  assert.equal(s.homeworkQuickDeadlines.value[0].label, "我的时间");
});

for (const editedAfterSave of [true, false]) test(`recovering a lost reply after another save ${editedAfterSave ? "requires review for later keystrokes" : "shows the latest value without later keystrokes"}`, async () => {
  const {state: s, successMessage} = await openSettings();
  const sent = deferred(), release = deferred();
  const confirmed = savedSettings(), current = savedSettings();
  confirmed.quickInputs[0].text = "A：本人已提交";
  confirmed.versions.quickInputs = 1;
  current.quickInputs[0].text = "C：另一管理员随后保存";
  current.versions.quickInputs = 2;
  s.homeworkQuickInputs.value[0].text = confirmed.quickInputs[0].text;
  h.routes.set(`PUT ${path}`, async (req, reply) => {
    assert.deepEqual(req.body.expectedVersions, {quickInputs: 0});
    sent.resolve();
    await release.promise;
    h.routes.set(`GET ${path}/receipts/${req.body.requestId}`, (_req, receipt) =>
      receipt({requestId: req.body.requestId, applied: ["quickInputs"], settings: confirmed}));
    h.routes.set(`GET ${path}`, (_req, latest) => latest(current));
    reply({message: "模拟成功响应丢失"}, 503);
  });
  const save = s.saveSchoolHomeworkSettings("quickInputs");
  await sent.promise;
  if (editedAfterSave) s.homeworkQuickInputs.value[0].text = "B：保存后继续编辑";
  release.resolve();
  await save;
  if (editedAfterSave) {
    assert.equal(s.homeworkQuickInputs.value[0].text, "B：保存后继续编辑");
    assert.equal(JSON.parse(s.homeworkSettingsSnapshot.value).quickInputs[0].text, "A：本人已提交");
    assert.equal(s.homeworkSettingsReviews.value.quickInputs.quickInputs[0].text, "C：另一管理员随后保存");
    assert.match(successMessage.value, /请先核对/);
    await s.saveSchoolHomeworkSettings("quickInputs");
    assert.equal(h.requests.filter(req => req.method === "PUT").length, 1, "the unreconciled draft cannot overwrite C");
    s.reviewHomeworkSettings("quickInputs");
    h.routes.set(`PUT ${path}`, (req, reply) => {
      assert.deepEqual(req.body.expectedVersions, {quickInputs: 2});
      assert.equal(Object.hasOwn(req.body, "quickDeadlines"), false);
      assert.equal(req.body.quickInputs[0].text, "B：保存后继续编辑");
      reply({requestId: req.body.requestId, applied: ["quickInputs"], settings: {
        ...current, quickInputs: req.body.quickInputs, versions: {...current.versions, quickInputs: 3},
      }});
    });
    await s.saveSchoolHomeworkSettings("quickInputs");
    assert.equal(h.requests.filter(req => req.method === "PUT").length, 2);
    assert.equal(s.homeworkQuickInputs.value[0].text, "B：保存后继续编辑");
  } else {
    assert.deepEqual(s.homeworkSettingsReviews.value, {});
    assert.equal(s.homeworkQuickInputs.value[0].text, "C：另一管理员随后保存");
  }
  assert.deepEqual(s.homeworkQuickDeadlines.value, savedSettings().quickDeadlines);
});

/**
 * 这段是 Console 预览控件要照抄的「同一套规则」：
 * 基准日按本地日期、同星期取下一周、其余取下一次出现；插入用编辑器当前选择区，换行不制造相邻空行。
 * 断言只依赖传入的基准日，不与当前时钟比较。
 */
test("deadline resolution and quick input insertion keep the console preview in step with the web editor", () => {
  const at = (year, month, day, hour, minute) => new Date(year, month, day, hour, minute, 0, 0);

  const acrossYear = resolveHomeworkQuickDeadline({label: "后早", dayOffset: 2, time: "07:30"}, at(2026, 11, 31, 20, 15));
  assert.deepEqual(
    [acrossYear.getFullYear(), acrossYear.getMonth(), acrossYear.getDate(), acrossYear.getHours(), acrossYear.getMinutes(), acrossYear.getSeconds(), acrossYear.getMilliseconds()],
    [2027, 0, 2, 7, 30, 0, 0],
    "跨年偏移必须保留本地日期并把秒/毫秒清零",
  );

  const sameWeekdayBase = at(2026, 11, 31, 9, 0);
  const sameWeekday = resolveHomeworkQuickDeadline(
    {label: "下周四", dateRule: "next-weekday", weekday: sameWeekdayBase.getDay(), time: "07:30"},
    sameWeekdayBase,
  );
  assert.equal(sameWeekday.getDay(), sameWeekdayBase.getDay());
  assert.equal(sameWeekday.getDate(), 7, "与基准日同星期时必须落到下一周同一天");
  assert.equal(sameWeekday.getMonth(), 0, "下一周可以跨年");
  assert.equal(sameWeekday.getFullYear(), 2027);

  const laterWeekday = resolveHomeworkQuickDeadline(
    {label: "下周一", dateRule: "next-weekday", weekday: 1, time: "07:30"},
    sameWeekdayBase,
  );
  assert.equal(laterWeekday.getDay(), 1);
  assert.equal(laterWeekday.getMonth(), 0);
  assert.equal(laterWeekday.getDate(), 4, "其余情况取下一次出现，而不是跳一周");

  const sameDay = resolveHomeworkQuickDeadline({label: "今天 12:00", dayOffset: 0, time: "12:00"}, at(2026, 10, 16, 23, 40));
  assert.deepEqual([sameDay.getFullYear(), sameDay.getMonth(), sameDay.getDate(), sameDay.getHours()], [2026, 10, 16, 12]);

  const items = [
    {label: "完成", text: "完成", group: "动作", subjectIds: [], insertMode: "INLINE"},
    {label: "计算", text: "计算", group: "动作", subjectIds: ["math"], insertMode: "INLINE"},
  ];
  assert.deepEqual(filterHomeworkQuickInputs(items, "math").map((item) => item.label), ["完成", "计算"]);
  assert.deepEqual(filterHomeworkQuickInputs(items, "gone").map((item) => item.label), ["完成"],
    "未知或已失效的学科不能被当成全校可用");

  assert.deepEqual(
    insertHomeworkQuickInput("第一条第二条", 3, 3, {label: "换行", text: "", insertMode: "NEW_LINE"}),
    {value: "第一条\n第二条", cursor: 4},
  );
  assert.deepEqual(
    insertHomeworkQuickInput("第一条", 3, 3, {label: "换行", text: "", insertMode: "NEW_LINE"}),
    {value: "第一条\n", cursor: 4},
    "文末换行仍然插入一个换行符",
  );
  assert.deepEqual(
    insertHomeworkQuickInput("第一条\n第二条", 4, 4, {label: "换行", text: "", insertMode: "NEW_LINE"}),
    {value: "第一条\n第二条", cursor: 4},
    "相邻位置已经是换行时不重复插入",
  );
  assert.deepEqual(
    insertHomeworkQuickInput("完成旧作业", 2, 4, {label: "新", text: "新", group: "动作", subjectIds: [], insertMode: "INLINE"}),
    {value: "完成新业", cursor: 3},
    "普通词条替换选择区并把光标放在插入内容之后",
  );
});
