import {expect, test} from '@playwright/test';
import {api, origin} from './environment.js';
import {checkPublicDeployment} from '../../scripts/check-public-deployment.mjs';

test.beforeEach(async ({request}) => {
  expect((await request.post('/__test/release', {data: {release: 'previous'}})).ok()).toBe(true);
});

test('the built web app declares its actual API and checks HTTP separately from realtime', async ({page, request}) => {
  const declaration = await request.get('/.well-known/npclassworks-deployment.json');
  expect(await declaration.json()).toEqual({schemaVersion: 1, apiBaseUrl: api, releaseCommit: 'a'.repeat(40)});
  await page.goto('/connection-check.html#expected=' + encodeURIComponent(api));
  await expect(page.locator('#api-address')).toHaveText(api);
  await expect(page.locator('#http-status')).toHaveAttribute('data-state', 'ok');
  await expect(page.locator('#socket-status')).toHaveAttribute('data-state', 'ok');
  await page.route(api + '/api/v2/setup/status', route => route.fulfill({contentType: 'text/html', body: '<html></html>'}));
  await page.getByRole('button', {name: '重新检查'}).click();
  await expect(page.locator('#http-status')).toContainText('没有返回 KV');
  await expect(page.locator('#socket-status')).toHaveAttribute('data-state', 'ok');
});

test('the public release gate rejects a stale or misrouted build and accepts the actual HTTP and Socket.IO routes', async ({browser, request}) => {
  await expect(checkPublicDeployment(browser, {site: origin, api, release: 'b'.repeat(40)})).rejects.toThrow(/different release/);
  expect((await request.post('/__test/stale-entry', {data: {stale: true}})).ok()).toBe(true);
  try {
    await expect(checkPublicDeployment(browser, {site: origin, api, release: 'a'.repeat(40)})).rejects.toThrow(/entry page.*different release/);
  } finally {
    expect((await request.post('/__test/stale-entry', {data: {stale: false}})).ok()).toBe(true);
  }
  await expect(checkPublicDeployment(browser, {site: origin, api: origin, release: 'a'.repeat(40)})).rejects.toThrow(/different KV/);
  expect((await request.post(api + '/__test/schools-response', {data: {html: true}})).ok()).toBe(true);
  try {
    await expect(checkPublicDeployment(browser, {site: origin, api, release: 'a'.repeat(40)})).rejects.toThrow(/school list/);
  } finally {
    expect((await request.post(api + '/__test/schools-response', {data: {html: false}})).ok()).toBe(true);
  }
  await checkPublicDeployment(browser, {site: origin, api, release: 'a'.repeat(40)});
});

test('mismatched Console and build addresses issue no requests to either KV', async ({page}) => {
  const requests = [];
  page.on('request', req => {
    if (/^\/(api|accounts|socket\.io)\//.test(new URL(req.url()).pathname)) requests.push(req.method());
  });
  await page.goto('/connection-check.html#expected=' + encodeURIComponent(origin));
  await expect(page.locator('#expected-address')).toHaveText(origin);
  await expect(page.locator('#api-address')).toHaveText(api);
  await page.getByRole('button', {name: '重新读取网页配置'}).click();
  await expect(page.locator('#comparison')).toContainText('两个 KV 地址不同');
  expect(requests).toEqual([]);
});
