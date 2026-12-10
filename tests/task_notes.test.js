const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const home = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const css = fs.readFileSync(path.join(__dirname,'..','styles.css'),'utf8');
const coreSource = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');
function section(source, start, end) {
  const a=source.indexOf(start),b=source.indexOf(end,a+start.length);
  assert.ok(a>=0&&b>a,start);
  return source.slice(a,b);
}
const escape = home.split('\n').find(line=>line.startsWith('function escapeHtml(s)'));
const helpers = section(home,'function normalizeTaskNotes(','function renderTasks(');
function setup(task={id:'t1',title:'Title',points:5}, options={}) {
  const state={tasks:[task]}, drafts=new Map(), writes=[];
  let renders=0, alerts=0;
  const ctx={state,taskNotesDrafts:drafts,
    assertTaskActionMutationWritable:()=>!options.blocked,
    TaskPointsCore:options.fallback?{}:{journalTaskMutation(m){if(options.fail)throw Error('quota');writes.push(JSON.parse(JSON.stringify(m)));}},
    readHomeStateRevision:()=>1,loadedStateRevision:1,markHomeStateRevisionCurrent(){},
    save:()=>!options.fail,renderTasks(){renders++},alert(){alerts++},console:{warn(){}}};
  const api=vm.runInNewContext(escape+'\n'+helpers+'\n({normalizeTaskNotes,taskNotesIndicator,renderTaskNotesPanel,saveTaskNotes,taskNoteLines,taskNoteCheckedLines,remapTaskNoteChecks,toggleTaskNoteLine})',ctx);
  return {api,state,drafts,writes,getRenders:()=>renders,getAlerts:()=>alerts};
}
test('optional creation field and inline actions are wired without altering existing buttons',()=>{
  assert.match(home,/<textarea id="taskNotesInput"[^>]*placeholder="Notes \(optional\)"/);
  assert.match(home,/notes: normalizeTaskNotes\(\$\('taskNotesInput'\)\?\.value\)/);
  assert.match(home,/if \(\$\('taskNotesInput'\)\) \$\('taskNotesInput'\)\.value=''/);
  assert.match(home,/escapeHtml\(t.title\)\}\$\{taskNotesIndicator\(t\)\}/);
  const expanded=section(home,'<div class="task-expanded-actions">','body.appendChild(card);');
  for(const action of ['wont-do','bump','edit','hide','delete'])assert.ok(expanded.includes('data-task-action="'+action+'"'));
  assert.ok(expanded.indexOf('renderTaskNotesPanel(t)')>expanded.indexOf('data-task-action="delete"'));
  assert.match(home,/case 'notes-save':[\s\S]*?saveTaskNotes\(id, input.value, mode\)/);
  assert.match(home,/if \(draft\) draft.text = input.value/);
  assert.match(css,/\.task-notes-text\{[^}]*white-space:pre-wrap/);
});
test('indicator only for nonblank notes; full note is escaped, multiline, and editable',()=>{
  const {api,drafts}=setup();
  assert.equal(api.taskNotesIndicator({}), '');
  assert.equal(api.taskNotesIndicator({notes:'  \n'}), '');
  const task={id:'t1',notes:'First\n<script>alert(1)</script>\n& "last"'};
  assert.match(api.taskNotesIndicator(task),/Has notes/);
  const view=api.renderTaskNotesPanel(task);
  assert.ok(view.includes('First\n&lt;script&gt;alert(1)&lt;/script&gt;\n&amp; &quot;last&quot;'));
  assert.ok(!view.includes('<script>'));
  drafts.set('t1',{text:'\nDraft </textarea>',mode:'text'});
  const edit=api.renderTaskNotesPanel(task);
  assert.ok(edit.includes('\n\nDraft &lt;/textarea&gt;'));
  assert.match(edit,/Save notes/);
  assert.match(edit,/Cancel/);
});
test('notes save journals full task, preserves unrelated fields, clears notes explicitly',()=>{
  const {api,state,drafts,writes,getRenders}=setup({id:'t1',title:'Title',points:5,recurrence:{mode:'weekly'},notes:'old',tags:['work']});
  drafts.set('t1','first\nsecond');
  assert.equal(api.saveTaskNotes('t1','first\nsecond'),true);
  assert.equal(writes[0].task.notes,'first\nsecond');
  assert.equal(writes[0].task.recurrence.mode,'weekly');
  assert.equal(writes[0].task.tags[0],'work');
  assert.equal(state.tasks[0].notes,'first\nsecond');
  assert.equal(drafts.has('t1'),false);
  assert.equal(api.saveTaskNotes('t1','  \n'),true);
  assert.equal(writes[1].task.notes,'');
  assert.equal(api.taskNotesIndicator(state.tasks[0]),'');
  assert.equal(getRenders(),2);
});
test('failed writes retain original task and unsaved draft; fallback and no-op are safe',()=>{
  for(const options of [{fail:true},{blocked:true},{fallback:true,fail:true}]){
    const h=setup({id:'t1',notes:'old'},options);
    h.drafts.set('t1','new');
    assert.equal(h.api.saveTaskNotes('t1','new'),false);
    assert.equal(h.state.tasks[0].notes,'old');
    assert.equal(h.drafts.get('t1'),'new');
    assert.equal(h.getRenders(),0);
  }
  const h=setup({id:'t1',notes:'old'},{fallback:true});
  assert.equal(h.api.saveTaskNotes('t1','new'),true);
  assert.equal(h.state.tasks[0].notes,'new');
  assert.equal(h.api.saveTaskNotes('t1','new'),true);
  assert.equal(h.writes.length,0);
});
test('real export snapshot plus shared normalization/compaction preserve exact task notes and legacy tasks',()=>{
  const note='\nline 1\nline 2 & <tag>\n';
  const state={tasks:[{id:'one',title:'One',notes:note,notesMode:'checklist',notesCheckedLines:[1]},{id:'two',title:'Two',notes:''},{id:'legacy',title:'Legacy'}],completions:[],notes:'global notes'};
  const ctx={state,flushPendingHabitSave(){},ensureUpcomingSchedule:()=>false,window:{TaskPointsCore:{flushPendingSaves(){}}},
    copyCurrentPaySettings:x=>x,loadProjectsFromStorage:()=>[],getCurrentNotesForExport:()=>state.notes,
    localStorage:{getItem:()=>null}};
  const exported=vm.runInNewContext(section(home,'function stripLegacyImageFields(','function isZipFile(')+'\n'+section(home,'function getTaskPointsExportSnapshot()','async function applyImportedState(')+'\ngetTaskPointsExportSnapshot()',ctx);
  const roundtrip=JSON.parse(JSON.stringify(exported));
  assert.equal(roundtrip.state.tasks[0].notes,note);
  assert.equal(roundtrip.state.tasks[0].notesMode,'checklist');
  assert.deepEqual(roundtrip.state.tasks[0].notesCheckedLines,[1]);
  assert.equal(roundtrip.state.notes,'global notes');
  const storage=new Map(),localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k),key:i=>Array.from(storage.keys())[i]||null,get length(){return storage.size}};
  const sandbox={localStorage,console:{warn(){},error(){},log(){}},setTimeout(){},clearTimeout(){}};
  sandbox.window=sandbox;sandbox.globalThis=sandbox;
  vm.runInNewContext(coreSource,sandbox);
  const core=sandbox.TaskPointsCore;
  const imported=core.normalizeImportedFullBackupState(roundtrip,{});
  assert.equal(imported.tasks[0].notes,note);
  assert.equal(imported.tasks[0].notesMode,'checklist');
  assert.deepEqual(Array.from(imported.tasks[0].notesCheckedLines),[1]);
  assert.equal(imported.tasks[1].notes,'');
  assert.equal(imported.tasks[2].notes,undefined);
  const compact=core.compactStateForLocalStorage?core.compactStateForLocalStorage(imported):vm.runInNewContext(section(coreSource,'  function stripRedundantFieldsForStorage(','  function inflateRedundantFieldsFromStorage(')+'\nstripRedundantFieldsForStorage(state)',{state:imported,getPlayerNameMapForStorage:()=>new Map()});
  assert.equal(compact.tasks[0].notes,note);
  const restored=core.normalizeImportedFullBackupState(compact,{}).tasks[0];
  assert.equal(restored.notes,note);
  assert.equal(restored.notesMode,'checklist');
  assert.deepEqual(Array.from(restored.notesCheckedLines),[1]);
});

test('checklist mode is optional, renders one accessible checkbox per nonblank line, and escapes text',()=>{
  const {api,drafts}=setup();
  const task={id:'t1',notes:'first\n\n<script> &\n last',notesMode:'checklist',notesCheckedLines:[1]};
  const markup=api.renderTaskNotesPanel(task);
  assert.equal((markup.match(/role="checkbox"/g)||[]).length,3);
  assert.equal((markup.match(/aria-checked="true"/g)||[]).length,1);
  assert.ok(markup.includes('&lt;script&gt; &amp;'));
  assert.equal((api.renderTaskNotesPanel({...task,notesMode:'text'}).match(/role="checkbox"/g)||[]).length,0);
  drafts.set('t1',{text:task.notes,mode:'checklist'});
  assert.match(api.renderTaskNotesPanel(task),/data-task-notes-mode[^>]*checked/);
  assert.match(home,/id="taskNotesChecklistInput"/);
  assert.match(home,/notesMode: \$\('taskNotesChecklistInput'\)\?\.checked/);
});
test('checkmarks save without any task completion, points, or additional tasks; failed save leaves state unchanged',()=>{
  const original={id:'t1',title:'Task',notes:'A\nB',notesMode:'checklist',notesCheckedLines:[],status:'active',points:7,recurrence:{mode:'weekly'}};
  const h=setup({...original});
  h.state.completions=[{id:'existing',points:10}];
  const before=JSON.stringify(h.state.completions);
  assert.equal(h.api.toggleTaskNoteLine('t1',1),true);
  assert.deepEqual(h.writes[0].task.notesCheckedLines,[1]);
  assert.equal(h.state.tasks[0].points,7);
  assert.equal(h.state.tasks[0].status,'active');
  assert.equal(h.state.tasks[0].completedAtISO,undefined);
  assert.equal(h.state.tasks.length,1);
  assert.equal(JSON.stringify(h.state.completions),before);
  assert.equal(h.getRenders(),0);
  assert.equal(h.api.toggleTaskNoteLine('t1',1),false);
  assert.deepEqual(h.writes[1].task.notesCheckedLines,[]);
  assert.equal(h.api.toggleTaskNoteLine('t1',-1),null);
  assert.equal(h.api.toggleTaskNoteLine('t1',2),null);
  const fail=setup({...original},{fail:true});
  assert.equal(fail.api.toggleTaskNoteLine('t1',0),null);
  assert.deepEqual(fail.state.tasks[0].notesCheckedLines,[]);
  assert.equal(fail.getRenders(),0);
});
test('editing, reordering, duplicate lines, mode changes and clearing preserve only matching checkmarks',()=>{
  const h=setup({id:'t1',notes:'A\nB\nA\nC',notesMode:'checklist',notesCheckedLines:[0,2,3]});
  assert.equal(h.api.saveTaskNotes('t1','C\nA\nnew\nA','checklist'),true);
  assert.deepEqual(h.writes[0].task.notesCheckedLines,[0,1,3]);
  assert.equal(h.api.saveTaskNotes('t1','C\nA\nnew\nA','text'),true);
  assert.deepEqual(h.writes[1].task.notesCheckedLines,[0,1,3]);
  assert.equal(h.api.saveTaskNotes('t1','C\nA\nnew\nA','checklist'),true);
  assert.deepEqual(h.writes[2].task.notesCheckedLines,[0,1,3]);
  assert.equal(h.api.saveTaskNotes('t1','\n','checklist'),true);
  assert.deepEqual(h.writes[3].task.notesCheckedLines,[]);
});
