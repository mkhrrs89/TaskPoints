const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const journal = fs.readFileSync(path.join(__dirname, '..', 'task_mutation_journal.js'), 'utf8');
const start = home.indexOf('function addTask(){');
const end = home.indexOf('function setDueToday()', start);
const notesStart = home.indexOf('function normalizeTaskNotes(value) {');
const notesEnd = home.indexOf('\n}', notesStart) + 2;
assert.ok(notesStart >= 0 && notesEnd > notesStart, 'task notes normalizer must exist');
const source = home.slice(notesStart, notesEnd) + '\n' + home.slice(start, end);
function harness({fail=false, legacy=false, stale=false, failSave=false, scheduleThrows=false}={}) {
  const events=[], frames=[], records=new Map();
  let id=0, writes=0;
  const state={tasks:[{id:'old',title:'Old'}],completions:[{id:'existing',points:12}],goldLedger:[{id:'gold'}]};
  const fields=Object.fromEntries(Object.entries({titleInput:'New task',pointsInput:'4.5',dueDateInput:'2026-12-05',importanceInput:'Critical',repeatInput:'custom',repeatCustomCount:'2',repeatCustomUnit:'week',tagsInput:'Work, Home'}).map(([k,value])=>[k,{value}]));
  fields.taskNotesInput = {value:'Buy ingredients\nCook dinner'};
  fields.taskNotesChecklistInput = {checked:true};
  const storage={getItem:k=>records.get(k)??null,setItem(k,v){if(fail)throw Error('quota');records.set(k,String(v));writes++;events.push('journal');},removeItem:k=>records.delete(k)};
  const quiet={warn(){},error(){},log(){}};
  const core={STORAGE_KEY:'taskpoints_v1',loadAppState:()=>({state}),saveStateSnapshot:()=>{throw Error('unexpected full save');},readTaskPointsStoredState:()=>state};
  const win={TaskPointsCore:core,localStorage:storage,console:quiet,document:{readyState:'loading',addEventListener(){}},addEventListener(){},setTimeout(){if(scheduleThrows && writes>0)throw Error('timer');return 1;},clearTimeout(){},requestAnimationFrame(fn){frames.push(fn);}};
  if(!legacy)new Function('window','console',journal)(win,quiet);
  const add=new Function('state','$','crypto','window','readHomeStateRevision','loadedStateRevision','markHomeStateRevisionCurrent','save','clearForm','closeAddTaskModal','renderTasks','getTaskCardLayoutStateInput','alert','console',source+';return addTask;')(state,k=>fields[k],{randomUUID:()=> 'new-'+(++id)},win,()=>stale?'newer':'rev1','rev1',()=>events.push('revision'),()=>{events.push('full-save');return !failSave},()=>{events.push('clear');fields.titleInput.value=''},()=>events.push('close'),input=>{events.push('render');assert.equal(input,stale?null:state)},()=>stale?null:state,()=>events.push('alert'),quiet);
  return {add,state,fields,records,events,frames,core,get writes(){return writes}};
}
test('Create durably journals all task fields and closes before deferred list rendering',()=>{
  const h=harness();h.add();
  assert.deepEqual(h.events,['journal','revision','clear','close']);
  assert.equal(h.writes,1);
  const task=h.state.tasks[0];
  assert.equal(task.title,'New task');assert.equal(task.points,4.5);assert.equal(task.importance,'Critical');assert.equal(task.dueDateISO,'2026-12-05');
  assert.deepEqual(task.recurrence,{mode:'custom',customCount:2,customUnit:'week'});
  assert.deepEqual(task.tags,['Work','Home']);
  assert.equal(task.notes,'Buy ingredients\nCook dinner');
  assert.equal(task.notesMode,'checklist');
  assert.deepEqual(task.notesCheckedLines,[]);
  const saved=h.core.applyPendingTaskMutations({tasks:[{id:'old'}],completions:[]});
  assert.equal(saved.tasks.find(t=>t.id===task.id).title,'New task');
  assert.equal(h.state.completions[0].points,12);assert.equal(h.state.goldLedger[0].id,'gold');
  h.frames.shift()();assert.equal(h.events.includes('render'),false);
  h.frames.shift()();assert.equal(h.events.at(-1),'render');
});
test('Journal failure preserves the form and does not create a phantom task or run a full save',()=>{
  const h=harness({fail:true});h.add();
  assert.deepEqual(h.events,['alert']);assert.equal(h.state.tasks.length,1);assert.equal(h.fields.titleInput.value,'New task');assert.equal(h.frames.length,0);
});
test('Stale Home revision is not acknowledged; critical island can read fresh storage',()=>{
  const h=harness({stale:true});h.add();assert.deepEqual(h.events,['journal','clear','close']);h.frames.shift()();h.frames.shift()();assert.equal(h.events.at(-1),'render');
});
test('Legacy save fallback keeps form when persistence is not confirmed',()=>{
  const h=harness({legacy:true,failSave:true});h.add();assert.deepEqual(h.events,['full-save','alert']);assert.equal(h.state.tasks.length,1);assert.equal(h.fields.titleInput.value,'New task');
});
test('Timer failure after durable write does not invite duplicate creation or strand scheduler',()=>{
  const h=harness({scheduleThrows:true});h.add();assert.equal(h.writes,1);assert.equal(h.state.tasks.length,2);assert.equal(h.events.includes('alert'),false);assert.equal(h.events.at(-1),'close');assert.equal(h.core.getTaskMutationJournalStatus().compactionScheduled,false);
});
test('Several rapid additions replay with unique IDs and preserve existing tasks',()=>{
  const h=harness();h.add();h.fields.titleInput.value='Second';h.add();
  assert.equal(h.writes,2);
  const saved=h.core.applyPendingTaskMutations({tasks:[{id:'old'}],completions:[]});
  assert.equal(saved.tasks.length,3);
  assert.equal(saved.tasks.find(t=>t.id==='new-2').title,'Second');
  assert.equal(saved.tasks.find(t=>t.id==='new-1').title,'New task');
});
