import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {downloadConsoleRelease, getConsoleRelease, parseConsoleRelease, setupAddresses} from '../src/utils/consoleRelease.js';

const bytes = new Uint8Array([80, 75, 3, 4, 4, 3, 2, 1]);
const record = {schemaVersion: 1, platform: 'win-x64', version: '1.0.0-rc.1', fileName: 'NPEduConsole-1.0.0-rc.1-win-x64.zip',
  sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
const zip = (body, headers = {}) => new globalThis.Response(body, {headers: {'Content-Type': 'application/zip', ...headers}});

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
