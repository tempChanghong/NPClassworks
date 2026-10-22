import assert from 'node:assert/strict';
import {after,afterEach,before,beforeEach,test} from 'node:test';
import {nextTick} from 'vue';
import {createFlowHarness,deferred,eventually} from './helpers/flowHarness.js';

let h;
const wallNow=Date.now,monotonicNow=globalThis.performance.now.bind(globalThis.performance);
const nowDescriptor=Object.getOwnPropertyDescriptor(globalThis.performance,'now');
let clockOffset=0;
const path='/api/v2/npep/schools/school/devices/device/equipment';
before(async()=>{h=await createFlowHarness();});
after(async()=>{await h?.close();});
beforeEach(()=>{
  h.reset();h.newStore();h.api.saveAccountTokens({accessToken:'admin',refreshToken:'session'});clockOffset=0;
  Object.defineProperty(globalThis.performance,'now',{configurable:true,value:()=>monotonicNow()+clockOffset});
});
afterEach(()=>{
  Date.now=wallNow;
  if(nowDescriptor)Object.defineProperty(globalThis.performance,'now',nowDescriptor);
  else delete globalThis.performance.now;
});
const envelope=(req,data)=>({protocolVersion:'0.16',requestId:req.body?.requestId||req.headers['x-request-id'],
  serverTime:new Date(wallNow()).toISOString(),data});
function snapshot(age=0){
  return {policy:{revision:1,microphoneId:'mic',cameraId:null,locked:true},
    inventory:{receivedAt:typeof age==='number'?new Date(wallNow()-age).toISOString():age,
      microphones:[{id:'mic',name:'Synthetic microphone'}],cameras:[],appliedRevision:1,unlocked:false,error:null}};
}
function route(age=0){
  h.routes.set(`GET ${path}`,(req,reply)=>reply(envelope(req,snapshot(age)),200,true));
  h.routes.set(`POST ${path}`,(req,reply)=>{
    assert.equal(req.body.expectedRevision,1);assert.equal(req.body.microphoneId,'mic');
    reply(envelope(req,{revision:2}),200,true);
  });
}
async function open(){
  const result=await h.openComponent('/src/components/admin/NpepEquipmentSettings.vue',{schoolId:'school',deviceId:'device'});
  await eventually(()=>assert.ok(result.state.snapshot.value));
  return result;
}
const writes=()=>h.requests.filter(r=>r.method==='POST'&&r.path===path);

for(const skew of [0,120000,-120000])test(`equipment selection accepts fresh server evidence with browser clock skew ${skew} ms`,async()=>{
  Date.now=()=>wallNow()+skew;route();const {state:s}=await open();
  assert.equal(s.fresh.value,true);await s.save();assert.equal(writes().length,1);
  assert.match(s.message.value,/配置已保存/);
});

for(const age of [60000,-1000,'invalid'])test(`equipment selection rejects invalid server age ${age}`,async()=>{
  route(age);const {state:s}=await open();assert.equal(s.fresh.value,false);
  await s.save();assert.equal(writes().length,0);
});

test('a slow equipment response does not extend the server inventory lifetime',async()=>{
  const held=deferred();route();
  h.routes.set(`GET ${path}`,async(req,reply)=>{await held.promise;reply(envelope(req,snapshot(55000)),200,true);});
  const result=await h.openComponent('/src/components/admin/NpepEquipmentSettings.vue',{schoolId:'school',deviceId:'device'});
  try{
    await eventually(()=>assert.ok(h.requests.some(r=>r.path===path)));
    clockOffset+=10000;held.resolve();await eventually(()=>assert.ok(result.state.snapshot.value));
    assert.equal(result.state.fresh.value,false);await result.state.save();assert.equal(writes().length,0);
  }finally{held.resolve();}
});

test('save rechecks elapsed time before a throttled background timer ticks and refresh recovers',async()=>{
  route(50000);const {state:s}=await open();assert.equal(s.fresh.value,true);
  clockOffset+=10001;await s.save();assert.equal(s.fresh.value,false);assert.equal(writes().length,0);
  route();await s.refresh();assert.equal(s.fresh.value,true);await s.save();assert.equal(writes().length,1);
});

test('a failed refresh cannot keep a previous equipment list writable',async()=>{
  route();const {state:s}=await open();assert.equal(s.fresh.value,true);
  h.routes.set(`GET ${path}`,(_req,reply)=>reply({error:{code:'TEMPORARILY_UNAVAILABLE'}},503));
  await s.refresh();assert.equal(s.fresh.value,false);await s.save();assert.equal(writes().length,0);
  route();await s.refresh();assert.equal(s.fresh.value,true);
});

test('switching devices does not inherit a late inventory or its freshness',async()=>{
  route();const {state:s,props}=await open();const held=deferred();
  h.routes.set(`GET ${path}`,async(req,reply)=>{await held.promise;reply(envelope(req,snapshot()),200,true);});
  const refreshing=s.refresh();
  try{
    await eventually(()=>assert.equal(h.requests.filter(r=>r.method==='GET'&&r.path===path).length,2));
    h.routes.set('GET /api/v2/npep/schools/school/devices/other/equipment',(req,reply)=>reply(envelope(req,snapshot(60001)),200,true));
    props.deviceId='other';await nextTick();await eventually(()=>assert.ok(s.snapshot.value));
    held.resolve();await refreshing;assert.equal(s.fresh.value,false);
    await s.save();assert.equal(h.requests.filter(r=>r.method==='POST').length,0);
  }finally{held.resolve();await refreshing;}
});
