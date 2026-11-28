import {expect, test} from '@playwright/test';
import {api, origin} from './environment.js';

test('the built web app declares its actual API and checks HTTP separately from realtime', async ({page, request}) => {
  const declaration = await request.get('/.well-known/npclassworks-deployment.json');
  expect(await declaration.json()).toEqual({schemaVersion: 1, apiBaseUrl: api});
  await page.goto('/connection-check.html#expected=' + encodeURIComponent(api));
  await expect(page.locator('#api-address')).toHaveText(api);
  await expect(page.locator('#http-status')).toHaveAttribute('data-state', 'ok');
  await expect(page.locator('#socket-status')).toHaveAttribute('data-state', 'ok');
  await page.route(api + '/api/v2/setup/status', route => route.fulfill({contentType: 'text/html', body: '<html></html>'}));
  await page.getByRole('button', {name: '重新检查'}).click();
  await expect(page.locator('#http-status')).toContainText('没有返回 KV');
  await expect(page.locator('#socket-status')).toHaveAttribute('data-state', 'ok');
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
