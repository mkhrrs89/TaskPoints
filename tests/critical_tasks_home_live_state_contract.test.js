const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const toolbar = fs.readFileSync('toolbar.js', 'utf8');
const targeted = fs.readFileSync('home_targeted_render_control.js', 'utf8');

function between(source, startNeedle, endNeedle) {
  const start = source.indexOf(startNeedle);
  assert.notEqual(start, -1, `missing ${startNeedle}`);
  const end = source.indexOf(endNeedle, start + startNeedle.length);
  assert.notEqual(end, -1, `missing ${endNeedle}`);
  return source.slice(start, end);
}

test('Critical Tasks queued Home refresh prefers live state and preserves stored fallback', () => {
  const body = between(toolbar, 'function ensureCriticalTasksIsland', 'function getCriticalDueList');
  assert.match(body, /TaskPointsHomeLiveState\?\.getState\?\.\(\)/);
  assert.match(body, /updateCriticalTasksIsland\(liveState\)/);
  assert.match(body, /return updateCriticalTasksIsland\(\)/);
  assert.match(body, /updateCriticalTasksIslandFromBestState\(\)/);
});

test('targeted task refresh passes live Home state through renderTasks without a second island call', () => {
  assert.match(targeted, /TaskPointsHomeLiveState\?\.getState\?\.\(\)/);
  assert.match(targeted, /global\.renderTasks\(liveState && typeof liveState === 'object' \? liveState : null\)/);
  const start = targeted.indexOf('function targetedScheduleRender');
  const end = targeted.indexOf('function targetedAnimateTaskCompletion', start);
  const body = targeted.slice(start, end);
  assert.doesNotMatch(body, /global\.updateCriticalTasksIsland/);
});


test('startup, load and visibility retries share one queued island refresh and prefer live state', () => {
  const vm = require('node:vm');
  const frames = [], timers = [], updates = [], winEvents = {}, docEvents = {};
  const island = {style:{},dataset:{bound:'1'},querySelector:()=>true};
  const live = {tasks:[{id:'new'}]};
  const window = {
    matchMedia:()=>({matches:false}),
    addEventListener:(name,fn)=>{winEvents[name]=fn;}
  };
  const document = {
    visibilityState:'visible',
    getElementById:()=>island,
    addEventListener:(name,fn)=>{docEvents[name]=fn;}
  };
  const ctx = vm.createContext({window,document,STORAGE_KEY_FALLBACK:'taskpoints_v1',
    requestAnimationFrame:fn=>frames.push(fn),setTimeout:fn=>timers.push(fn),
    updateCriticalTasksIsland:state=>updates.push(state)});
  vm.runInContext(between(toolbar,'function ensureCriticalTasksIsland','function getCriticalDueList'),ctx);
  ctx.ensureCriticalTasksIsland();
  assert.deepEqual(updates,[undefined],'early boot retains fallback');
  window.TaskPointsHomeLiveState = {getState:()=>live};
  winEvents.load(); winEvents.pageshow(); docEvents.visibilitychange(); timers.shift()();
  assert.equal(frames.length,1);
  frames.shift()();
  assert.deepEqual(updates,[undefined,live]);
  winEvents.storage({key:'taskpoints_v1'});
  assert.equal(frames.length,1);
  frames.shift()();
  assert.deepEqual(updates,[undefined,live,live],'later storage changes still refresh');
});


test('critical island uses only task projection or task journal overlay and retains full fallback', () => {
  const vm = require('node:vm');
  const due = {id:'critical',importance:'Critical',dueDateISO:'2026-12-01'};
  const urgent = {...due,id:'urgent',importance:'Urgent'};
  let projected = 0, overlaid = 0, full = 0, raw = 'saved';
  const core = {
    readTaskPointsStoredUiFields(fields) {
      assert.equal(JSON.stringify(fields),'["tasks"]');
      projected++; return {tasks:[due,urgent]};
    },
    getPendingTaskUiList(tasks) {overlaid++; return tasks.concat(due); }
  };
  const ctx=vm.createContext({
    window:{TaskPointsCore:core},localStorage:{getItem:()=>raw},STORAGE_KEY_FALLBACK:'taskpoints_v1',
    todayKeyFallback:()=> '2026-12-14',loadRawStateFallback:()=>{full++;return {tasks:[due]};}
  });
  vm.runInContext(between(toolbar,'function getCriticalDueList','const CRITICAL_ISLAND_NAV_INTENT_KEY'),ctx);
  const ids = value => Array.from(value,t=>t.id);
  assert.deepEqual(ids(ctx.getCriticalDueList()),['critical']);
  assert.equal(projected,1);
  assert.deepEqual(ids(ctx.getCriticalDueList({tasks:[urgent]})),['critical']);
  assert.equal(overlaid,1);
  raw=null;
  assert.deepEqual(ids(ctx.getCriticalDueList()),[]);
  assert.equal(projected,1);
  raw='saved'; delete core.readTaskPointsStoredUiFields;
  assert.deepEqual(ids(ctx.getCriticalDueList()),['critical']);
  assert.equal(full,1);
});
