import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {parse, compileScript} from 'vue/compiler-sfc';
import {transformWithEsbuild} from 'vite';
import {compile, createSSRApp, h} from 'vue';
import {renderToString} from 'vue/server-renderer';

test('setup page compiles without assigning a v-model replacement to a const reactive object', async () => {
  const source = await readFile(new URL('../src/pages/setup.vue', import.meta.url), 'utf8');
  const {descriptor, errors} = parse(source);
  assert.deepEqual(errors, []);
  const compiled = compileScript(descriptor, {id: 'setup-page-regression', inlineTemplate: true});
  const result = await transformWithEsbuild(compiled.content, 'setup-page.js');
  assert.deepEqual(result.warnings, []);
});

test('credential delivery follows the entries independently of setup warnings', async () => {
  const source = await readFile(new URL('../src/components/setup/SetupCompletionPanel.vue', import.meta.url), 'utf8');
  const template = parse(source).descriptor.template.content;
  const render = compile(template);
  for (const warning of ['', '已有教师保留原 PIN']) {
    for (const count of [0, 1]) {
      const app = createSSRApp({
        render,
        data: () => ({
          credentialEntries: count ? [{id: 'one', name: '测试教师'}] : [],
          deliveryWarning: warning, verifiedKinds: {}, credentialTypes: {}, login: {},
          loginTestKindOptions: [], countItems: [], acknowledged: false, showSecrets: false,
          status: null, setupContext: null, saving: false, canFinish: false,
        }),
        methods: {clearLoginResult() {}},
      });
      // Keep the component's real conditions and slots, without a browser or Vuetify.
      for (const tag of new Set(template.match(/(?<=<)v-[a-z-]+/g))) {
        app.component(tag, {inheritAttrs: false, setup: (_, {slots}) => () => h(tag, slots.default?.())});
      }
      const html = await renderToString(app);
      assert.equal(html.includes('<v-checkbox>'), Boolean(count));
      assert.equal(html.includes('<v-table>'), Boolean(count));
      assert.equal(html.includes('下载 CSV'), Boolean(count));
      assert.equal(html.includes('当前没有待交付'), !count);
      assert.equal(html.includes('已有教师保留原 PIN'), Boolean(warning));
    }
  }
});
