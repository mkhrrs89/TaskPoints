const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'season_series_upset_notifications.js'), 'utf8');

function completedUpsetSeries() {
  const winners = ['underdog', 'favorite', 'underdog', 'underdog'];
  return {
    id: 'round_of_32_3',
    roundId: 'round_of_32',
    roundName: 'Round of 32',
    name: 'Match 3',
    playerAId: 'favorite',
    playerAName: 'Favorite Player',
    playerASeed: 5,
    playerBId: 'underdog',
    playerBName: 'Underdog Player',
    playerBSeed: 21,
    bestOf: 5,
    winsNeeded: 3,
    winsA: 1,
    winsB: 3,
    winnerId: 'underdog',
    loserId: 'favorite',
    status: 'complete',
    gameResults: winners.map((winnerId, index) => ({
      gameNumber: index + 1,
      dateKey: `2026-08-0${index + 4}`,
      winnerId
    }))
  };
}

function noChangeState() {
  return {
    players: [],
    inboxStartedDateKey: '2026-08-01',
    inboxMessages: [],
    inboxProcessedEventIds: {}
  };
}

function upsetState() {
  const series = completedUpsetSeries();
  return {
    players: [
      { id: 'favorite', name: 'Favorite Player' },
      { id: 'underdog', name: 'Underdog Player' }
    ],
    currentSeason: {
      id: 'season_2_august_2026',
      series: { [series.id]: series }
    },
    inboxStartedDateKey: '2026-08-01',
    inboxMessages: [],
    inboxProcessedEventIds: {}
  };
}

function loadHarness(initialState, options = {}) {
  const listeners = new Map();
  const timers = new Map();
  const loadCalls = [];
  const mergeCalls = [];
  const marks = [];
  const quietCallbacks = [];
  let nextTimerId = 1;
  let state = initialState;
  const idleStatus = options.idleStatus || null;
  const clock = options.clock || { value: new Date(2026, 7, 8, 6).getTime() };
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.value])); }
    static now() { return clock.value; }
  }
  const storage = new Map([['taskpoints_v1', JSON.stringify(initialState)], ['taskpoints_phase4_storage_mode_v1','off']]);

  const emit = (type, detail = {}) => {
    for (const listener of listeners.get(type) || []) listener({ type, detail });
  };

  const core = {
    loadAppState(loadOptions) {
      loadCalls.push(loadOptions);
      return { state: loadOptions?.preloadedState || state };
    },
    mergeAndSaveState(patch, saveOptions) {
      mergeCalls.push({ patch, options: saveOptions });
      state = { ...state, ...patch };
      if (options.emitRevisionDuringSave) {
        emit('taskpoints:state-revision', { revision: `self-${mergeCalls.length}` });
      }
      return { state };
    }
  };
  if (idleStatus) {
    core.getStorageMaintenanceIdleStatus = () => ({ ...idleStatus });
  }
  if (options.ordinaryQuiet) core.isStorageMaintenanceQuiet = () => options.ordinaryQuiet.value;
  if (options.captureQuietGates) {
    core.whenStorageMaintenanceQuiet = (run) => {
      quietCallbacks.push(run);
      return new Promise(() => {});
    };
  }

  const context = {
    window: null,
    globalThis: null,
    console,
    Date: TestDate,
    Math,
    Number,
    String,
    Array,
    Object,
    Set,
    Map,
    JSON,
    module: { exports: {} },
    document: { visibilityState: 'visible' },
    location: { pathname: options.pathname || '/season' },
    localStorage: options.exactStorage ? { getItem: key => storage.get(key) ?? null } : {},
    TaskPointsCore: core,
    ...(options.homeLiveState ? { TaskPointsHomeLiveState: { getState: () => options.homeLiveState } } : {}),
    TaskPointsPerf: {
      mark(name, detail) { marks.push({ name, detail }); }
    },
    TaskPointsInbox: {
      populate() {
        if (options.populateResult) return options.populateResult(state, storage);
        return { changed: false, addedMessages: [], updatedMessages: [] };
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    dispatchEvent(event) {
      emit(event.type, event.detail);
      return true;
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    setTimeout(callback, delay = 0) {
      const id = nextTimerId++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    }
  };
  context.window = context;
  context.globalThis = context;

  vm.runInNewContext(source, context, { filename: 'season_series_upset_notifications.js' });

  // Discard the module's one-time startup reconciliation. Each test below
  // exercises only the behavior it explicitly triggers.
  // Release the bootstrap waiter (or its fallback) before discarding the
  // reconciliation timer; the scheduler deliberately retains pending work.
  if (quietCallbacks.length) quietCallbacks.splice(0).forEach(callback => callback());
  else Array.from(timers.values()).forEach(timer => timer.callback());
  timers.clear();

  return {
    api: context.module.exports,
    populate: options => context.TaskPointsInbox.populate(options),
    storage,
    setState(next) { state = next; storage.set('taskpoints_v1',JSON.stringify(next)); },
    loadCalls,
    mergeCalls,
    marks,
    timers,
    quietCallbacks,
    idleStatus,
    emit,
    runOnlyTimer() {
      assert.equal(timers.size, 1);
      const [[id, timer]] = timers.entries();
      timers.delete(id);
      timer.callback();
      return timer;
    }
  };
}

test('an ordinary reconciliation check never persists derived-state sync', () => {
  const harness = loadHarness(noChangeState());
  const result = harness.api.reconcileStored({ now: new Date('2026-08-08T06:00:00-04:00') });

  assert.equal(result.changed, false);
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].syncDerived, true);
  assert.equal(harness.loadCalls[0].persistSync, false);
  assert.equal(harness.mergeCalls.length, 0);
});

test('a real upset persists once and its own state revision cannot queue another reconciliation', () => {
  const harness = loadHarness(upsetState(), { emitRevisionDuringSave: true });
  const result = harness.api.reconcileStored({ now: new Date('2026-08-08T06:00:00-04:00') });

  assert.equal(result.changed, true);
  assert.equal(result.addedMessages.length, 1);
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].persistSync, false);
  assert.equal(harness.mergeCalls.length, 1);
  assert.equal(harness.mergeCalls[0].options.savePath, 'season-series-upset-inbox');
  assert.equal(harness.mergeCalls[0].options.immediateWrite, true);
  assert.equal(harness.mergeCalls[0].patch.inboxMessages.length, 1);
  assert.equal(harness.timers.size, 0, 'the module must ignore the revision emitted by its own save');
});

test('rapid external state revisions coalesce into one delayed reconciliation', () => {
  const harness = loadHarness(noChangeState());

  harness.emit('taskpoints:state-revision', { revision: 'a' });
  harness.emit('taskpoints:state-revision', { revision: 'b' });
  harness.emit('taskpoints:state-revision', { revision: 'c' });

  assert.equal(harness.timers.size, 1);
  const timer = harness.runOnlyTimer();
  assert.equal(timer.delay, 100);
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].persistSync, false);
  assert.equal(harness.mergeCalls.length, 0);
});

test('Log reconciliation cannot execute a pre-scheduled callback before eight seconds quiet', () => {
  const idleStatus = {
    lastInteractionAgoMs: 2200,
    navigationQuietForMs: 0,
    pageLeaving: false,
    activeEditor: false
  };
  const harness = loadHarness(noChangeState(), { pathname: '/log', idleStatus });

  const first = harness.api.reconcileStored({ now: new Date('2026-08-08T06:00:00-04:00') });
  assert.equal(first, null);
  assert.equal(harness.loadCalls.length, 0, 'the expensive state load must not run while Log is active');
  assert.equal(harness.timers.size, 1);
  const pendingTimer = Array.from(harness.timers.values())[0];
  assert.equal(pendingTimer.delay, 250);
  assert.ok(harness.marks.some((mark) => mark.name === 'upset.logExecutionGuardDeferred'));

  idleStatus.lastInteractionAgoMs = 8000;
  harness.runOnlyTimer();
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].syncDerived, true);
  assert.equal(harness.loadCalls[0].persistSync, false);
  assert.ok(harness.marks.some((mark) => mark.name === 'upset.logExecutionGuardReleased'));
});


test('Home reconciliation skips derived sync while reusing the live Home state as preloaded input', () => {
  const liveState = noChangeState();
  const harness = loadHarness(liveState, { pathname: '/', homeLiveState: liveState });
  const result = harness.api.reconcileStored({ now: new Date('2026-08-08T06:00:00-04:00') });

  assert.equal(result.changed, false);
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].syncDerived, false);
  assert.equal(harness.loadCalls[0].persistSync, false);
  assert.equal(harness.loadCalls[0].preloadedState, liveState);
  assert.equal(harness.api.getReadHotpathStatus().homePreloadedReads, 1);
  assert.equal(harness.api.getReadHotpathStatus().persistedStateReads, 0);
});

test('Home revision bursts share one quiet waiter and cannot schedule stale duplicate checks', () => {
  const liveState = noChangeState();
  const harness = loadHarness(liveState, {
    pathname: '/',
    homeLiveState: liveState,
    captureQuietGates: true
  });

  harness.emit('taskpoints:state-revision', { revision: 'a' });
  harness.emit('taskpoints:state-revision', { revision: 'b' });
  harness.emit('taskpoints:state-revision', { revision: 'c' });
  assert.equal(harness.quietCallbacks.length, 1);
  assert.equal(harness.api.getReadHotpathStatus().quietRequestsCoalesced, 2);
  assert.equal(harness.timers.size, 0);
  const release = harness.quietCallbacks[0];
  release();
  assert.equal(harness.timers.size, 1, 'one quiet waiter schedules reconciliation');
  release();
  assert.equal(harness.timers.size, 1, 'repeated release cannot schedule another check');
  harness.runOnlyTimer();
  assert.equal(harness.loadCalls.length, 1);
  assert.equal(harness.loadCalls[0].preloadedState, liveState);
});

test('unchanged ordinary automatic checks skip exact same source but not explicit calls or changed journals',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true});
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  assert.equal(h.api.getReadHotpathStatus().unchangedChecksSkipped,1);
  h.storage.set('taskpoints_pending_player_edits_v1','changed');
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,2);
  h.api.reconcileStored({now:new Date('2026-08-08T06:00:00')});
  assert.equal(h.loadCalls.length,3);
  h.storage.set('taskpoints_phase4_storage_mode_v1','primary');
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,4);
});

test('ordinary automatic reconciliation rechecks quiet at execution and does not lose a queued check',()=>{
  const quiet={value:false};
  const h=loadHarness(noChangeState(),{ordinaryQuiet:quiet,captureQuietGates:true});
  h.emit('focus');
  assert.equal(h.quietCallbacks.length,1);
  h.quietCallbacks.shift()();h.runOnlyTimer();
  assert.equal(h.loadCalls.length,0);
  assert.equal(h.api.getReadHotpathStatus().ordinaryQuietDeferrals,1);
  assert.equal(h.quietCallbacks.length,1);
  quiet.value=true;
  h.quietCallbacks.shift()();h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
});

test('fresh unchanged Inbox population supplies the same state without a second load',()=>{
  const h=loadHarness(upsetState(),{exactStorage:true,
    populateResult:state=>({changed:false,skipped:false,seasonUpsetFreshRead:true,state})});
  const result=h.populate();
  assert.equal(h.loadCalls.length,0);
  assert.equal(h.mergeCalls.length,1);
  assert.equal(result.changed,true);
  assert.equal(result.addedMessages.length,1);
  assert.equal(h.api.getReadHotpathStatus().reusedPopulateReads,1);
});

test('Inbox population cannot reuse unverified or changed source and explicit force checks remain fresh',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true,
    populateResult:(state,storage)=>{
      storage.set('taskpoints_state_revision_v1','changed-during-populate');
      return {changed:false,skipped:false,seasonUpsetFreshRead:true,state};
    }});
  h.populate();
  assert.equal(h.loadCalls.length,1);
  assert.equal(h.api.getReadHotpathStatus().reusedPopulateReads,0);
  h.populate({force:true});
  assert.equal(h.loadCalls.length,2);
});

test('a changed source is checked again and a new upset is delivered after a no-op cache hit',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true});
  h.emit('focus');h.runOnlyTimer();
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  h.setState(upsetState());
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,2);
  assert.equal(h.mergeCalls.length,1);
  assert.equal(h.mergeCalls[0].patch.inboxMessages.length,1);
});

test('unchanged saved bytes do not suppress a newly revealable upset after the 5am rollover',()=>{
  const clock={value:new Date(2026,7,8,4,59).getTime()};
  const h=loadHarness(upsetState(),{exactStorage:true,clock});
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.mergeCalls.length,0);
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  clock.value=new Date(2026,7,8,5,1).getTime();
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,2);
  assert.equal(h.mergeCalls.length,1);
});

test('active recovery locks never authorize reuse of a prior automatic check',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true});
  h.emit('focus');h.runOnlyTimer();
  h.storage.set('taskpoints_recovery_attempt_lock_v1','active');
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,2);
  h.storage.delete('taskpoints_recovery_attempt_lock_v1');
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,3);
});

test('async Inbox population cannot bypass the authoritative load',async()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true,
    populateResult:state=>Promise.resolve({changed:false,skipped:false,seasonUpsetFreshRead:true,state})});
  await h.populate();
  assert.equal(h.loadCalls.length,1);
  assert.equal(h.api.getReadHotpathStatus().reusedPopulateReads,0);
});

test('Inbox journal changes invalidate an otherwise identical clean automatic check',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true});
  h.emit('focus');h.runOnlyTimer();
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  h.storage.set('taskpoints_pending_inbox_state_v1','{"schemaVersion":2,"inboxMessages":[]}');
  h.emit('focus');h.runOnlyTimer();
  assert.equal(h.loadCalls.length,2);
});

test('ordinary page revision burst shares one quiet waiter and reads latest state',()=>{
  const h=loadHarness(noChangeState(),{exactStorage:true,captureQuietGates:true});
  for(let i=0;i<20;i++)h.emit('taskpoints:state-revision',{revision:i});
  assert.equal(h.quietCallbacks.length,1);
  assert.equal(h.api.getReadHotpathStatus().quietRequestsCoalesced,19);
  h.setState(upsetState());
  h.quietCallbacks[0]();h.runOnlyTimer();
  assert.equal(h.loadCalls.length,1);
  assert.equal(h.mergeCalls.length,1);
});
