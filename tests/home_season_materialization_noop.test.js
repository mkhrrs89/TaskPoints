const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');

function harness({changed=false,saved=true}={}) {
 const start=html.indexOf("const HOME_SEASON_MATERIALIZATION_SESSION_KEY"),end=html.indexOf("// The confirmed June-2026 repair",start);
 assert.ok(start>=0&&end>start);
 let rev='1',writes=0,job;const cache=new Map(),marks=[];
 const state={currentSeason:{id:'s',status:'active'},matchups:[]};
 const core={materializeSeasonSlateMatchupsForDate(s){return {state:s,changed}}};
 const window={TaskPointsCore:core,TaskPointsHomeIdleQueue:{enqueue(name,run){job=run;}},TaskPointsPerf:{mark(name){marks.push(name)}}};
 const api=new Function('window','TaskPointsCore','sessionStorage','state','readHomeStateRevision','save','console',html.slice(start,end)+';return {scheduleHomeSeasonMaterializationAfterFirstPaint,readHomeSeasonMaterializationFingerprint};')(window,core,{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},state,()=>rev,()=>{writes++;rev='2';return saved;},{warn(){}});
 assert.equal(api.scheduleHomeSeasonMaterializationAfterFirstPaint('2026-12-16'),true);job();
 return {writes,marks,fingerprint:api.readHomeSeasonMaterializationFingerprint()};
}
test('Home skips snapshot save for unchanged season and remembers current fingerprint',()=>{
 const r=harness();assert.equal(r.writes,0);assert.equal(r.fingerprint,'2026-12-16|s|1');assert.deepEqual(r.marks,['homeSeason.materializationNoop']);
});
test('Home remembers real materialization only after a successful save',()=>{
 const ok=harness({changed:true});assert.equal(ok.writes,1);assert.equal(ok.fingerprint,'2026-12-16|s|2');
 const fail=harness({changed:true,saved:false});assert.equal(fail.writes,1);assert.equal(fail.fingerprint,'');
});
