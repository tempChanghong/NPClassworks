import {expect, test} from '@playwright/test';
import {api} from './environment.js';

test.use({serviceWorkers: 'block'});

for (const expired of [false, true]) test(`confirmed school creation survives a failed read (expired session=${expired}) and preserves OWNER delivery`, async ({page}) => {
  let writes = 0, reads = 0, templateReads = 0, sessions = 0;
  const context = {school:{id:'school',code:'S1',name:'第一校',teacherAuthMode:'LOCAL_PIN'},
    term:{id:'term',name:'第一学期',academicYear:2026,semester:1}, subjects:[], workspaces:[], grades:[]};
  await page.route(api+'/api/v2/setup/**', route => {
    const path = new URL(route.request().url()).pathname;
    const ok = data => route.fulfill({json:{success:true,data}});
    if (path.endsWith('/status')) return ok({state:writes?'CONFIGURING':'NEW',canStart:true,
      counts:{owners:writes,localAccounts:writes,activeTerms:writes}});
    if (path.endsWith('/session')) {sessions++; return ok({token:'fixture-session'});}
    if (path.endsWith('/initialize')) {writes++; return ok({school:context.school,term:context.term,account:{username:'admin',name:'管理员'}});}
    if (path.endsWith('/context')) {
      reads++;
      if (reads===1) return expired ? route.fulfill({status:401,json:{code:'SETUP_TOKEN_EXPIRED',message:'初始化会话已过期'}}) :
        route.fulfill({status:503,json:{message:'临时读取失败'}});
      return ok(context);
    }
    if (path.endsWith('/verify-login')) return ok({kind: 'OWNER', account: 'admin'});
    if (path.endsWith('/template')) {templateReads++;return route.fulfill({status:503,json:{message:'模板暂不可用'}});}
    return route.abort();
  });
  await page.goto('/setup');
  await page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true}).fill('fixture-key');
  await page.getByRole('button',{name:'验证并继续'}).click();
  for(const [label,value] of [['学校名称','第一校'],['学校代码','S1'],['管理员姓名','管理员'],['管理员 PIN（4—8位数字）','001823'],['再次输入管理员 PIN','001823']])
    await page.getByLabel(label,{exact:true}).fill(value);
  await page.getByRole('button',{name:'创建核心数据'}).click();
  await expect.poll(()=>reads).toBe(1);
  const retry=page.getByRole('button',{name:expired?'重新验证部署密钥':'重新读取开通进度'});
  await expect(retry).toBeVisible({timeout:3000});
  await expect(page.getByRole('button',{name:'创建核心数据'})).toBeHidden();
  await retry.click();
  if (expired) {
    await page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true}).fill('fixture-key');
    await page.getByRole('button',{name:'验证并继续'}).click();
  }
  await expect(page.getByText('检查并完成',{exact:true})).toBeVisible();
  await expect(page.getByText('学校首位所有者',{exact:true})).toBeVisible();
  expect({writes,reads,sessions,templateReads}).toEqual({writes:1,reads:2,sessions:expired?2:1,templateReads:0});
  await page.getByRole('button',{name:'返回补充配置'}).click();
  await expect(page.getByText(/班级组织示例暂时无法读取/)).toBeVisible();
  const step = title => page.locator('.v-window-item--active').filter({has: page.getByText(title, {exact: true})});
  await step('组织与班级').getByRole('button', {name: '暂不配置', exact: true}).click();
  await expect(page.getByText(/师资示例暂时无法读取/)).toBeVisible();
  await step('首批教师账号与任课空间').getByRole('button', {name: '暂不配置', exact: true}).click();
  await step('首个班级大屏账号').getByRole('button', {name: '暂不配置', exact: true}).click();
  await expect(page.getByText('检查并完成',{exact:true})).toBeVisible();
  expect(writes).toBe(1);
});


for (const reached of [true, false]) {
  test(`a missing create response (persisted=${reached}) is reconciled before any second write`, async ({page}) => {
    let attempts = 0, completed = false, completions = 0;
    const school = {id:'original',code:'S1',name:'原校',teacherAuthMode:'LOCAL_PIN'};
    await page.route(api+'/api/v2/setup/**', async route => {
      const path=new URL(route.request().url()).pathname;
      const ok=data=>route.fulfill({json:{success:true,data}});
      const hasSchool = attempts > 0 && reached;
      if (path.endsWith('/status')) return ok({state:completed?'COMPLETED':hasSchool?'CONFIGURING':'NEW',canStart:!completed,
        counts:{owners:Number(hasSchool),localAccounts:Number(hasSchool),activeTerms:Number(hasSchool)}});
      if (path.endsWith('/session')) return ok({token:'temporary-key'});
      if (path.endsWith('/initialize')) { attempts++; return route.abort('failed'); }
      if (path.endsWith('/context')) return ok({school,term:{id:'t',name:'原学期'},subjects:[],workspaces:[],grades:[]});
      if (path.endsWith('/verify-login')) return ok({kind:'OWNER',name:'当前所有者'});
      if (path.endsWith('/complete')) {completions++;completed=true;return route.abort('failed');}
      return route.abort();
    });
    await page.goto('/setup');
    await page.getByLabel('BOOTSTRAP_SETUP_KEY',{exact:true}).fill('fixture-key');
    await page.getByRole('button',{name:'验证并继续'}).click();
    for(const [label,value] of [['学校名称','拟建学校'],['学校代码','DRAFT'],['管理员姓名','管理员'],['管理员 PIN（4—8位数字）','001823'],['再次输入管理员 PIN','001823']])
      await page.getByLabel(label,{exact:true}).fill(value);
    await page.getByRole('button',{name:'创建核心数据'}).click();
    if (reached) {
      await expect(page.getByText('检查并完成',{exact:true})).toBeVisible({timeout:3500});
      await expect(page.getByText(/当前没有待交付的账号凭据/)).toBeVisible();
      await expect(page.getByText(/原校.*S1/)).toBeVisible();
      await page.getByLabel('短账号',{exact:true}).fill('founder');
      await page.getByLabel('PIN',{exact:true}).fill('123456');
      await page.getByRole('button',{name:'验证登录凭据'}).click();
      await page.getByRole('button',{name:'完成并锁定初始化'}).click();
      await expect(page.getByText('实例已经完成初始化',{exact:true})).toBeVisible();
      expect(completions).toBe(1);
    } else {
      await expect(page.getByText(/尚未读到已创建的学校/)).toBeVisible({timeout:3500});
      await expect(page.getByLabel('学校代码',{exact:true})).toHaveValue('DRAFT');
      await expect(page.getByLabel('再次输入管理员 PIN',{exact:true})).toHaveValue('001823');
    }
    expect(attempts).toBe(1);
  });
}

for (const known of [true, false]) {
  test(`reusing a bootstrap administrator (known=${known}) never offers an empty or unverified PIN`, async ({page}) => {
    let created = false;
    const account = {username: 'admin', name: '既有管理员'};
    const school = {id: 'school', code: 'S1', name: '第一校', teacherAuthMode: 'LOCAL_PIN'};
    const term = {id: 'term', name: '第一学期'};
    await page.route(api + '/api/v2/setup/**', async route => {
      const path = new URL(route.request().url()).pathname;
      const ok = data => route.fulfill({json: {success: true, data}});
      if (path.endsWith('/status')) return ok({
        state: known || created ? 'CONFIGURING' : 'NEW', canStart: true,
        counts: {owners: Number(created), activeTerms: Number(created), localAccounts: Number(known || created)},
      });
      if (path.endsWith('/session')) return ok({token: 'fixture-session'});
      if (path.endsWith('/initialize')) { created = true; return ok({school, term, account}); }
      if (path.endsWith('/context')) return ok({school, term, subjects: [], workspaces: [], grades: []});
      if (path.endsWith('/verify-login')) {
        if (route.request().postDataJSON().password === '008899') return ok({kind: 'OWNER', account: 'admin'});
        return route.fulfill({status: 401, json: {code: 'SETUP_LOGIN_TEST_FAILED'}});
      }
      return route.abort();
    });
    await page.goto('/setup');
    await page.getByLabel('BOOTSTRAP_SETUP_KEY', {exact: true}).fill('fixture-key');
    await page.getByRole('button', {name: '验证并继续'}).click();
    await page.getByLabel('学校名称', {exact: true}).fill(school.name);
    await page.getByLabel('学校代码', {exact: true}).fill(school.code);
    if (!known) {
      await page.getByLabel('管理员姓名', {exact: true}).fill(account.name);
      await page.getByLabel('管理员 PIN（4—8位数字）', {exact: true}).fill('006601');
      await page.getByLabel('再次输入管理员 PIN', {exact: true}).fill('006601');
    }
    await page.getByRole('button', {name: '创建核心数据'}).click();
    await expect(page.getByText(/当前没有待交付的账号凭据/)).toBeVisible({timeout: 4000});
    await expect(page.getByLabel('短账号', {exact: true})).toHaveValue(account.username);
    const pin = page.getByLabel('PIN', {exact: true});
    await expect(pin).toHaveValue('');
    await pin.fill('008899');
    await page.getByRole('button', {name: '验证登录凭据'}).click();
    await expect(page.getByText('管理员已验证', {exact: true})).toBeVisible();
  });
}

test('retrying the first status read rediscovers the desktop release',async({page})=>{
  let available=false;
  const fileName='NPEduConsole-0.1.0-win-x64.zip';
  await page.route(api+'/api/v2/setup/status', route => available ?
    route.fulfill({json:{success:true,data:{state:'NEW',canStart:true,supportsDesktopSetup:true}}}):
    route.fulfill({status:503,json:{message:'服务正在启动'}}));
  await page.route('**/console-release.json', route=>route.fulfill({json:{schemaVersion:1,platform:'win-x64',version:'0.1.0',fileName,sizeBytes:4,sha256:'a'.repeat(64)}}));
  await page.route('**/'+fileName,route=>route.fulfill({contentType:'application/zip',headers:{'Content-Length':'4'},body:''}));
  await page.goto('/setup');
  const retry=page.getByRole('button',{name:'重新检查'});
  await expect(retry).toBeVisible();
  available=true;
  await retry.click();
  await expect(page.getByRole('button',{name:'获取 Windows 管理端'})).toBeVisible({timeout:3000});
});
