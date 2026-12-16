const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');

function harness({unsupported=false,constructorFails=false}={}) {
 const data=new Map(),timers=new Map(),idle=new Map(),urls=new Map(),workers=[],marks=[];
 let id=0,failWrites=false;
 const storage={getItem:k=>data.get(k)??null,setItem(k,v){if(failWrites&&k==='taskpoints_v1')throw Error('quota');data.set(k,String(v));},removeItem:k=>data.delete(k),key:i=>[...data.keys()][i]??null,get length(){return data.size;}};
 const setTimeout=(fn,ms)=>{const key=++id;timers.set(key,{fn,ms});return key;},clearTimeout=key=>timers.delete(key);
 const win={setTimeout,clearTimeout,requestIdleCallback(fn){const key=++id;idle.set(key,fn);return key;},cancelIdleCallback:key=>idle.delete(key),TaskPointsPerf:{span(name,detail){return result=>marks.push({name,...detail,...result});}}};
 win.Blob=class{constructor(parts){this.source=parts.join('')}};
 win.URL={createObjectURL(blob){const url='blob:'+ ++id;urls.set(url,blob.source);return url;},revokeObjectURL:url=>urls.delete(url)};
 if(!unsupported)win.Worker=class {
  constructor(url){if(constructorFails)throw Error('CSP');this.source=urls.get(url);workers.push(this);}
  postMessage(raw){this.raw=raw;}
  terminate(){this.terminated=true;}
  finish(){const self={postMessage:message=>this.onmessage({data:message})};new Function('self',this.source)(self);self.onmessage({data:this.raw});}
 };
 new Function('window','localStorage','console','setTimeout','clearTimeout',source)(win,storage,{warn(){},error(){},debug(){},log(){}},setTimeout,clearTimeout);
 const core=win.TaskPointsCore;
 function save(label){
  const state=core.normalizeState({tasks:[{id:'task',title:label,note:'abcXYZ'.repeat(4000)}],completions:[{id:'done',title:'task',points:3,completedAtISO:'2026-12-16T12:00:00.000Z'}]});
  const result=core.saveStateSnapshot(state,{interactive:true,deferCompression:true,immediateWrite:true});
  assert.equal(result.deferredCompression,true);
  return data.get(core.STORAGE_KEY);
 }
 function runTimer(ms){const row=[...timers].find(([,v])=>v.ms===ms);assert.ok(row,'missing timer '+ms);timers.delete(row[0]);row[1].fn();}
 function start(){runTimer(2000);const key=[...idle.keys()].at(-1);assert.ok(key);const fn=idle.get(key);idle.delete(key);fn();}
 return {core,data,workers,urls,marks,save,start,runTimer,setFail:v=>failWrites=v,raw:()=>data.get(core.STORAGE_KEY)};
}
test('worker uses real shared codec and commits exactly the synchronous bytes',()=>{
 const h=harness(),raw=h.save('initial');h.start();
 assert.equal(h.workers.length,1);assert.equal(h.raw(),raw);assert.equal(h.core.getPendingInteractiveRecompressCount(),1);
 const expected=h.core.encodeTaskPointsStorageJson(raw);assert.notEqual(expected,raw);
 h.workers[0].finish();assert.equal(h.raw(),expected);
 assert.equal(h.core.getPendingInteractiveRecompressCount(),0);assert.equal(h.urls.size,0);assert.equal(h.workers[0].terminated,true);
 assert.deepEqual(h.core.parseTaskPointsStorageJson(h.raw(),{}),h.core.parseTaskPointsStorageJson(raw,{}));
});
test('external write and late worker cannot overwrite newer canonical bytes',()=>{
 const h=harness(),raw=h.save('initial');h.start();
 const latest=JSON.stringify({...JSON.parse(raw),external:'newer'});
 h.data.set(h.core.STORAGE_KEY,latest);h.workers[0].finish();
 assert.equal(h.raw(),latest);assert.equal(h.core.getPendingInteractiveRecompressCount(),0);assert.equal(h.urls.size,0);
});
test('new fast save cancels previous worker and only latest result wins',()=>{
 const h=harness();h.save('first');h.start();const old=h.workers[0];
 const latest=h.save('second');assert.equal(old.terminated,true);
 old.finish();assert.equal(h.raw(),latest);
 h.start();h.workers[1].finish();assert.equal(h.raw(),h.core.encodeTaskPointsStorageJson(latest));
});
test('worker errors retry through quiet scheduler and sync fallback retains exact bytes',()=>{
 const h=harness(),raw=h.save('initial');h.start();h.workers[0].onerror();
 assert.equal(h.raw(),raw);assert.equal(h.urls.size,0);
 h.start();assert.equal(h.workers.length,1);
 assert.equal(h.raw(),h.core.encodeTaskPointsStorageJson(raw));
});
test('wrong but valid compressed content cannot replace durable data',()=>{
 const h=harness(),raw=h.save('initial');h.start();
 h.workers[0].onmessage({data:{data:h.core.compressStorageString('wrong state')}});
 assert.equal(h.raw(),raw);h.start();assert.equal(h.raw(),h.core.encodeTaskPointsStorageJson(raw));
});
test('quota failure retains packed bytes and releases worker resources',()=>{
 const h=harness(),raw=h.save('initial');h.start();h.setFail(true);h.workers[0].finish();
 assert.equal(h.raw(),raw);assert.equal(h.urls.size,0);assert.equal(h.core.getPendingInteractiveRecompressCount(),0);
});
test('unsupported or blocked worker and explicit flush preserve synchronous fallback',()=>{
 for(const options of [{unsupported:true},{constructorFails:true},{}]){
  const h=harness(options),raw=h.save('initial');
  if(options.unsupported||options.constructorFails)h.start();else{h.start();h.core.flushPendingInteractiveRecompresses();}
  assert.equal(h.raw(),h.core.encodeTaskPointsStorageJson(raw));assert.equal(h.urls.size,0);
  assert.equal(h.core.getPendingInteractiveRecompressCount(),0);
 }
});
test('timed out worker cannot later replace the packed snapshot',()=>{
 const h=harness(),raw=h.save('initial');h.start();h.runTimer(15000);
 const worker=h.workers[0];assert.equal(worker.terminated,true);
 worker.finish();assert.equal(h.raw(),raw);h.start();assert.equal(h.raw(),h.core.encodeTaskPointsStorageJson(raw));
});
