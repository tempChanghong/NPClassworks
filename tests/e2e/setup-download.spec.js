import {createHash} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {expect, test} from '@playwright/test';
import {api, origin} from './environment.js';

test.use({serviceWorkers:'block'});

test('a failed package check offers the original wizard; a late manifest cannot replace that choice', async ({page}) => {
  const fileName='NPEduConsole-0.1.0-win-x64.zip', body=Buffer.from('test zip bytes');
  const record={schemaVersion:1,platform:'win-x64',version:'0.1.0',fileName,
    sizeBytes:body.length,sha256:createHash('sha256').update(body).digest('hex')};
  let waitOnManifest=false, fulfillManifest, started;
  await page.route(api+'/api/v2/setup/status', route=>route.fulfill({json:{success:true,data:{
    state:'CONFIGURING',canStart:true,supportsDesktopSetup:true,counts:{owners:1,activeTerms:1},
  }}}));
  await page.route('**/console-release.json',async route=>{
    if(waitOnManifest){ started(); await new Promise(resolve=>{fulfillManifest=resolve;}); }
    await route.fulfill({json:record}).catch(()=>{});
  });
  await page.route('**/'+fileName,route=>route.fulfill({contentType:'application/zip',
    headers:{'Content-Length':String(body.length)},body:route.request().method()==='HEAD'?'':Buffer.alloc(body.length)}));
  let downloads=0;
  page.on('download',()=>{downloads++;});
  await page.goto('/setup');
  const get=page.getByRole('button',{name:'获取 Windows 管理端'});
  await expect(page.getByRole('heading',{name:'继续开通学校'})).toBeVisible();
  await expect(page.getByText(origin,{exact:true})).toBeVisible();
  await expect(page.getByText(api,{exact:true})).toBeVisible();
  await get.click();
  await expect(page.getByRole('status').filter({hasText:'下载或文件校验未完成'})).toBeVisible();
  expect(downloads).toBe(0);
  await page.getByRole('button',{name:'继续使用网页版'}).click();
  await expect(page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true})).toBeVisible();
  waitOnManifest=true;
  const hit=new Promise(resolve=>{started=resolve;});
  await page.reload({waitUntil:'domcontentloaded'});
  await hit;
  await page.getByRole('button',{name:'继续使用网页版'}).click();
  fulfillManifest();
  await expect(page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true})).toBeVisible();
  await expect(get).toHaveCount(0);
});

test('a changed site declaration before web authorization clears the key without a setup POST',async ({page})=>{
  await page.route('**/console-release.json',route=>route.fulfill({status:404,body:''}));
  await page.route(api+'/api/v2/setup/status',route=>route.fulfill({json:{success:true,data:{state:'NEW',canStart:true,supportsDesktopSetup:true}}}));
  let declared=api, writes=0;
  await page.route('**/.well-known/npclassworks-deployment.json',route=>route.fulfill({json:{schemaVersion:1,apiBaseUrl:declared}}));
  await page.route('**/api/v2/setup/session',route=>{writes++;return route.fulfill({status:403,body:''});});
  await page.goto('/setup');
  const key=page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true});
  await key.fill('isolated-test-only');
  declared=origin;
  await page.getByRole('button',{name:'验证并继续',exact:true}).click();
  await expect(page.getByText(/此网页版本使用/)).toBeVisible();
  await expect(key).toHaveValue('');
  await expect(page.getByRole('button',{name:'验证并继续'})).toBeDisabled();
  expect(writes).toBe(0);
});

test('a restricted legacy metadata path allows the web wizard; a previously identified site must still be verifiable',async ({page})=>{
  let publishes=false, posts=0;
  await page.route('**/.well-known/npclassworks-deployment.json',route=>publishes
    ? route.fulfill({json:{schemaVersion:1,apiBaseUrl:api}}) : route.fulfill({status:403,body:''}));
  await page.route('**/console-release.json',route=>route.fulfill({status:404,body:''}));
  await page.route(api+'/api/v2/setup/status',route=>route.fulfill({json:{success:true,data:{state:'NEW',canStart:true,supportsDesktopSetup:true}}}));
  await page.route('**/api/v2/setup/session',route=>{posts++;return route.fulfill({status:403,body:''});});
  await page.goto('/setup');
  const submit=page.getByRole('button',{name:'验证并继续'});
  await page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true}).fill('isolated-test-only');
  await submit.click();
  await expect.poll(()=>posts).toBe(1);
  publishes=true;
  await page.reload();
  await page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true}).fill('isolated-test-only');
  publishes=false;
  await submit.click();
  await expect(page.getByText(/先前可读的网页部署声明/)).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(posts).toBe(1);
});

test('legacy KV does not query the release catalogue and SPA HTML on the API route is diagnosed',async ({page})=>{
  let probes=0, invalid=false;
  await page.route('**/console-release.json',route=>{probes++;return route.fulfill({status:404,body:''});});
  await page.route(api+'/api/v2/setup/status',route=> invalid ? route.fulfill({body:'<html/>',contentType:'text/html'}) :
    route.fulfill({json:{success:true,data:{state:'NEW',canStart:true}}}));
  await page.goto('/setup');
  await expect(page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true})).toBeVisible();
  expect(probes).toBe(0);
  invalid=true;
  await page.reload();
  await expect(page.getByText(/该地址没有返回 KV 安装状态/)).toBeVisible();
  await expect(page.getByRole('button',{name:'验证并继续'})).toBeDisabled();
  expect(probes).toBe(0);
});
