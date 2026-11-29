import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {checkSetupDeployment, downloadConsoleRelease, getAdminPortalSettings, getAdminSectionPolicy, getConsoleRelease, parseConsoleRelease, setupAddresses} from '../src/utils/consoleRelease.js';
import {deploymentDeclaration} from '../scripts/deployment-declaration.js';
import {configuredServerUrl, resolveServerUrl} from '../src/utils/serverUrl.js';

const bytes = new Uint8Array([80, 75, 3, 4, 4, 3, 2, 1]);
const record = {schemaVersion: 1, platform: 'win-x64', version: '1.0.0-rc.1', fileName: 'NPEduConsole-1.0.0-rc.1-win-x64.zip',
  sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
const zip = (body, headers = {}) => new globalThis.Response(body, {headers: {'Content-Type': 'application/zip', ...headers}});

test('the public split site and a self-hosted site resolve an omitted KV address differently', async t => {
  t.mock.method(globalThis, 'fetch', async () => globalThis.Response.json({schemaVersion: 1, apiBaseUrl: null}));
  const {signal} = new AbortController();
  assert.equal(await checkSetupDeployment(setupAddresses('https://newfires.top', 'https://api.newfires.top'), signal), true);
  assert.equal(await checkSetupDeployment(setupAddresses('https://school.test', 'https://school.test'), signal), true);
  await assert.rejects(checkSetupDeployment(setupAddresses('https://school.test', 'https://api.newfires.top'), signal));
  assert.equal(resolveServerUrl('https://newfires.top', configuredServerUrl(false, '')), 'https://api.newfires.top');
  assert.equal(resolveServerUrl('https://newfires.top', 'https://other.example/kv'), 'https://other.example/kv');
  assert.equal(resolveServerUrl('https://newfires.top', 'https://newfires.top'), 'https://newfires.top');
  assert.equal(resolveServerUrl('https://newfires.top.example', ''), 'https://newfires.top.example');
  assert.equal(resolveServerUrl('http://127.0.0.1:3031', ''), 'http://127.0.0.1:3031');
});

test('front-end builds opt in explicitly and preserve the API declaration', () => {
  function declaration(env) {
    const plugin = deploymentDeclaration();
    let asset;
    plugin.configResolved({env});
    plugin.generateBundle.call({emitFile: value => { asset = value; }});
    assert.equal(asset.fileName, '.well-known/npclassworks-deployment.json');
    return JSON.parse(asset.source);
  }
  assert.deepEqual(declaration({}), {schemaVersion: 1, apiBaseUrl: null});
  const releaseCommit = 'a'.repeat(40);
  assert.deepEqual(declaration({VITE_FRONTEND_RELEASE_COMMIT: releaseCommit}), {schemaVersion: 1, apiBaseUrl: null, releaseCommit});
  assert.throws(() => declaration({VITE_FRONTEND_RELEASE_COMMIT: 'latest'}), /Git SHA/);
  assert.deepEqual(declaration({VITE_ADMIN_LEGACY_MANAGEMENT_ENABLED: 'false'}), {schemaVersion: 1, apiBaseUrl: null});
  assert.deepEqual(declaration({VITE_ADMIN_LEGACY_MANAGEMENT_ENABLED: 'true'}), {schemaVersion: 1, apiBaseUrl: null, adminLegacyManagementEnabled: true});
  assert.deepEqual(declaration({VITE_DEFAULT_KV_SERVER: 'https://api.example.test', VITE_ADMIN_AUDIT_NAVIGATION_PILOT: 'true'}), {
    schemaVersion: 1, apiBaseUrl: 'https://api.example.test', adminAuditNavigationPilot: true,
  });
  assert.deepEqual(declaration({VITE_ADMIN_MANAGEMENT_HANDOFF_PILOT: 'true'}), {
    schemaVersion: 1, apiBaseUrl: null, adminManagementHandoffPilot: true,
  });
  const site = {VITE_DEFAULT_KV_SERVER: 'https://api.example.test/kv', VITE_ADMIN_MANAGEMENT_HANDOFF_PILOT: 'true',
    VITE_ADMIN_AUDIT_NAVIGATION_PILOT: 'true', VITE_ADMIN_RETIRED_SECTIONS: ' terms,overview, terms '};
  const expected = {schemaVersion: 1, apiBaseUrl: 'https://api.example.test/kv', adminAuditNavigationPilot: true,
    adminManagementHandoffPilot: true, adminRetiredSections: ['terms', 'overview']};
  assert.deepEqual(declaration(site), expected);
  assert.deepEqual(declaration(site), expected, 'rebuild uses the same site configuration');
  assert.deepEqual(declaration({...site, VITE_ADMIN_RETIRED_SECTIONS: 'overview'}), {...expected, adminRetiredSections: ['overview']});
  assert.equal(declaration({...site, VITE_ADMIN_RETIRED_SECTIONS: ''}).adminRetiredSections, undefined);
  assert.throws(() => declaration({...site, VITE_ADMIN_RETIRED_SECTIONS: 'terms,unknown'}), /VITE_ADMIN_RETIRED_SECTIONS.*unknown/);
});

test('only a new explicit opt-in for the actual KV enables the old management app', async t => {
  const {signal} = new AbortController();
  const addresses = setupAddresses('https://school.test', 'https://api.test/kv');
  const old = {schemaVersion: 1, apiBaseUrl: 'https://api.test/kv', adminManagementHandoffPilot: true, adminRetiredSections: ['students']};
  let declaration = old;
  t.mock.method(globalThis, 'fetch', async () => declaration ? globalThis.Response.json(declaration) :
    new globalThis.Response(null, {status: 503}));
  const closed = {legacyEnabled: false, handoffEnabled: false};
  assert.deepEqual(await getAdminPortalSettings(addresses, signal), closed);
  declaration = {...old, adminLegacyManagementEnabled: true, apiBaseUrl: null};
  assert.deepEqual(await getAdminPortalSettings(addresses, signal), closed);
  declaration = {...old, adminLegacyManagementEnabled: true};
  assert.deepEqual(await getAdminPortalSettings(addresses, signal), {legacyEnabled: true, handoffEnabled: true});
  assert.deepEqual((await getAdminSectionPolicy(addresses, signal, undefined, undefined, {requireLegacyOptIn: true})).retired, ['students']);
  declaration = old;
  await assert.rejects(getAdminSectionPolicy(addresses, signal, undefined, undefined, {requireLegacyOptIn: true}));
  declaration = null;
  assert.deepEqual(await getAdminPortalSettings(addresses, signal), closed);
});

test('only a version-one same-site declaration with a Boolean opt-in moves the audit navigation', async t => {
  const controller = new AbortController();
  const addresses = setupAddresses('https://school.test', 'https://school.test');
  let response;
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    assert.equal(path, '/.well-known/npclassworks-deployment.json');
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    return response;
  });
  response = globalThis.Response.json({schemaVersion: 1, apiBaseUrl: null, adminAuditNavigationPilot: true});
  assert.equal((await getAdminSectionPolicy(addresses, controller.signal)).auditNavigationPilot, true);
  for (const policy of [undefined, false, 'true']) {
    response = globalThis.Response.json({schemaVersion: 1, adminAuditNavigationPilot: policy});
    assert.equal((await getAdminSectionPolicy(addresses, controller.signal)).auditNavigationPilot, false);
  }
  response = globalThis.Response.json({schemaVersion: 2, adminAuditNavigationPilot: true});
  await assert.rejects(getAdminSectionPolicy(addresses, controller.signal));
  response = new globalThis.Response('<html/>', {headers: {'Content-Type': 'text/html'}});
  assert.deepEqual(await getAdminSectionPolicy(addresses, controller.signal), {retired: [], auditNavigationPilot: false});
});

test('section retirement accepts only supported sections and the exact deployed API', async t => {
  const {signal} = new AbortController();
  const same = setupAddresses('https://school.test', 'https://school.test');
  const split = setupAddresses('https://school.test', 'https://api.test/kv');
  const config = {schemaVersion: 1, apiBaseUrl: null, adminRetiredSections: ['audit', 'screens', 'students', 'audit']};
  t.mock.method(globalThis, 'fetch', async () => globalThis.Response.json(config));
  assert.deepEqual((await getAdminSectionPolicy(same, signal)).retired, ['audit', 'students']);
  await assert.rejects(getAdminSectionPolicy(split, signal));
  config.apiBaseUrl = 'https://api.test/kv/';
  config.adminRetiredSections = ['students'];
  assert.deepEqual((await getAdminSectionPolicy(split, signal)).retired, ['students']);
  config.adminRetiredSections = 'students';
  await assert.rejects(getAdminSectionPolicy(split, signal));
});

test('study retirement requires a stable release with the mode picker and leaves seating independent', async t => {
  const {signal} = new AbortController();
  const addresses = setupAddresses('https://school.test', 'https://api.test/kv');
  const config = {schemaVersion: 1, apiBaseUrl: 'https://api.test/kv', adminRetiredSections: ['npep-study', 'npep-seating']};
  let version = '0.1.6', available = true;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('/.well-known/')) return globalThis.Response.json(config);
    if (url.endsWith('/console-release.json')) return globalThis.Response.json({...record, version, fileName: `NPEduConsole-${version}-win-x64.zip`});
    return available ? zip(null) : new globalThis.Response(null, {status: 404});
  });
  assert.deepEqual((await getAdminSectionPolicy(addresses, signal)).retired, ['npep-seating']);
  version = '0.1.7-rc.1';
  assert.deepEqual((await getAdminSectionPolicy(addresses, signal)).retired, ['npep-seating']);
  version = '0.1.7';
  const enabled = await getAdminSectionPolicy(addresses, signal);
  assert.deepEqual(enabled.retired, ['npep-seating', 'npep-study']);
  assert.equal(enabled.studyRelease.version, '0.1.7');
  available = false;
  assert.deepEqual((await getAdminSectionPolicy(addresses, signal)).retired, ['npep-seating']);
});

test('migration retirement requires the named source capability and a matching stable package', async t => {
  const {signal} = new AbortController();
  const addresses = setupAddresses('https://school.test', 'https://api.test/kv');
  const declaration = {schemaVersion: 1, apiBaseUrl: 'https://api.test/kv', adminRetiredSections: ['organization', 'migration']};
  const status = {state: 'COMPLETED', supportsOrganizationRetirement: true};
  let version = '0.1.8', available = true, calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.startsWith('/.well-known/')) return globalThis.Response.json(declaration);
    if (url.endsWith('/console-release.json')) return globalThis.Response.json({...record, version, fileName: `NPEduConsole-${version}-win-x64.zip`});
    return available ? zip(null) : new globalThis.Response(null, {status: 404});
  });
  const read = () => getAdminSectionPolicy(addresses, signal, async () => { calls++; return status; });
  assert.deepEqual((await read()).retired, ['organization']);
  status.supportsSchoolMigrationExport = true;
  assert.deepEqual((await read()).retired, ['organization', 'migration']);
  assert.equal(calls, 2, 'both gates share a status read');
  available = false;
  assert.deepEqual((await read()).retired, []);
  available = true;
  version = '0.1.8-rc.1';
  assert.deepEqual((await read()).retired, []);
  assert.equal(calls, 2, 'a missing or old release does not need a status read');
});

test('the management handoff requires its own opt-in and verifies the actual API in either topology', async t => {
  const {signal} = new AbortController();
  const website = 'https://school.example.test';
  const same = setupAddresses(website, website);
  const split = setupAddresses(website, 'https://api.example.test:8443/kv');
  const declaration = {schemaVersion: 1, apiBaseUrl: null, adminLegacyManagementEnabled: true, adminAuditNavigationPilot: true};
  t.mock.method(globalThis, 'fetch', async () => globalThis.Response.json(declaration));
  assert.deepEqual(await getAdminPortalSettings(same, signal), {legacyEnabled: true, handoffEnabled: false});
  declaration.adminManagementHandoffPilot = true;
  assert.deepEqual(await getAdminPortalSettings(same, signal), {legacyEnabled: true, handoffEnabled: true});
  assert.deepEqual(await getAdminPortalSettings(split, signal), {legacyEnabled: false, handoffEnabled: false});
  declaration.apiBaseUrl = 'https://api.example.test:8443/kv/';
  assert.deepEqual(await getAdminPortalSettings(split, signal), {legacyEnabled: true, handoffEnabled: true});
  declaration.apiBaseUrl = 'https://api.example.test:8443/kv?key=not-an-address';
  assert.deepEqual(await getAdminPortalSettings(split, signal), {legacyEnabled: false, handoffEnabled: false});
});

test('copyable setup addresses keep the real port and API path; the two inputs collapse only for identical roots', () => {
  assert.deepEqual(setupAddresses('https://school.test:8443','https://school.test:8443/'),
    {website: 'https://school.test:8443', api: 'https://school.test:8443', separate: false});
  assert.equal(setupAddresses('https://school.test:8443','https://school.test:8443/backend/').api,'https://school.test:8443/backend');
  assert.equal(setupAddresses('https://school.test','https://api.test:444').separate,true);
  for (const backend of ['http://school.test', 'https://name:pin@api.test', 'https://api.test?key=abc','https://api.test/#code'])
    assert.equal(setupAddresses('https://school.test', backend),null);
});

test('only a matching local Windows release filename with a full digest and bounded length is accepted', () => {
  const accepted=parseConsoleRelease(record);
  assert.equal(accepted.path, '/downloads/npeduconsole/'+record.fileName);
  for(const change of [{schemaVersion:2},{platform:'win-arm64'},{version:'../2'},{fileName:'https://other.test/app.zip'},
    {version:'1'},{sha256:'abcd'},{sizeBytes:0},{sizeBytes:1e10}]) assert.equal(parseConsoleRelease({...record,...change}),null);
});

test('manifest and HEAD must identify an available ZIP and never send credentials; verified bytes alone are returned', async t => {
  const ctx=new AbortController(), seen=[];
  let body=record, head=() => zip(null), payload=() => zip(bytes);
  t.mock.method(globalThis,'fetch',async (path,options) => {
    seen.push([path,options]);
    if (path.endsWith('.json')) return globalThis.Response.json(body);
    return options.method === 'HEAD' ? head() : payload();
  });
  const release=await getConsoleRelease(ctx.signal);
  assert.equal(seen.length,2);
  assert.equal((await downloadConsoleRelease(release,ctx.signal)).size,bytes.length);
  for(const [,options] of seen) {
    assert.equal(options.credentials,'omit'); assert.equal(options.redirect,'error'); assert.equal(options.cache,'no-store');
  }
  payload=() => zip(bytes.toReversed());
  await assert.rejects(downloadConsoleRelease(release,ctx.signal),/SHA-256/);
  payload=() => zip(bytes.slice(1));
  await assert.rejects(downloadConsoleRelease(release,ctx.signal),/不完整/);
  payload=() => zip(new Uint8Array(9));
  await assert.rejects(downloadConsoleRelease(release,ctx.signal),/大小/);
  head=() => new globalThis.Response('<html/>',{headers:{'Content-Type':'text/html'}});
  assert.equal(await getConsoleRelease(ctx.signal),null);
  head=()=>zip(null,{'Content-Length':'12'});
  assert.equal(await getConsoleRelease(ctx.signal),null);
  body={...record,platform:'other'};
  assert.equal(await getConsoleRelease(ctx.signal),null);
});
