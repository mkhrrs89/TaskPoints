const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname,'..','recovery_hold_completion.js'),'utf8');
const PRIMARY='taskpoints_v1', HOLD='taskpoints_emergency_recovery_hold_v1', MODE='taskpoints_phase4_storage_mode_v1';
const hold=JSON.stringify({active:true,reason:'manual_emergency_recovery',enteredAtISO:'2026-12-13T02:54:04.000Z'});
function harness(){
 const rows=new Map([[PRIMARY,'exact current state'],[HOLD,hold],[MODE,'off'],['taskpoints_storage_data_loss_guard_v1',JSON.stringify({enabled:true,phase5bLiveBundleDisabled:true})],['taskpoints_pending_habit_deltas_v1','[]'],['taskpoints_pending_player_edits_v1','{"version":1,"edits":[]}'],['taskpoints_backup_latest','original rolling backup'],['taskpoints_recovery_write_lock_v1','previous committed lock']]);
 const context=vm.createContext({});vm.runInContext(source,context);
 const writes=[];const storage={getItem:k=>rows.get(k)??null,removeItem:k=>{writes.push(k);rows.delete(k)}};
 const locks={request:async(name,opts,fn)=>{assert.equal(name,'taskpoints_active_page_v1');assert.equal(opts.mode,'exclusive');assert.equal(opts.ifAvailable,true);return fn({});}};
 let reads=0;const options={storage,locks,verifySecondary:async raw=>{assert.equal(raw,'exact current state');reads++;return {verified:true,majorTotal:35781};},confirm:()=>true};
 const finish=()=>context.TaskPointsRecoveryHoldCompletion.finish(options);return {rows,writes,options,finish,reads:()=>reads};
}
test('verified current save: only removes original manual hold after consent and second verification',async()=>{
 const h=harness(),before=new Map(h.rows);before.delete(HOLD);const result=await h.finish();assert.equal(result.finished,true);assert.equal(h.reads(),2);assert.deepEqual(h.writes,[HOLD]);assert.deepEqual(h.rows,before);
});
test('cancel confirmation or another active page never changes protection',async()=>{
 let h=harness();h.options.confirm=()=>false;assert.equal((await h.finish()).cancelled,true);assert.deepEqual(h.writes,[]);h=harness();h.options.locks.request=async(_n,_o,f)=>f(null);await assert.rejects(h.finish(),/Another TaskPoints page/);assert.deepEqual(h.writes,[]);
});
test('every unsafe condition fails closed before removal',async()=>{
 for(const change of [h=>h.rows.set(MODE,'primary'),h=>h.rows.set(HOLD,'{bad'),h=>h.rows.set(HOLD,JSON.stringify({active:true,reason:'unknown',enteredAtISO:'2026-12-13T00:00:00Z'})),h=>h.rows.set('taskpoints_storage_guard_incident_v1','{}'),h=>h.rows.set('taskpoints_recovery_attempt_lock_v1','{}'),h=>h.rows.set('taskpoints_pending_inbox_state_v1','{}'),h=>h.rows.set('taskpoints_pending_player_edits_v1','[{"id":1}]'),h=>h.rows.set('taskpoints_storage_data_loss_guard_v1','{}'),h=>h.options.verifySecondary=async()=>({verified:false,majorTotal:35781}),h=>h.options.locks=null]){
  const h=harness();change(h);await assert.rejects(h.finish());assert.deepEqual(h.writes,[]);
 }
});
test('changes while confirming or verifying prevent unlocking a newer hold or save',async()=>{
 for(const change of [h=>h.rows.set(PRIMARY,'newer state'),h=>h.rows.set(HOLD,hold.replace('02:54','02:55')),h=>h.rows.set('taskpoints_pending_flex_order_v1','[1]')]){
  const h=harness();h.options.confirm=()=>{change(h);return true;};await assert.rejects(h.finish());assert.deepEqual(h.writes,[]);
 }
 const h=harness();let reads=0;h.options.verifySecondary=async()=>({verified:++reads===1,majorTotal:35781});await assert.rejects(h.finish(),/verification changed/);assert.deepEqual(h.writes,[]);
});

test('recognizes only the actual empty player journal envelope and preserves all bytes',async()=>{
 const key='taskpoints_pending_player_edits_v1';
 for (const raw of ['[]','{}','{"version":2,"edits":[]}','{"version":1,"edits":[],"unknown":true}','{"version":1,"edits":[{"playerId":"p1","patch":{"name":"new"}}]}']) {
  const h=harness();h.rows.set(key,raw);await assert.rejects(h.finish(),/player edit|Player edit/);assert.deepEqual(h.writes,[]);assert.equal(h.rows.get(key),raw);
 }
 const h=harness();await h.finish();assert.equal(h.rows.get(key),'{"version":1,"edits":[]}');assert.deepEqual(h.writes,[HOLD]);
});

test('completed secondary restore can finish only after confirmation and both exact verifications',async()=>{
 const restored={active:true,reason:'verified_secondary_post_restore_validation',restored:true,restoredAtISO:'2026-12-25T03:10:00Z'};
 const lockKey='taskpoints_recovery_write_lock_v1';
 const commit=JSON.stringify({active:true,reason:'verified_secondary_manual_restore',token:'restore1',committedAtMs:Date.parse(restored.restoredAtISO)-20});
 const h=harness();h.rows.set(HOLD,JSON.stringify(restored));h.rows.set(lockKey,commit);
 assert.equal((await h.finish()).finished,true);assert.equal(h.reads(),2);assert.deepEqual(h.writes,[HOLD]);
 for (const patch of [{restored:false},{restoredAtISO:null},{reason:'verified_secondary_restore_in_progress'}]){
   const blocked=harness();blocked.rows.set(HOLD,JSON.stringify({...restored,...patch}));
   await assert.rejects(blocked.finish());assert.deepEqual(blocked.writes,[]);
 }
 const changed=harness();changed.rows.set(HOLD,JSON.stringify(restored));
 await assert.rejects(changed.finish(),/completed restore/);
 changed.rows.set(lockKey,commit);
 changed.options.verifySecondary=async()=>({verified:false,majorTotal:36144});
 await assert.rejects(changed.finish());assert.deepEqual(changed.writes,[]);
});
