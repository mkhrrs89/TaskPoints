const test = require('node:test');
const assert = require('node:assert/strict');

async function flushDeferredRemovalAndResetMirror() {
  // Let an unconfirmed remove->set operation settle without deleting the primary.
  await Promise.resolve();
  await Promise.resolve();
}

test('only confirmed Reset All mirrors an empty state; unconfirmed removal and temporary replacement preserve data', async () => {
  const rows = new Map();
  const queued = [];
  global.window = global;
  global.Storage = undefined;
  global.localStorage = {
    getItem: (key) => rows.has(String(key)) ? rows.get(String(key)) : null,
    setItem: (key, value) => { rows.set(String(key), String(value)); },
    removeItem: (key) => { rows.delete(String(key)); }
  };
  global.TaskPointsCore = {
    STORAGE_KEY: 'taskpoints_v1',
    queueShadowDualWrite: (state, options) => {
      queued.push({ state, options });
      return Promise.resolve({ status: 'passed_verification' });
    }
  };
  delete global.__taskPointsPhase2ResetHookInstalled;
  delete require.cache[require.resolve('../phase2_reset_hook.js')];
  require('../phase2_reset_hook.js');

  localStorage.setItem('taskpoints_v1', '{"old":true}');
  localStorage.removeItem('taskpoints_v1');
  await flushDeferredRemovalAndResetMirror();
  assert.equal(localStorage.getItem('taskpoints_v1'), '{"old":true}');
  assert.deepEqual(queued, []);
  assert.equal(TaskPointsCore.hasConfirmedTaskPointsReset(), false);

  assert.equal(TaskPointsCore.confirmedResetAllStorage(), true);
  await flushDeferredRemovalAndResetMirror();
  assert.equal(localStorage.getItem('taskpoints_v1'), null);
  assert.equal(TaskPointsCore.hasConfirmedTaskPointsReset(), true);
  assert.deepEqual(queued, [{ state: {}, options: { reset: true } }]);

  queued.length = 0;
  localStorage.setItem('taskpoints_v1', '{"old":true}');
  localStorage.removeItem('taskpoints_v1');
  localStorage.setItem('taskpoints_v1', '{"new":true}');
  await flushDeferredRemovalAndResetMirror();
  assert.deepEqual(queued, []);
  assert.equal(localStorage.getItem('taskpoints_v1'), '{"new":true}');
  assert.equal(TaskPointsCore.hasConfirmedTaskPointsReset(), false);
});
