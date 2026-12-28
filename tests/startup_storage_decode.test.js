const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../scoring_core.js'), 'utf8');

function fixture(home = false) {
  const storage = new Map();
  const marks = [];
  let now = 0;
  let hide, finish;
  const window = {
    __tpMobileBootCoordinator: home ? { isRevealed: () => false } : undefined,
    TaskPointsPerf: { mark: name => marks.push(name) },
    setTimeout() {},
    addEventListener(name, fn) {
      if (name === 'pagehide') hide = fn;
      if (name === 'tp:bootFinished') finish = fn;
    }
  };
  vm.runInNewContext(source, {
    window, console, structuredClone,
    Date: class extends Date { static now() { return now; } },
    localStorage: { getItem: key => storage.get(key) ?? null }
  });
  const core = window.TaskPointsCore;
  const encode = obj => JSON.stringify(core.makeCompressedStorageWrapper(JSON.stringify(obj)));
  return { core, storage, encode, finish: () => finish(), expire: () => { now = 8001; }, hide: () => hide(),
    hits: () => marks.filter(name => name === 'storage.startupDecodeHit').length };
}

test('Home startup facts are tied to the saved bytes and released on reveal', () => {
  const { core, storage, encode, finish } = fixture(true);
  const state = {
    tasks: Array.from({ length: 50 }, (_, id) => ({ id })), completions: [], reminders: [],
    habits: [], players: [], flexActions: [], gameHistory: [], matchups: [], schedule: [],
    opponentDripSchedules: [], currentSeason: { id: 'season4', status: 'active' }
  };
  const raw = encode(state);
  storage.set('taskpoints_v1', raw);
  storage.set('taskpoints_backup_latest', JSON.stringify({ state }));
  const copy = core.parseTaskPointsStorageJson(raw);
  copy.tasks.length = 0;
  copy.currentSeason.status = 'preview';
  assert.equal(core.isOfficialStartupSeason(raw, 'season4'), true);
  assert.equal(core.isOfficialStartupSeason(encode(copy), 'season4'), false);
  assert.equal(core.getRecoveryCandidate(), null);
  for (const changed of [null, encode(copy), '{}']) {
    storage.set('taskpoints_v1', changed);
    assert.equal(core.getRecoveryCandidate().slotKey, 'taskpoints_backup_latest');
  }
  finish();
  assert.equal(core.isOfficialStartupSeason(raw, 'season4'), false);
  core.parseTaskPointsStorageJson(encode(copy));
  assert.equal(core.isOfficialStartupSeason(encode(copy), 'season4'), false);
  core.parseTaskPointsStorageJson(encode(null), state);
  assert.equal(core.isOfficialStartupSeason(encode(null), 'season4'), false);
});

test('only opening Home reuses a large compressed wrapper, and only until reveal', () => {
  // JSON whitespace exercises the combined raw + decoded length budget
  // without compressing a huge payload or using personal data.
  const padding = ' '.repeat(16 * 1024 * 1024);
  for (const home of [true, false]) {
    const { core, encode, hits, finish } = fixture(home);
    const raw = padding + encode({ n: 2 });
    const read = () => assert.equal(core.parseTaskPointsStorageJson(raw).n, 2);
    read();
    read();
    if (home) finish();
    read();
    assert.equal(hits(), home ? 1 : 0);
  }
});

test('startup decode shares text with direct reads but isolates mutations and replays current edits', () => {
  const { core, storage, encode, hits } = fixture();
  const raw = encode({ players: [{ id: '1', name: 'original' }] });
  storage.set('taskpoints_v1', raw);
  core.parseTaskPointsStorageJson(raw).players[0].name = 'mutated';
  assert.equal(core.readTaskPointsStoredState().players[0].name, 'original');
  storage.set('taskpoints_pending_player_edits_v1', JSON.stringify({
    version: 1, edits: [{ playerId: '1', patch: { name: 'edited' } }]
  }));
  assert.equal(core.readTaskPointsStoredState().players[0].name, 'edited');
  assert.equal(hits(), 2);
  storage.set('taskpoints_pending_player_edits_v1', '{');
  assert.throws(() => core.readTaskPointsStoredState(), /journal is malformed/);
});

test('different bytes, missing saves, and damaged wrappers never serve old data', () => {
  const { core, encode, hits, storage } = fixture();
  const a = encode({ n: 1 });
  const b = encode({ n: 2 });
  core.parseTaskPointsStorageJson(a);
  assert.equal(core.parseTaskPointsStorageJson(b).n, 2);
  assert.equal(core.readTaskPointsStoredState(), null);
  assert.equal(core.parseTaskPointsStorageJson('{"n":3}').n, 3);
  assert.equal(core.parseTaskPointsStorageJson('null', 4), 4);
  storage.set('taskpoints_v1', JSON.stringify({ ...JSON.parse(b), data: null }));
  assert.throws(() => core.readTaskPointsStoredState(), /wrapper data/);
  assert.throws(() => core.parseTaskPointsStorageJson('{'));
  assert.equal(hits(), 0);
});

test('pagehide releases text and the startup deadline holds even with suspended timers', () => {
  const { core, encode, hits, hide, expire } = fixture();
  const raw = encode({ n: 1 });
  const read = () => assert.equal(core.parseTaskPointsStorageJson(raw).n, 1);
  read();
  hide();
  read();
  read();
  assert.equal(hits(), 1);
  expire();
  read();
  read();
  assert.equal(hits(), 1);
});
