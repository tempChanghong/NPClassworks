import {pathToFileURL} from "node:url";
import {chromium} from "@playwright/test";
import {declarationPath, mustRevalidate, readStaticManifest, sha256} from "./static-release.mjs";

function checkFile(manifest, {path, status, cache, contentType, digest}) {
  if (status !== 200 || digest !== manifest.files[path]) {
    throw new Error(`Static release file does not match the verified artifact: ${path}`);
  }
  if (mustRevalidate(path) && !/(?:^|,)\s*(?:no-store|no-cache|max-age=0)\s*(?:,|$)/i.test(cache)) {
    throw new Error(`Static release file may remain stale in a browser: ${path}`);
  }
  if (/\.m?js$/.test(path) && !/^(?:application|text)\/(?:javascript|ecmascript)\s*(?:;|$)/i.test(contentType)) {
    throw new Error(`Static release module has an invalid MIME type: ${path}`);
  }
}

async function checkNavigation(response, path, manifest) {
  if (!response || response.request().redirectedFrom()) throw new Error(`Static release entry redirected: ${path}`);
  checkFile(manifest, {path, status: response.status(), digest: sha256(await response.body()),
    cache: await response.headerValue("cache-control") || "", contentType: await response.headerValue("content-type") || ""});
}

export async function checkPublicDeployment(browser, {site, api, release, manifest, contextOptions = {}}) {
  if (!/^[a-f0-9]{40}$/.test(release || "")) throw new Error("Expected an exact front-end release commit.");
  const siteOrigin = new URL(site).origin;
  const expectedApi = new URL(api).href.replace(/\/$/, "");
  if (manifest && (manifest.frontend !== release || manifest.site !== siteOrigin || manifest.api !== expectedApi)) {
    throw new Error("The manifest is for a different release or public topology.");
  }

  const context = await browser.newContext({...contextOptions, serviceWorkers: "block"});
  try {
    const page = await context.newPage();
    const declaration = await page.goto(new URL(declarationPath, siteOrigin).href, {
      waitUntil: "commit", timeout: 10000,
    });
    if (declaration?.status() !== 200 || declaration.request().redirectedFrom() ||
        !/^application\/json\s*(?:;|$)/i.test(await declaration.headerValue("content-type") || "")) {
      throw new Error("The public front end did not return a release declaration.");
    }
    const data = await declaration.json();
    if (data?.schemaVersion !== 1 || data.releaseCommit !== release) {
      throw new Error("The public front end is still serving a different release.");
    }
    if (manifest) {
      if (data.apiBaseUrl !== expectedApi) throw new Error("The public artifact did not declare the exact KV address.");
      await checkNavigation(declaration, declarationPath, manifest);
      // Use browser fetch so private validation can resolve both public hostnames
      // to loopback while exercising the exact artifact and URL origins.
      const paths = Object.keys(manifest.files).filter(path => path !== declarationPath);
      const files = await page.evaluate(async paths => Promise.all(paths.map(async path => {
        const response = await fetch(path, {redirect: "error", cache: "no-store", signal: window.AbortSignal.timeout(10000)});
        const hash = await window.crypto.subtle.digest("SHA-256", await response.arrayBuffer());
        return {path, status: response.status, cache: response.headers.get("cache-control") || "",
          contentType: response.headers.get("content-type") || "",
          digest: Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("")};
      })), paths);
      for (const file of files) checkFile(manifest, file);
    }
    const entry = await page.goto(siteOrigin, {waitUntil: "domcontentloaded", timeout: 20000});
    if (manifest) await checkNavigation(entry, "/index.html", manifest);
    const releaseMeta = page.locator('meta[name="npclassworks-release-commit"]');
    if (await releaseMeta.getAttribute("content", {timeout: 5000}).catch(() => null) !== release) {
      throw new Error("The public entry page is still serving a different release.");
    }
    const check = new URL("/connection-check.html", siteOrigin);
    check.hash = new URLSearchParams({expected: expectedApi}).toString();
    const diagnostic = await page.goto(check.href, {waitUntil: "domcontentloaded", timeout: 20000});
    if (manifest) await checkNavigation(diagnostic, "/connection-check.html", manifest);
    if (await releaseMeta.getAttribute("content", {timeout: 5000}).catch(() => null) !== release) {
      throw new Error("The public diagnostic page is still serving a different release.");
    }
    if (await page.locator("#api-address").textContent({timeout: 10000}) !== expectedApi) {
      throw new Error("The published front end selected a different KV address.");
    }
    await page.waitForFunction(() => ["#http-status", "#socket-status"].every(selector =>
      ["ok", "error"].includes(document.querySelector(selector)?.dataset.state)), null, {timeout: 15000});
    const statuses = await page.locator("#http-status, #socket-status").evaluateAll(elements =>
      elements.map(element => element.dataset.state));
    if (statuses.length !== 2 || statuses.some(state => state !== "ok")) {
      throw new Error("The public browser could not use both KV HTTP and Socket.IO.");
    }
    const catalog = await page.evaluate(async ({base, requireSchool}) => {
      const response = await window.fetch(base + "/api/v2/catalog/schools", {
        credentials: "omit", cache: "no-store", redirect: "error", signal: window.AbortSignal.timeout(8000),
      });
      if (response.status !== 200 || !/^application\/json\s*(?:;|$)/i.test(response.headers.get("content-type") || "")) return false;
      const data = await response.json().catch(() => null);
      return data?.success === true && Array.isArray(data.data) &&
        (!requireSchool || data.data.length > 0) &&
        data.data.every(school => typeof school?.id === "string" && school.id.trim());
    }, {base: expectedApi, requireSchool: Boolean(manifest)});
    if (!catalog) throw new Error("The public schools route did not return a school list.");
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const manifest = args.length === 1 ? await readStaticManifest(args[0]) : undefined;
  const [site, api, release] = manifest ? [manifest.site, manifest.api, manifest.frontend] : args;
  const browser = await chromium.launch();
  try {
    await checkPublicDeployment(browser, {site, api, release, manifest});
    console.log(`Public deployment verified for ${release}: browser KV HTTP, school catalog and Socket.IO.`);
  } finally {
    await browser.close();
  }
}
