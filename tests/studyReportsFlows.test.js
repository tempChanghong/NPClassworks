import {before,after,beforeEach,test} from 'node:test';
import assert from 'node:assert/strict';
import {nextTick} from 'vue';
import {createFlowHarness,deferred,eventually} from './helpers/flowHarness.js';
let h;
before(async()=>{h=await createFlowHarness();});after(async()=>{await h?.close();});
beforeEach(()=>{h.reset();h.newStore();h.api.saveAccountTokens({accessToken:'access',refreshToken:'session'});});
const envelope=(req,data,version)=>({protocolVersion:version,requestId:req.headers['x-request-id'],serverTime:new Date().toISOString(),data});
function catalog(){
  h.routes.set('GET /api/v2/npep/schools/school/seating/catalog',(req,reply)=>reply(envelope(req,{termId:req.query.get('termId'),classes:[{id:'one',name:'一班'},{id:'two',name:'二班'}]},'0.14'),200,true));
}
test('changing term after selecting a class still loads the new catalogue',async()=>{
  catalog();const {state:s,props}=await h.openComponent('/src/components/admin/NpepStudyReports.vue',{schoolId:'school',termId:'term'});
  await eventually(()=>assert.equal(s.classes.value.length,2));s.classId.value='one';
  await nextTick();
  props.termId='next';
  await eventually(()=>assert.equal(s.term.value,'next'));
  assert.equal(s.classes.value.length,2);assert.equal(s.classId.value,null);
});
test('old report detail cannot reappear after changing class, and reads use the report protocol',async()=>{
  catalog();const held=deferred();
  h.routes.set('GET /api/v2/npep/schools/school/study-sessions',async(req,reply)=>{
    assert.equal(req.headers['x-npep-version'],'0.17');
    if(req.query.get('groupId'))await held.promise;
    reply(envelope(req,{items:req.query.get('classId')==='one'?[{groupId:'group',fragmentCount:1}]:[],cursor:null},'0.17'),200,true);
  });
  const {state:s}=await h.openComponent('/src/components/admin/NpepStudyReports.vue',{schoolId:'school',termId:'term'});
  await eventually(()=>assert.equal(s.classes.value.length,2));s.classId.value='one';
  await nextTick();
  await s.load();assert.equal(s.items.value[0].fragmentCount,1);
  const old=s.detail(s.items.value[0]);await eventually(()=>assert(h.requests.some(r=>r.query.get('groupId'))));
  s.classId.value='two';held.resolve();await old;
  assert.equal(s.selected.value,null);await s.load();assert.equal(s.items.value.length,0);
});

const reportSeries=(patch={})=>({unit:'dBFS',sampledSeconds:60,energyMean:-40,maximum:-30,
  thresholdSampledSeconds:0,mediumThresholdSampledSeconds:0,highSeconds:0,mediumSeconds:0,trend:[],...patch});
for(const scenario of [
  {name:'unclassified raw samples',raw:reportSeries(),estimated:null,
    rawText:['未判定','未判定']},
  {name:'high threshold only',raw:reportSeries({thresholdSampledSeconds:60}),estimated:null,
    rawText:['超限 0.0 秒（有效判定 60.0 秒）','未判定']},
  {name:'genuinely measured zero',raw:reportSeries({thresholdSampledSeconds:60,mediumThresholdSampledSeconds:60}),estimated:null,
    rawText:['超限 0.0 秒（有效判定 60.0 秒）','超限 0.0 秒（有效判定 60.0 秒）']},
  {name:'estimated thresholds independently cover only part of the recording',raw:reportSeries(),
    estimated:reportSeries({unit:'estimated-dB(A)',energyMean:55,maximum:70,thresholdSampledSeconds:20,highSeconds:7,
      mediumThresholdSampledSeconds:40,mediumSeconds:12}),rawText:['未判定','未判定'],
    estimatedText:['超限 7.0 秒（有效判定 20.0 秒）','超限 12.0 秒（有效判定 40.0 秒）']},
  {name:'raw evidence does not imply an estimated threshold was classified',
    raw:reportSeries({thresholdSampledSeconds:60,mediumThresholdSampledSeconds:60,highSeconds:10,mediumSeconds:20}),
    estimated:reportSeries({unit:'estimated-dB(A)',energyMean:55,maximum:70}),
    rawText:['超限 10.0 秒（有效判定 60.0 秒）','超限 20.0 秒（有效判定 60.0 秒）'],estimatedText:['未判定','未判定']},
])test(`study detail distinguishes ${scenario.name} from missing threshold evidence`,async()=>{
  catalog();
  const statistics={sessionId:'00000000-0000-4000-8000-000000000001',complete:true,elapsedSeconds:60,clippedSeconds:0,
    frames:600,disciplineReminders:0,raw:scenario.raw,estimated:scenario.estimated,estimateReason:null};
  const stored=globalThis.structuredClone(statistics);
  h.routes.set('GET /api/v2/npep/schools/school/study-sessions',(req,reply)=>reply(envelope(req,{items:[{
    groupId:'threshold-evidence',fragmentCount:1,fragments:[{study:{statistics}}],
  }],cursor:null},'0.17'),200,true));
  const {state:s}=await h.openComponent('/src/components/admin/NpepStudyReports.vue',{schoolId:'school',termId:'term'});
  await eventually(()=>assert.equal(s.classes.value.length,2));s.classId.value='one';await nextTick();
  await s.detail({groupId:'threshold-evidence'});
  const actual=s.selected.value.fragments[0].study.statistics;
  assert.deepEqual(['high','medium'].map(line=>s.thresholdText(actual.raw,line)),scenario.rawText);
  if(scenario.estimatedText)assert.deepEqual(['high','medium'].map(line=>s.thresholdText(actual.estimated,line)),scenario.estimatedText);
  assert.deepEqual(actual,stored,'presentation must not fill or rewrite the recorded statistics');
  assert.equal(s.thresholdText({...actual.raw,mediumThresholdSampledSeconds:undefined},'medium'),'未判定',
    'an older report missing coverage cannot be relabeled as measured zero');
});
