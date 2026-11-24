import {createServer as createHttpServer} from "node:http";
import {fileURLToPath} from "node:url";
import {createServer} from "vite";
import vue from "@vitejs/plugin-vue";
import {createPinia, setActivePinia} from "pinia";
import {createRenderer, nextTick, reactive, ref, ssrContextKey} from "vue";
import {createMemoryHistory, createRouter, matchedRouteKey} from "vue-router";
// Initialize Axios's Node adapter before installing the minimal browser globals.
import "axios";
import {createBrowserLocks} from "./browserLocks.js";

export function memoryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
  };
}

export function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return {promise, resolve};
}

export async function eventually(assertion) {
  // Business-clock tests can freeze Date; assertion timeouts must still expire.
  const deadline = globalThis.performance.now() + 3000;
  while (true) {
    try { assertion(); return; } catch (error) {
      if (globalThis.performance.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

export async function createFlowHarness() {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const originals = new Map();
  const storage = memoryStorage();
  const fetch = globalThis.fetch;
  const browser = Object.assign(new globalThis.EventTarget(), {
    localStorage: storage, CustomEvent: globalThis.CustomEvent, AbortController: globalThis.AbortController,
    setInterval, clearInterval, setTimeout, clearTimeout,
    location: {origin: "http://127.0.0.1", pathname: "/", hash: ""},
  });
  for (const [key, value] of Object.entries({
    window: browser, localStorage: storage, sessionStorage: memoryStorage(),
    // The old account workflows run on a site with an explicit compatibility opt-in.
    fetch: (url, options) => url === '/.well-known/npclassworks-deployment.json'
      ? Promise.resolve(globalThis.Response.json({schemaVersion: 1, apiBaseUrl: serverUrl, adminLegacyManagementEnabled: true}))
      : fetch(url, options),
    document: Object.assign(new globalThis.EventTarget(), {visibilityState: "visible"}),
    navigator: {onLine: true, locks: createBrowserLocks()},
  })) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  }
  const requests = [];
  const routes = new Map();
  const publications = [];
  const backend = createHttpServer(async (req, res) => {
    try {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const url = new URL(req.url, "http://localhost");
      const request = {method: req.method, path: url.pathname, query: url.searchParams,
        headers: req.headers, body: raw ? JSON.parse(raw) : null};
      requests.push(request);
      const reply = (data, status = 200, rawEnvelope = false) => {
        res.writeHead(status, {"Content-Type": "application/json"});
        res.end(JSON.stringify(status >= 400 || rawEnvelope ? data : {data}));
      };
      const handler = routes.get(`${req.method} ${url.pathname}`);
      if (handler) await handler(request, reply);
      else reply({message: `Unexpected request: ${req.method} ${url.pathname}`}, 500);
    } catch (error) {
      res.writeHead(500); res.end(JSON.stringify({message: error.message}));
    }
  });
  await new Promise((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const serverUrl = `http://127.0.0.1:${backend.address().port}`;
  const vite = await createServer({
    root, configFile: false, envFile: false, logLevel: "error", plugins: [vue()],
    resolve: {alias: [
      {find: "@/utils/screenUploadRetry", replacement: fileURLToPath(new URL("./screenUploadRetryFixture.js", import.meta.url))},
      {find: "@/utils/socketClient", replacement: fileURLToPath(new URL("./realtimeFixture.js", import.meta.url))},
      {find: "@", replacement: fileURLToPath(new URL("../../src", import.meta.url))},
    ]},
    server: {middlewareMode: true, hmr: false, watch: null}, appType: "custom",
    optimizeDeps: {noDiscovery: true, include: []},
    ssr: {noExternal: ["@wydev/noise-core"]},
  });
  const api = await vite.ssrLoadModule("/src/utils/classworksV2Client.js");
  const screenExit = await vite.ssrLoadModule("/src/utils/screenTemporaryExit.js");
  const {useClassworksV2Store} = await vite.ssrLoadModule("/src/stores/classworksV2.js");
  const realtime = await vite.ssrLoadModule("/tests/helpers/realtimeFixture.js");
  const {configureScreenUploadRetry} = await vite.ssrLoadModule("/tests/helpers/screenUploadRetryFixture.js");
  const {default: composer} = await vite.ssrLoadModule("/src/components/v2/ScreenHomeworkDialog.vue");
  const queue = await vite.ssrLoadModule("/src/utils/screenPublicationQueue.js");
  const drafts = await vite.ssrLoadModule("/src/utils/screenHomeworkDraft.js");
  const dialogs = await vite.ssrLoadModule("/src/utils/actionDialog.js");
  const stores = [];
  let currentPinia;
  const mounted = [];
  const renderer = createRenderer({
    createComment: () => ({}), insert() {}, remove() {}, parentNode: () => null, nextSibling: () => null,
  });
  const workspace = {id: "class-a", name: "高一一班", type: "ADMIN_CLASS",
    term: {school: {id: "school"}}, subjectRules: [{subjectId: "math", deliveryMode: "ADMIN_CLASS"}]};
  function newStore({screen = false} = {}) {
    const pinia = createPinia();
    currentPinia = pinia;
    setActivePinia(pinia);
    const store = useClassworksV2Store(pinia);
    if (screen) {
      api.saveClassroomScreenToken("screen-a-token");
      store.screenSession = {binding: {id: "screen-a"}, workspaces: [workspace], subjects: [{id: "math", name: "数学"}]};
      store.feedAudience = "screen";
      store.studentSubjects = [{id: "math", name: "数学"}];
    }
    stores.push(store);
    return store;
  }
  function reset() {
    dialogs.settleActionDialog(false);
    for (const app of mounted.splice(0)) app.unmount();
    for (const store of stores.splice(0)) { store.stopRealtime(); store.stopScreenSync(); store.$dispose(); }
    configureScreenUploadRetry();
    storage.clear(); sessionStorage.clear();
    requests.length = 0; publications.length = 0; routes.clear();
    realtime.configureRealtime(serverUrl);
    const ok = (path, data) => routes.set(`GET ${path}`, (_req, reply) => reply(data));
    ok("/accounts/oauth/providers", []);
    routes.set("GET /accounts/profile", (req, reply) => reply({id: req.headers.authorization?.slice(7)}));
    ok("/api/v2/me/workspaces", [{role: "TEACHER", workspace}]);
    ok("/api/v2/me/schools", [{role: "TEACHER", school: {id: "school"}}]);
    ok("/accounts/preferences/teacher-targets", {preferences: {favorites: [], recent: []}});
    ok("/api/v2/catalog/subjects", [{id: "math", name: "数学"}]);
    ok("/api/v2/catalog/schools/school/homework-settings", {});
    routes.set("POST /accounts/logout", (_req, reply) => reply({}));
    routes.set("GET /api/v2/publications", (_req, reply) => reply({items: publications}));
    ok("/api/v2/publications/action-required", {items: [], total: 0, summary: {}});
    for (const path of ["/api/v2/classroom-screens/feed", "/api/v2/publications/feed"]) {
      routes.set(`GET ${path}`, (_req, reply) => reply({items: publications, generatedAt: new Date().toISOString()}));
    }
    for (const path of ["/api/v2/publications", "/api/v2/classroom-screens/publications"]) {
      routes.set(`POST ${path}`, (req, reply) => {
        const item = {...req.body, id: `publication-${publications.length + 1}`, revision: 1,
          type: "ASSIGNMENT", status: "PUBLISHED", targets: [{workspaceId: workspace.id}]};
        publications.push(item); reply(item);
      });
    }
  }
  reset();
  return {
    async retiredNoiseRuntime() {
      return {service:(await vite.ssrLoadModule("/src/utils/noiseService.js")).noiseService, native:(await vite.ssrLoadModule("/src/utils/nativeNoise.js")).nativeNoise};
    },
    api, screenExit, queue, drafts, dialogs, storage, routes, requests, publications, realtime, workspace, reset, newStore, configureScreenUploadRetry,
    async openNpepPairing({management = false, bindings = [], termId = ''} = {}) {
      const {default: component} = await vite.ssrLoadModule(management ? '/src/components/admin/NpepPairingAccess.vue' : '/src/components/v2/NpepScreenPairingCard.vue');
      const props = reactive({schoolId:'school',bindings,termId});
      let state;
      const app = renderer.createApp({setup() { state = component.setup(props,{expose() {}}); return () => null; }});
      app.provide(ssrContextKey, {}); app.mount({}); mounted.push(app);
      return {state,props,unmount() { mounted.splice(mounted.indexOf(app),1); app.unmount(); }};
    },
    loadDraft(bindingId, publicationId) {
      const id = sessionStorage.getItem("classworks-v2-draft-tab");
      return drafts.loadScreenHomeworkDraft(bindingId, publicationId, id ? {
        getItem: key => storage.getItem(`${key}:tab:${id}`),
        removeItem: key => storage.removeItem(`${key}:tab:${id}`),
      } : storage);
    },
    unlockScreen() {
      const state = screenExit.readScreenTemporaryExit();
      screenExit.beginScreenTemporaryExit(state.token, state.server, state.epoch);
    },
    async openAdminAccounts() {
      const {default: page} = await vite.ssrLoadModule("/src/components/admin/LegacySchoolManagement.vue");
      const router = createRouter({history: createMemoryHistory(), routes: [{path: "/classworks-admin", component: {}}]});
      await router.push("/classworks-admin?section=accounts&school=school&term=term");
      let state;
      const app = renderer.createApp({setup() {
        state = page.setup({legacyEnabled: true}, {expose() {}});
        return () => null;
      }});
      app.use(router);
      app.provide(matchedRouteKey, ref(router.currentRoute.value.matched[0]));
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, router, unmount() { mounted.splice(mounted.indexOf(app), 1); app.unmount(); }};
    },
    async openNpepManager() {
      const {useNpepManager} = await vite.ssrLoadModule('/src/composables/admin/useNpepManager.js');
      const school = ref('school');
      let state;
      const app = renderer.createApp({setup() { state = useNpepManager(school); return () => null; }});
      app.mount({}); mounted.push(app);
      return {state, school};
    },
    async openNoiseScheduleEditor() {
      const {useNoiseScheduleEditor} = await vite.ssrLoadModule('/src/composables/admin/useNoiseScheduleEditor.js');
      const school = ref('school'), term = ref('term');
      let state;
      const app = renderer.createApp({setup() { state = useNoiseScheduleEditor(school, term); return () => null; }});
      app.mount({}); mounted.push(app);
      return {state, school, term};
    },
    async openStudySettingsEditor() {
      const {useStudySettingsEditor} = await vite.ssrLoadModule('/src/composables/admin/useStudySettingsEditor.js');
      const school = ref('school'), term = ref('term');
      let state;
      const app = renderer.createApp({setup() { state = useStudySettingsEditor(school, term); return () => null; }});
      app.mount({}); mounted.push(app);
      return {state, school, term, unmount() { mounted.splice(mounted.indexOf(app), 1); app.unmount(); }};
    },
    async openSchoolHomeworkSettings() {
      const {useSchoolHomeworkSettings} = await vite.ssrLoadModule("/src/composables/admin/useSchoolHomeworkSettings.js");
      const {default: inputs} = await vite.ssrLoadModule("/src/components/admin/AdminHomeworkQuickInputs.vue");
      const {default: deadlines} = await vite.ssrLoadModule("/src/components/admin/AdminHomeworkQuickDeadlines.vue");
      const selectedSchoolId = ref("school"), errorMessage = ref(""), successMessage = ref("");
      let state, inputPanel, deadlinePanel;
      const app = renderer.createApp({setup() {
        state = useSchoolHomeworkSettings({selectedSchoolId, errorMessage, successMessage});
        inputPanel = inputs.setup({manager: state}, {expose() {}});
        deadlinePanel = deadlines.setup({manager: state}, {expose() {}});
        return () => null;
      }});
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, inputPanel, deadlinePanel, selectedSchoolId, errorMessage, successMessage};
    },
    async openScreenAccountManager() {
      const {useScreenAccountManager} = await vite.ssrLoadModule("/src/composables/admin/useScreenAccountManager.js");
      const {default: panel} = await vite.ssrLoadModule("/src/components/admin/AdminScreenAccountPanel.vue");
      const selectedSchoolId = ref("school"), errorMessage = ref(""), successMessage = ref("");
      const undoOffers = [];
      let state, panelState;
      const app = renderer.createApp({setup() {
        state = useScreenAccountManager({selectedSchoolId, errorMessage, successMessage,
          offerUndo: offer => undoOffers.push(offer)});
        panelState = panel.setup({manager: state, accountsVisible: true, administrativeClassOptions: []}, {expose() {}});
        return () => null;
      }});
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, panelState, selectedSchoolId, errorMessage, successMessage, undoOffers, unmount() {
        mounted.splice(mounted.indexOf(app), 1); app.unmount();
      }};
    },
    async openNoiseCard() {
      const {default: component} = await vite.ssrLoadModule("/src/components/NoiseMonitorCard.vue");
      const {noiseService} = await vite.ssrLoadModule("/src/utils/noiseService.js");
      const app = renderer.createApp({...component, render: () => null}, {bindingId: "screen-a"});
      app.provide(ssrContextKey, {});
      const state = app.mount({}); mounted.push(app);
      return {state, noiseService, unmount() {
        mounted.splice(mounted.indexOf(app), 1); app.unmount();
      }};
    },
    async openNoiseScheduler() {
      if (!routes.has('GET /api/v2/npep/screen/noise')) routes.set('GET /api/v2/npep/screen/noise', (req, reply) => reply({
        protocolVersion: '0.6', requestId: req.headers['x-request-id'], serverTime: new Date().toISOString(),
        data: {provider: 'browser', online: false, status: null, commands: [], reports: []},
      }, 200, true));
      const {default: component} = await vite.ssrLoadModule("/src/components/v2/NoiseScheduleManager.vue");
      const {nativeNoise, nativeNoiseState} = await vite.ssrLoadModule('/src/utils/nativeNoise.js');
      const {noiseService} = await vite.ssrLoadModule("/src/utils/noiseService.js");
      const app = renderer.createApp({setup() {
        component.setup({}, {expose() {}});
        return () => null;
      }});
      app.use(currentPinia); app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      for (let i = 0; i < 100 && nativeNoiseState.value.provider === 'checking'; i++) await new Promise(resolve => setTimeout(resolve, 5));
      return {noiseService, nativeNoise, nativeNoiseState, unmount() {
        mounted.splice(mounted.indexOf(app), 1); app.unmount();
      }};
    },
    async openComponent(path, initialProps) {
      const {default: component} = await vite.ssrLoadModule(path);
      const props = reactive(initialProps);
      const events = [];
      let state;
      const app = renderer.createApp({setup() {
        state = component.setup(props, {expose() {}, emit: (...args) => events.push(args)});
        return () => null;
      }});
      app.use(currentPinia); app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, props, events, unmount() {
        mounted.splice(mounted.indexOf(app), 1); app.unmount();
      }};
    },
    async openNotificationDelivery(publication) {
      const {default: component} = await vite.ssrLoadModule("/src/components/v2/NotificationDeliveryDialog.vue");
      const props = reactive({modelValue: true, publication});
      let state;
      const app = renderer.createApp({setup() {
        state = component.setup(props, {expose() {}, emit() {}});
        return () => null;
      }});
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, props, unmount() {
        mounted.splice(mounted.indexOf(app), 1); app.unmount();
      }};
    },
    async openHistory(publication, mode = "teacher") {
      const {default: component} = await vite.ssrLoadModule("/src/components/v2/PublicationHistoryDialog.vue");
      const props = reactive({modelValue: true, publication, mode});
      let state;
      const events = [];
      const app = renderer.createApp({setup() {
        state = component.setup(props, {expose() {}, emit: (...args) => events.push(args)});
        return () => null;
      }});
      app.use(currentPinia); app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      await nextTick();
      return {state, props, events};
    },
    async openAcademicManager(initialProps = {schoolId: "school", termId: "term"}) {
      const {default: manager} = await vite.ssrLoadModule("/src/components/admin/AcademicStructureManager.vue");
      const props = reactive({...initialProps});
      let state;
      const app = renderer.createApp({setup(_, context) {
        state = manager.setup(props, context);
        return () => null;
      }});
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      return {state, props, unmount: () => {
        mounted.splice(mounted.indexOf(app), 1);
        app.unmount();
      }};
    },
    async openComposer(publication = null) {
      const props = reactive({modelValue: false, publication});
      const events = [];
      let state;
      // Mount compiled setup/watchers in a real Vue component lifecycle. The template is
      // intentionally not rendered: these are interaction-logic tests, not DOM/E2E tests.
      const app = renderer.createApp({setup() {
        state = composer.setup(props, {expose() {}, emit: (...args) => events.push(args)});
        return () => null;
      }});
      app.use(currentPinia);
      app.provide(ssrContextKey, {});
      app.mount({}); mounted.push(app);
      props.modelValue = true;
      await nextTick(); await nextTick();
      await eventually(() => { if (!state.draftReady.value && !state.draftReadError.value) throw new Error("draft still loading"); });
      return {state, events, props, unmount() {
        const index = mounted.indexOf(app);
        if (index !== -1) mounted.splice(index, 1);
        app.unmount();
      }};
    },
    async close() {
      reset();
      await vite.close();
      backend.closeAllConnections();
      await new Promise((resolve) => backend.close(resolve));
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    },
  };
}
