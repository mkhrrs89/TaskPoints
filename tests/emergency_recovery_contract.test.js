const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const recovery = fs.readFileSync(path.join(__dirname, '..', 'emergency_recovery.html'), 'utf8');
const status = fs.readFileSync(path.join(__dirname, '..', 'phase4_storage_status.html'), 'utf8');

test('recovery page enters write hold before loading TaskPointsCore', () => {
  const holdAt = recovery.indexOf("localStorage.setItem('taskpoints_phase4_storage_mode_v1', 'off')");
  const coreAt = recovery.indexOf('<script src="scoring_core.js" defer></script>');
  assert.ok(holdAt >= 0);
  assert.ok(coreAt > holdAt);
});

test('scanner checks every retained local and IndexedDB recovery source', () => {
  ['taskpoints_backup_latest', 'taskpoints_backup_prev1', 'taskpoints_backup_prev2', 'taskpoints_backup_prev3']
    .forEach((key) => assert.match(recovery, new RegExp(key)));
  ['phase5a_native_snapshot', 'phase4_primary_snapshot', 'phase4_primary_commit']
    .forEach((id) => assert.match(recovery, new RegExp(id)));
  assert.match(recovery, /IndexedDB legacy per-store copy/);
  assert.match(recovery, /taskpoints_quarantined_snapshot/);
  assert.match(recovery, /taskpoints_phase4_verified_primary_cache_v1/);
});

test('scan is read-only and restore requires confirmation, download, and verification', () => {
  const scanStart = recovery.indexOf('async function scan()');
  const restoreStart = recovery.indexOf('async function restoreCandidate');
  const scanSource = recovery.slice(scanStart, restoreStart);
  assert.doesNotMatch(scanSource, /safeReplaceTaskPointsStorage|saveValidatedSnapshot|removeItem\(STORAGE_KEY/);
  assert.match(recovery, /Final confirmation: restore this saved copy now/);
  assert.match(recovery, /downloadCandidate\(id\);/);
  assert.match(recovery, /Recovery verification failed/);
  assert.match(recovery, /Player images are not touched/);
});

test('storage status exposes the emergency recovery page', () => {
  assert.match(status, /href="emergency_recovery\.html"/);
  assert.match(status, /Emergency Data Recovery/);
});

test('vault recovery independently validates each snapshot without writing to storage', async () => {
  const vm = require('node:vm');
  const inline = recovery.match(/    async function scanSafetyVaultCandidates\(errors\) \{[\s\S]*?\n    \}\n/)[0];
  const counts = Object.fromEntries(['tasks','completions','habits','players','flexActions','gameHistory','matchups','schedule','seasonHistory','reminders','majorTotal'].map(key => [key, key === 'tasks' || key === 'majorTotal' ? 1 : 0]));
  const valid = { id:'latest', raw:'valid', rawHash:'good', counts, createdAtISO:'2026-12-12T21:30:20Z' };
  const slots = [valid, {...valid,id:'prev1',rawHash:'bad'}, {...valid,id:'prev2',counts:{...counts,tasks:2}}, {...valid,id:'prev3',raw:'empty',counts:Object.fromEntries(Object.keys(counts).map(key=>[key,0]))}];
  const found = [], errors = [];
  const context = {
    window:{TaskPointsStorageHealth:{
      readSafetyVault:async()=>({slots}),
      rawHash:()=> 'good',
      parseStoredRaw:raw=>({state:raw==='empty'?{tasks:[]}:{tasks:[{id:'task'}]}})
    }},
    countsFor:state=>state.tasks.length?counts:Object.fromEntries(Object.keys(counts).map(key=>[key,0])),
    addCandidate:candidate=>found.push(candidate),
    errors
  };
  await vm.runInNewContext(inline + '\nscanSafetyVaultCandidates(errors)', context);
  assert.equal(found.length,1);
  assert.equal(found[0].id,'safety-vault-latest');
  assert.equal(found[0].timestamp,valid.createdAtISO);
  assert.equal(errors.length,3);
  assert.match(errors[0],/hash mismatch/);
  assert.match(errors[1],/counts do not match/);
  assert.match(errors[2],/empty/);
  assert.match(recovery,/await scanSafetyVaultCandidates\(errors\)/);
  assert.match(recovery,/storage_health_codec\.js/);
  assert.match(recovery,/storage_health_readers\.js/);
});
