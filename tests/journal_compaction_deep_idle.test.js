const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'scoring_core.js'), 'utf8');

function harness() {
  const storage = new Map(), timers = new Map(), idle = new Map();
  let id = 0;
  const status = { lastInteractionAgoMs: 0, navigationQuietForMs: 3000, pageLeaving: false, activeEditor: false };
  const document = { visibilityState: 'visible' };
  const setTimeout = fn => { const key=++id;timers.set(key,fn);return key; };
  const clearTimeout = key => timers.delete(key);
  const window = { document, requestIdleCallback(fn){const key=++id;idle.set(key,fn);return key;},cancelIdleCallback(){} };
  const localStorage = {getItem:key=>storage.has(key)?storage.get(key):null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key),key:i=>[...storage.keys()][i]??null,get length(){return storage.size;}};
  new Function('window','localStorage','console','setTimeout','clearTimeout',source)(window,localStorage,{warn(){},error(){},debug(){},log(){}},setTimeout,clearTimeout);
  const core=window.TaskPointsCore;
  core.getStorageMaintenanceIdleStatus=()=>status;
  core.isStorageMaintenanceQuiet=()=>!status.pageLeaving&&!status.activeEditor&&status.navigationQuietForMs===0;
  const fire=(map,key)=>{const fn=map.get(key);assert.ok(fn,'scheduled callback missing');map.delete(key);fn();};
  const seed=()=>{
    const base=core.normalizeState({habits:[{id:'present',name:'Present',pointsPerDay:3,doneKeys:[],failedKeys:[]}],completions:[]});
    core.saveStateSnapshot(base,{immediateWrite:true});
    core.writePendingHabitDelta({habitId:'present',dayKey:'2026-07-19',source:'habit',status:'full',done:true,completionFraction:1,completionPoints:3,updatedAtISO:'2026-07-19T12:00:00.000Z'});
    return core.loadAppState({syncDerived:false,persistSync:false,scheduleHabitCompaction:false}).state;
  };
  return {core,storage,status,document,timers,idle,fire,seed};
}
test('LZ16 stream preserves legacy bytes and all UTF-16 code units',()=>{
 const {core}=harness();
 const golden=[
 ['', [8224,32]],
 ['a',[4328,32]],
 ['aaaa',[4327,4128,32]],
 ['Hello, TaskPoints!',[610,19501,19518,24660,64,2721,1574,14394,24613,9257,12349,16462,25636,4384,32]],
 ['你好🙂\ud800\udfff\0',[16638,10653,6839,16856,8541,24608,14143,32720,64,32]]
 ];
 for(const [raw,codes] of golden){
  const packed=core.compressStorageString(raw);
  assert.equal(packed,String.fromCharCode(...codes));
  assert.equal(core.decompressStorageString(packed),raw);
 }
 const all=Array.from({length:65536},(_,i)=>String.fromCharCode(i)).join('');
 assert.equal(core.decompressStorageString(core.compressStorageString(all)),all);
 let seed=42;
 for(let n=1;n<=32;n++){
  let row='';
  for(let j=0;j<n*53;j++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;row+=String.fromCharCode(n%2?seed>>>16:32+(seed>>>16)%95);}
  assert.equal(core.decompressStorageString(core.compressStorageString(row)),row);
 }
});
test('startup compaction waits for deep idle and keeps journal durable while deferred',()=>{
 const h=harness(), {core,storage,status,document,timers,idle,fire}=h;const state=h.seed();
 const baseline=storage.get(core.STORAGE_KEY);
 const first=core.schedulePendingHabitDeltaCompaction(state,{delayMs:0});
 fire(timers,first);fire(idle,[...idle.keys()].at(-1));
 assert.equal(storage.get(core.STORAGE_KEY),baseline);
 assert.equal(core.readPendingHabitDeltas().length,1);
 status.lastInteractionAgoMs=9000;status.navigationQuietForMs=0;document.visibilityState='hidden';
 fire(timers,[...timers.keys()].at(-1));fire(idle,[...idle.keys()].at(-1));
 assert.equal(storage.get(core.STORAGE_KEY),baseline);
 document.visibilityState='visible';status.activeEditor=true;
 fire(timers,[...timers.keys()].at(-1));fire(idle,[...idle.keys()].at(-1));
 assert.equal(core.readPendingHabitDeltas().length,1);
 status.activeEditor=false;
 fire(timers,[...timers.keys()].at(-1));fire(idle,[...idle.keys()].at(-1));
 assert.equal(core.readPendingHabitDeltas().length,0);
 assert.equal(core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{}).completions.find(c=>c.habitId==='present').points,3);
});
test('superseded idle callbacks cannot compact, and newer canonical data survives rebase',()=>{
 const h=harness(), {core,storage,status,timers,idle,fire}=h;const state=h.seed();
 status.lastInteractionAgoMs=9000;status.navigationQuietForMs=0;
 const first=core.schedulePendingHabitDeltaCompaction(state,{delayMs:0});fire(timers,first);
 const oldIdle=[...idle.keys()].at(-1);
 const second=core.schedulePendingHabitDeltaCompaction(state,{delayMs:0});fire(timers,second);
 const newIdle=[...idle.keys()].at(-1);
 fire(idle,oldIdle);assert.equal(core.readPendingHabitDeltas().length,1);
 const latest=core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{});
 latest.tasks.push({id:'newer-task',title:'Newer task',points:1,status:'active'});
 core.saveStateSnapshot(latest,{immediateWrite:true});
 fire(idle,newIdle);
 assert.equal(core.readPendingHabitDeltas().length,0);
 const persisted=core.parseTaskPointsStorageJson(storage.get(core.STORAGE_KEY),{});
 assert.ok(persisted.tasks.some(t=>t.id==='newer-task'));
 assert.ok(persisted.completions.some(c=>c.habitId==='present'));
});
test('changed unreadable canonical storage fails closed without deleting journal',()=>{
 const h=harness(), {core,storage,status,timers,idle,fire}=h;const state=h.seed();
 status.lastInteractionAgoMs=9000;status.navigationQuietForMs=0;
 const first=core.schedulePendingHabitDeltaCompaction(state,{delayMs:0});fire(timers,first);
 storage.set(core.STORAGE_KEY,'{invalid');
 fire(idle,[...idle.keys()].at(-1));
 assert.equal(storage.get(core.STORAGE_KEY),'{invalid');
 assert.equal(core.readPendingHabitDeltas().length,1);
});

test('Inbox compaction honors hidden, startup, editor and navigation quiet guards',()=>{
 const inbox=fs.readFileSync(path.join(__dirname,'..','task_create_fast_path.js'),'utf8');
 const start=inbox.indexOf('  function compactionReady()',inbox.indexOf('installTaskPointsInboxMutationJournal'));
 const end=inbox.indexOf('  function scheduleCompaction',start);
 assert.ok(start>=0&&end>start);
 const status={lastInteractionAgoMs:9000,navigationQuietForMs:0,pageLeaving:false,activeEditor:false};
 const global={document:{visibilityState:'visible'}};
 let quiet=true;
 const core={getStorageMaintenanceIdleStatus:()=>status,isStorageMaintenanceQuiet:()=>quiet};
 const ready=new Function('global','core','COMPACTION_QUIET_MS',inbox.slice(start,end)+'return compactionReady;')(global,core,8000);
 assert.equal(ready(),true);
 global.document.visibilityState='hidden';assert.equal(ready(),false);
 global.document.visibilityState='visible';quiet=false;assert.equal(ready(),false);
 quiet=true;status.lastInteractionAgoMs=7999;assert.equal(ready(),false);
 status.lastInteractionAgoMs=9000;status.activeEditor=true;assert.equal(ready(),false);
 status.activeEditor=false;status.navigationQuietForMs=1;assert.equal(ready(),false);
 status.navigationQuietForMs=0;status.pageLeaving=true;assert.equal(ready(),false);
 status.pageLeaving=false;assert.equal(ready(),true);
});
