const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'phase5b_deferred_mirror.js'), 'utf8');
const HEALTH_SOURCE = fs.readFileSync(path.join(ROOT, 'storage_health_phase5c.js'), 'utf8');
const HEALTH_HTML = fs.readFileSync(path.join(ROOT, 'storage_health.html'), 'utf8');
const STORAGE_KEY = 'taskpoints_v1';
const JOURNAL_KEY = 'taskpoints_pending_habit_deltas_v1';
const DB_NAME = 'taskpoints_verified_secondary_v1';

class FakeStorage {
  constructor(initial = {}) {
    this.rows = new Map(Object.entries(initial).map(([key, value]) => [String(key), String(value)]));
    this.failMain = false;
  }
  getItem(key) { return this.rows.has(String(key)) ? this.rows.get(String(key)) : null; }
  setItem(key, value) {
    if (this.failMain && String(key) === STORAGE_KEY) throw new Error('authoritative write rejected');
    this.rows.set(String(key), String(value));
  }
  removeItem(key) { this.rows.delete(String(key)); }
}

function createFakeIndexedDb() {
  const databases = new Map();
  let openCalls = 0;
  const request = (work) => {
    const req = {};
    queueMicrotask(() => {
      try { req.result = work(); req.onsuccess?.(); }
      catch (error) { req.error = error; req.onerror?.(); }
    });
    return req;
  };
  class Database {
    constructor() {
      this.stores = new Map();
      this.objectStoreNames = { contains: (name) => this.stores.has(name) };
    }
    createObjectStore(name) {
      const rows = new Map();
      this.stores.set(name, rows);
      return rows;
    }
    transaction(name) {
      const rows = this.stores.get(name);
      if (!rows) throw new Error(`missing store: ${name}`);
      const tx = {
        error: null,
        objectStore() {
          return {
            put(value) { return request(() => { rows.set(value.id, structuredClone(value)); return value.id; }); },
            get(key) { return request(() => structuredClone(rows.get(key))); },
            delete(key) { return request(() => rows.delete(key)); }
          };
        }
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    }
    close() {}
  }
  return {
    open(name) {
      openCalls += 1;
      const req = {};
      queueMicrotask(() => {
        let db = databases.get(name);
        const fresh = !db;
        if (!db) { db = new Database(); databases.set(name, db); }
        req.result = db;
        if (fresh) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    read(name, id) { return structuredClone(databases.get(name)?.stores.get('snapshots')?.get(id)); },
    remove(name, id) { return databases.get(name)?.stores.get('snapshots')?.delete(id); },
    openCalls: () => openCalls
  };
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function summary(state) {
  const keys = ['tasks','completions','habits','players','flexActions','gameHistory','matchups','schedule','seasonHistory','reminders','weightHistory','vo2MaxHistory'];
  const counts = Object.fromEntries(keys.map((key) => [key, Array.isArray(state?.[key]) ? state[key].length : 0]));
  counts.total = keys.reduce((sum, key) => sum + counts[key], 0);
  counts.majorTotal = ['tasks','completions','habits','players','gameHistory','matchups','seasonHistory'].reduce((sum, key) => sum + counts[key], 0);
  return { counts, hashes: { state: canonical(state || {}) } };
}

function makeState(label) {
  return {
    tasks: [{ id: `task-${label}` }], completions: [{ id: `completion-${label}` }],
    habits: [], players: [], flexActions: [], gameHistory: [], matchups: [],
    schedule: [], seasonHistory: [], reminders: [], weightHistory: [], vo2MaxHistory: []
  };
}

function install(options = {}) {
  const localStorage = new FakeStorage({
    [STORAGE_KEY]: JSON.stringify(makeState('initial')),
    [JOURNAL_KEY]: '[]',
    taskpoints_phase4_storage_mode_v1: 'off'
  });
  const indexedDB = createFakeIndexedDb();
  let loadCalls = 0;
  let parseCalls = 0;
  const core = {
    STORAGE_KEY,
    PENDING_HABIT_DELTAS_KEY: JOURNAL_KEY,
    __storageDataLossGuardInstalled: true,
    __phase5aNativeSnapshotInstalled: true,
    parseTaskPointsStorageJson(raw, fallback) { parseCalls += 1; try { return JSON.parse(raw); } catch (_) { return fallback; } },
    shadowCanonicalJson: canonical,
    shadowSourceSummary: summary,
    loadAppState() { loadCalls += 1; return {}; }
  };
  if (typeof options.getSharedSaveSourcePackage === 'function') {
    core.getSharedSaveSourcePackage = options.getSharedSaveSourcePackage;
  }
  const context = {
    TaskPointsCore: core, localStorage, indexedDB, Storage: FakeStorage,
    structuredClone, queueMicrotask, setTimeout, clearTimeout,
    JSON, Date, Math, Object, Array, String, Number, Boolean, Promise, Error, Set, Map, console
  };
  context.window = context;
  context.globalThis = context;
  vm.runInNewContext(SOURCE, context, { filename: 'phase5b_deferred_mirror.js' });
  return { core, localStorage, indexedDB, loadCalls: () => loadCalls, parseCalls: () => parseCalls };
}

test('does not consult IndexedDB during installation or replace the app read path', () => {
  const harness = install();
  assert.equal(harness.indexedDB.openCalls(), 0);
  harness.core.loadAppState();
  assert.equal(harness.loadCalls(), 1);
  assert.equal(harness.localStorage.getItem('taskpoints_phase4_storage_mode_v1'), 'off');
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().indexedDbReadsEnabled, false);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().indexedDbWriteBackEnabled, false);
});

test('promotes an exact hash- and count-verified copy only after a successful localStorage save', async () => {
  const harness = install();
  const raw = JSON.stringify(makeState('saved'));
  harness.localStorage.setItem(STORAGE_KEY, raw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const latest = harness.indexedDB.read(DB_NAME, 'latest');
  assert.equal(latest.status, 'passed_verification');
  assert.equal(latest.raw, raw);
  assert.equal(latest.counts.tasks, 1);
  assert.equal(harness.indexedDB.read(DB_NAME, 'candidate'), undefined);
  const status = harness.core.getPhase5CVerifiedSecondaryStatus();
  assert.equal(status.lastStatus, 'passed_verification');
  assert.equal(status.mirrorsCurrentSave, true);
  assert.equal(status.lastVerifiedCounts.majorTotal, 2);
});

test('rapid successful saves drain to the newest authoritative snapshot', async () => {
  const harness = install();
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState('first')));
  const newestRaw = JSON.stringify(makeState('newest'));
  harness.localStorage.setItem(STORAGE_KEY, newestRaw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest').raw, newestRaw);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().mirrorsCurrentSave, true);
});

test('a rejected authoritative write cannot queue or replace the verified secondary copy', async () => {
  const harness = install();
  harness.localStorage.failMain = true;
  assert.throws(
    () => harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState('blocked'))),
    /authoritative write rejected/
  );
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest'), undefined);
});

test('pending habit journal changes pause secondary mirroring', async () => {
  const harness = install();
  harness.localStorage.setItem(JOURNAL_KEY, JSON.stringify([{ id: 'pending' }]));
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(makeState('journal')));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest'), undefined);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().lastStatus, 'waiting_for_habit_journal');
});

test('includes an iPhone-compatible Storage prototype fallback', () => {
  assert.match(SOURCE, /__taskPointsPhase5COriginalSetItem/);
  assert.match(SOURCE, /prototype\.setItem = function phase5cSetItem/);
});

test('Storage Health reads the actual verified secondary record without mutations', () => {
  assert.doesNotThrow(() => new vm.Script(HEALTH_SOURCE));
  assert.match(HEALTH_HTML, /storage_health_phase5c\.js/);
  assert.match(HEALTH_SOURCE, /phase5cLastVerifiedRawHash/);
  assert.match(HEALTH_SOURCE, /phase5cLastVerifiedCounts/);
  assert.match(HEALTH_SOURCE, /global\.indexedDB\.open\(DB_NAME\)/);
  assert.match(HEALTH_SOURCE, /db\.transaction\(STORE_NAME, 'readonly'\)/);
  assert.match(HEALTH_SOURCE, /Verified secondary mirror matches the current save/);
  assert.doesNotMatch(HEALTH_SOURCE, /localStorage\.(?:setItem|removeItem|clear)\s*\(/);
  assert.doesNotMatch(HEALTH_SOURCE, /\.transaction\([^\n]*['"]readwrite['"]/);
  assert.doesNotMatch(HEALTH_SOURCE, /\.(?:put|delete|clear)\s*\(/);
});


test('reuses an exact shared source package while still parsing the IndexedDB readback independently', async () => {
  const sourceState = makeState('shared-source');
  const raw = JSON.stringify(sourceState);
  let packageCalls = 0;
  const harness = install({
    getSharedSaveSourcePackage(candidateRaw) {
      packageCalls += 1;
      if (candidateRaw !== raw) return null;
      return {
        raw,
        state: sourceState,
        summary: summary(sourceState),
        sourceKind: 'recent_exact_parse'
      };
    }
  });

  const beforeParseCalls = harness.parseCalls();
  harness.localStorage.setItem(STORAGE_KEY, raw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const parseDelta = harness.parseCalls() - beforeParseCalls;

  assert.ok(packageCalls >= 1);
  assert.equal(parseDelta, 1,
    'the source parse should be reused, but the IndexedDB candidate readback must still be independently parsed');
  const latest = harness.indexedDB.read(DB_NAME, 'latest');
  assert.equal(latest.raw, raw);
  assert.equal(latest.status, 'passed_verification');
  const status = harness.core.getPhase5CVerifiedSecondaryStatus();
  assert.ok(status.sharedSourceReuseCount >= 1);
  assert.equal(status.lastStatus, 'passed_verification');
});

test('empty authoritative state cannot overwrite a healthy verified or native snapshot', async () => {
  const harness = install();
  const healthy = JSON.stringify(makeState('healthy'));
  harness.localStorage.setItem(STORAGE_KEY, healthy);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const native = harness.indexedDB.read(DB_NAME, 'home_native_latest');
  const latest = harness.indexedDB.read(DB_NAME, 'latest');
  assert.ok(latest && native);
  const opens = harness.indexedDB.openCalls();
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify({}));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.openCalls(), opens, 'empty state must be rejected before opening IndexedDB');
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'latest'), latest);
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'home_native_latest'), native);
  assert.equal(harness.indexedDB.read(DB_NAME, 'candidate'), undefined);
  const status = harness.core.getPhase5CVerifiedSecondaryStatus();
  assert.equal(status.lastStatus, 'verification_failed');
  assert.equal(status.lastError, 'secondary_empty_major_records');
  assert.equal(status.mirrorsCurrentSave, false);
  const recovered = JSON.stringify(makeState('recovered'));
  harness.localStorage.setItem(STORAGE_KEY, recovered);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest').raw, recovered);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().lastStatus, 'passed_verification');
});

test('an empty initial state is not promoted as a verified recovery copy', async () => {
  const harness = install();
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify({ tasks: [], completions: [], players: [] }));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest'), undefined);
  assert.equal(harness.indexedDB.read(DB_NAME, 'home_native_latest'), undefined);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().mirrorsCurrentSave, false);
});

test('secondary recovery health explicitly rejects matching empty copies', () => {
  const preview = fs.readFileSync(path.join(ROOT, 'verified_secondary_recovery.html'), 'utf8');
  assert.match(HEALTH_SOURCE, /Number\(currentCounts\.majorTotal\) > 0/);
  assert.match(HEALTH_SOURCE, /Number\(recordCounts\.majorTotal\) > 0/);
  assert.ok(preview.indexOf("Secondary copy contains no major records") < preview.indexOf("Verified copy matches current save"));
  assert.match(preview, /!exactRawMatch && Number\(secondary\.counts\?\.majorTotal \|\| 0\)>0/);
});

function establishedState(label) {
  const state = makeState(label);
  const rows = (key, n) => Array.from({length:n}, (_, i) => ({id:key+'-'+i}));
  Object.assign(state, {
    tasks: rows('task', 60), habits: rows('habit', 40), players: rows('player', 30),
    completions: rows('completion', 150), matchups: rows('matchup', 150),
    gameHistory: rows('game', 300), seasonHistory: rows('season', 3)
  });
  return state;
}

test('substantial record loss preserves both verified backups even when candidate bytes are larger', async () => {
  const harness = install();
  const healthy = establishedState('healthy');
  const originalRaw = JSON.stringify(healthy);
  harness.localStorage.setItem(STORAGE_KEY, originalRaw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const latest = harness.indexedDB.read(DB_NAME, 'latest');
  const native = harness.indexedDB.read(DB_NAME, 'home_native_latest');
  assert.ok(latest && native);
  const reduced = {...healthy, gameHistory: healthy.gameHistory.slice(0, 10), matchups: [], completions: [], padding: 'x'.repeat(originalRaw.length)};
  const raw = JSON.stringify(reduced);
  assert.ok(raw.length > originalRaw.length);
  harness.localStorage.setItem(STORAGE_KEY, raw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.localStorage.getItem(STORAGE_KEY), raw, 'secondary protection must not alter primary saves');
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'latest'), latest);
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'home_native_latest'), native);
  assert.equal(harness.indexedDB.read(DB_NAME, 'candidate').raw, raw);
  const status = harness.core.getPhase5CVerifiedSecondaryStatus();
  assert.equal(status.lastStatus, 'verification_failed');
  assert.equal(status.lastError, 'secondary_suspicious_record_loss:major_total');
  assert.equal(status.lastRejectedLoss.previous.majorTotal, latest.counts.majorTotal);
  assert.equal(status.lastRejectedLoss.candidate.gameHistory, 10);
  assert.equal(status.mirrorsCurrentSave, false);
});

test('loss of an individual historical collection is rejected even when overall counts increase', async () => {
  const harness = install();
  const healthy = establishedState('healthy');
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(healthy));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const latest = harness.indexedDB.read(DB_NAME, 'latest');
  const native = harness.indexedDB.read(DB_NAME, 'home_native_latest');
  const candidate = {...healthy, completions: healthy.completions.slice(0, 20),
    gameHistory: healthy.gameHistory.concat(Array.from({length:200}, (_,i)=>({id:'extra-'+i})))};
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(candidate));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'latest'), latest);
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'home_native_latest'), native);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().lastError, 'secondary_suspicious_record_loss:completions');
  const recovered = {...healthy, tasks: healthy.tasks.slice(1), completions: healthy.completions.slice(1)};
  const recoveredRaw = JSON.stringify(recovered);
  harness.localStorage.setItem(STORAGE_KEY, recoveredRaw);
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest').raw, recoveredRaw);
  assert.equal(harness.indexedDB.read(DB_NAME, 'home_native_latest').state.tasks.length, 59);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().lastRejectedLoss, null);
  assert.equal(harness.core.getPhase5CVerifiedSecondaryStatus().mirrorsCurrentSave, true);
});

test('native-only surviving backup protects against partial loss when latest is missing', async () => {
  const harness = install();
  const healthy = establishedState('native-only');
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify(healthy));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  const native = harness.indexedDB.read(DB_NAME, 'home_native_latest');
  assert.ok(native);
  harness.indexedDB.remove(DB_NAME, 'latest');
  harness.localStorage.setItem(STORAGE_KEY, JSON.stringify({...healthy, matchups: [], gameHistory: []}));
  await harness.core.flushPhase5CVerifiedSecondaryWrites();
  assert.equal(harness.indexedDB.read(DB_NAME, 'latest'), undefined);
  assert.deepEqual(harness.indexedDB.read(DB_NAME, 'home_native_latest'), native);
  assert.match(harness.core.getPhase5CVerifiedSecondaryStatus().lastError, /^secondary_suspicious_record_loss:/);
});

test('explicit checkpoint waits for a committed exact copy and rejects stale status metadata',async()=>{
  const {core,localStorage,indexedDB}=install();
  const raw=JSON.stringify(makeState('correction'));
  localStorage.setItem(STORAGE_KEY,raw);
  assert.equal(await core.verifySecondaryCheckpoint(raw),true);
  assert.equal(indexedDB.read(DB_NAME,'latest').raw,raw);
  indexedDB.remove(DB_NAME,'latest');
  assert.equal(await core.verifySecondaryCheckpoint(raw),false);
  assert.equal(await core.verifySecondaryCheckpoint('old'),false);
  assert.equal(localStorage.getItem(STORAGE_KEY),raw);
});
