const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('every viewport-fit=cover app page loads the shared safe-area policy', () => {
  const styles = read('styles.css');
  assert.match(styles, /^@import url\("mobile_safe_area\.css\?v=[^"]+"\);/);
  const pages = fs.readdirSync(root).filter(name => name.endsWith('.html'))
    .filter(name => /<meta[^>]*name="viewport"[^>]*viewport-fit=cover/.test(read(name)));
  assert.ok(pages.length >= 35);
  for (const name of pages) {
    const html = read(name);
    assert.ok(/href="(?:styles|mobile_safe_area)\.css(?:\?[^"]*)?"/.test(html), name);
    const body = html.slice(html.search(/^\s*<body\b/im));
    assert.ok(/<(?:main\b|div\b[^>]*(?:id="(?:appRoot|settingsContentRoot)"|class="[^"]*(?:mx-auto|gold-shell)))/.test(body), name);
  }
});

test('safe-area floor protects narrow layouts even without standalone or touch reports and preserves scroll', () => {
  const css = read('mobile_safe_area.css');
  assert.match(css, /--tp-safe-top: env\(safe-area-inset-top, 0px\)/);
  assert.match(css, /@media \(max-width: 767px\),/);
  assert.match(css, /--tp-safe-top: max\(59px, env\(safe-area-inset-top, 0px\)\)/);
  assert.match(css, /\(orientation: landscape\)[\s\S]*?--tp-safe-top: max\(24px,/);
  assert.match(css, /#todayScoreIsland, \[data-scroll-top\]\s*\{\s*top: calc\(var\(--tp-safe-top\)/);
  assert.doesNotMatch(css, /(?:overflow|position|transform|touch-action)\s*:/);
  assert.match(read('dual_write_status.html'), /<body class="tp-safe-body">/);
  for (const name of ['storage_health.html','phase4_storage_status.html','gold_incident_repair_preview.html','verified_secondary_recovery.html','verified_secondary_restore.html','emergency_recovery.html']) assert.ok(/href="mobile_safe_area\.css\?v=20261222-iphone-safe-top-2"/.test(read(name)),name);
});
