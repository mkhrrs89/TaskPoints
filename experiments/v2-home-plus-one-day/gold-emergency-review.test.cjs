'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../emergency_recovery_lock_authorization.js'),'utf8');
const lock='taskpoints_recovery_write_lock_v1',attempt='taskpoints_recovery_attempt_lock_v1';
function context(check){
  const contents=new Map([[lock,'original-generation'],[attempt,'unfinished-attempt']]);
  const writes=[];
  const storage={getItem:key=>contents.get(key)??null,
    setItem:(key,value)=>{writes.push(['set',key]);contents.set(key,value);},
    removeItem:key=>{writes.push(['remove',key]);contents.delete(key);}};
  const originalGet=storage.getItem;
  const originalRestore=async()=>{};
  const ctx=vm.createContext({localStorage:storage,restoreCandidate:originalRestore,
    isTaskPointsCollectionRecoveryHeld:check,console,crypto:{randomUUID:()=>'synthetic-token'}});
  ctx.window=ctx;
  vm.runInContext(source,ctx);
  return {ctx,storage,originalGet,originalRestore,writes,contents};
}
test('V2 recovery review keeps both locks visible and installs no legacy write authorization',()=>{
  const h=context(()=>true);
  assert.equal(h.storage.getItem, h.originalGet);
  assert.equal(h.storage.getItem(lock),'original-generation');
  assert.equal(h.storage.getItem(attempt),'unfinished-attempt');
  assert.equal(h.ctx.restoreCandidate,h.originalRestore);
  assert.equal(h.ctx.__taskPointsEmergencyRecoveryAuthorized,undefined);
  assert.deepEqual(h.writes,[]);
});
test('an unreadable ownership guard fails closed rather than hiding recovery locks',()=>{
  const h=context(()=>{throw Error('unreadable ownership evidence');});
  assert.equal(h.storage.getItem(lock),'original-generation');
  assert.equal(h.ctx.__taskPointsEmergencyRecoveryAuthorized,undefined);
  assert.deepEqual(h.writes,[]);
});
test('ordinary V1 emergency recovery retains its existing authorization and lock separation',()=>{
  const h=context(()=>false);
  assert.equal(h.ctx.__taskPointsEmergencyRecoveryAuthorized,true);
  assert.equal(h.storage.getItem(lock),null);
  assert.equal(h.storage.getItem(attempt),null);
  assert.notEqual(h.ctx.restoreCandidate,h.originalRestore);
  assert.equal(h.contents.get(lock),'original-generation');
  assert.equal(h.contents.get(attempt),'unfinished-attempt');
  assert.deepEqual(h.writes,[]);
});
