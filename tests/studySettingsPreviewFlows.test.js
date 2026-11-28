import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {after, before, beforeEach, test} from 'node:test';
import {compile, createSSRApp, h as node, nextTick} from 'vue';
import {renderToString} from 'vue/server-renderer';
import {createFlowHarness, eventually} from './helpers/flowHarness.js';
import {defaultStudySettings} from '../src/utils/npepStudySettings.js';

let harness, render, componentTags;
const path = '/api/v2/npep/schools/school/study-settings';
const date = '2026-10-12';
const daily = [{start: `${date}T19:15:00`, end: `${date}T21:30:00`}];
const exam = [{start: `${date}T20:00:00`, end: `${date}T21:00:00`}];
const envelope = (req, data) => ({protocolVersion: '0.10', requestId: req.body?.requestId || req.headers['x-request-id'],
  serverTime: new Date().toISOString(), data});
const catalog = () => ({termId: 'term', terms: [{id: 'term', name: '本学期'}], grades: [{id: 'grade', name: '高二'}],
  classes: [{id: 'class', name: '一班', gradeId: 'grade', pairedDevices: 1}], settings: []});
function policy(dailyEnabled = true, examEnabled = true) {
  const settings = defaultStudySettings();
  settings.schedule.effectiveFrom = date;
  settings.schedule.rules = dailyEnabled ? [{days: [1], start: '19:15', end: '21:30'}] : [];
  settings.examSchedule = {...globalThis.structuredClone(settings.schedule),
    rules: examEnabled ? [{days: [1], start: '20:00', end: '21:00'}] : []};
  return {mode: 'Override', settings};
}
before(async () => {
  const source = await readFile(new URL('../src/components/admin/NpepStudySettings.vue', import.meta.url), 'utf8');
  const template = source.slice(source.indexOf('<template>') + '<template>'.length, source.lastIndexOf('</template>'));
  render = compile(template);
  componentTags = [...new Set([...template.matchAll(/<(v-[a-z-]+)/g)].map(match => match[1]))];
  harness = await createFlowHarness();
});
beforeEach(() => {
  harness.reset(); harness.newStore();
  harness.api.saveAccountTokens({accessToken: 'synthetic-admin', refreshToken: 'synthetic-session'});
});
after(async () => { await harness?.close(); });

async function open(value = catalog()) {
  harness.routes.set(`GET ${path}`, (req, reply) => reply(envelope(req, value), 200, true));
  const result = await harness.openComponent('/src/components/admin/NpepStudySettings.vue',
    {schoolId: 'school', schoolName: '合成学校', termId: 'term'});
  await eventually(() => assert.equal(result.state.loaded.value, true));
  return result.state;
}
function previewRoute(windows, examWindows, inherited) {
  harness.routes.set(`POST ${path}/preview`, (req, reply) => reply(envelope(req, {
    previewDate: req.body.previewDate || null, previewFingerprint: 'a'.repeat(64), totalClasses: 1, changedClasses: 1, pairedDevices: 1,
    items: [{classId: 'class', name: '一班', effective: {source: inherited ? 'Grade' : 'Class', settings: (inherited || req.body.policy).settings},
      homeworkSources: [], windows, ...(examWindows === undefined ? {} : {examWindows})}],
  }), 200, true));
}
async function previewHtml(state) {
  // Render the actual template against the actual setup state. Vuetify substitutes
  // preserve text/slots only; this checks presentation semantics, not pixel layout.
  const app = createSSRApp({setup: () => ({...state, schoolName: '合成学校'}), render});
  for (const tag of componentTags) app.component(tag, {inheritAttrs: false, setup: (_props, {slots}) => () => node('div', slots.default?.())});
  const html = await renderToString(app);
  return html.slice(html.indexOf('范围内 1 个班级'));
}
function modeHtml(html, mode) {
  const match = html.match(new RegExp(`<section[^>]*aria-label="${mode}时段预览"[^>]*>([\\s\\S]*?)</section>`));
  assert.ok(match, `${mode} preview section exists`);
  return match[1];
}

for (const scenario of [
  {name: 'exam only', daily: [], exam, dailyEnabled: false, examEnabled: true, selected: 'Exam'},
  {name: 'daily only', daily, exam: [], dailyEnabled: true, examEnabled: false, selected: 'Daily'},
  {name: 'different schedules in both modes', daily, exam, dailyEnabled: true, examEnabled: true, selected: 'Exam'},
]) test(`preview displays ${scenario.name} under the correct mode and clock`, async () => {
  const state = await open();
  state.draft.value = policy(scenario.dailyEnabled, scenario.examEnabled);
  state.scheduleMode.value = scenario.selected; state.previewDate.value = date;
  previewRoute(scenario.daily, scenario.exam);
  await nextTick(); await state.previewDraft();
  const html = await previewHtml(state), dailyHtml = modeHtml(html, '日常模式'), examHtml = modeHtml(html, '考试模式');
  assert.match(dailyHtml, /ClassIsland 学校时间/); assert.match(examHtml, /Windows 北京时间/);
  if (scenario.dailyEnabled) assert.match(dailyHtml, /19:15:00.*21:30:00/);
  else assert.match(dailyHtml, /所选开始日没有日常模式自习时段/);
  if (scenario.examEnabled) assert.match(examHtml, /20:00:00.*21:00:00/);
  else assert.match(examHtml, /所选开始日没有考试模式自习时段/);
  assert.doesNotMatch(dailyHtml, /20:00:00/); assert.doesNotMatch(examHtml, /19:15:00/);
  assert.doesNotMatch(html, /当前服务未提供/);
});

test('switching the edit mode preserves both server previews and the save payload', async () => {
  const state = await open(), original = policy(); state.draft.value = globalThis.structuredClone(original); state.previewDate.value = date;
  previewRoute(daily, exam); await nextTick(); await state.previewDraft();
  const before = await previewHtml(state), fingerprint = state.preview.value.previewFingerprint;
  for (const mode of ['Exam', 'Daily']) {
    state.scheduleMode.value = mode; await nextTick();
    assert.equal(await previewHtml(state), before);
    assert.deepEqual(state.draft.value, original);
    assert.equal(state.preview.value.previewFingerprint, fingerprint);
  }
  harness.routes.set(`POST ${path}`, (req, reply) => {
    assert.deepEqual(req.body.policy, original); assert.equal(req.body.expectedPreviewFingerprint, fingerprint);
    reply(envelope(req, {revision: 1, items: [], previewDate: null}), 200, true);
  });
  await state.save(); assert.equal(state.hasUnsavedChanges.value, false); assert.equal(state.revision.value, 1);
});

test('a legacy server without examWindows reports an unknown exam preview, never an empty schedule', async () => {
  const state = await open(); state.draft.value = policy(); state.previewDate.value = date; state.scheduleMode.value = 'Exam';
  previewRoute(daily, undefined); await nextTick(); await state.previewDraft();
  const html = await previewHtml(state), examHtml = modeHtml(html, '考试模式');
  assert.match(modeHtml(html, '日常模式'), /19:15:00/);
  assert.match(examHtml, /当前服务未提供考试模式时段预览，无法确认是否有安排/);
  assert.doesNotMatch(examHtml, /所选开始日没有|20:00:00/);
});

test('a preview without a date does not interpret empty arrays as no scheduled study', async () => {
  const state = await open(); state.draft.value = policy(); state.previewDate.value = '';
  previewRoute([], []); await nextTick(); await state.previewDraft();
  const html = await previewHtml(state);
  assert.match(html, /未选择预览日期，本次只核对配置影响，不判断具体时段/);
  assert.doesNotMatch(html, /所选开始日没有/);
});

test('class inheritance previews both effective schedules without copying them into the saved policy', async () => {
  const inherited = policy(), value = catalog();
  value.settings = [{targetType: 'GRADE', targetId: 'grade', revision: 3, policy: inherited},
    {targetType: 'CLASS', targetId: 'class', revision: 4, policy: {mode: 'Disabled', settings: null}}];
  const state = await open(value);
  state.editor.targetType.value = 'CLASS'; state.editor.targetId.value = 'class';
  state.changeMode('Inherit'); state.previewDate.value = date;
  previewRoute(daily, exam, inherited); await nextTick(); await state.previewDraft();
  const html = await previewHtml(state);
  assert.match(modeHtml(html, '日常模式'), /19:15:00/); assert.match(modeHtml(html, '考试模式'), /20:00:00/);
  harness.routes.set(`POST ${path}`, (req, reply) => {
    assert.equal(req.body.targetType, 'CLASS'); assert.equal(req.body.targetId, 'class'); assert.equal(req.body.expectedRevision, 4);
    assert.deepEqual(req.body.policy, {mode: 'Inherit', settings: null});
    reply(envelope(req, {revision: 5, items: [], previewDate: null}), 200, true);
  });
  await state.save(); assert.equal(state.revision.value, 5); assert.equal(state.hasUnsavedChanges.value, false);
});
