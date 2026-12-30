const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = global;
require('../scoring_core.js');
const core = global.TaskPointsCore;
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const streaksPage = fs.readFileSync(path.join(__dirname, '..', 'streaks.html'), 'utf8');

function keys(first, last) {
  const result = [];
  for (let key = first; key <= last; key = core.addDaysToDateKey(key, 1)) result.push(key);
  return result;
}
function habit(doneKeys, overrides = {}) {
  return {
    id: 'habit-a', name: 'Habit A', category: 'habit',
    streakMultiplierEnabled: true, streakMultiplierStartDateKey: '2026-10-12',
    daysPerCompleteWeek: 2, pointsPerDay: 10, doneKeys, ...overrides
  };
}
function entry(dayKey, fraction = 1, points = 10) {
  return {
    id: 'habit-' + dayKey, source: 'habit', habitId: 'habit-a',
    dayKey, completedAtISO: dayKey + 'T12:00:00.000Z',
    completionFraction: fraction, points
  };
}
function state(h, completions = null) {
  return { habits: [h], completions: completions ?? h.doneKeys.map(key => entry(key)) };
}
function status(h, s, key) {
  return core.getHabitFreezeStatus(h, s, key);
}

test('converts all earned silver weeks since Oct 12 into opening credits without past charges', () => {
  const done = keys('2026-10-12', '2026-11-01');
  const h = habit(done);
  const s = state(h);
  const opening = status(h, s, '2026-11-02');
  assert.equal(opening.earned, 3);
  assert.equal(opening.balance, 3);
  assert.equal(opening.spent, 0);
  assert.equal(opening.streak, 21);
  assert.deepEqual(opening.protectedDays, []);
});

test('two missed days each spend a freeze and preserve the 21-day bonus at 21, not 23', () => {
  const done = keys('2026-10-12', '2026-11-01');
  const h = habit([...done, '2026-11-04']);
  const s = state(h);
  const before = status(h, s, '2026-11-02');
  const afterOneMiss = status(h, s, '2026-11-03');
  const afterTwoMisses = status(h, s, '2026-11-04');
  assert.equal(before.balance, 3);
  assert.equal(afterOneMiss.balance, 2);
  assert.equal(afterTwoMisses.balance, 2);
  assert.equal(afterTwoMisses.earned, 4, 'the two white freezes make Nov 2–8 a silver week');
  assert.equal(afterTwoMisses.spent, 2);
  assert.deepEqual(afterTwoMisses.protectedDays, ['2026-11-02', '2026-11-03']);
  assert.equal(afterTwoMisses.streak, 22, 'only completed days count toward streak length');
  assert.equal(core.pointsForCompletion(entry('2026-11-04'), s), 12.32);
  assert.equal(s.completions.some(row => row.dayKey === '2026-11-02'), false);
  assert.equal(s.completions.some(row => row.dayKey === '2026-11-03'), false);
});

test('missing today does not spend a freeze until the next TaskPoints day', () => {
  const h = habit(['2026-10-26', '2026-10-27', '2026-10-31', '2026-11-01']);
  const s = state(h);
  assert.equal(status(h, s, '2026-11-02').spent, 0);
  assert.equal(status(h, s, '2026-11-03').spent, 1);
});

test('half completions preserve daily streak without consuming a freeze or earning full-week credit', () => {
  const days = ['2026-10-26', '2026-10-27', '2026-11-01', '2026-11-02'];
  const h = habit(days, { daysPerCompleteWeek: 2 });
  const s = state(h, [entry(days[0]), entry(days[1]), entry(days[2]), entry(days[3], 0.5, 5)]);
  const out = status(h, s, '2026-11-02');
  assert.equal(out.spent, 0);
  assert.equal(out.streak, 2);
  assert.equal(out.earned, 1, 'half completion contributes 0.5 to the silver threshold');
  assert.equal(core.pointsForCompletion(entry('2026-11-02', 0.5, 5), s), 5.05);
});

test('a first missed day after only one completion does not spend a freeze', () => {
  const h = habit(['2026-10-26', '2026-10-27', '2026-11-01']);
  const s = state(h);
  const out = status(h, s, '2026-11-03');
  assert.equal(out.earned, 1);
  assert.equal(out.spent, 0);
  assert.equal(out.balance, 1);
  assert.equal(out.streak, 0);
});

test('when the last freeze is spent, the next miss resets streak and bonus', () => {
  const h = habit(['2026-10-26', '2026-10-27', '2026-10-31', '2026-11-01', '2026-11-04'], { daysPerCompleteWeek: 3 });
  const s = state(h);
  const out = status(h, s, '2026-11-04');
  assert.equal(out.earned, 1);
  assert.equal(out.spent, 1);
  assert.deepEqual(out.protectedDays, ['2026-11-02']);
  assert.equal(out.balance, 0);
  assert.equal(out.streak, 1);
  assert.equal(core.pointsForCompletion(entry('2026-11-04'), s), 10);
});

test('backfilling a missed day refunds its freeze; editing a half day also recomputes awards', () => {
  const h = habit(keys('2026-10-12', '2026-11-01').concat('2026-11-04'));
  const s = state(h);
  const original = status(h, s, '2026-11-04');
  assert.equal(original.spent, 2);
  h.doneKeys.push('2026-11-02');
  s.completions.push(entry('2026-11-02'));
  const updated = status(h, s, '2026-11-04');
  assert.equal(updated.spent, 1);
  assert.equal(updated.earned, original.earned, 'the frozen week was already silver; backfill does not award it twice');
  assert.equal(updated.balance, original.balance + 1, 'restoring a completion refunds the one freeze');
  assert.equal(updated.streak, original.streak + 1);
  // Source state is not given a mutable "freezesRemaining" counter.
  assert.equal(Object.hasOwn(h, 'freezesRemaining'), false);
});

test('disabled multipliers do not use freezes; vices retain opening credits without pre-launch automatic spending', () => {
  const h = habit(keys('2026-10-12', '2026-11-01'), { streakMultiplierEnabled: false });
  const s = state(h);
  assert.deepEqual(status(h, s, '2026-11-04'), {
    balance: 0, earned: 0, spent: 0, streak: 0, protectedDays: []
  });
  const vice = habit(h.doneKeys, { category: 'vice', streakMultiplierEnabled: true });
  assert.equal(status(vice, state(vice), '2026-11-04').spent, 0);
  assert.equal(status(vice, state(vice), '2026-11-04').earned, 3);
});

test('freeze threshold earns one as soon as met, never twice in one week', () => {
  const h = habit(['2026-11-02', '2026-11-03', '2026-11-04'], { daysPerCompleteWeek: 2 });
  const s = state(h);
  assert.equal(status(h, s, '2026-11-02').balance, 0);
  assert.equal(status(h, s, '2026-11-03').balance, 1);
  assert.equal(status(h, s, '2026-11-04').earned, 1);
});

test('Home displays balance for enabled habits and keeps silver count for disabled habits', () => {
  assert.match(home, /const freezeStatuses = new Map\(\)/);
  assert.match(home, /getHabitFreezeStatus\?\.\(\s*h,\s*\{ completions: completedRowsByHabit\.get\(String\(h\.id\)\) \|\| \[\] \}, currentFreezeDay\s*\)/);
  assert.match(home, /silverWeekCount: freezeStatuses\.get\(String\(h\.id\)\)\?\.balance \?\?/);
  assert.match(home, /freezeEnabled: freezeStatuses\.has\(String\(h\.id\)\)/);
  assert.match(home, /h\.__streak = status\.streak/);
  assert.match(home, /Available streak freezes/);
});


test('shared at-risk streak display retains the full protected streak and next-day bonus', () => {
  const h = habit(keys('2026-10-12', '2026-11-01'));
  const s = state(h);
  const rows = core.getAtRiskStreakRows(s, { todayKey: '2026-11-03', pendingDeltas: [] });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].streak, 21, 'a protected November 2 miss keeps the previously earned streak');
  assert.equal(rows[0].bonus, 2.32);
  assert.equal(rows[0].pointsAtRisk, 2.32);
});

test('edited history never changes stored snapshots merely by reading freeze balances', () => {
  const h = habit(keys('2026-10-12', '2026-11-01'));
  const s = state(h);
  const before = JSON.stringify(s);
  const first = status(h, s, '2026-11-04');
  const second = status(h, s, '2026-11-04');
  assert.deepEqual(first, second, 'repeated renders do not burn additional freezes');
  assert.equal(JSON.stringify(s), before, 'balance calculations do not mutate canonical data');
});

test('Home uses the 5am TaskPoints day key for charging missed days', () => {
  assert.match(home, /const currentFreezeDay = getCurrentTaskPointsDayKey\(\)/);
  assert.match(home, /getHabitFreezeStatus\?\.\(\s*h,\s*\{ completions: completedRowsByHabit\.get\(String\(h\.id\)\) \|\| \[\] \}, currentFreezeDay\s*\)/);
});

test('Home indexes completion rows once for all habit freeze status calculations', () => {
  assert.match(home, /const completedRowsByHabit = new Map\(\)/);
  assert.match(home, /completedRowsByHabit\.get\(id\)\.push\(completion\)/);
  assert.match(home, /getHabitFreezeStatus\?\.\(/);
});

test('Streaks completed table follows canonical freeze-aware streak length', () => {
  assert.match(streaksPage, /currentStreak = core\.getHabitFreezeStatus\(projectedHabit, state, todayKey\)\.streak/);
  assert.match(streaksPage, /if \(currentStreak > 0\) current\.push\(makeRow\(habit, currentStreak, todayKey, state\)\)/);
  assert.match(streaksPage, /src="scoring_core\.js\?v=20261209-vice-freezes-1"/);
});

test('a spent freeze uses bordered brushed-metal styling without changing freeze behavior', () => {
  const styles = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  const rule = styles.match(/\.habitDay\.off\.streak-freeze-used\s*\{([^}]+)\}/);
  assert.ok(rule, 'freeze-protected missed days have a dedicated visual rule');
  assert.match(rule[1], /var\(--tp-brushed-overlay\)/, 'uses the completed-week metal texture');
  assert.match(rule[1], /var\(--tp-brushed-base\)\s*!important/, 'uses the completed-week metal surface');
  assert.match(rule[1], /color:\s*#f8fafc\s*!important/, 'light text contrasts with steel');
  assert.match(rule[1], /border:\s*2px solid rgba\(222, 235, 242, 0\.96\)\s*!important/, 'silver border distinguishes frozen from missed');
  assert.match(rule[1], /box-shadow:[\s\S]*?\!important/, 'dimensional metallic edge');
  assert.doesNotMatch(rule[1], /#ffffff|#000000/, 'no solid white tile remains');
  assert.match(rule[1], /font-weight:\s*800\s*!important/, 'frozen day number is bold');
  assert.match(home, /const protectedDayKeys = new Set\(options\.protectedDays \|\| \[\]\)/);
  assert.match(home, /const isFreezeProtected = status === 'off' && protectedDayKeys\.has\(d\.key\)/);
  assert.match(home, /const isPastIncomplete = !on && !isFreezeProtected/);
  assert.match(home, /isFreezeProtected \? ' streak-freeze-used' : ''/);
  assert.match(home, /protectedDays: freezeStatuses\.get\(String\(h\.id\)\)\?\.protectedDays \|\| \[\]/);
  assert.match(home, /'past-failed', 'streak-freeze-used'/, 'live taps clear stale freeze visuals');
});

test('a refunded or spent freeze changes the protected-day projection without changing completion data', () => {
  const h = habit(keys('2026-10-12', '2026-11-01').concat('2026-11-04'));
  const s = state(h);
  const before = status(h, s, '2026-11-04');
  assert.deepEqual(before.protectedDays, ['2026-11-02', '2026-11-03']);
  assert.equal(before.balance, 2);
  h.doneKeys.push('2026-11-02');
  s.completions.push(entry('2026-11-02'));
  const after = status(h, s, '2026-11-04');
  assert.deepEqual(after.protectedDays, ['2026-11-03']);
  assert.equal(after.balance, 3);
  assert.equal(after.earned, before.earned, 'backfilling a frozen day cannot earn the same silver week twice');
  assert.ok(!after.protectedDays.includes('2026-11-02'));
});

test('vice freeze launch protects neutral and failed closed days without changing old scores or recording completions', () => {
  const h = habit(keys('2026-12-01','2026-12-08').concat('2026-12-11'), {category:'vice',failedKeys:['2026-12-09'],daysPerCompleteWeek:2});
  const s = state(h,h.doneKeys.map(key=>({...entry(key),source:'vice'})));
  const before = JSON.stringify(s);
  const opening = status(h,s,'2026-12-09');
  assert.equal(opening.balance,1);
  assert.equal(opening.spent,1);
  assert.equal(opening.streak,8,'today explicitly failed but protected');
  assert.deepEqual(opening.protectedDays,['2026-12-09']);
  const after = status(h,s,'2026-12-11');
  assert.deepEqual(after.protectedDays,['2026-12-09','2026-12-10']);
  assert.equal(after.streak,9);
  assert.equal(core.pointsForCompletion({...entry('2026-12-11'),source:'vice'},s),10.83);
  assert.equal(core.pointsForCompletion({...entry('2026-12-08'),source:'vice'},s),10.72);
  assert.equal(JSON.stringify(s),before);
  const risk = core.getAtRiskStreakRows(s,{todayKey:'2026-12-10',pendingDeltas:[]});
  assert.equal(risk[0].streak,8);
  const manually = {...h,doneKeys:h.doneKeys.filter(d=>d!=='2026-12-04')};
  const elig = core.getHabitManualFreezeEligibility(manually,state(manually),'2026-12-04','2026-12-08');
  assert.equal(elig.ok,true);
  const frozen = {...manually,manualStreakFreezeDays:['2026-12-04']};
  assert.deepEqual(core.normalizeImportedFullBackupState({habits:[frozen],tasks:[],completions:[]},{}).habits[0].manualStreakFreezeDays,['2026-12-04']);
  assert.equal(status({...h,streakMultiplierEnabled:false},s,'2026-12-11').spent,0);
});
test('vice UI retains failed red state with freeze border and supports the shared long press',()=>{
  const section=home.slice(home.indexOf('function renderVices(){'),home.indexOf('function openHabitModal()'));
  assert.match(section,/getHabitFreezeStatus/);
  assert.match(section,/habit-silver-weeks/);
  assert.match(section,/streak-freeze-used/);
  assert.match(section,/showHabitFreezePopup\(gesture\.habitId, gesture\.dayKey\)/);
  assert.match(section,/if \(gesture\.longPressed\)/);
  assert.match(section,/clearLongPressTimer\(tap\)/);
  assert.match(section,/contextmenu/);
});

test('explicit vice failure spends immediately, is reversible, and never double spends at rollover', () => {
  const h = habit(keys('2026-12-01','2026-12-08'), {category:'vice',failedKeys:[]});
  const s = state(h,h.doneKeys.map(key=>({...entry(key),source:'vice'})));
  const initial = status(h,s,'2026-12-09');
  assert.equal(initial.balance,2);
  assert.equal(initial.spent,0);
  h.failedKeys.push('2026-12-09');
  const before = JSON.stringify(s);
  const frozen = status(h,s,'2026-12-09');
  assert.equal(frozen.spent,1);
  assert.equal(frozen.balance,1);
  assert.equal(frozen.streak,8);
  assert.deepEqual(frozen.protectedDays,['2026-12-09']);
  assert.deepEqual(status(h,s,'2026-12-10'),frozen,'rollover must not charge again');
  assert.equal(JSON.stringify(s),before,'freeze projection must not add completion rows');
  h.failedKeys.length = 0;
  assert.deepEqual(status(h,s,'2026-12-09'),initial,'unmarking today refunds the freeze');
  h.doneKeys.push('2026-12-09');
  s.completions.push({...entry('2026-12-09'),source:'vice'});
  const success = status(h,s,'2026-12-09');
  assert.equal(success.spent,0);
  assert.equal(success.streak,9);
  assert.deepEqual(success.protectedDays,[]);
});

test('failed vice without an available freeze or eligible streak still breaks the streak', () => {
  const h = habit(['2026-12-07','2026-12-08'], {category:'vice',failedKeys:['2026-12-09'],daysPerCompleteWeek:7});
  const s = state(h,[]);
  const noCredit = status(h,s,'2026-12-09');
  assert.equal(noCredit.streak,0);
  assert.equal(noCredit.spent,0);
  assert.deepEqual(noCredit.protectedDays,[]);
  const short = {...h,doneKeys:['2026-12-01','2026-12-02','2026-12-08'],daysPerCompleteWeek:2};
  const shortStatus = status(short,state(short,[]),'2026-12-09');
  assert.ok(shortStatus.balance > 0);
  assert.equal(shortStatus.streak,0);
  assert.equal(shortStatus.spent,0);
});

test('a same-day vice freeze counts toward silver just like a habit freeze', () => {
  const h = habit(keys('2026-12-10','2026-12-14'), {category:'vice',failedKeys:['2026-12-15']});
  const s = state(h,[]);
  const frozen = status(h,s,'2026-12-15');
  assert.equal(frozen.earned,2);
  assert.equal(frozen.spent,1);
  assert.equal(frozen.balance,1);
  assert.equal(frozen.streak,5);
  assert.deepEqual(frozen.protectedDays,['2026-12-15']);
});

test('from Dec 29 an explicitly failed vice spends an available freeze even after only one success', () => {
  const h = habit(keys('2026-10-12','2026-10-25').concat('2026-12-28'), {
    category:'vice',failedKeys:['2026-12-27'],daysPerCompleteWeek:3
  });
  const s = state(h,h.doneKeys.map(key=>({...entry(key),source:'vice'})));
  const initial = status(h,s,'2026-12-29');
  assert.equal(initial.balance,2);
  assert.equal(initial.streak,1);
  assert.equal(initial.spent,0);
  assert.deepEqual(initial.protectedDays,[]);
  h.failedKeys.push('2026-12-29');
  const before = JSON.stringify(s);
  const frozen = status(h,s,'2026-12-29');
  assert.equal(frozen.balance,1);
  assert.equal(frozen.streak,1);
  assert.equal(frozen.spent,1);
  assert.deepEqual(frozen.protectedDays,['2026-12-29']);
  assert.deepEqual(status(h,s,'2026-12-30'),frozen);
  assert.equal(JSON.stringify(s),before);
  h.failedKeys.pop();
  assert.deepEqual(status(h,s,'2026-12-29'),initial);
  assert.deepEqual(status(h,s,'2026-12-30').protectedDays,[],'neutral closed day still uses original eligibility');
});

test('red vice days can spend banked freezes with no active streak, but cannot fabricate a streak or spend twice', () => {
  const h = habit(keys('2026-10-12','2026-10-25'), {
    category:'vice',failedKeys:['2026-12-28','2026-12-29','2026-12-30','2026-12-31'],daysPerCompleteWeek:3
  });
  const s = state(h,[]);
  assert.deepEqual(status(h,s,'2026-12-28').protectedDays,[]);
  const result = status(h,s,'2026-12-31');
  assert.deepEqual(result.protectedDays,['2026-12-29','2026-12-30']);
  assert.equal(result.balance,0);
  assert.equal(result.spent,2);
  assert.equal(result.streak,0);
  assert.deepEqual(status({...h,streakMultiplierEnabled:false},s,'2026-12-31').protectedDays,[]);
  assert.deepEqual(status({...h,category:'habit'},s,'2026-12-31').protectedDays,[]);
});
