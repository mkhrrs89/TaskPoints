const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'mobile_boot_gate.js'), 'utf8');
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const marker = 'export { isHomePagePath, transformHomeBoot };';
const moduleSource = source.slice(0, source.lastIndexOf(marker));
const coordinatorHtml = new Function(moduleSource + String.fromCharCode(10) + 'return COORDINATOR_SCRIPT;')();
const coordinatorJs = coordinatorHtml.slice(coordinatorHtml.indexOf('>') + 1, coordinatorHtml.lastIndexOf('</script>'));

function setup() {
  const nodes = new Map();
  const timers = [];
  let now = 100;
  let titleChanged;
  let reveals = 0;
  function element(id = '') {
    const node = {
      id, textContent: '', style: {}, attributes: {}, children: [],
      classList: { add() {}, remove() {} },
      addEventListener() {}, removeEventListener() {}, querySelector() { return null; },
      setAttribute(key, value) { this.attributes[key] = value; },
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.children.push(child); nodes.set(child.id, child); return child; },
      remove() { nodes.delete(this.id); }
    };
    return node;
  }
  const title = element('matrixTitle');
  const splash = element('bootSplash');
  nodes.set('matrixTitle', title);
  nodes.set('bootSplash', splash);
  const body = element('body');
  const document = {
    body, documentElement: { classList: { contains(name) { return name === 'tp-boot-pending'; } } },
    getElementById(id) { return nodes.get(id) || null; },
    createElement() { return element(); },
    addEventListener() {}, removeEventListener() {}
  };
  const window = {
    addEventListener() {}, removeEventListener() {},
    __tpCompleteBootView() { reveals++; }
  };
  const context = {
    window, document, Promise, Event: class Event { constructor(type) { this.type = type; } },
    MutationObserver: class { constructor(fn) { titleChanged = fn; } observe() {} disconnect() {} },
    performance: { now() { return now; } },
    console: { error() {} },
    setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
    clearTimeout() {}
  };
  vm.runInNewContext(coordinatorJs, context);
  return { window, document, nodes, timers, reveals: () => reveals,
    finishTitle() { title.textContent = 'TASKPOINTS'; titleChanged(); },
    advance(ms) { now += ms; } };
}

test('early Home preloads use the same versioned URLs as the deferred scripts', () => {
  for (const file of ['home_rank_percentile_line.js', 'gold_season_interest.js']) {
    const src = Array.from(home.matchAll(/<script src="([^"]+)"/g), m => m[1])
      .find(url => url.startsWith(file + '?'));
    assert.ok(src && source.includes('<link rel="preload" as="script" href="' + src + '">'));
  }
});

test('composited title overlaps runtime but Home waits for the final letter and hold', async () => {
  const h = setup();
  const gate = h.window.__tpMobileBootCoordinator;
  const frames = [];
  h.window.__tpMatrixCompositor = true;
  h.window.requestAnimationFrame = fn => frames.push(fn);
  let starts = 0;
  gate.installRuntimeStarter(() => { starts++; gate.requestReveal(); });
  frames.shift()();
  assert.equal(starts, 0);
  frames.shift()();
  await h.timers.find(t => t.ms === 0).fn();
  assert.equal(starts, 1);
  assert.equal(h.reveals(), 0);
  h.finishTitle();
  assert.equal(h.reveals(), 0);
  const hold = h.timers.at(-1);
  assert.ok(hold.ms > 0 && hold.ms < 1000);
  h.advance(hold.ms);
  hold.fn();
  assert.equal(h.reveals(), 1);
  assert.equal(starts, 1);
});

test('skip before early start never executes the runtime twice or reveals a failed load', async () => {
  const h = setup();
  const gate = h.window.__tpMobileBootCoordinator;
  const frames = [];
  h.window.__tpMatrixCompositor = true;
  h.window.requestAnimationFrame = fn => frames.push(fn);
  let starts = 0;
  gate.installRuntimeStarter(() => { starts++; throw new Error('blocked'); });
  gate.requestReveal({ skipped: true });
  frames.shift()();
  frames.shift()();
  await h.timers.find(t => t.ms === 0).fn();
  assert.equal(starts, 1);
  assert.equal(h.reveals(), 0);
  assert.ok(h.nodes.has('tp-boot-recovery-notice'));
});

test('after eleven seconds of stalled startup a visible, tappable Recovery link is outside the splash', () => {
  const h = setup();
  assert.ok(home.includes(':not(#bootSplash):not(#tp-boot-recovery-notice)'), 'startup CSS must not conceal the recovery notice');
  assert.ok(home.includes('if (viewFinished || window.__tpMobileBootCoordinator?.isRevealed?.()) return;'),
    'animation-complete flag must not cancel the data-load watchdog');
  const watchdog = h.timers.find(x => x.ms === 11000);
  assert.ok(watchdog, 'coordinator must have its own independent timeout');
  watchdog.fn();
  const notice = h.nodes.get('tp-boot-recovery-notice');
  assert.ok(notice, 'Recovery notice must be created');
  assert.ok(h.document.body.children.includes(notice), 'notice must be outside intercepting splash');
  assert.equal(notice.children[2].href, '/emergency_recovery.html');
  assert.match(notice.style.cssText, /pointer-events:auto/);
  assert.equal(h.reveals(), 0, 'must never show empty Home just to unblock user');
});

test('a rejected runtime shows Recovery instead of remaining on a silent loading splash', async () => {
  const h = setup();
  const coordinator = h.window.__tpMobileBootCoordinator;
  coordinator.installRuntimeStarter(() => Promise.reject(new Error('simulated load failure')));
  coordinator.requestReveal({ skipped: true });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.ok(h.nodes.has('tp-boot-recovery-notice'));
  assert.equal(coordinator.isRevealed(), false);
  assert.equal(h.reveals(), 0);
});

test('successful initialization removes an earlier slow-startup notice', async () => {
  const h = setup();
  h.timers.find(x => x.ms === 11000).fn();
  const coordinator = h.window.__tpMobileBootCoordinator;
  coordinator.installRuntimeStarter(() => {
    coordinator.requestReveal({ skipped: true });
  });
  coordinator.requestReveal({ skipped: true });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(coordinator.isRevealed(), true);
  assert.equal(h.reveals(), 1);
  assert.equal(h.nodes.has('tp-boot-recovery-notice'), false);
});


test('storage recovery error leaves Home hidden and explains the protection', async () => {
  const h = setup();
  const coordinator = h.window.__tpMobileBootCoordinator;
  const error = new Error('missing established primary');
  error.code = 'TASKPOINTS_STORAGE_RECOVERY_REQUIRED';
  coordinator.installRuntimeStarter(() => Promise.reject(error));
  coordinator.requestReveal({ skipped: true });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  const notice = h.nodes.get('tp-boot-recovery-notice');
  assert.equal(notice.children[0].textContent, 'Storage protection activated');
  assert.equal(notice.children[2].href, '/emergency_recovery.html');
  assert.equal(h.reveals(), 0);
});

const loaderHtml = new Function(moduleSource + String.fromCharCode(10) + 'return RUNTIME_LOADER_SCRIPT;')();
const preflightSource = loaderHtml.slice(loaderHtml.indexOf('  function probeIndependentBackup('),
  loaderHtml.indexOf('  const starter = async'));
const vaultName = 'taskpoints_safety_vault_v1';
const secondaryName = 'taskpoints_verified_secondary_v1';
const primaryKey = 'taskpoints_v1';
const lifecycleKey = 'taskpoints_primary_lifecycle_v1';
const incidentKey = 'taskpoints_storage_guard_incident_v1';
function backupProbeHarness(initial = {}, databases = {}, options = {}) {
  const rows = new Map(Object.entries(initial));
  const opens = [], modes = [], aborted = [], writes = [];
  const window = {
    localStorage: {
      getItem(key) { return rows.get(key) ?? null; },
      setItem(key, value) {
        if (options.failWrites) throw new Error('quota');
        writes.push(key); rows.set(key, String(value));
      }
    },
    indexedDB: {
      open(name) {
        opens.push(name);
        const request = {};
        queueMicrotask(() => {
          if (!databases[name]) {
            request.transaction = { abort() { aborted.push(name); } };
            request.onupgradeneeded();
            return;
          }
          request.result = {
            objectStoreNames: { contains: key => key === 'snapshots' },
            transaction(_name, mode) {
              modes.push(mode);
              return { objectStore() { return { get(id) {
                const read = {};
                queueMicrotask(() => {
                  read.result = databases[name][id];
                  if (options.restoreDuringRead) rows.set(primaryKey, 'restored');
                  read.onsuccess();
                });
                return read;
              }}; }};
            },
            close() {}
          };
          request.onsuccess();
        });
        return request;
      }
    }
  };
  const run = new Function('window', 'setTimeout', 'clearTimeout',
    preflightSource + '\nreturn preflightIndependentRecovery;')(window, () => 1, () => {});
  return { run, rows, window, opens, modes, aborted, writes };
}

test('healthy startup and confirmed reset do not open backup databases', async () => {
  const existing = { [vaultName]: { latest: { counts: { majorTotal: 34000 } } } };
  for (const initial of [{ [primaryKey]: 'saved', [lifecycleKey]: 'present' }, { [lifecycleKey]: 'confirmed_reset' }]) {
    const h = backupProbeHarness(initial, existing);
    assert.equal(await h.run(), false);
    assert.deepEqual(h.opens, []);
  }
});

test('fresh install probe aborts database creation and does not write local evidence', async () => {
  const h = backupProbeHarness();
  assert.equal(await h.run(), false);
  assert.deepEqual(h.aborted, [vaultName, secondaryName]);
  assert.deepEqual(h.writes, []);
});

test('surviving vault and native secondary records independently block missing-primary startup', async () => {
  const healthy = { counts: { majorTotal: 34000 } };
  for (const databases of [
    { [vaultName]: { latest: { counts: { majorTotal: 0 } }, prev1: healthy } },
    { [secondaryName]: { home_native_latest: healthy } }
  ]) {
    const h = backupProbeHarness({}, databases);
    assert.equal(await h.run(), true);
    assert.ok(h.modes.every(mode => mode === 'readonly'));
    assert.equal(JSON.parse(h.rows.get(incidentKey)).previousCounts.majorTotal, 34000);
    assert.equal(h.rows.get('taskpoints_phase4_storage_mode_v1'), 'off');
    assert.equal(h.rows.has(primaryKey), false);
  }
});

test('independent probe avoids stale latch if another page restores primary; retains evidence if metadata write fails', async () => {
  const existing = { [vaultName]: { latest: { counts: { majorTotal: 34000 } } } };
  const restored = backupProbeHarness({}, existing, { restoreDuringRead: true });
  assert.equal(await restored.run(), false);
  assert.deepEqual(restored.writes, []);
  const quota = backupProbeHarness({}, existing, { failWrites: true });
  assert.equal(await quota.run(), true);
  assert.equal(quota.window.__taskPointsIndependentRecoveryEvidence.counts.majorTotal, 34000);
});

test('Home provides a static verified-copy link outside the splash before runtime startup', () => {
  const markup = new Function(moduleSource + '\nreturn BOOT_RECOVERY_LINK;')();
  assert.match(markup, /href="\/verified_secondary_recovery\.html"/);
  assert.match(markup, /#bootSplash ~ #tp-verified-copy-link/);
  assert.match(markup, /pointer-events:auto!important/);
  assert.match(source, /element.after\(BOOT_RECOVERY_LINK \+ COORDINATOR_SCRIPT/);
  assert.doesNotMatch(markup, /<script|onclick|localStorage/);
});

test('missing-primary incident blocks Home before deferred runtime execution', async () => {
  const body = loaderHtml.slice(loaderHtml.indexOf('  const starter = async'),loaderHtml.indexOf('    await replayDeferredRuntime()'));
  const startup = vm.runInNewContext(body + '\n}; starter;', {
    isSettingsPage: false, window:{localStorage:{getItem:key=>key==='taskpoints_v1'?null:
      JSON.stringify({active:true,reason:'established_primary_missing'})}}
  });
  await assert.rejects(startup(),{code:'TASKPOINTS_STORAGE_RECOVERY_REQUIRED'});
});

test('an empty shell cannot reopen Home over an unresolved missing-save incident', async () => {
  const body = loaderHtml.slice(loaderHtml.indexOf('  const starter = async'),loaderHtml.indexOf('    await replayDeferredRuntime()'));
  const startup = vm.runInNewContext(body + '\n}; starter;', {
    isSettingsPage:false, preflightIndependentRecovery:async()=>false,
    window:{localStorage:{getItem:key=>key==='taskpoints_v1'?'{"tasks":[]}':
      JSON.stringify({active:true,reason:'established_primary_missing'})}}
  });
  await assert.rejects(startup(),{code:'TASKPOINTS_STORAGE_RECOVERY_REQUIRED'});
});

test('local evidence stops a missing primary before Home replay, including on database failure',async()=>{
  for(const initial of [{[lifecycleKey]:'present'},{taskpoints_storage_data_loss_guard_v1:JSON.stringify({lastVaultCounts:{majorTotal:36138},phase5cLastVerifiedCounts:{majorTotal:36144}})}]){
    const h=backupProbeHarness(initial);
    assert.equal(await h.run(),true);
    assert.deepEqual(h.opens,[]);
    const incident=JSON.parse(h.rows.get(incidentKey));
    assert.equal(incident.reason,'established_primary_missing');
    if(!initial[lifecycleKey])assert.equal(incident.previousCounts.majorTotal,36144);
    assert.equal(h.rows.has(primaryKey),false);
  }
});
