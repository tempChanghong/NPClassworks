import {execFileSync} from "node:child_process";
import {createHash, X509Certificate} from "node:crypto";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {createServer as createHttpServer} from "node:http";
import {createServer} from "node:https";
import {createConnection} from "node:net";
import {tmpdir} from "node:os";
import {extname, join, resolve, sep} from "node:path";
import {chromium, expect} from "@playwright/test";
import {startTestBackend} from "../tests/e2e/backend.js";
import {checkPublicDeployment} from "./check-public-deployment.mjs";
import {publicApi, publicSite, readStaticManifest} from "./static-release.mjs";

const mime = {".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
  ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2",
  ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml"};
const clientRoutes = /^\/(?:api|accounts|kv|apps|devices|auth|auto-auth|socket\.io)(?:\/|$)/;
const catalogRoute = "/api/v2/catalog/schools";
const [directory, manifestPath, previousDirectory, incidentDirectory] = process.argv.slice(2);
if (!directory || !manifestPath || process.argv.length > 6) {
  throw new Error("Use check-static-candidate.mjs <extracted dist> <manifest> [previous dist] [incident dist].");
}
const manifest = await readStaticManifest(manifestPath);
const candidate = resolve(directory);
let root = candidate;
let serveSpaForCatalog = false;
let serveStaleWorker = false;
const misrouted = [];
const scratch = await mkdtemp(join(tmpdir(), "npclassworks-static-"));
let backend, web, proxy, browser;

async function listen(server) {
  await new Promise((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
}

function splitOriginProxy(destinations) {
  const server = createHttpServer((req, res) => res.writeHead(403).end());
  server.on("connect", (request, client, head) => {
    const port = destinations.get(request.url);
    if (!port) {
      client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = createConnection({host: "127.0.0.1", port}, () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
    upstream.on("error", () => client.destroy());
    upstream.on("close", () => client.destroy());
  });
  return server;
}

function serveStatic(req, res) {
  const pathname = new URL(req.url, publicSite).pathname;
  if (clientRoutes.test(pathname)) misrouted.push(pathname);
  return serveFile(pathname, res).catch(() => {
    res.writeHead(500).end();
  });
}

async function serveFile(pathname, res) {
  const file = resolve(root, "." + decodeURIComponent(pathname));
  if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
  const extension = extname(file);
  const path = pathname === "/" || !extension ? join(root, "index.html") : file;
  if (serveStaleWorker && pathname === "/sw.js") return res.writeHead(200, {
    "Content-Type": "text/javascript", "Cache-Control": "no-cache",
  }).end("/* previous worker */");
  const body = await readFile(path).catch(error => {
    if (!["ENOENT", "ENOTDIR", "EISDIR"].includes(error.code)) throw error;
    return null;
  });
  if (!body) return res.writeHead(404).end();
  const cache = pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache, no-store";
  res.writeHead(200, {"Content-Type": mime[extname(path)] || "application/octet-stream", "Cache-Control": cache});
  res.end(body);
}

async function studentContext(browser, contextOptions) {
  const selection = JSON.stringify({schoolId: "school", administrativeClassId: "class-a",
    administrativeClassName: "高一一班", courseGroupIds: {}, declinedSubjectIds: []});
  return browser.newContext({...contextOptions, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true,
    storageState: {cookies: [], origins: [{origin: publicSite, localStorage: [
      {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "student"})},
      {name: "classworks-v2-student-selection", value: selection},
    ]}]}});
}

async function verifyIncident(browser) {
  root = resolve(incidentDirectory);
  const context = await studentContext(browser, {serviceWorkers: "block"});
  try {
    const page = await context.newPage();
    const [response] = await Promise.all([
      page.waitForResponse(response => response.url() === publicSite + catalogRoute),
      page.goto(publicSite),
    ]);
    expect(response.status()).toBe(200);
    expect(await response.headerValue("content-type")).toMatch(/^text\/html/);
    expect(await response.body()).toEqual(await readFile(join(root, "index.html")));
    console.log("The rebuilt incident commit requested the same-origin catalog and received the SPA shell (HTTP 200).");
  } finally {
    await context.close();
    root = candidate;
    misrouted.length = 0;
  }
}

async function verifyStudent(browser, contextOptions) {
  const context = await studentContext(browser, contextOptions);
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await Promise.all([
      page.waitForResponse(response => response.url() === publicApi + catalogRoute && response.ok()),
      page.goto(publicSite),
    ]);
    await expect(page.getByRole("button", {name: "看作业", exact: true})).toBeVisible();
    await expect(page.getByText("高一一班", {exact: true}).first()).toBeVisible();
    await expect(page.locator(".student-empty-state").first()).toBeVisible();
    const savedSelection = await page.evaluate(() => JSON.parse(localStorage.getItem("classworks-v2-student-selection")));
    expect(savedSelection?.administrativeClassId).toBe("class-a");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
}

async function verifyUpgrade(browser, contextOptions) {
  root = resolve(previousDirectory);
  const context = await browser.newContext({...contextOptions, viewport: {width: 1440, height: 1000},
    storageState: {cookies: [], origins: [{origin: publicSite, localStorage: [
      {name: "classworks-v2-oobe", value: JSON.stringify({version: 1, completed: true, roleHint: "screen"})},
      {name: "classworks-v2-screen-oobe:screen-a", value: JSON.stringify({version: 1, completed: true})},
      {name: "classworks-v2-screen-token", value: "screen-token"},
    ]}]}});
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(publicSite);
    const record = page.getByRole("button", {name: "录入作业", exact: true}).first();
    const draft = page.getByRole("textbox", {name: "作业内容 作业内容", exact: true});
    const openDraft = async () => {
      await record.click();
      await page.getByRole("button", {name: "数学", exact: true}).click();
    };
    await expect(record).toBeVisible();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, {timeout: 20000});
    await context.setOffline(true);
    await openDraft();
    await draft.fill("静态升级前的离线作业");
    await page.getByRole("button", {name: "保存作业", exact: true}).click();
    const queue = () => page.evaluate(() =>
      JSON.parse(localStorage.getItem("classworks-v2-screen-publication-queue:screen-a") || "[]"));
    await expect.poll(async () => (await queue()).length).toBe(1);
    const [pending] = await queue();
    await openDraft();
    await draft.fill("静态升级前的独立草稿");
    await page.getByRole("button", {name: "取消", exact: true}).click();

    // Keep the KV unavailable while the new static worker activates. The browser
    // storage and previous controller are retained throughout the switch.
    await context.route(publicApi + "/**", route => route.abort("internetdisconnected"));
    root = candidate;
    await context.setOffline(false);
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    const refresh = page.getByRole("button", {name: "立即刷新", exact: true});
    await expect(refresh).toBeVisible({timeout: 65000});
    await context.setOffline(true);
    const [navigation] = await Promise.all([page.waitForNavigation(), refresh.click()]);
    expect(navigation.fromServiceWorker()).toBe(true);
    await expect(page.locator('meta[name="npclassworks-release-commit"]')).toHaveAttribute("content", manifest.frontend);
    expect((await queue())[0].input).toEqual(pending.input);
    expect(await page.evaluate(() => localStorage.getItem("classworks-v2-screen-token"))).toBe("screen-token");
    await openDraft();
    await expect(draft).toHaveValue("静态升级前的独立草稿");
    await page.getByRole("button", {name: "取消", exact: true}).click();
    await context.unroute(publicApi + "/**");
    await context.setOffline(false);
    await expect.poll(async () => (await queue()).length).toBe(0);
    await expect(page.getByText("静态升级前的离线作业", {exact: true})).toBeVisible();
    const saved = await page.evaluate(async url => (await (await fetch(url)).json()).data.items, publicApi + "/__test/state");
    expect(saved.filter(item => item.clientRequestId === pending.input.clientRequestId)).toHaveLength(1);
    expect(errors).toEqual([]);
    console.log("Previous static PWA upgraded offline, preserved its binding and draft, and replayed the original request once.");
  } finally {
    await context.close();
    root = candidate;
  }
}

try {
  const key = join(scratch, "test.key");
  const cert = join(scratch, "test.crt");
  execFileSync(process.env.NP_STATIC_TEST_OPENSSL || "openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-days", "1", "-subj", "/CN=newfires.top", "-addext", "subjectAltName=DNS:newfires.top,DNS:api.newfires.top",
    "-keyout", key, "-out", cert], {stdio: "ignore"});
  const tls = {key: await readFile(key), cert: await readFile(cert)};
  web = createServer(tls, serveStatic);
  await listen(web);
  backend = await startTestBackend(0, {site: publicSite, createHttpServer: listener => createServer(tls, (req, res) => {
    if (serveSpaForCatalog && req.url === catalogRoute) {
      res.setHeader("Access-Control-Allow-Origin", publicSite);
      return serveStatic({url: "/"}, res);
    }
    return listener(req, res);
  })});
  proxy = splitOriginProxy(new Map([
    [new URL(publicSite).hostname + ":443", web.address().port],
    [new URL(publicApi).hostname + ":443", backend.server.address().port],
  ]));
  await listen(proxy);
  const spki = new X509Certificate(tls.cert).publicKey.export({type: "spki", format: "der"});
  const pin = createHash("sha256").update(spki).digest("base64");
  // Service Worker fetches do not inherit a page's certificate override.
  // Restrict the ephemeral browser exception to this test certificate's key.
  browser = await chromium.launch({proxy: {server: `http://127.0.0.1:${proxy.address().port}`},
    args: [`--ignore-certificate-errors-spki-list=${pin}`]});
  const contextOptions = {};
  const check = () => checkPublicDeployment(browser, {site: publicSite, api: publicApi, release: manifest.frontend, manifest, contextOptions});
  if (incidentDirectory) await verifyIncident(browser);
  serveSpaForCatalog = true;
  await expect(check()).rejects.toThrow(/did not return a school list/);
  serveSpaForCatalog = false;
  console.log("The gate rejected HTTP 200 with the actual SPA shell in place of the schools JSON.");
  serveStaleWorker = true;
  await expect(check()).rejects.toThrow(/does not match the verified artifact: \/sw\.js/);
  serveStaleWorker = false;
  console.log("The gate rejected a stale Service Worker even when the release declaration was current.");
  await check();
  await verifyStudent(browser, contextOptions);
  if (previousDirectory) await verifyUpgrade(browser, contextOptions);
  expect(misrouted).toEqual([]);
  console.log(`Static candidate ${manifest.frontend} verified on both public hostnames mapped to loopback.`);
} finally {
  await browser?.close();
  if (proxy) await new Promise(done => proxy.close(done));
  if (backend) await backend.io.close();
  if (web) await new Promise(done => web.close(done));
  await rm(scratch, {recursive: true, force: true});
}
