const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const start = home.indexOf('// Silver weeks count only after an actual weekly threshold is reached,');
const end = home.indexOf('function addHabitWeeklyCompleteClasses(', start);
assert.ok(start >= 0 && end > start, 'weekly counter logic is present');

function setup() {
  const context = {
    Date, Map, Set, Number, Math, String,
    fromKey(key) {
      const [year, month, day] = String(key).split('-').map(Number);
      return new Date(year, month - 1, day, 12);
    },
    dateKey(d) {
      return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0')].join('-');
    },
    startOfWeek(d) {
      const date = new Date(d);
      date.setDate(date.getDate() - (date.getDay() + 6) % 7);
      return date;
    },
    getHabitCompletionFraction(c) {
      return Number(c?.completionFraction) === 0.5 ? 0.5 : 1;
    }
  };
  context.getCurrentTaskPointsDayKey = (now = new Date('2026-10-18T12:00:00')) => {
    const date = new Date(now);
    if (date.getHours() < 5) date.setDate(date.getDate() - 1);
    return context.dateKey(date);
  };
  vm.createContext(context);
  vm.runInContext(home.slice(start, end), context, { filename: 'habit-silver-week-counter.js' });
  return context.computeHabitSilverWeekCounts;
}
function habit(id, doneKeys, daysPerCompleteWeek = 2, createdAtISO = '2026-09-01T12:00:00.000Z') {
  return { id, name: id, category: 'habit', daysPerCompleteWeek, doneKeys, createdAtISO };
}

test('Oct 12–18 starts at zero and awards exactly one only at the silver threshold', () => {
  const count = setup();
  const habits = [
    habit('incomplete', ['2026-10-12', '2026-10-13'], 3),
    habit('threshold-met', ['2026-10-12', '2026-10-13', '2026-10-14'], 3),
    habit('historically-complete', ['2026-10-01', '2026-10-02'], 2),
    habit('missing-threshold', [], 0)
  ];
  assert.deepEqual(Array.from(count(habits, [], '2026-10-13').values()), [0, 0, 0, 0]);
  assert.deepEqual(Array.from(count(habits, [], '2026-10-18').values()), [0, 1, 0, 0]);
});

test('future Monday–Sunday periods count once apiece, not once per day or per render', () => {
  const count = setup();
  const h = habit('a', ['2026-10-19', '2026-10-20', '2026-10-20', '2026-10-21',
    '2026-10-26', '2026-10-29', '2026-11-02']);
  assert.equal(count([h], [], '2026-10-19').get('a'), 0);
  assert.equal(count([h], [], '2026-10-20').get('a'), 1);
  assert.equal(count([h], [], '2026-10-29').get('a'), 2);
  assert.equal(count([h], [], '2026-10-29').get('a'), 2);
});

test('half completions contribute half a day; legacy missing completion is a full day', () => {
  const count = setup();
  const h = habit('half', ['2026-10-19', '2026-10-20', '2026-10-21']);
  const entries = [
    { source: 'habit', habitId: 'half', dayKey: '2026-10-19', completionFraction: 0.5 },
    { source: 'habit', habitId: 'half', dayKey: '2026-10-20', completionFraction: 0.5 }
  ];
  assert.equal(count([h], entries, '2026-10-20').get('half'), 0);
  assert.equal(count([h], entries, '2026-10-21').get('half'), 1);
});

test('Habit created after launch week starts at zero and can earn its first week', () => {
  const count = setup();
  const newHabit = habit('new', ['2026-10-20', '2026-10-22'], 2, '2026-10-20T12:00:00.000Z');
  assert.equal(count([newHabit], [], '2026-10-20').get('new'), 0);
  assert.equal(count([newHabit], [], '2026-10-22').get('new'), 1);
  const legacy = habit('legacy', [], 2);
  delete legacy.createdAtISO;
  assert.equal(count([legacy], [], '2026-10-18').get('legacy'), 0);
});

test('no configured threshold cannot earn new weeks; vices earn silver credits', () => {
  const count = setup();
  const unconfigured = habit('no-threshold', ['2026-10-19', '2026-10-20'], 0);
  const vice = { ...habit('vice', ['2026-10-19', '2026-10-20']), category: 'vice' };
  const snapshot = JSON.stringify([unconfigured, vice]);
  const result = count([unconfigured, vice], [], '2026-10-20');
  assert.equal(result.get('no-threshold'), 0);
  assert.equal(result.get('vice'), 1);
  assert.equal(JSON.stringify([unconfigured, vice]), snapshot, 'counter must be read-only');
});

test('counter renders a visible silver stat without replacing the silver slab logic', () => {
  assert.match(home, /const silverWeekCounts = computeHabitSilverWeekCounts\(habits, state\.completions\)/);
  assert.match(home, /silverWeekCount: freezeStatuses\.get\(String\(h\.id\)\)\?\.balance \?\? \(silverWeekCounts\.get\(String\(h\.id\)\) \|\| 0\)/);
  assert.match(home, /class="tag habit-silver-weeks"/);
  assert.match(home, /isWeeklyComplete: isHabitWeeklyCompleteForDays\(\s*h, days, visibleCompletionLookup, freezeStatuses\.get\(String\(h\.id\)\)\?\.protectedDays \|\| \[\]\s*\)/);
  assert.match(styles, /\.habitRow \.habitLeft \.tag\.habit-silver-weeks/);
});


test('reaching the threshold during launch week increments from zero immediately', () => {
  const count = setup();
  const item = habit('silver-this-week', ['2026-10-12', '2026-10-15', '2026-10-18'], 3);
  assert.equal(count([item], [], '2026-10-17').get(item.id), 0);
  assert.equal(count([item], [], '2026-10-18').get(item.id), 1);
  assert.equal(count([item], [], '2026-10-19').get(item.id), 1,
    'the silver week is retained after the Monday rollover');
});

test('removing a qualifying completion recalculates the count rather than granting phantom credits', () => {
  const count = setup();
  const item = habit('corrected', ['2026-10-12', '2026-10-18'], 2);
  assert.equal(count([item], [], '2026-10-18').get(item.id), 1);
  item.doneKeys = ['2026-10-12'];
  assert.equal(count([item], [], '2026-10-18').get(item.id), 0);
});


test('silver-week badge displays only the count, retaining its tooltip and accessible label', () => {
  const rendered = home.match(/<span class="tag habit-silver-weeks"[^>]*>[^<]*<\/span>/);
  assert.ok(rendered, 'habit week counter should remain present');
  assert.match(rendered[0], /data-silver-weeks="\$\{silverWeeks\}"/);
  assert.match(rendered[0], /aria-label="\$\{silverWeeks\} \$\{freezeEnabled \?/);
  assert.match(rendered[0], />\$\{silverWeeks\}<\/span>$/);
  assert.doesNotMatch(rendered[0], /\$\{silverWeeks\} wk/);
});

test('silver-week number has a thin white outline with no solid badge fill', () => {
  const rule = styles.match(/\.habitRow \.habitLeft \.tag\.habit-silver-weeks\s*\{([^}]+)\}/);
  assert.ok(rule, 'the habit week badge style is present');
  assert.match(rule[1], /border:\s*1px solid rgba\(255, 255, 255, 0\.95\)\s*!important/);
  assert.match(rule[1], /background:\s*transparent\s*!important/);
  assert.match(rule[1], /justify-content:\s*center/);
  assert.match(rule[1], /color:\s*#fff\s*!important/);
});


test('general Habits tag reset cannot erase the white outlined silver-week badge', () => {
  const genericRule = styles.match(/\.habitRow \.flex\.items-center\.gap-2\.flex-wrap\.text-xs \.tag:not\(\.streak-pill\)([^,]*),/);
  assert.ok(genericRule, 'general Habit metric styles must remain available');
  assert.match(genericRule[1], /:not\(\.habit-silver-weeks\)/,
    'silver week counter must not inherit border:none !important');
  const badges = [...home.matchAll(/<span class="tag habit-silver-weeks"[^>]*>/g)];
  assert.equal(badges.length, 2, 'Habit and Vice badges remain present');
  for (const badge of badges) {
    assert.match(badge[0], /data-silver-weeks="\$\{silverWeeks\}"/);
    assert.doesNotMatch(badge[0], /(?:;|")\s*(?:color|border|border-color)\s*:/);
  }
  assert.match(styles, /\.habitRow \.habitLeft \.tag\.habit-silver-weeks\[data-silver-weeks="0"\]\s*\{[^}]*color:#808995 !important;[^}]*border-color:#808995 !important;/);
});

test('Home requests updated CSS instead of a potentially stale iPhone stylesheet', () => {
  const styleLinks = [...home.matchAll(/href="styles\.css\?v=([^"]+)"/g)].map(match => match[1]);
  assert.equal(styleLinks.length, 3, 'preload, deferred stylesheet and noscript fallback must all use a version');
  assert.equal(new Set(styleLinks).size, 1, 'all Home stylesheet links must use the same version');
  assert.ok(styleLinks.every(version => /^20\d{6}-.+/.test(version) && version.slice(0, 8) >= '20261102'), 'stylesheet must not predate the silver-week counter fix');
});
