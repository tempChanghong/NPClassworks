import {test, expect} from '@playwright/test';
import {openAdmin} from './admin-fixture.js';
import {api, origin} from './environment.js';

test.beforeEach(async ({request}) => {
  await request.post(`${origin}/__test/release`, {data: {release: 'previous'}});
  await request.post(`${api}/__test/reset`);
});
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
function overview(term = 'term') {
  return {
    school: {gradeLeaderMustBeHomeroom: true, gradeLeaderMustTeach: true, homeroomMustTeach: true},
    teacherAccounts: [{id: 'teacher-a', name: '教师甲'}, {id: 'teacher-b', name: '教师乙'}],
    people: [], teachingAssignments: [], courseGroups: [], diagnostics: [], subjects: [{id: 'math', name: '数学'}],
    grades: [{id: 'grade', code: 'G1', name: term === 'term' ? '原学期高一' : '新学期高一', leaderships: []}],
    administrativeClasses: [1, 2].map(number => ({id: `class-${number}`, name: `${term === 'term' ? '原学期' : '新学期'}${number}班`,
      gradeId: 'grade', code: `C${number}`, type: 'ADMIN_CLASS', isActive: true, isStudentSelectable: true, leaderships: [],
      assignments: [], subjectRules: [{subjectId: 'math', deliveryMode: 'ADMIN_CLASS', assignments: []}]})),
  };
}
const panels = [
  {name: 'staff', section: 'teachers', endpoint: 'staff-responsibilities', title: '人员与职责', old: '原学期高一', next: '新学期高一'},
  {name: 'teaching', section: 'structure', endpoint: 'teaching-relationships', title: '年级教学关系总览', old: '原学期1班', next: '新学期1班'},
];
async function open(browser, width, panel, prepare = async () => {}) {
  const result = await openAdmin(browser, width, 'OWNER', {}, panel.section, async context => {
    await context.route(url => url.origin === api && url.pathname === '/api/v2/me/schools', route => route.fulfill({json: {data: [{role: 'OWNER', school: {
      id: 'school', name: '测试学校', terms: [{id: 'term', name: '当前学期', status: 'ACTIVE'}, {id: 'next-term', name: '下一学期', status: 'DRAFT'}],
    }}]}}));
    await context.route(url => url.origin === api && url.pathname === '/api/v2/admin/schools/school/academic-structure', route => route.fulfill({json: {data: overview()}}));
    await context.route(`${api}/api/v2/admin/schools/school/profile`, route => route.fulfill({json: {data: {
      id: 'school', name: '测试学校', teacherAuthMode: 'LOCAL_PIN', allowOAuthTeacherLogin: false, updatedAt: 'v1',
    }}}));
    await context.route(url => url.origin === api && url.pathname === `/api/v2/admin/schools/school/${panel.endpoint}`, route => route.fulfill({json: {
      data: overview(new URL(route.request().url()).searchParams.get('termId')),
    }}));
    await prepare(context);
  });
  result.page.setDefaultTimeout(10000);
  return result;
}

for (const panel of panels) for (const width of [1440, 540]) for (const outcome of ['success', 'failure']) {
  test(`${panel.name} discards the old term's late ${outcome} at ${width}px`, async ({browser}) => {
    const started = deferred(), release = deferred(), nextStarted = deferred(), nextRelease = deferred();
    let hold = false;
    const s = await open(browser, width, panel, async context => {
      await context.route(url => url.origin === api && url.pathname === `/api/v2/admin/schools/school/${panel.endpoint}`, async route => {
        const term = new URL(route.request().url()).searchParams.get('termId');
        if (term === 'term' && hold) {
          started.resolve(); await release.promise;
          if (outcome === 'failure') return route.fulfill({status: 503, json: {message: '旧范围读取失败'}});
        }
        if (term === 'next-term') { nextStarted.resolve(); await nextRelease.promise; }
        return route.fulfill({json: {data: overview(term)}});
      });
    });
    try {
      const card = s.page.locator('.v-card').filter({has: s.page.locator('.v-card-title', {hasText: panel.title})}).first();
      await expect(card).toContainText(panel.old);
      hold = true; await card.getByRole('button', {name: '刷新', exact: true}).click(); await started.promise;
      await s.page.locator('.admin-navigation .v-select').filter({hasText: '学期'}).getByRole('combobox').first().click();
      await s.page.getByRole('option', {name: '下一学期 · 草稿', exact: true}).click(); await nextStarted.promise;
      const oldResponse = s.page.waitForResponse(response => response.url().includes(panel.endpoint)
        && new URL(response.url()).searchParams.get('termId') === 'term');
      release.resolve(); await oldResponse;
      await expect(card).not.toContainText(panel.old);
      await expect(card.getByRole('button', {name: '刷新', exact: true})).toHaveClass(/v-btn--loading/);
      await expect(card).not.toContainText('旧范围读取失败');
      nextRelease.resolve();
      await expect(card).toContainText(panel.next);
      await expect(card.getByRole('button', {name: '刷新', exact: true})).not.toHaveClass(/v-btn--loading/);
      expect(s.errors).toEqual([]);
    } finally { release.resolve(); nextRelease.resolve(); await s.context.close(); }
  });
}

for (const width of [1440, 540]) test(`staff role editor preserves the next teacher during a slow save at ${width}px`, async ({browser}) => {
  const started = deferred(), release = deferred(), writes = [];
  const s = await open(browser, width, panels[0], async context => {
    await context.route(`${api}/api/v2/admin/schools/school/grade-leaderships`, async route => {
      writes.push(route.request().postDataJSON()); started.resolve(); await release.promise;
      await route.fulfill({json: {data: {}}});
    });
  });
  try {
    await s.page.getByRole('button', {name: '设置年级组长', exact: true}).click();
    const dialog = s.page.getByRole('dialog').filter({hasText: '设置年级组长'});
    await dialog.locator('.v-autocomplete .v-field__append-inner').click();
    await s.page.getByRole('option', {name: '教师甲', exact: true}).click();
    await dialog.getByRole('button', {name: '保存', exact: true}).click(); await started.promise;
    await dialog.locator('.v-autocomplete .v-field__append-inner').click();
    await s.page.getByRole('option', {name: '教师乙', exact: true}).click();
    release.resolve();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('教师', {exact: true})).toHaveValue('教师乙');
    await expect(s.page.getByText('年级职责已保存；之后输入的修改仍未保存。', {exact: true})).toBeVisible();
    expect(writes).toHaveLength(1); expect(writes[0].accountId).toBe('teacher-a');
    expect(s.errors).toEqual([]);
  } finally { release.resolve(); await s.context.close(); }
});
