const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const log = fs.readFileSync(path.join(__dirname,'..','log.html'),'utf8');
const coreSource = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');
const journalSource = fs.readFileSync(path.join(__dirname,'..','task_mutation_journal.js'),'utf8');
function extract(name,next) {
  const a=log.indexOf('function '+name+'('),b=log.indexOf('function '+next+'(',a+1);
  return log.slice(a,b);
}
function harness({repeat=false, fail=false, input='2026-12-03', pending=true, legacy=false}={}) {
  const K='taskpoints_v1', J='taskpoints_pending_task_mutations_v1';
  const data=new Map();
  let renders=0,alerts=[],writes=0,answer=input,prefill;
  const storage={getItem:k=>data.get(k)??null,setItem(k,v){if(fail&&k===J)throw Error('quota');data.set(k,String(v));if(k===K)writes++;},removeItem:k=>data.delete(k),key:i=>[...data.keys()][i]??null,get length(){return data.size}};
  const quiet={log(){},warn(){},error(){},debug(){},info(){}};
  const win={localStorage:storage,console:quiet,location:{pathname:'/log.html'},setTimeout(){return 1},clearTimeout(){}};win.window=win;
  const core=new Function('window','localStorage','console',coreSource+';return window.TaskPointsCore;')(win,storage,quiet);
  const oldDate=new Date(2026,11,5,23,30).toISOString();
  const original=core.normalizeState({tasks:[{id:'task',title:'Task',status:'done',completedAtISO:oldDate,recurrence:{mode:repeat?'weekly':'none'},dueDateISO:'2026-12-12',counts:4}],completions:[{id:'completion',taskId:'task',title:'Task',source:'task',points:5,completedAtISO:oldDate,dayKey:'2026-12-05'},{id:'unrelated',source:'task',title:'Other',points:3,completedAtISO:oldDate}],habits:[],hourlyWage:32.7,takeHomeTaxPercent:22});
  data.set(K,JSON.stringify(original));
  if(!legacy)new Function('window','console',journalSource)(win,quiet);
  if(pending&&!legacy)data.set(J,JSON.stringify({schemaVersion:1,tasks:[original.tasks[0]],completionUpserts:[original.completions[0]],completionDeletes:[]}));
  const dateSource=extract('dateKey','todayKey')+extract('getCompletionDateKey','computePreviousDueDate');
  const context={TaskPointsCore:core,STORAGE_KEY:K,state:JSON.parse(JSON.stringify(original)),pageStateCache:null,pageStateCacheDirty:true,normalizeState:s=>s,prompt:(q,current)=>{prefill=current;return answer},alert:s=>alerts.push(s),render:()=>renders++,console:quiet};
  const edit=new Function('ctx','with(ctx){'+dateSource+extract('editCompletionDate','editSleepScore')+';return editCompletionDate;}')(context);
  const read=()=>core.readTaskPointsStoredState(K,null);
  return {core,context,edit,read,data,original,alerts,setInput:v=>answer=v,get prefill(){return prefill},get renders(){return renders},get writes(){return writes}};
}
test('First date edit supersedes an older pending completion and task upsert; no full save needed',()=>{
  const h=harness();h.edit('completion');
  assert.equal(h.alerts.length,0);assert.equal(h.renders,1);assert.equal(h.writes,0);assert.equal(h.prefill,'2026-12-05');
  const row=h.read().completions.find(c=>c.id==='completion');
  assert.equal(row.dayKey,'2026-12-03');assert.equal(row.completedAtISO,new Date(2026,11,3,12).toISOString());
  assert.equal(row.points,5);assert.equal(h.read().tasks[0].completedAtISO,row.completedAtISO);
  assert.equal(h.context.state.completions[0].completedAtISO,row.completedAtISO);
  assert.equal(h.read().completions.length,2);assert.equal(h.read().hourlyWage,32.7);
  assert.equal(h.core.flushPendingTaskMutations(),true);
  const saved=h.read();assert.equal(saved.completions[0].completedAtISO,row.completedAtISO);
  assert.equal(h.core.readPendingTaskMutations().record.completionUpserts.length,0);
  // An old page saves after journal compaction. Keep only the edited date.
  const stale=JSON.parse(JSON.stringify(h.original));stale.completions[0].points=8;
  h.core.saveStateSnapshot(stale,{immediateWrite:true});
  const after=h.read();assert.equal(after.completions[0].completedAtISO,row.completedAtISO);
  assert.equal(after.completions[0].dayKey,'2026-12-03');assert.equal(after.completions[0].points,8);
  assert.equal(after.tasks[0].completedAtISO,row.completedAtISO);
});
test('Recurring task keeps its next due date, completion marker, count and recurrence',()=>{
  const h=harness({repeat:true});h.edit('completion');
  assert.equal(h.alerts.length,0);assert.deepEqual(h.read().tasks[0],h.original.tasks[0]);
  assert.equal(h.read().completions[0].dayKey,'2026-12-03');
});
test('Failed journal write does not move or duplicate the row in the UI',()=>{
  const h=harness({fail:true});h.edit('completion');
  assert.equal(h.alerts.length,1);assert.equal(h.renders,0);assert.equal(h.context.state.completions[0].completedAtISO,h.original.completions[0].completedAtISO);
  assert.equal(h.read().completions[0].completedAtISO,h.original.completions[0].completedAtISO);
});
test('Reject impossible dates, allow cancellation, and subsequent edits replace earlier pending dates',()=>{
  const h=harness({input:'2026-02-30'});h.edit('completion');assert.equal(h.alerts.length,1);assert.equal(h.renders,0);
  h.setInput(null);h.edit('completion');assert.equal(h.renders,0);
  h.setInput('2026-12-03');h.edit('completion');h.setInput('2026-12-04');h.edit('completion');
  assert.equal(h.read().completions[0].dayKey,'2026-12-04');assert.equal(h.read().completions.length,2);
});
test('Verified legacy fallback saves the moved completion and linked task',()=>{
  const h=harness({legacy:true,pending:false});h.edit('completion');
  assert.equal(h.alerts.length,0);assert.equal(h.read().completions[0].dayKey,'2026-12-03');
  assert.equal(h.read().tasks[0].completedAtISO,h.read().completions[0].completedAtISO);
});
test('An explicit destructive restore is not overridden by the stale-date guard',()=>{
  const h=harness();h.edit('completion');assert.equal(h.core.flushPendingTaskMutations(),true);
  h.core.saveStateSnapshot(h.original,{immediateWrite:true,allowDestructiveOverwrite:true});
  assert.equal(h.read().completions[0].completedAtISO,h.original.completions[0].completedAtISO);
});

test('date edit records native prompt separately from applying the durable change',()=>{
 const h=harness(),spans=[];
 h.context.window={TaskPointsPerf:{span(name){spans.push('start:'+name);return ()=>spans.push('end:'+name);}}};
 h.edit('completion');
 assert.deepEqual(spans,['start:log.prompt.date','end:log.prompt.date','start:log.dateEdit.apply','end:log.dateEdit.apply']);
 assert.equal(h.read().completions[0].dayKey,'2026-12-03');
 spans.length=0;h.setInput(null);h.edit('completion');
 assert.deepEqual(spans,['start:log.prompt.date','end:log.prompt.date']);
});
