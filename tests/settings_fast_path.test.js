const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const source = readFileSync(path.join(__dirname, '../mobile_boot_gate.js'), 'utf8');

test('Settings route uses the deferred runtime transform', () => {
  assert.match(source, /clean === '\/settings\.html'/);
  assert.match(source, /clean === '\/settings'/);
  assert.match(source, /isSettingsPage/);
});

test('Settings receives two paint opportunities before heavy runtime replay', () => {
  assert.match(source, /nextFrame\(\)\.then\(nextFrame\)\.then\(starter\)/);
  assert.match(source, /data-tp-boot-deferred="runtime"/);
});

test('collapsed Settings panels initialize only when opened', () => {
  for (const id of [
    'shadowMigrationSection',
    'storageHealthSection',
    'healthDataManagerSection',
    'habitCalendarReportSection',
    'missingScoresSection',
    'scoringSettingsSection',
    'habitTagColorsSection'
  ]) {
    assert.match(source, new RegExp(`lazySection\\(\\"${id}\\"`));
  }
  assert.match(source, /section\.addEventListener\("toggle", \(\) => \{\s*if \(!section\.open \|\| initialized\) return;\s*requestAnimationFrame\(\(\) => run\(\)\);/);
});

test('repeat actions remain available after first lazy initialization', () => {
  assert.match(source, /window\[functionName\] = function\(\.\.\.args\)/);
  assert.doesNotMatch(source, /initialized && !args\.length/);
});

test('Home prefetches Settings for faster navigation', () => {
  assert.match(source, /rel="prefetch" href="\/settings\.html"/);
});

test('transformed Home and Settings HTML cannot reuse a stale inline runtime shell', () => {
  assert.match(source, /headers\.set\('cache-control', 'no-cache, no-store, must-revalidate'\)/);
  assert.match(source, /headers\.set\('pragma', 'no-cache'\)/);
  assert.match(source, /headers\.set\('expires', '0'\)/);
});


test('every Settings card except Navigation Shortcuts is collapsed', () => {
  assert.ok(source.includes('heading.textContent.trim() === "Navigation Shortcuts"'));
  assert.ok(source.includes('if (card === navigationCard) continue'));
  assert.ok(source.includes('document.createElement("details")'));
  assert.ok(source.includes('card.removeAttribute("open")'));
  assert.ok(source.includes('child !== navigationCard && child.tagName === "DETAILS"'));
});

test('Settings collapse conversion runs before the deferred runtime', () => {
  assert.match(source, /SETTINGS_COLLAPSE_SCRIPT \+ RUNTIME_LOADER_SCRIPT/);
  assert.match(source, /tp-settings-collapsing/);
  assert.match(source, /finally \{\s*finish\(\);\s*\}/);
});
