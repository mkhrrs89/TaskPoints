const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const moduleSource = fs.readFileSync(path.join(__dirname, '..', 'task_mutation_journal.js'), 'utf8');
const workerSource = fs.readFileSync(path.join(__dirname, '..', '_worker.js'), 'utf8');
const homeSource = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const logSource = fs.readFileSync(path.join(__dirname, '..', 'log.html'), 'utf8');
const resetSource = fs.readFileSync(path.join(__dirname, '..', 'phase2_reset_hook.js'), 'utf8');
const STORAGE_KEY = 'taskpoints_v1';
const JOURNAL_KEY = 'taskpoints_pending_task_mutations_v1';

class FakeStorage {
  constructor(rows = {}) { this.rows = new Map(Object.entries(rows)); }
  getItem(key) { return this.rows.has(String(key)) ? this.rows.get(String(key)) : null; }
  setItem(key, value) { this.rows.set(String(key), String(value)); }
  removeItem(key) { this.rows.delete(String(key)); }
}

const clone = (value) => JSON.parse(JSON.stringify(value));

function makeHarness(storageRows = {}, options = {}) {
  const baseline = {
    tasks: [{ id: 't1', title: 'Task', status: 'active', counts: 0 }],
    completions: [{ id: 'old', taskId: 't1', title: 'Old', points: 1, completedAtISO: '2026-08-09T12:00:00.000Z' }]
  };
  const storage = new FakeStorage({ [STORAGE_KEY]: JSON.stringify(baseline), ...storageRows });
  const timers = [];
  const quietRuns = [];
  let saveCalls = 0;
  let maintenanceQuiet = true;
  let lastInteractionAgoMs = 10000;
  const core = {
    STORAGE_KEY,
    parseTaskPointsStorageJson(raw) { return JSON.parse(raw); },
    readTaskPointsStoredState() { return JSON.parse(storage.getItem(STORAGE_KEY)); },
    loadAppState() { return { state: JSON.parse(storage.getItem(STORAGE_KEY)) }; },
    saveStateSnapshot(candidate) {
      saveCalls += 1;
      const committed = typeof options.saveTransform === 'function'
        ? options.saveTransform(clone(candidate))
        : clone(candidate);
      storage.setItem(STORAGE_KEY, JSON.stringify(committed));
      const returnedState = typeof options.returnedStateTransform === 'function'
        ? options.returnedStateTransform(clone(committed), clone(candidate))
        : clone(committed);
      return { state: returnedState };
    },
    whenStorageMaintenanceQuiet(run) { quietRuns.push(run); return Promise.resolve(run()); },
    isStorageMaintenanceQuiet() { return maintenanceQuiet; },
    getStorageMaintenanceIdleStatus() { return { lastInteractionAgoMs }; },
    noteStorageUserInteraction() {},
    clearStateHotCache() {}
  };
  const context = {
    console,
    TaskPointsCore: core,
    localStorage: storage,
    setTimeout(fn) { timers.push(fn); return timers.length; },
    clearTimeout() {},
    requestIdleCallback(fn) { fn(); return 1; },
    structuredClone: clone,
    Date,
    JSON,
    String,
    Number,
    Boolean,
    Object,
    Array,
    Map,
    Set,
    Math,
    Promise
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(moduleSource, context, { filename: 'task_mutation_journal.js' });
  return {
    context, core, storage, timers, quietRuns,
    getSaveCalls: () => saveCalls,
    setMaintenanceQuiet(value) { maintenanceQuiet = Boolean(value); },
    setLastInteractionAgoMs(value) { lastInteractionAgoMs = Number(value) || 0; }
  };
}

async function runNextTimer(harness) {
  const callback = harness.timers.shift();
  assert.ok(callback, 'expected a scheduled timer');
  callback();
  await Promise.resolve();
  await Promise.resolve();
}

test('worker bundles the task mutation journal before state hot cache', () => {
  const journalAt = workerSource.indexOf("'/task_mutation_journal.js'");
  const hotCacheAt = workerSource.indexOf("'/state_hot_cache.js'");
  assert.ok(journalAt >= 0 && hotCacheAt > journalAt);
  assert.match(workerSource, /taskMutationJournalSource/);
});

test('task completion mutation is durable immediately and replays without a full snapshot save', () => {
  const h = makeHarness();
  const task = { id: 't1', title: 'Task', status: 'completed', counts: 1 };
  const completion = { id: 'c1', taskId: 't1', title: 'Task', points: 5, completedAtISO: '2026-08-10T12:00:00.000Z' };
  h.core.journalTaskMutation({ task, completionUpsert: completion });
  assert.equal(h.getSaveCalls(), 0);
  const journal = JSON.parse(h.storage.getItem(JOURNAL_KEY));
  assert.equal(journal.tasks.length, 1);
  assert.equal(journal.completionUpserts.length, 1);
  const loaded = h.core.loadAppState().state;
  assert.equal(loaded.tasks[0].status, 'completed');
  assert.equal(loaded.completions[0].id, 'c1');
});

test('bulk postpone writes all tasks once, preserves other pending changes, and replays on load', () => {
  const baseline = {
    tasks: [
      {id:'t1',title:'Overdue A',dueDateISO:'2026-11-18',postponedDays:0},
      {id:'t2',title:'Overdue B',dueDateISO:'2026-11-20',postponedDays:2},
      {id:'t3',title:'Future',dueDateISO:'2026-11-26'}
    ],
    completions: []
  };
  const h = makeHarness({[STORAGE_KEY]:JSON.stringify(baseline)});
  h.core.journalTaskMutation({completionUpsert:{id:'new',taskId:'t3',points:3,completedAtISO:'2026-11-22T12:00:00Z'}});
  let journalWrites = 0;
  const originalSet = h.storage.setItem.bind(h.storage);
  h.storage.setItem = (key,value) => {
    if (key === JOURNAL_KEY) journalWrites++;
    return originalSet(key,value);
  };
  const patches = [
    {...baseline.tasks[0],dueDateISO:'2026-11-22',postponedDays:4,updatedAtISO:'2026-11-22T14:00:00Z'},
    {...baseline.tasks[1],dueDateISO:'2026-11-22',postponedDays:4,updatedAtISO:'2026-11-22T14:00:00Z'}
  ];
  h.core.assertTaskMutationJournalWritable();
  h.core.journalTaskMutations(patches);
  assert.equal(journalWrites,1,'batch must use exactly one durable storage write');
  assert.equal(h.getSaveCalls(),0,'no full-state compression on tap');
  const journal = JSON.parse(h.storage.getItem(JOURNAL_KEY));
  assert.equal(journal.tasks.length,2);
  assert.equal(journal.completionUpserts.length,1,'must preserve pending completion changes');
  const replayed = h.core.loadAppState().state;
  assert.equal(replayed.tasks[0].dueDateISO,'2026-11-22');
  assert.equal(replayed.tasks[1].postponedDays,4);
  assert.equal(replayed.tasks[2].dueDateISO,'2026-11-26');
  assert.equal(replayed.completions[0].id,'new');
  assert.equal(h.core.flushPendingTaskMutations(),true,'existing verified compaction must support batches');
  assert.equal(h.storage.getItem(JOURNAL_KEY),null);
  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.tasks[0].dueDateISO,'2026-11-22');
  assert.equal(persisted.tasks[1].postponedDays,4);
  assert.equal(persisted.completions[0].id,'new');
});

test('bulk task journal rejects malformed/locked/wrong-shape writes without changing storage', () => {
  const h = makeHarness();
  assert.throws(() => h.core.journalTaskMutations([]),/non-empty/);
  assert.throws(() => h.core.journalTaskMutations([{id:'t1'},null]),/invalid task/);
  const before = h.storage.getItem(STORAGE_KEY);
  const raw = '{bad-json';
  h.storage.setItem(JOURNAL_KEY,raw);
  assert.throws(() => h.core.journalTaskMutations([{id:'t1',dueDateISO:'2026-11-22'}]),/malformed and was preserved/);
  assert.equal(h.storage.getItem(JOURNAL_KEY),raw);
  assert.equal(h.storage.getItem(STORAGE_KEY),before);

  const locked = makeHarness();
  locked.context.TaskPointsRecoveryJournalWriteLockGuard = {
    readLock() { return { owner: 'another-recovery-page' }; },
    pageMayWrite() { return false; }
  };
  assert.throws(() => locked.core.journalTaskMutations([{id:'t1',dueDateISO:'2026-11-22'}]), /paused task changes/);
  assert.equal(locked.storage.getItem(JOURNAL_KEY), null, 'recovery lock must block journal batch writes');
});

test('bulk task journal throws on storage failure without a partial durable batch', () => {
  const h = makeHarness();
  const set = h.storage.setItem.bind(h.storage);
  h.storage.setItem = (key,value) => {
    if(key === JOURNAL_KEY) throw Error('QuotaExceededError');
    return set(key,value);
  };
  assert.throws(() => h.core.journalTaskMutations([
    {id:'t1',dueDateISO:'2026-11-22'},
    {id:'t2',dueDateISO:'2026-11-22'}
  ]),/QuotaExceededError/);
  assert.equal(h.storage.getItem(JOURNAL_KEY),null);
  assert.equal(h.getSaveCalls(),0);
});

test('task completion deletion replays and verified compaction clears the journal', () => {
  const h = makeHarness();
  const task = { id: 't1', title: 'Task', status: 'trashed', counts: 0 };
  h.core.journalTaskMutation({ task, completionDeleteId: 'old' });
  let loaded = h.core.readTaskPointsStoredState();
  assert.equal(loaded.tasks[0].status, 'trashed');
  assert.equal(loaded.completions.length, 0);
  assert.equal(h.getSaveCalls(), 0);

  assert.equal(h.core.flushPendingTaskMutations(), true);
  assert.equal(h.getSaveCalls(), 1);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null);
  loaded = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(loaded.tasks[0].status, 'trashed');
  assert.equal(loaded.completions.length, 0);
});

test('malformed journal is preserved and blocks a new journal mutation', () => {
  const h = makeHarness({ [JOURNAL_KEY]: '{bad-json' });
  assert.throws(() => h.core.assertTaskMutationJournalWritable(), /malformed and was preserved/);
  assert.throws(() => h.core.journalTaskMutation({ completionDeleteId: 'old' }), /malformed and was preserved/);
  assert.equal(h.storage.getItem(JOURNAL_KEY), '{bad-json');
  assert.equal(h.getSaveCalls(), 0);
});

test('full saves automatically include pending mutations before verification clears them', () => {
  const h = makeHarness();
  h.core.journalTaskMutation({ completionDeleteId: 'old' });
  const stale = JSON.parse(h.storage.getItem(STORAGE_KEY));
  h.core.saveStateSnapshot(stale, { savePath: 'unrelated-save' });
  assert.equal(h.getSaveCalls(), 1);
  assert.equal(JSON.parse(h.storage.getItem(STORAGE_KEY)).completions.length, 0);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null);
});


test('+1 Day stays durable after journal compaction even if an older delayed full save fires later', () => {
  const baseline = {
    tasks: [{
      id: 't1',
      title: 'Task',
      status: 'active',
      counts: 0,
      dueDateISO: '2026-10-06',
      updatedAtISO: '2026-10-06T18:00:00.000Z'
    }],
    completions: []
  };
  const h = makeHarness({ [STORAGE_KEY]: JSON.stringify(baseline) });
  const staleBeforeBump = clone(baseline);
  const bumped = {
    ...baseline.tasks[0],
    dueDateISO: '2026-10-07',
    postponedDays: 1,
    updatedAtISO: '2026-10-06T20:00:00.000Z'
  };

  h.core.journalTaskMutation({ task: bumped });
  assert.equal(h.core.flushPendingTaskMutations(), true);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null, 'verified compaction should clear the pending journal');
  assert.equal(JSON.parse(h.storage.getItem(STORAGE_KEY)).tasks[0].dueDateISO, '2026-10-07');

  // Reproduce the reported failure mode: an unrelated delayed save still holds
  // the pre-bump task snapshot and runs only after the journal already cleared.
  h.core.saveStateSnapshot(staleBeforeBump, { savePath: 'delayed-stale-full-save' });

  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.tasks[0].dueDateISO, '2026-10-07');
  assert.equal(persisted.tasks[0].updatedAtISO, '2026-10-06T20:00:00.000Z');
});

test('newer intentional task edits still win after stale-task protection is installed', () => {
  const baseline = {
    tasks: [{
      id: 't1',
      title: 'Task',
      status: 'active',
      counts: 0,
      dueDateISO: '2026-10-07',
      updatedAtISO: '2026-10-06T20:00:00.000Z'
    }],
    completions: []
  };
  const h = makeHarness({ [STORAGE_KEY]: JSON.stringify(baseline) });
  const newerCorrection = clone(baseline);
  newerCorrection.tasks[0].dueDateISO = '2026-10-06';
  newerCorrection.tasks[0].updatedAtISO = '2026-10-06T21:00:00.000Z';

  h.core.saveStateSnapshot(newerCorrection, { savePath: 'newer-user-task-edit' });

  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.tasks[0].dueDateISO, '2026-10-06');
  assert.equal(persisted.tasks[0].updatedAtISO, '2026-10-06T21:00:00.000Z');
});

test('explicit destructive import can intentionally replace a newer persisted task row', () => {
  const current = {
    tasks: [{
      id: 't1',
      title: 'Current',
      status: 'active',
      counts: 0,
      dueDateISO: '2026-10-07',
      updatedAtISO: '2026-10-06T20:00:00.000Z'
    }],
    completions: []
  };
  const imported = {
    tasks: [{
      id: 't1',
      title: 'Imported backup',
      status: 'active',
      counts: 0,
      dueDateISO: '2026-10-06',
      updatedAtISO: '2026-10-05T20:00:00.000Z'
    }],
    completions: []
  };
  const h = makeHarness({ [STORAGE_KEY]: JSON.stringify(current) });

  h.core.saveStateSnapshot(imported, {
    savePath: 'toolbar-import',
    allowDestructiveOverwrite: true
  });

  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.tasks[0].title, 'Imported backup');
  assert.equal(persisted.tasks[0].dueDateISO, '2026-10-06');
});

test('Home and Log use the tiny journal instead of immediate full-state saves for targeted interactions', () => {
  assert.match(homeSource, /journalTaskMutation\(\{ task: liveTask, completionUpsert: completion \}\)/);
  assert.match(logSource, /completionDeleteId: c\.id \|\| key/);
  assert.match(resetSource, /clearPendingTaskMutations\?\.\(\)/);
});


test('scheduled compaction waits until at least seven seconds since the latest interaction', async () => {
  const h = makeHarness();
  h.setLastInteractionAgoMs(1400);
  h.core.journalTaskMutation({ completionDeleteId: 'old' });

  await runNextTimer(h); // module startup-replay timer; compaction is already scheduled
  await runNextTimer(h); // shared quiet gate -> remaining time to seven seconds idle
  assert.equal(h.getSaveCalls(), 0, 'shared quiet alone must not start full-state compression');
  assert.ok(h.timers.length >= 1, 'the sustained-idle timer should be pending');

  h.setLastInteractionAgoMs(7000);
  await runNextTimer(h); // seven seconds idle -> idle callback -> compaction
  await Promise.resolve();
  assert.equal(h.getSaveCalls(), 1);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null);
  assert.equal(h.core.getTaskMutationJournalStatus().minIdleBeforeCompactionMs, 7000);
});

test('a user interaction during the extra grace period defers compaction instead of entering compression', async () => {
  const h = makeHarness();
  h.setLastInteractionAgoMs(1400);
  h.core.journalTaskMutation({ completionDeleteId: 'old' });

  await runNextTimer(h); // module startup-replay timer
  await runNextTimer(h); // shared gate passes; sustained-idle timer is now pending
  h.setLastInteractionAgoMs(200);
  h.setMaintenanceQuiet(false);
  await runNextTimer(h); // wait expires after a newer interaction
  await Promise.resolve();

  assert.equal(h.getSaveCalls(), 0, 'full-state save must yield when quiet was broken');
  assert.ok(h.storage.getItem(JOURNAL_KEY), 'durable journal must remain pending');
  assert.equal(h.core.getTaskMutationJournalStatus().preflightDeferrals, 1);
});


test('a newer journal mutation invalidates an older startup preflight countdown', async () => {
  const h = makeHarness();
  h.core.journalTaskMutation({ completionDeleteId: 'old' });

  await runNextTimer(h); // module startup timer cannot replace the already scheduled mutation run
  await runNextTimer(h); // existing run passes shared quiet and begins extra grace

  h.core.journalTaskMutation({ task: { id: 't1', title: 'Task', status: 'trashed', counts: 0 } });
  await runNextTimer(h); // old grace expires; generation mismatch must abort it
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(h.getSaveCalls(), 0, 'an older preflight must not compact a newer mutation');
  assert.ok(h.storage.getItem(JOURNAL_KEY), 'newer mutation must remain durable in the journal');
  assert.equal(h.core.getTaskMutationJournalStatus().preflightDeferrals, 1);
  assert.equal(h.core.getTaskMutationJournalStatus().mutationGeneration, 2);
});

test('verification accepts the save pipeline normalized task row and clears the journal', () => {
  const h = makeHarness({}, {
    saveTransform(candidate) {
      const task = candidate.tasks.find((row) => row.id === 't1');
      if (task) delete task.deletedAt; // representative legacy alias stripped by normalization
      return candidate;
    }
  });
  const task = {
    id: 't1', title: 'Task', status: 'trashed', counts: 0,
    deletedAtISO: '2026-08-11T12:00:00.000Z',
    deletedAt: '2026-08-11T12:00:00.000Z',
    completedAtISO: null,
    hidden: false
  };
  h.core.journalTaskMutation({ task, completionDeleteId: 'old' });

  assert.equal(h.core.flushPendingTaskMutations(), true);
  assert.equal(h.getSaveCalls(), 1);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null, 'verified normalized persistence should not retry forever');
  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.tasks[0].status, 'trashed');
  assert.equal(persisted.tasks[0].deletedAtISO, task.deletedAtISO);
  assert.equal('deletedAt' in persisted.tasks[0], false);
  assert.equal(persisted.completions.length, 0);
});


test('verification accepts canonical task defaults omitted by compact localStorage', () => {
  const h = makeHarness({}, {
    saveTransform(candidate) {
      candidate.__storageCompactVersion = 1;
      const task = candidate.tasks.find((row) => row.id === 't1');
      if (!task) return candidate;
      if (task.originalDueDateISO === task.dueDateISO) delete task.originalDueDateISO;
      if (task.recurrence?.mode === 'none' && Object.keys(task.recurrence).length === 1) delete task.recurrence;
      if (Array.isArray(task.tags) && task.tags.length === 0) delete task.tags;
      if (Array.isArray(task.skipDates) && task.skipDates.length === 0) delete task.skipDates;
      if (Array.isArray(task.skills) && task.skills.length === 2 && task.skills.every((slot) => slot?.skill === '' && slot?.pts === '')) delete task.skills;
      if (task.hidden === false) delete task.hidden;
      ['deletedAt', 'deletedFrom', 'prevStatus', 'completedAtISO'].forEach((key) => {
        if (task[key] == null) delete task[key];
      });
      if (Number(task.postponedDays) === 0) delete task.postponedDays;
      return candidate;
    },
    returnedStateTransform(_committed, candidate) {
      return candidate;
    }
  });
  const task = {
    id: 't1',
    title: 'Task',
    status: 'active',
    counts: 0,
    dueDateISO: '2026-08-12',
    originalDueDateISO: '2026-08-12',
    recurrence: { mode: 'none' },
    tags: [],
    skipDates: [],
    skills: [{ skill: '', pts: '' }, { skill: '', pts: '' }],
    hidden: false,
    deletedAt: null,
    deletedAtISO: null,
    deletedFrom: null,
    prevStatus: null,
    completedAtISO: null,
    postponedDays: 0
  };
  h.core.journalTaskMutation({ task, completionDeleteId: 'old' });

  assert.equal(h.core.flushPendingTaskMutations(), true);
  assert.equal(h.getSaveCalls(), 1);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null, 'canonical compact omissions must verify and clear the journal');
  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(persisted.__storageCompactVersion, 1);
  assert.equal(persisted.tasks[0].dueDateISO, task.dueDateISO);
  assert.equal('originalDueDateISO' in persisted.tasks[0], false);
  assert.equal('hidden' in persisted.tasks[0], false);
  assert.equal('postponedDays' in persisted.tasks[0], false);
  assert.equal(persisted.completions.length, 0);
});

test('compact task verification still rejects substantive field corruption', () => {
  const h = makeHarness({}, {
    saveTransform(candidate) {
      candidate.__storageCompactVersion = 1;
      const task = candidate.tasks.find((row) => row.id === 't1');
      if (task) task.status = 'trashed';
      return candidate;
    },
    returnedStateTransform(_committed, candidate) {
      return candidate;
    }
  });
  h.core.journalTaskMutation({
    task: { id: 't1', title: 'Task', status: 'active', counts: 0 },
    completionDeleteId: 'old'
  });

  assert.equal(h.core.flushPendingTaskMutations(), false);
  assert.equal(h.getSaveCalls(), 1);
  assert.ok(h.storage.getItem(JOURNAL_KEY), 'journal must remain durable after substantive verification failure');
});

test('stale Home Season save cannot erase previously committed Sleep and Mood entries after journal clears', () => {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const when = now.toISOString();
  const sleep = { id: 'sleep-committed', title: 'Sleep Score (87) — Rest 6', points: 9.3, completedAtISO: when, source: 'metric', sleepRested: 6 };
  const mood = { id: 'mood-committed', title: 'Mood Score (3.75)', points: 3.75, completedAtISO: when, source: 'metric', moodNotes: 'Important private note' };
  const h = makeHarness();
  const saved = JSON.parse(h.storage.getItem(STORAGE_KEY));
  saved.completions.unshift(sleep, mood);
  h.storage.setItem(STORAGE_KEY, JSON.stringify(saved));
  const oldHome = { ...saved, completions: saved.completions.filter((c) => c.id !== sleep.id && c.id !== mood.id) };
  const result = h.core.saveStateSnapshot(oldHome, { savePath: 'home-season-slate-idle-materialization' });
  assert.ok(result.state.completions.some((c) => c.id === sleep.id));
  assert.ok(result.state.completions.some((c) => c.id === mood.id));
  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.deepEqual(persisted.completions.find((c) => c.id === sleep.id), sleep);
  assert.deepEqual(persisted.completions.find((c) => c.id === mood.id), mood);
  assert.equal(h.storage.getItem(JOURNAL_KEY), null, 'no pending journal exists to rescue lost rows');
});

test('stale Home save protects recent SCWM once but does not duplicate previously matching entries', () => {
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  const row = { id: 'mood-saved', title: 'Mood Score (4)', points: 4, source: 'metric', completedAtISO: now.toISOString() };
  const h = makeHarness();
  const state = JSON.parse(h.storage.getItem(STORAGE_KEY));
  state.completions.push(row);
  h.storage.setItem(STORAGE_KEY, JSON.stringify(state));
  h.core.saveStateSnapshot({ ...state, completions: state.completions.filter((c) => c.id !== row.id) });
  let result = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(result.completions.filter((c) => c.id === row.id).length, 1);
  h.core.saveStateSnapshot(result);
  result = JSON.parse(h.storage.getItem(STORAGE_KEY));
  assert.equal(result.completions.filter((c) => c.id === row.id).length, 1);
});

test('SCWM guard allows explicit import/reset and Log deletion, never resurrecting intentionally replaced same-day rows', () => {
  const when = new Date().toISOString();
  const row = { id: 'mood-before', title: 'Mood Score (2)', points: 2, source: 'metric', completedAtISO: when };
  const h = makeHarness();
  const persisted = JSON.parse(h.storage.getItem(STORAGE_KEY));
  persisted.completions.push(row);
  h.storage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  const replacement = { ...row, id: 'mood-after', title: 'Mood Score (4)', points: 4 };
  const replaced = { ...persisted, completions: [...persisted.completions.filter(c => c.id !== row.id), replacement] };
  h.core.saveStateSnapshot(replaced, { savePath: 'general-scwm-user-edit' });
  assert.ok(!JSON.parse(h.storage.getItem(STORAGE_KEY)).completions.some(c => c.id === row.id));

  h.storage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  h.context.location = { pathname: '/log.html' };
  h.core.saveStateSnapshot({ ...persisted, completions: persisted.completions.filter(c => c.id !== row.id) }, { savePath: 'log-delete' });
  assert.ok(!JSON.parse(h.storage.getItem(STORAGE_KEY)).completions.some(c => c.id === row.id));

  h.storage.setItem(STORAGE_KEY, JSON.stringify(persisted));
  h.context.location = { pathname: '/' };
  h.core.saveStateSnapshot({ ...persisted, completions: persisted.completions.filter(c => c.id !== row.id) }, { allowDestructiveOverwrite: true });
  assert.ok(!JSON.parse(h.storage.getItem(STORAGE_KEY)).completions.some(c => c.id === row.id));
});


test('Audit scores pending Sleep entries and deletes after journal replay without forcing a save', () => {
  const audit = fs.readFileSync(path.join(__dirname, '..', 'audit.html'), 'utf8');
  const start = audit.indexOf('    function loadAuditStateAfterPendingScores(');
  const end = audit.indexOf('    async function executeAudit()', start);
  assert.ok(start >= 0 && end > start);
  const catchUp = new Function(audit.slice(start, end) + '; return loadAuditStateAfterPendingScores;')();
  for (const mode of ['upsert', 'delete', 'no-journal']) {
    const day = '2026-11-30';
    const baseline = {
      tasks: [], completions: [{id:'login', title:'Logging In', points:1, completedAtISO:day+'T12:00:00Z'}],
      matchups: [
        {id:'you',dateKey:day,playerAId:'YOU',playerBId:'npc',scoreA:1,scoreB:57.4},
        {id:'npc',dateKey:day,playerAId:'npc1',playerBId:'npc2',scoreA:60,scoreB:50}
      ],
      goldLedger: [{id:'gold',amount:1}]
    };
    const sleep = {id:'sleep',title:'Sleep Score (88) — Rest 0',points:6.77,completedAtISO:day+'T12:00:00Z'};
    if (mode === 'delete') {
      baseline.completions.push(sleep);
      baseline.matchups[0].scoreA = 7.77;
    }
    const h = makeHarness({[STORAGE_KEY]: JSON.stringify(baseline)});
    if (mode === 'upsert') h.core.journalTaskMutation({completionUpsert:sleep});
    if (mode === 'delete') h.core.journalTaskMutation({completionDeleteId:'sleep'});
    const original = h.core.loadAppState;
    const seen = [];
    h.core.loadAppState = options => {
      seen.push('load');
      if (mode === 'no-journal') assert.equal(options,undefined);
      else assert.deepEqual(options,{syncDerived:false,persistSync:false});
      return original(options);
    };
    h.core.syncDerivedPoints = state => {
      seen.push('derived');
      assert.equal(state.completions.some(c=>c.id==='sleep'),mode==='upsert');
      return {state};
    };
    h.core.syncYouMatchups = state => {
      seen.push('matchups');
      state.matchups[0].scoreA = state.completions.reduce((sum,c)=>sum+c.points,0);
      return {state};
    };
    h.core.repairSeasonChampionshipData = state => {seen.push('season');return {ok:true,state};};
    const rawBefore = h.storage.getItem(STORAGE_KEY);
    const journalBefore = h.storage.getItem(JOURNAL_KEY);
    const result = catchUp(h.core);
    assert.deepEqual(seen,mode==='no-journal'?['load']:['load','derived','matchups','season']);
    assert.equal(result.state.matchups[0].scoreA,mode==='upsert'?7.77:1);
    assert.deepEqual(result.state.matchups[1],baseline.matchups[1]);
    assert.deepEqual(result.state.goldLedger,baseline.goldLedger);
    assert.equal(h.storage.getItem(STORAGE_KEY),rawBefore);
    assert.equal(h.storage.getItem(JOURNAL_KEY),journalBefore);
    assert.equal(h.getSaveCalls(),0);
  }
});

test('Audit catch-up executes inside the existing progress phase, before snapshot construction', () => {
  const audit=fs.readFileSync(path.join(__dirname,'..','audit.html'),'utf8');
  const run=audit.slice(audit.indexOf('    function runAudit(options = {}) {'),audit.indexOf('    function storeLastReport('));
  assert.match(run,/setAuditProgressState\('running'\);[\s\S]*?requestAnimationFrame\(\(\) => \{\s*setTimeout\(async \(\) => \{\s*try \{\s*await executeAudit\(\);/);
  const execute=audit.slice(audit.indexOf('    async function executeAudit() {'),audit.indexOf('    function runAudit(options = {}) {'));
  assert.match(execute,/const loadedState = loadAuditStateAfterPendingScores\(\);[\s\S]*?TaskPointsCore\.buildDaySnapshot\(dateKey, state\)/);
  assert.match(execute,/id: 'you-matchup-scores',[\s\S]*?status: matchupScoreIssues.length \? 'FAIL' : 'PASS'/);
});


test('task-only UI overlay matches full journal replay without touching completion history or persisting', () => {
  const h = makeHarness();
  const source = {tasks:[{id:'t1',title:'Old'},{id:'t2',title:'Unchanged'}],completions:[{id:'old'}]};
  h.core.journalTaskMutation({task:{id:'t1',title:'Updated'},completionDeleteId:'old'});
  h.core.journalTaskMutation({task:{id:'t3',title:'New'},completionUpsert:{id:'new',taskId:'t3',points:2}});
  const before = h.storage.getItem(JOURNAL_KEY);
  const expected = h.core.applyPendingTaskMutations(source);
  const actual = h.core.getPendingTaskUiList(source.tasks);
  assert.deepEqual(clone(actual),clone(expected.tasks));
  assert.equal(source.tasks[0].title,'Old');
  assert.equal(source.tasks.length,2);
  assert.equal(h.storage.getItem(JOURNAL_KEY),before);
  assert.equal(h.getSaveCalls(),0);
  actual[0].title='Caller edit';
  assert.equal(h.core.getPendingTaskUiList(source.tasks)[0].title,'Updated');
  h.storage.setItem(JOURNAL_KEY,'invalid-json');
  assert.deepEqual(clone(h.core.getPendingTaskUiList(source.tasks)),source.tasks);
  assert.equal(h.storage.getItem(JOURNAL_KEY),'invalid-json');
});
