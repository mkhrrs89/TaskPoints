const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial).map(([key, value]) => [String(key), String(value)]));
  return {
    getItem(key) { return values.has(String(key)) ? values.get(String(key)) : null; },
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    key(index) { return Array.from(values.keys())[index] || null; },
    get length() { return values.size; }
  };
}

function installHarness() {
  const modulePath = path.resolve(__dirname, '../state_hot_cache.js');
  delete require.cache[modulePath];

  const storage = makeStorage({
    taskpoints_v1: JSON.stringify({ players: [{ id: 'p1', name: 'Alpha' }], completions: [{ id: 'c1', points: 1 }] }),
    taskpoints_state_revision_v1: 'rev-1',
    other_state: JSON.stringify({ value: 1 })
  });
  let readCalls = 0;
  const readsByKey = new Map();

  global.window = global;
  global.localStorage = storage;
  global.addEventListener = () => {};
  global.TaskPointsCore = {
    STORAGE_KEY: 'taskpoints_v1',
    PENDING_HABIT_DELTAS_KEY: 'taskpoints_pending_habit_deltas_v1',
    readTaskPointsStoredState(storageKey = 'taskpoints_v1', fallback = {}) {
      readCalls += 1;
      readsByKey.set(storageKey, (readsByKey.get(storageKey) || 0) + 1);
      const raw = storage.getItem(storageKey);
      if (!raw) return fallback;
      try { return JSON.parse(raw); }
      catch (_) { return fallback; }
    },
    loadAppState(options = {}) {
      return {
        state: this.readTaskPointsStoredState('taskpoints_v1', {}),
        options: { ...options }
      };
    }
  };

  const externalSet = storage.setItem.bind(storage);
  const externalRemove = storage.removeItem.bind(storage);
  require(modulePath);
  return {
    externalSet, externalRemove,
    core: global.TaskPointsCore,
    storage,
    get readCalls() { return readCalls; },
    readsFor(key) { return readsByKey.get(key) || 0; }
  };
}

test('repeated authoritative reads reuse one parse but return independent objects', () => {
  const harness = installHarness();
  const first = harness.core.readTaskPointsStoredState('taskpoints_v1', {});
  first.players[0].name = 'Mutated by caller';
  first.completions.push({ id: 'caller-only' });

  const second = harness.core.readTaskPointsStoredState('taskpoints_v1', {});
  assert.equal(harness.readsFor('taskpoints_v1'), 1);
  assert.equal(second.players[0].name, 'Alpha');
  assert.equal(second.completions.length, 1);
  assert.notEqual(second, first);
  assert.equal(harness.core.getStateHotCacheStatus().storedStateHits, 1);
  assert.equal(harness.core.getStateHotCacheStatus().storedStateMisses, 1);
});

test('authoritative writes and removes invalidate the cached state immediately', () => {
  const harness = installHarness();
  assert.equal(harness.core.readTaskPointsStoredState('taskpoints_v1', {}).players[0].name, 'Alpha');
  harness.storage.setItem('taskpoints_v1', JSON.stringify({ players: [{ id: 'p1', name: 'Beta' }] }));
  assert.equal(harness.core.readTaskPointsStoredState('taskpoints_v1', {}).players[0].name, 'Beta');
  assert.equal(harness.readsFor('taskpoints_v1'), 2);

  harness.storage.removeItem('taskpoints_v1');
  const firstFallback = { players: [{ id: 'fallback-a' }] };
  const secondFallback = { players: [{ id: 'fallback-b' }] };
  assert.deepEqual(harness.core.readTaskPointsStoredState('taskpoints_v1', firstFallback), firstFallback);
  assert.deepEqual(harness.core.readTaskPointsStoredState('taskpoints_v1', secondFallback), secondFallback);
  assert.equal(harness.readsFor('taskpoints_v1'), 4);
});

test('revision-token changes force a fresh authoritative read even without a tracked-key write', () => {
  const harness = installHarness();
  harness.core.readTaskPointsStoredState('taskpoints_v1', {});
  harness.storage.setItem('taskpoints_state_revision_v1', 'rev-2');
  harness.core.readTaskPointsStoredState('taskpoints_v1', {});
  assert.equal(harness.readsFor('taskpoints_v1'), 2);
});

test('non-authoritative storage keys always bypass the hot cache', () => {
  const harness = installHarness();
  assert.deepEqual(harness.core.readTaskPointsStoredState('other_state', {}), { value: 1 });
  assert.deepEqual(harness.core.readTaskPointsStoredState('other_state', {}), { value: 1 });
  assert.equal(harness.readsFor('other_state'), 2);
});

test('existing read-only loadAppState cache remains isolated from caller mutation', () => {
  const harness = installHarness();
  const first = harness.core.loadAppState({ syncDerived: false, persistSync: false });
  first.state.players[0].name = 'Changed';
  const second = harness.core.loadAppState({ syncDerived: false, persistSync: false });
  assert.equal(second.state.players[0].name, 'Alpha');
  assert.equal(harness.core.getStateHotCacheStatus().readOnlyHits, 1);
});

test('stored UI projections clone only selected fields and cannot mutate the full cache', () => {
  const h = installHarness();
  h.storage.setItem('taskpoints_v1', JSON.stringify({
    tasks:[{id:'t',nested:{title:'Original'}}], inboxMessages:[{id:'i'}],
    completions:Array.from({length:200},(_,id)=>({id})), goldLedger:[{amount:50}]
  }));
  h.core.readTaskPointsStoredState();
  const originalClone = global.structuredClone;
  const clonedKeys = [];
  try {
    global.structuredClone = value => { clonedKeys.push(Object.keys(value)); return originalClone(value); };
    const projection = h.core.readTaskPointsStoredUiFields(['tasks']);
    assert.deepEqual(clonedKeys,[['tasks']]);
    projection.tasks[0].nested.title = 'caller mutation';
    assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks','inboxMessages']),{
      tasks:[{id:'t',nested:{title:'Original'}}],inboxMessages:[{id:'i'}]
    });
    assert.equal(h.core.getStateHotCacheStatus().storedFieldHits,2);
    assert.equal(h.readsFor('taskpoints_v1'),1);
  } finally { global.structuredClone = originalClone; }
  assert.equal(h.core.readTaskPointsStoredState().tasks[0].nested.title,'Original');
  assert.throws(()=>h.core.readTaskPointsStoredUiFields(['goldLedger']),/Unsupported/);
});

test('stored UI projection invalidates on unnotified journal, primary, revision and removal changes', () => {
  const h = installHarness();
  h.storage.setItem('taskpoints_v1',JSON.stringify({tasks:[{id:'old'}]}));
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks']),{tasks:[{id:'old'}]});
  assert.equal(h.readCalls,1);
  h.externalSet('taskpoints_pending_task_mutations_v1','{"schemaVersion":1}');
  h.core.readTaskPointsStoredUiFields(['tasks']);
  assert.equal(h.readCalls,2,'journal change without storage event invalidates');
  h.externalSet('taskpoints_v1',JSON.stringify({tasks:[{id:'new'}]}));
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks']),{tasks:[{id:'new'}]});
  assert.equal(h.readCalls,3);
  h.externalSet('taskpoints_state_revision_v1','external-revision');
  h.core.readTaskPointsStoredUiFields(['tasks']);
  assert.equal(h.readCalls,4);
  h.externalRemove('taskpoints_v1');
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks']),{});
  assert.equal(h.readCalls,5);
});

test('stored UI projection never bypasses a later public reader wrapper', () => {
  const h = installHarness();
  h.core.readTaskPointsStoredState();
  const original = h.core.readTaskPointsStoredState;
  let calls = 0;
  h.core.readTaskPointsStoredState = (...args) => {
    calls++;
    return {...original(...args),tasks:[{id:'wrapper-task'}]};
  };
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks']),{tasks:[{id:'wrapper-task'}]});
  assert.equal(calls,1);
  assert.equal(h.core.getStateHotCacheStatus().storedFieldHits,0);
});

test('cold UI reads clone only allowed fields and reuse them without cloning historical state',()=>{
 const h=installHarness();
 h.storage.setItem('taskpoints_v1',JSON.stringify({tasks:[{id:'t'}],inboxMessages:[{id:'i'}],notes:'note',hourlyWage:20,completions:Array.from({length:1000},(_,id)=>({id})),goldLedger:[{amount:50}]}));
 const originalClone=global.structuredClone,keys=[];
 try {
  global.structuredClone=value=>{keys.push(Object.keys(value));return originalClone(value);};
  const first=h.core.readTaskPointsStoredUiFields(['tasks']);
  first.tasks[0].id='caller';
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['notes','hourlyWage']),{notes:'note',hourlyWage:20});
  assert.deepEqual(h.core.readTaskPointsStoredUiFields(['tasks']),{tasks:[{id:'t'}]});
  assert.equal(h.readCalls,1);
  assert.equal(h.core.getStateHotCacheStatus().storedFieldColdReads,1);
  assert.ok(keys.every(fields=>!fields.includes('completions')&&!fields.includes('goldLedger')));
 } finally {global.structuredClone=originalClone;}
 assert.equal(h.core.readTaskPointsStoredState().completions.length,1000);
 assert.equal(h.readCalls,2);
});
test('full reads and read-only loads revalidate unnotified changes including Inbox journal',()=>{
 const h=installHarness();
 h.core.readTaskPointsStoredState();
 h.externalSet('taskpoints_pending_inbox_state_v1','{"schemaVersion":1}');
 h.core.readTaskPointsStoredState();
 assert.equal(h.readCalls,2);
 const opts={syncDerived:false,persistSync:false};
 h.core.loadAppState(opts);
 h.externalSet('taskpoints_v1',JSON.stringify({players:[{id:'p1',name:'Fresh'}]}));
 assert.equal(h.core.loadAppState(opts).state.players[0].name,'Fresh');
 h.externalRemove('taskpoints_v1');
 assert.deepEqual(h.core.loadAppState(opts).state,{});
});
