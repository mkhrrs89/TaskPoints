const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'performance_diagnostics.js'), 'utf8');

function storage(seed = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem(key) { return map.has(String(key)) ? map.get(String(key)) : null; },
    setItem(key, value) { map.set(String(key), String(value)); },
    removeItem(key) { map.delete(String(key)); },
    dump() { return Object.fromEntries(map); }
  };
}

function run(search = '', seed = {}) {
  const sessionStorage = storage(seed);
  let clock = 10;
  const listeners = new Map();
  const document = {
    title: 'TaskPoints',
    readyState: 'loading',
    body: null,
    addEventListener(name, fn) { listeners.set(name, fn); },
    getElementById() { return null; }
  };
  const context = {
    window: null,
    globalThis: null,
    location: { search, pathname: '/index.html', origin: 'https://taskpoints.test', href: `https://taskpoints.test/index.html${search}` },
    sessionStorage,
    document,
    navigator: { userAgent: 'test', hardwareConcurrency: 4 },
    performance: { now: () => (clock += 5), timeOrigin: 1000, getEntriesByType: () => [] },
    URLSearchParams,
    URL,
    JSON,
    Set,
    Map,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Object,
    Array,
    Promise,
    Error,
    console,
    setTimeout: () => 1,
    addEventListener() {},
    requestAnimationFrame: () => 1
  };
  context.window = context;
  context.globalThis = context;
  vm.runInNewContext(SOURCE, context, { filename: 'performance_diagnostics.js' });
  return { context, sessionStorage, listeners };
}

test('diagnostics stay completely dormant by default', () => {
  const { context, sessionStorage } = run('');
  assert.equal(context.TaskPointsPerf, undefined);
  assert.equal(sessionStorage.getItem('tp_perf_trace_enabled_v1'), null);
});

test('perf=1 enables a session trace and exposes report controls', () => {
  const { context, sessionStorage } = run('?perf=1');
  assert.equal(sessionStorage.getItem('tp_perf_trace_enabled_v1'), '1');
  assert.equal(context.TaskPointsPerf?.enabled, true);
  assert.equal(typeof context.TaskPointsPerf.buildReport, 'function');
  context.TaskPointsPerf.mark('test.mark', { ok: true });
  context.TaskPointsPerf.duration('test.duration', 123.4);
  context.TaskPointsPerf.recordBundleReady();
  const report = context.TaskPointsPerf.buildReport();
  assert.equal(report.currentPath, '/index.html');
  assert.ok(report.eventCount >= 4);
  assert.ok(report.topDurations.some((row) => row.name === 'test.duration'));
  assert.ok(report.topDurations.some((row) => row.name === 'core.bundle.evaluate'));
});

test('loadAppState trace records options and caller information only while tracing is enabled', () => {
  const { context } = run('?perf=1');
  context.TaskPointsCore = {
    loadAppState(options = {}) { return { state: {}, options }; }
  };
  context.TaskPointsPerf.installHooks();

  vm.runInNewContext(`
    globalThis.invokeLoadAppStateFromVm = function invokeLoadAppStateFromVm() {
      return TaskPointsCore.loadAppState({ syncDerived: true, persistSync: false, preloadedState: { tasks: [] } });
    };
  `, context);

  const result = context.invokeLoadAppStateFromVm();
  assert.deepEqual(result.state, {});
  const report = context.TaskPointsPerf.buildReport();
  const event = report.pages.flatMap((page) => page.events || []).find((row) => row.name === 'core.loadAppState');
  assert.ok(event, 'expected a core.loadAppState duration event');
  assert.equal(event.detail?.syncDerived, true);
  assert.equal(event.detail?.persistSync, false);
  assert.equal(event.detail?.hasPreloadedState, true);
  assert.match(String(event.detail?.caller || event.detail?.stack || ''), /invokeLoadAppStateFromVm|evalmachine/);
});

test('perf=0 disables tracing for the session', () => {
  const { context, sessionStorage } = run('?perf=0', { tp_perf_trace_enabled_v1: '1' });
  assert.equal(context.TaskPointsPerf, undefined);
  assert.equal(sessionStorage.getItem('tp_perf_trace_enabled_v1'), null);
});


function journalCacheHarness(search = '?perf=1') {
  const {context}=run(search);
  const key='taskpoints_v1', journal='taskpoints_pending_task_mutations_v1';
  const initial={tasks:[{id:'t',title:'Original',nested:{value:1}}],inboxMessages:[{id:'i'}],
    completions:Array.from({length:1000},(_,i)=>({id:'c'+i}))};
  const local=storage({[key]:JSON.stringify(initial)});
  const externalSet=local.setItem.bind(local),externalRemove=local.removeItem.bind(local);
  let reads=0;
  const core={STORAGE_KEY:key,readTaskPointsStoredState(k=key,fallback={}){
    reads++;try{return JSON.parse(local.getItem(k))||fallback;}catch(_){return fallback;}
  },loadAppState(){return {state:core.readTaskPointsStoredState()};}};
  context.localStorage=local;context.TaskPointsCore=core;
  for(const file of ['task_mutation_journal.js','state_hot_cache.js']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
  }
  const cachedReader=core.readTaskPointsStoredState;
  context.TaskPointsPerf?.recordBundleReady();
  return {context,core,local,key,journal,initial,externalSet,externalRemove,cachedReader,get reads(){return reads;}};
}
const plain=value=>JSON.parse(JSON.stringify(value));

test('production journal/cache/trace order permits narrow copies with pending tasks intact',()=>{
  const h=journalCacheHarness(),{core,context}=h;
  assert.notEqual(core.readTaskPointsStoredState,h.cachedReader);
  assert.equal(context.TaskPointsPerf.isTransparentStoredStateReader(core.readTaskPointsStoredState,h.cachedReader),true);
  const record={schemaVersion:1,tasks:[{id:'t',title:'Pending',nested:{value:2}}],
    completionUpserts:[{id:'added'}],completionDeletes:['c0']};
  h.local.setItem(h.journal,JSON.stringify(record));
  const full=core.readTaskPointsStoredState();
  assert.equal(full.completions[0].id,'added');
  const copies=[];
  context.structuredClone=value=>{copies.push(Object.keys(value));return structuredClone(value);};
  const projected=core.readTaskPointsStoredUiFields(['tasks','inboxMessages']);
  assert.deepEqual(plain(projected),{tasks:plain(full.tasks),inboxMessages:plain(full.inboxMessages)});
  assert.deepEqual(copies,[['tasks','inboxMessages']]);
  projected.tasks[0].nested.value=99;
  assert.equal(core.readTaskPointsStoredUiFields(['tasks']).tasks[0].nested.value,2);
  assert.equal(h.reads,1);
  assert.equal(core.getStateHotCacheStatus().storedFieldTracedHits,2);
  assert.equal(h.local.getItem(h.journal),JSON.stringify(record));
});

test('traced projection revalidates external changes and preserves malformed journal bytes',()=>{
  const h=journalCacheHarness(),{core}=h;
  core.readTaskPointsStoredState();
  h.externalSet(h.journal,JSON.stringify({schemaVersion:1,tasks:[{id:'t',title:'External'}]}));
  assert.equal(core.readTaskPointsStoredUiFields(['tasks']).tasks[0].title,'External');
  h.externalSet(h.journal,'broken-json');
  assert.equal(core.readTaskPointsStoredUiFields(['tasks']).tasks[0].title,'Original');
  assert.equal(h.local.getItem(h.journal),'broken-json');
  h.externalSet(h.key,JSON.stringify({...h.initial,tasks:[{id:'new'}]}));
  assert.equal(core.readTaskPointsStoredUiFields(['tasks']).tasks[0].id,'new');
  h.externalRemove(h.key);
  assert.deepEqual(plain(core.readTaskPointsStoredUiFields(['tasks'])),{});
  assert.equal(h.reads,5);
});

test('unknown transforming wrappers remain authoritative even when traced',()=>{
  const h=journalCacheHarness(),{core,context}=h;
  core.readTaskPointsStoredState();
  const prior=core.readTaskPointsStoredState;
  let calls=0;
  core.readTaskPointsStoredState=(...args)=>{calls++;return {...prior(...args),inboxMessages:[{id:'changed'}]};};
  context.TaskPointsPerf.installHooks();
  assert.equal(context.TaskPointsPerf.isTransparentStoredStateReader(core.readTaskPointsStoredState,h.cachedReader),false);
  assert.deepEqual(plain(core.readTaskPointsStoredUiFields(['inboxMessages'])),{inboxMessages:[{id:'changed'}]});
  assert.equal(calls,1);
  h.externalSet(h.key,JSON.stringify({...h.initial,tasks:[{id:'fresh'}]}));
  assert.equal(core.readTaskPointsStoredUiFields(['tasks']).tasks[0].id,'fresh');
  assert.equal(h.reads,2);
  assert.equal(core.getStateHotCacheStatus().storedFieldHits,0);
});

test('journal-aware projections still work without tracing',()=>{
  const h=journalCacheHarness('');
  h.core.readTaskPointsStoredState();
  assert.deepEqual(plain(h.core.readTaskPointsStoredUiFields(['tasks'])),{tasks:h.initial.tasks});
  assert.equal(h.core.getStateHotCacheStatus().storedFieldHits,1);
  assert.equal(h.core.getStateHotCacheStatus().storedFieldTracedHits,0);
});
