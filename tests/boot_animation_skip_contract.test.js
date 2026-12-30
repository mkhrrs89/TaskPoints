const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function between(start, end) {
  const startIndex = html.indexOf(start);
  const endIndex = html.indexOf(end, startIndex + start.length);
  assert.notEqual(startIndex, -1, `missing ${start}`);
  assert.notEqual(endIndex, -1, `missing ${end}`);
  return html.slice(startIndex, endIndex);
}

test('opening splash visibly offers tap-to-skip and is keyboard reachable', () => {
  assert.match(html, /id="bootSplash"[\s\S]*role="button"[\s\S]*tabindex="0"/);
  assert.match(html, /Tap anywhere to skip/);
  assert.match(html, /\.bootSkipHint\s*\{/);
  assert.match(html, /touch-action:\s*manipulation/);
});

test('early splash controller reveals the app immediately on skip', () => {
  const early = between('<script id="tp-early-matrix-bootstrap">', '</script>');
  assert.match(early, /window\.__tpCompleteBootView = completeBootView/);
  assert.match(early, /const requestSkip = \(\) => \{[\s\S]*?titleEl\.classList\.add\("tp-matrix-skip"\);[\s\S]*?settleMatrixTitle\(\);\s*finish\(\);[\s\S]*?window\.__tpCompleteBootView\?\.\(\{ skipped: true \}\);/);
  assert.match(early, /classList\.remove\("tp-boot-pending"\)/);
  assert.match(early, /classList\.add\("tp-boot-seen"\)/);
  assert.match(early, /window\.dispatchEvent\(new Event\("tp:bootFinished"\)\)/);
  assert.match(early, /addEventListener\("touchstart", requestSkip/);
  assert.match(early, /addEventListener\("keydown", requestSkipFromKey\)/);
});

test('a skip requested before appRoot exists is completed before scoring core runs', () => {
  const readyIndex = html.indexOf('id="tp-boot-skip-ready"');
  const coreIndex = html.indexOf('<script src="/scoring_core.js"></script>');
  assert.ok(readyIndex > 0 && coreIndex > readyIndex);
  assert.match(html.slice(readyIndex, coreIndex), /__tpBootRevealPending/);
  assert.match(html.slice(readyIndex, coreIndex), /__tpCompleteBootView/);
});

test('late boot gate delegates to the shared completion function without double finishing', () => {
  const late = between('<script>\n(function(){\n  let bootFinished = false;', '// failsafe in case the bootstrap cannot complete');
  assert.match(late, /bootFinished \|\| window\.__tpBootViewFinished/);
  assert.match(late, /window\.__tpCompleteBootView\(\{ skipped: false \}\)/);
});

test('Home loads both layout stylesheets before the first visible page', () => {
  const head = between('<head>', '</head>');
  assert.match(head, /<link rel="stylesheet" href="assets\/tailwind\.css">/);
  assert.match(head, /<link rel="stylesheet" href="styles\.css\?[^"]+">/);
  assert.doesNotMatch(head, /rel="stylesheet"[^>]*media="print"/);
});

test('return visits suppress the raw shell until boot and the first render both finish', () => {
  const vm = require('node:vm');
  const prepaint = between('<style id="tp-prepaint">', '<script src="home_indexeddb_bootstrap.js">');
  const source = prepaint.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const bootFirst of [true, false]) {
    const classes = new Set();
    const root = {classList: {
      add(...names) { names.forEach(name => classes.add(name)); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle() {}
    }};
    const window = {};
    vm.runInNewContext(source, {
      window, document: {documentElement: root, getElementById() { return null; }},
      sessionStorage: {getItem() { return '1'; }}, setTimeout() {}
    });
    assert.ok(classes.has('tp-boot-seen'));
    assert.ok(classes.has('tp-home-return-pending'));
    assert.ok(!classes.has('tp-boot-pending'), 'do not replay the animation');
    window[bootFirst ? '__tpBootViewFinished' : '__tpHomeInitialRenderComplete'] = true;
    window.__tpRevealReturningHome();
    assert.ok(classes.has('tp-home-return-pending'));
    window[bootFirst ? '__tpHomeInitialRenderComplete' : '__tpBootViewFinished'] = true;
    window.__tpRevealReturningHome();
    assert.ok(!classes.has('tp-home-return-pending'));
  }
  assert.match(html, /html\.tp-home-return-pending body > \*:not\(#bootSplash\):not\(#tp-boot-recovery-notice\)\s*\{\s*visibility:hidden !important;\s*opacity:0 !important;\s*pointer-events:none !important;/);
  const render = between('function renderAll(options = {})', 'function escapeHtml');
  assert.ok(render.indexOf('window.__tpHomeInitialRenderComplete = true') > render.indexOf('renderStats()'));
  assert.match(render, /__tpHomeInitialRenderComplete = true;\s*window\.__tpRevealReturningHome\?\.\(\)/);
  assert.match(html, /window\.__tpRevealReturningHome\?\.\(\);\s*window\.dispatchEvent\(new Event\("tp:bootFinished"\)\)/);
});
