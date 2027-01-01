const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scoring_core.js'), 'utf8');
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));

function setup({name='Logging In', retired=false, category='habit', pathName='/index.html'} = {}) {
  let now = new Date(2027, 0, 1, 12).getTime();
  class TestDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(now); }
    static now() { return now; }
  }
  const makeStorage = () => {
    const map = new Map();
    return { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, String(value)), removeItem: key => map.delete(key) };
  };
  const localStorage = makeStorage(), sessionStorage = makeStorage();
  const listeners = {}, documentListeners = {}, timers = [];
  const document = {readyState:'loading', hidden:false, visibilityState:'visible',
    addEventListener: (name, fn) => (documentListeners[name] ||= []).push(fn)};
  const context = { localStorage, sessionStorage, Date:TestDate, document, location:{pathname:pathName},
    setTimeout(fn, delay) { timers.push({fn,delay}); return timers.length; }, clearTimeout() {},
    addEventListener(name, fn) { (listeners[name] ||= []).push(fn); },
    console:{warn(){},error(){},log(){}}, structuredClone:clone, crypto:{randomUUID:()=> 'test-id'} };
  context.window = context; context.globalThis = context;
  vm.runInNewContext(source, context);
  const core = context.TaskPointsCore;
  const seed = core.normalizeState({
    habits: [{id:'login', name, retired, category, pointsPerDay:2.5, doneKeys:['2026-12-31'], failedKeys:[], iceKeys:[]},
      {id:'other',name:'Other habit',pointsPerDay:1,doneKeys:[]}],
    completions: [{id:'prior',source:'habit',habitId:'login',dayKey:'2026-12-31',points:2.5},
      {id:'unrelated',source:'task',points:4}],
    tasks:[{id:'preserve-task',title:'Preserve'}],
    goldLedger:[{id:'preserve-gold',amount:12}]
  });
  localStorage.setItem(core.STORAGE_KEY, JSON.stringify(seed));
  const load = () => core.loadAppState({syncDerived:false,persistSync:false,scheduleHabitCompaction:false}).state;
  const day = () => core.todayKey();
  const current = () => localStorage.getItem(core.STORAGE_KEY);
  return {core, load, localStorage, sessionStorage, document, listeners, documentListeners, timers, current, day,
    advance: () => { now = new Date(2027, 0, 2, 12).getTime(); }};
}

test('first open credits the existing habit immediately, journals one full completion, and leaves the main snapshot unchanged', () => {
  const h = setup({name:'  LOGGING   IN  '});
  const before = h.current(), state = h.load();
  assert.equal(h.core.creditLoggingInHabit(state).status, 'completed');
  assert.equal(h.current(), before);
  const row = state.completions.find(c => c.habitId === 'login' && c.dayKey === h.day());
  assert.equal(row.points, 2.5); assert.equal(row.completionFraction, 1);
  assert.ok(state.habits[0].doneKeys.includes(h.day()));
  assert.equal(h.core.readPendingHabitDeltas().length, 1);
  assert.ok(state.completions.some(c => c.id === 'unrelated'));
  assert.equal(h.core.creditLoggingInHabit(state).status, 'already-complete');
  assert.equal(h.core.creditLoggingInHabit(h.load()).status, 'already-complete');
  assert.equal(h.core.readPendingHabitDeltas().length, 1);
});

test('new calendar day receives exactly one further completion, with no backfill', () => {
  const h = setup();
  assert.equal(h.core.creditLoggingInHabit().status, 'completed');
  assert.equal(h.core.creditLoggingInHabit().status, 'already-checked');
  h.advance();
  assert.equal(h.core.creditLoggingInHabit().status, 'completed');
  assert.deepEqual(Array.from(h.core.readPendingHabitDeltas(), d => d.dayKey), ['2027-01-01','2027-01-02']);
  assert.equal(h.load().completions.filter(c => c.habitId === 'login').length, 3);
});

test('missing, retired, vice, and ambiguous matching habits never create a completion', () => {
  for (const options of [{name:'Other'}, {retired:true}, {category:'vice'}]) {
    const h = setup(options);
    assert.equal(h.core.creditLoggingInHabit(h.load()).status, 'missing');
    assert.equal(h.core.readPendingHabitDeltas().length, 0);
  }
  const h = setup(), state = h.load();
  state.habits.push({...state.habits[0], id:'duplicate'});
  assert.equal(h.core.creditLoggingInHabit(state).status, 'ambiguous');
  assert.equal(h.core.readPendingHabitDeltas().length, 0);
});

test('no login writes during recovery, hidden launch, absent main state, or malformed journal', () => {
  for (const key of ['taskpoints_emergency_recovery_hold_v1','taskpoints_storage_guard_incident_v1','taskpoints_recovery_attempt_lock_v1']) {
    const h = setup(), state = h.load();
    h.localStorage.setItem(key,'{}');
    assert.equal(h.core.creditLoggingInHabit(state).status, 'protected');
    assert.equal(h.core.readPendingHabitDeltas().length, 0);
  }
  const h = setup(), state = h.load();
  h.document.hidden = true;
  assert.equal(h.core.creditLoggingInHabit(state).status,'hidden');
  h.document.hidden = false;
  h.localStorage.setItem(h.core.PENDING_HABIT_DELTAS_KEY, '{malformed');
  assert.equal(h.core.creditLoggingInHabit(state).status,'error');
  assert.equal(h.localStorage.getItem(h.core.PENDING_HABIT_DELTAS_KEY),'{malformed');
  h.localStorage.removeItem(h.core.STORAGE_KEY);
  assert.equal(h.core.creditLoggingInHabit(state).status,'protected');
});

test('opening a non-Home app page and foregrounding it the next day credits login; diagnostics do not', () => {
  const h = setup({pathName:'/gold_ledger.html'});
  h.document.readyState = 'complete';
  h.listeners.load[0]();
  h.timers.filter(t => t.delay === 0).at(-1).fn();
  assert.equal(h.core.readPendingHabitDeltas().length,1);
  h.advance();
  h.documentListeners.visibilitychange.at(-1)();
  h.timers.filter(t => t.delay === 0).at(-1).fn();
  assert.equal(h.core.readPendingHabitDeltas().length,2);
  const diagnostics = setup({pathName:'/storage_health.html'});
  assert.equal(diagnostics.listeners.load,undefined);
});

test('Home credits fresh state before first scoring and on storage refresh without a separate load', () => {
  assert.match(home,/if \(creditHomeLoginHabit\(\)\) markCompletionsDirty\(\);\s*\/\/ Paint the saved Home state first/);
  assert.match(home,/state = normalizeState\(load\(\)\);\s*creditHomeLoginHabit\(\);/);
  assert.match(home,/creditLoggingInHabit\?\.\(state\)/);
});

test('verified idle compaction retains the login completion across cold reload and preserves unrelated data', () => {
  const h = setup();
  const before = h.load();
  assert.equal(h.core.creditLoggingInHabit(before).status, 'completed');
  const job = h.timers.filter(t => t.delay === 3000).at(-1);
  assert.ok(job);
  job.fn();
  const after = h.load();
  assert.ok(after.habits[0].doneKeys.includes(h.day()));
  assert.ok(after.completions.some(c => c.habitId === 'login' && c.dayKey === h.day() && c.points === 2.5));
  assert.ok(after.tasks.some(t => t.id === 'preserve-task'));
  assert.ok(after.goldLedger.some(t => t.id === 'preserve-gold'));
  assert.ok(after.completions.some(c => c.id === 'unrelated'));
  assert.equal(h.core.readPendingHabitDeltas().length, 0);
  assert.equal(h.core.creditLoggingInHabit(after).status, 'already-complete');
});
