const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../scoring_core.js'), 'utf8');

function fixture() {
  const storage = new Map();
  const marks = [];
  let now = 0;
  let hide;
  const window = {
    TaskPointsPerf: { mark: name => marks.push(name) },
    setTimeout() {},
    addEventListener(name, fn) { if (name === 'pagehide') hide = fn; }
  };
  vm.runInNewContext(source, {
    window, console, structuredClone,
    Date: class extends Date { static now() { return now; } },
    localStorage: { getItem: key => storage.get(key) ?? null }
  });
  const core = window.TaskPointsCore;
  const encode = obj => JSON.stringify(core.makeCompressedStorageWrapper(JSON.stringify(obj)));
  return { core, storage, encode, expire: () => { now = 8001; }, hide: () => hide(),
    hits: () => marks.filter(name => name === 'storage.startupDecodeHit').length };
}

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
