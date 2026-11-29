import {pathToFileURL} from "node:url";
import {chromium} from "@playwright/test";

export async function checkPublicDeployment(browser, {site, api, release}) {
  if (!/^[a-f0-9]{40}$/.test(release || "")) throw new Error("Expected an exact front-end release commit.");
  const siteOrigin = new URL(site).origin;
  const expectedApi = new URL(api).href.replace(/\/$/, "");
  const declaration = await fetch(new URL("/.well-known/npclassworks-deployment.json", siteOrigin), {
    redirect: "error", cache: "no-store", signal: globalThis.AbortSignal.timeout(10000),
  });
  if (declaration.status !== 200 || !/^application\/json(?:;|$)/i.test(declaration.headers.get("content-type") || "")) {
    throw new Error("The public front end did not return a release declaration.");
  }
  const data = await declaration.json();
  if (data?.schemaVersion !== 1 || data.releaseCommit !== release) {
    throw new Error("The public front end is still serving a different release.");
  }

  const context = await browser.newContext({serviceWorkers: "block"});
  try {
    const page = await context.newPage();
    await page.goto(siteOrigin, {waitUntil: "domcontentloaded", timeout: 20000});
    const releaseMeta = page.locator('meta[name="npclassworks-release-commit"]');
    if (await releaseMeta.getAttribute("content", {timeout: 5000}).catch(() => null) !== release) {
      throw new Error("The public entry page is still serving a different release.");
    }
    const check = new URL("/connection-check.html", siteOrigin);
    check.hash = new URLSearchParams({expected: expectedApi}).toString();
    await page.goto(check.href, {waitUntil: "domcontentloaded", timeout: 20000});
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
    const catalog = await page.evaluate(async (base) => {
      const response = await window.fetch(base + "/api/v2/catalog/schools", {
        credentials: "omit", cache: "no-store", redirect: "error", signal: window.AbortSignal.timeout(8000),
      });
      if (response.status !== 200) return false;
      const data = await response.json().catch(() => null);
      return data?.success === true && Array.isArray(data.data) &&
        data.data.every(school => typeof school?.id === "string" && school.id.trim());
    }, expectedApi);
    if (!catalog) throw new Error("The public schools route did not return a school list.");
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [site, api, release] = process.argv.slice(2);
  const browser = await chromium.launch();
  try {
    await checkPublicDeployment(browser, {site, api, release});
    console.log(`Public deployment verified for ${release}: browser KV HTTP, school catalog and Socket.IO.`);
  } finally {
    await browser.close();
  }
}
