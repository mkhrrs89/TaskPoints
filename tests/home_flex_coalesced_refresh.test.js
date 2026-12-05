const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const fast = fs.readFileSync(path.join(__dirname,'..','flex_action_fast_path.js'),'utf8');
const src = home.slice(home.indexOf('let flexDependentRefreshTimer = null;'),home.indexOf('function logFlexCompletion(id)'));
function scheduler() {
  const timers=new Map(); let seq=0, renders=0, opts=null;
  const status={activeEditor:false,lastInteractionAgoMs:0};
  const schedule=new Function('window','setTimeout','clearTimeout','renderAll',src+';return scheduleFlexDependentRefresh;')(
    {TaskPointsCore:{getStorageMaintenanceIdleStatus:()=>status}},
    (cb,ms)=>{const id=++seq;timers.set(id,{cb,ms});return id},
    id=>timers.delete(id),o=>{renders++;opts=o});
  const tick=()=>{const [id,t]=timers.entries().next().value;timers.delete(id);t.cb();};
  return {schedule,timers,status,tick,get renders(){return renders},get opts(){return opts}};
}
test('Rapid add/remove requests keep one timer and perform no full refresh until quiet',()=>{
  const h=scheduler();
  for(let i=0;i<25;i++)h.schedule();
  assert.equal(h.renders,0);assert.equal(h.timers.size,1);
  h.tick();assert.equal(h.renders,0);assert.equal(h.timers.size,1);
  h.status.lastInteractionAgoMs=2400;h.status.activeEditor=true;
  h.tick();assert.equal(h.renders,0);
  h.status.activeEditor=false;h.tick();
  assert.equal(h.renders,1);assert.equal(h.timers.size,0);assert.equal(h.opts.preferCurrentTaskState,true);
});
test('Undo updates only the affected dot and disables minus when last use is removed',()=>{
  const children=[];let aria='',removed=0;const minus={disabled:false};
  const dots={querySelectorAll:()=>children.slice(),setAttribute(k,v){aria=v},remove(){removed++}};
  for(let i=0;i<2;i++)children.push({remove(){children.splice(children.indexOf(this),1)}});
  const row={querySelector:s=>s==='.flex-action-usage'?{querySelector:()=>dots}:minus};
  const start=fast.indexOf('function removeInstantDot('),end=fast.indexOf('function applyFlexHeaderPresentation(',start);
  const remove=new Function('findFlexRow','global',fast.slice(start,end)+';return removeInstantDot;')(()=>row,{isViewingFlexYesterday:()=>true});
  assert.equal(remove('a'),true);assert.equal(children.length,1);assert.equal(aria,'1 time used yesterday');assert.equal(minus.disabled,false);
  assert.equal(remove('a'),true);assert.equal(children.length,0);assert.equal(minus.disabled,true);assert.equal(removed,1);
  assert.equal(remove('a'),false);
});
test('Both real Home handlers schedule the shared refresh instead of rendering all per tap',()=>{
  const add=home.slice(home.indexOf('function logFlexCompletion(id)'),home.indexOf('function undoFlexCompletion(id)'));
  const undo=home.slice(home.indexOf('function undoFlexCompletion(id)'),home.indexOf('function saveFlexEdit('));
  for(const body of [add,undo]){
    assert.match(body,/scheduleFlexDependentRefresh\(\)/);
    assert.doesNotMatch(body,/scheduleRender\(renderAll\)/);
  }
  assert.ok(undo.indexOf('journalTaskMutation({ completionDeleteId: entry.id })')<undo.indexOf('removeInstantDot'));
  assert.match(fast,/if \(typeof global\.scheduleFlexDependentRefresh !== 'function'\) fullRenderRequested = true;/);
  assert.match(fast,/global\.scheduleFlexDependentRefresh\(\);/);
  assert.match(home,/renderTasks\(getTaskCardLayoutStateInput\(\)\)/);
});
