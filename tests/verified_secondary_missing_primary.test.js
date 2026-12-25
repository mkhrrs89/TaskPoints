const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = name => fs.readFileSync(require.resolve('../' + name), 'utf8');
const primary = 'taskpoints_v1', incident = 'taskpoints_storage_guard_incident_v1';
const hold = 'taskpoints_emergency_recovery_hold_v1';

async function exercise(mode, copy) {
  const store = new Map(), elements = {};
  const localStorage = {
    getItem: key => store.get(key) ?? null,
    removeItem: key => store.delete(key),
    setItem(key, value) {
      if (key === primary && mode === 'quota') throw Error('quota');
      if (key === primary && mode === 'corrupt') value = '{}';
      store.set(key, value);
    }
  };
  const context = vm.createContext({
    localStorage, confirm: () => true, prompt: () => 'RESTORE', location: {},
    console: {error() {}}, setTimeout: fn => fn(),
    document: {getElementById: id => elements[id] ??= {
      disabled:true, addEventListener(event, fn) { this[event] = fn; }
    }},
    addEventListener(event, fn) { if (event === 'load') elements.load = fn; }
  });
  for (const file of ['storage_health_codec.js','verified_secondary_lock_split.js','verified_secondary_restore_lock_guard.js'])
    vm.runInContext(source(file), context);
  const api = context.TaskPointsStorageHealth;
  const state = {tasks:[{id:'task'}]}, raw = JSON.stringify(state);
  context.record = {status:'passed_verification', raw, rawHash:api.rawHash(raw), counts:api.countsFor(state), ...copy};
  store.set(incident, JSON.stringify({schemaVersion:1,active:true,blockedAtISO:new Date().toISOString(),
    reason:mode === 'other' ? 'suspicious_destructive_write' : 'established_primary_missing',
    previousCounts:{majorTotal:mode === 'older' ? 2 : 1}, previousRawHash:null,candidateCounts:null}));
  vm.runInContext(source('verified_secondary_restore.js')
    .replace('async function readLatest() {','async function readLatest() { return record;')
    .replace('function downloadPackage() {','function downloadPackage() { return true;'), context);
  if (mode === 'empty') store.set(primary, '{"tasks":[],"goldLedger":[]}');
  if (mode === 'ledger') store.set(primary, '{"tasks":[],"goldLedger":[{"amount":1}]}');
  await elements.load();
  if (mode === 'changed') store.set(incident, '{}');
  if (!elements.restoreBtn.disabled) await elements.restoreBtn.click();
  if (mode === 'success' || mode === 'empty') {
    assert.equal(store.get(primary) === context.record.raw, true, elements.message.textContent);
    assert.equal(store.has(incident), false);
    assert.equal(JSON.parse(store.get(hold)).active, true);
    assert.equal(store.get('taskpoints_phase4_storage_mode_v1'), 'off');
    assert.equal(context.location.href, 'index.html');
  } else {
    assert.equal(store.has(incident), true);
    if (mode === 'ledger') assert.equal(JSON.parse(store.get(primary)).goldLedger.length, 1);
    else assert.equal(store.has(primary), mode === 'corrupt');
    assert.equal(context.location.href, undefined);
  }
}
for (const mode of ['success','empty','ledger','changed','other','older','quota','corrupt'])
  test('verified secondary recovery with missing primary - ' + mode, () => exercise(mode));
