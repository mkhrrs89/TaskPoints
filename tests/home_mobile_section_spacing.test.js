const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const MOBILE_RHYTHM_COMMENT = '/* Main Home mobile section rhythm: 16px between adjacent cards.';
const cssStart = css.indexOf(MOBILE_RHYTHM_COMMENT);
assert.ok(cssStart >= 0, 'Expected scoped mobile Home spacing rules');
const mobileRules = css.slice(cssStart);

function rule(selector) {
  const marker = selector + ' {';
  const start = mobileRules.lastIndexOf(marker);
  assert.ok(start >= 0, 'Missing mobile rule for ' + selector);
  return mobileRules.slice(start + marker.length, mobileRules.indexOf('}', start));
}

test('Home cards retain their order and every existing card remains present', () => {
  const tokens = [
    'id="homeTopCardStack"',
    'id="homeSeasonChampionshipMount"',
    'id="matchupStreakPanel"',
    'id="homeGraphWidget"',
    'id="homeWorkHoursSection"',
    'id="remindersSection"',
    'id="homeReminderSidecar"'
  ];
  const positions = tokens.map(token => html.indexOf(token));
  assert.ok(positions.every(index => index >= 0), 'Missing an existing Home section');
  assert.ok(positions.every((index, i) => i === 0 || index > positions[i - 1]),
    'Home sections have changed order');
});

test('All five mobile vertical section gaps resolve to 16px', () => {
  assert.match(mobileRules, /^\/\* Main Home mobile section rhythm:[\s\S]*?@media \(max-width: 767px\) \{/);
  assert.match(rule('#homeTopCardStack'), /margin-bottom:\s*16px\s*!important/);
  const betweenTop = rule('#homeTopCardStack > #homeSeasonChampionshipMount,\n  #homeTopCardStack > .inertiaTrendRow');
  assert.match(betweenTop, /margin-top:\s*16px\s*!important/);
  assert.match(betweenTop, /margin-bottom:\s*0\s*!important/);
  assert.match(rule('#homeTopCardStack > .inertiaTrendRow'), /row-gap:\s*16px/);
  assert.match(rule('#homeWorkHoursSection'), /margin-bottom:\s*16px\s*!important/);
  const reminders = rule('.home-reminders-row #remindersSection,\n  .home-reminders-row .home-reminders-sidecar');
  assert.match(reminders, /margin-top:\s*0\s*!important/);
});

test('An optional visible breakdown card also gets a consistent 16px gap', () => {
  assert.match(rule('#todayBreakdownCard'), /margin-bottom:\s*16px\s*!important/);
  assert.match(html, /id="todayBreakdownCard" class="mb-6 hidden"/);
});

test('Mobile-only scope preserves desktop spacing and panel functionality', () => {
  assert.match(html, /id="homeTopCardStack" class="space-y-3 mb-6"/);
  assert.match(html, /class="grid gap-3 inertiaTrendRow"/);
  assert.match(html, /id="homeWorkHoursSection" class="glass home-work-hours-card mb-6"/);
  assert.match(html, /id="homeReminderSidecar"/);
  assert.match(html, /id="homeWorkHoursProgress"/);
  assert.ok(mobileRules.startsWith(MOBILE_RHYTHM_COMMENT));
  assert.ok(mobileRules.trimEnd().endsWith('}'),
    'Last stylesheet override should be confined to the mobile media block');
});

test('Mobile Home header restores a clear landing strip for floating alerts above rank line', () => {
  const rule = css.match(/@media\s*\(max-width:\s*767px\)\s*\{\s*#appRoot\s*>\s*header:has\(\+\s*#homeTopCardStack\)\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(rule, /padding-bottom:\s*48px\s*;/,
    'add actual reserved space beneath the mobile logo without changing its position');
  assert.match(html, /<header class="mb-4">[\s\S]*?<\/header>[\s\S]*?<div id="homeTopCardStack"/,
    'the spacer belongs between the original header and the scoreboard/rank strip');
  assert.match(html, /src="assets\/taskpoints-logo\.png"/);
  assert.match(html, /id="exportBtnMobile"/);
  assert.match(html, /id="importInputMobile"/);
  const versions = [...html.matchAll(/href="styles\.css\?v=([^"]+)"/g)].map(match => match[1]);
  assert.equal(versions.length, 3, 'preload, deferred stylesheet and noscript fallback all use versioned styles');
  assert.equal(new Set(versions).size, 1, 'all three stylesheet URLs must match');
  assert.match(versions[0], /^\d{8}-/);
  assert.ok(versions[0].slice(0, 8) >= '20261124', 'stylesheet version must include or supersede the header gap fix');
  assert.match(css, /\.tp-floating-island\s*\{[^}]*position:\s*fixed\s*;/,
    'alert controls remain floating above the reserved blank space');
});
