const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const source = html.slice(html.indexOf('function undoFlexCompletion('), html.indexOf('function saveFlexEdit('));
function harness({pending=false, malformed=false, journalFails=false}={}) {
  const state={completions:[
    {id:'new',flexId:'a',completedAtISO:'today'},
    {id:'other',flexId:'b',completedAtISO:'today'},
    {id:'old',flexId:'a',completedAtISO:'today'},
    {id:'yesterday',flexId:'a',completedAtISO:'yesterday'}
  ]};
  let day='today', dirty=0, renders=0, alerts=0, flushes=0;
  const deleted=[];
  const window={TaskPointsCore:{
    flushPendingFlexCompletions(){flushes++;throw Error('unexpected synchronous flush');},
    journalTaskMutation({completionDeleteId}){if(journalFails)throw Error('locked');deleted.push(completionDeleteId);}
  },TaskPointsFlexActionFastPath:{readJournalRecord:()=>({entries:pending?[{}]:[],malformed})}};
  const undo=new Function('state','window','dateKey','flexViewDateKey','markCompletionsDirty','__tpQueueTodayScoreDeltaToast','renderFlexActions','scheduleFlexDependentRefresh','renderAll','alert','console','let lastFlexCompletion=null;'+source+';return undoFlexCompletion;')(state,window,x=>x,()=>day,()=>dirty++,()=>{},()=>renders++,()=>{},()=>{},()=>alerts++,{warn(){}});
  return {state,undo,deleted,setDay:x=>day=x,stats:()=>({dirty,renders,alerts,flushes})};
}
test('undo removes one matching instance on the selected day only',()=>{
  const h=harness();h.undo('a');assert.deepEqual(h.deleted,['new']);assert.deepEqual(h.state.completions.map(x=>x.id),['other','old','yesterday']);h.undo('a');h.undo('a');assert.deepEqual(h.deleted,['new','old']);h.setDay('yesterday');h.undo('a');assert.deepEqual(h.deleted,['new','old','yesterday']);assert.equal(h.stats().dirty,3);
});
test('pending additions can be undone without synchronous flush; malformed journal or failed deletion preserves entries',()=>{
  const a=harness({pending:true});a.undo('a');assert.deepEqual(a.deleted,['new']);assert.equal(a.stats().flushes,0);
  for(const h of [harness({pending:true,malformed:true}),harness({journalFails:true})]){h.undo('a');assert.equal(h.state.completions.length,4);assert.equal(h.deleted.length,0);assert.equal(h.stats().alerts,1);}
});
test('red undo button is adjacent to checkmark and disabled with zero uses',()=>{assert.match(html,/data-act="flex-undo"[^\n]+usageCount[^\n]+\n\s*<button[^\n]+data-act="flex-do"/);});
