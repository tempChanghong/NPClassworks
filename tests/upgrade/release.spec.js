import {test, expect} from "../fullstack/fixture.js";
import {api, origin} from "../e2e/environment.js";

test("legacy PWA upgrades offline to browser retirement without replaying pending work", async ({classroom, request}, testInfo) => {
  const previous = await request.post(`${origin}/__test/release`, {data: {release: "previous"}});
  expect(previous.ok()).toBe(true);
  const oldVersion = await previous.json();
  const student = await classroom.open("student");
  const {page, context} = student;
  await expect(page.locator('meta[name="release-commit"]')).toHaveAttribute("content", oldVersion.sha);
  // Change a setting through the old UI, rather than fabricating persisted data.
  await page.goto(`${origin}/settings?section=appearance`);
  await page.getByRole("button", {name: "浅色", exact: true}).click();
  const theme = () => page.evaluate(() => JSON.parse(localStorage.getItem("Classworks_settings"))["theme.mode"]);
  await expect.poll(theme).toBe("light");
  await page.goto(origin);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  await context.setOffline(true);
  const queueKey = 'classworks-v2-screen-publication-queue:' + classroom.binding.id;
  const draftKey = 'classworks-v2-screen-homework-draft:' + classroom.binding.id + ':new';
  // Old browser sessions can no longer be issued by KV. Seed only local legacy data.
  const pending = JSON.stringify([{input: {content: '升级前待上传', clientRequestId: 'offline'}}]);
  const draft = JSON.stringify({content: '尚未提交的独立草稿'});
  await page.evaluate(entries => {
    for (const [key, value] of entries) localStorage.setItem(key, value);
  }, [[queueKey, pending], [draftKey, draft], ['classworks-v2-screen-token', 'retired']]);
  const replay = [];
  page.on('request', req => {
    if (req.url().includes('/classroom-screens/') && req.method() !== 'OPTIONS') replay.push(req.url());
  });
  // Reconnecting can auto-activate the worker before registration.update runs.
  // Capture the old controller before exposing the new release to the browser.
  await page.evaluate(() => { window.upgradePreviousWorker = navigator.serviceWorker.controller; });

  // Model separate frontend deployment while the real API is temporarily down.
  // Only induce a transport failure; successful requests still reach real HTTP/DB.
  await context.route(`${api}/**`, route => route.abort("internetdisconnected"));
  const next = await request.post(`${origin}/__test/release`, {data: {release: "next"}});
  expect(next.ok()).toBe(true);
  const newVersion = await next.json();
  await context.setOffline(false);
  const activationStarted = Date.now();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    const previous = window.upgradePreviousWorker;
    await registration.update();
    if (navigator.serviceWorker.controller !== previous) return;
    await new Promise((resolve, reject) => {
      // Real Engine.IO long polling can keep an old worker's fetch event alive
      // across the default 25s heartbeat. Still require natural activation; do
      // not clear storage, unregister, or force a waiting worker through CDP.
      const timer = setTimeout(() => { cleanup(); reject(new Error(`Worker activation timed out: ${JSON.stringify({active: registration.active?.state, waiting: registration.waiting?.state, installing: registration.installing?.state, script: registration.active?.scriptURL, controller: navigator.serviceWorker.controller?.scriptURL})}`)); }, 60000);
      const changed = () => { if (navigator.serviceWorker.controller !== previous) { cleanup(); resolve(); } };
      function cleanup() { clearTimeout(timer); navigator.serviceWorker.removeEventListener("controllerchange", changed); }
      navigator.serviceWorker.addEventListener("controllerchange", changed);
      changed();
    });
  });
  const activationMs = Date.now() - activationStarted;
  await expect(page.getByRole("button", {name: "立即刷新", exact: true})).toBeVisible();
  await context.setOffline(true);
  const [navigation] = await Promise.all([
    page.waitForNavigation({waitUntil: "domcontentloaded"}),
    page.getByRole("button", {name: "立即刷新", exact: true}).click(),
  ]);
  expect(navigation.fromServiceWorker()).toBe(true);
  await expect(page.locator('meta[name="release-commit"]')).toHaveAttribute("content", newVersion.sha);

  const checkStorage = async () => {
    await expect.poll(() => page.evaluate(() => localStorage.getItem('classworks-v2-screen-token'))).toBeNull();
    expect(await page.evaluate(keys => keys.map(key => localStorage.getItem(key)), [queueKey, draftKey])).toEqual([pending, draft]);
    expect(await theme()).toBe('light');
  };
  await checkStorage();
  await context.unroute(`${api}/**`);
  await context.setOffline(false);
  await page.reload();
  await expect(page.getByRole('button', {name: /修改选班/}).first()).toBeVisible();
  await checkStorage();
  expect(replay).toEqual([]);
  expect(await classroom.rows()).toHaveLength(0);
  expect(student.errors).toEqual([]);
  await testInfo.attach('release-pair', {body: JSON.stringify({previous: oldVersion, next: newVersion, activationMs}), contentType: 'application/json'});
});
