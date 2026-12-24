const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

global.window = global;
const stored = new Map();
global.localStorage = {
  getItem: key => stored.has(String(key)) ? stored.get(String(key)) : null,
  setItem: (key, value) => stored.set(String(key), String(value)),
  removeItem: key => stored.delete(String(key)),
  key: index => Array.from(stored.keys())[index] ?? null,
  get length() { return stored.size; }
};
require('../scoring_core.js');
const core = global.TaskPointsCore;
const { buildSelectedDayBreakdown } = require('../audit_selected_day_breakdown.js');

function completion(id, date, fields = {}) {
  return {
    id,
    title: 'Audit completion ' + id,
    completedAtISO: date + 'T12:00:00.000Z',
    points: 1.25,
    source: 'task',
    ...fields
  };
}

function compareToLegacy(state, dateKeys) {
  const old = core.buildDailyBreakdowns(state);
  for (const day of dateKeys) {
    const snapshot = core.buildDaySnapshot(day, state);
    const next = buildSelectedDayBreakdown(state, day, {
      core,
      normalizedState: snapshot.state,
      dailyTotals: snapshot.rollups.dailyTotals
    });
    const previous = old[day] || { total: 0, categories: {} };
    assert.equal(next.total, previous.total, 'total ' + day);
    assert.deepEqual(next.categories, previous.categories, 'categories ' + day);
  }
}

test('Selected-day Audit matches legacy math with multiple categories, bonuses, and gaps', () => {
  const state = {
    completions: [
      completion('one', '2026-10-19', { points: 4 }),
      completion('two', '2026-10-21', { points: 2.75, source: 'habit' }),
      completion('three', '2026-10-21', { title: 'Calories (150)', calories: 150, points: 0 }),
      completion('four', '2026-10-23', { points: -0.25 }),
      completion('five', '2026-10-27', { title: 'Calories (0)', calories: 0, points: 2.5 }),
      completion('six', '2026-10-30', { title: 'Calorie entry', calories: 200, calLogBonusDisabled: true, points: 0 })
    ]
  };
  compareToLegacy(state, [
    '2026-10-18', '2026-10-19', '2026-10-20', '2026-10-21',
    '2026-10-22', '2026-10-23', '2026-10-27', '2026-10-30',
    '2026-11-01', '2026-11-02'
  ]);
});

test('Selected-day Audit matches legacy for historical and future records', () => {
  const completions = [];
  for (let day = 1; day <= 24; day++) {
    const key = '2026-09-' + String(day).padStart(2, '0');
    completions.push(completion('h-' + day, key, {
      points: day / 3,
      source: day % 3 === 0 ? 'habit' : 'task'
    }));
  }
  completions.push(completion('future', '2026-12-01', { points: 5 }));
  compareToLegacy({ completions }, [
    '2026-08-31', '2026-09-01', '2026-09-12', '2026-09-24',
    '2026-09-25', '2026-10-01', '2026-11-01', '2026-12-01',
    '2026-12-02'
  ]);
});

test('Empty history stays empty and does not generate spurious inertia', () => {
  compareToLegacy({ completions: [] }, ['2026-09-01', '2026-11-01']);
});

test('Audit uses the selected-day optimization without removing existing checks', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'audit.html'), 'utf8');
  assert.match(source, /<script src="audit_selected_day_breakdown\.js"><\/script>/);
  assert.match(source, /const selectedDayBuilder = window\.TaskPointsAuditSelectedDay\?\.buildSelectedDayBreakdown;/);
  assert.match(source, /typeof selectedDayBuilder === 'function'\s*\? selectedDayBuilder\(state, dateKey, \{\s*normalizedState: snapshot\.state,\s*dailyTotals: snapshot\.rollups\.dailyTotals\s*\}\)/);
  assert.match(source, /:\s*\(TaskPointsCore\.buildDailyBreakdowns\(state\)\[dateKey\]/);
  assert.equal((source.match(/TaskPointsCore\.buildDailyBreakdowns\(state\)/g) || []).length, 1, 'legacy implementation kept only as fail-safe fallback');
  assert.match(source, /checks\.push\(\.\.\.buildSeasonChampionshipAuditChecks\(state, dateKey, \{ getHistoryPreservationAudit \}\)\)/);
  assert.match(source, /runNoOpPageVisitAudit\(state\)/);
  assert.match(source, /runStickyFieldPreservationAudit\(state\)/);
  assert.match(source, /runWeightVo2HistorySavePathAudit\(state\)/);
});


test('Audit catch-up uses real score math for an immediately journaled Sleep Score', () => {
  const audit=fs.readFileSync(path.join(__dirname,'..','audit.html'),'utf8');
  const start=audit.indexOf('    function loadAuditStateAfterPendingScores(');
  const end=audit.indexOf('    async function executeAudit()',start);
  const catchUp=new Function(audit.slice(start,end)+';return loadAuditStateAfterPendingScores;')();
  const day='2026-11-30';
  const state=core.normalizeState({
    completions:[completion('login',day,{points:1}),completion('sleep',day,{title:'Sleep Score (88) — Rest 0',points:6.77,source:'metric'})],
    matchups:[{id:'you',dateKey:day,playerAId:'YOU',playerBId:'npc',scoreA:1,scoreB:57.4},
      {id:'npc',dateKey:day,playerAId:'npc1',playerBId:'npc2',scoreA:60,scoreB:50}]
  });
  const expected=core.youDailyTotalsWithInertia(core.syncDerivedPoints(state).state)[day];
  const result=catchUp({
    getTaskMutationJournalStatus:()=>({completionUpserts:1,completionDeletes:0}),
    loadAppState:()=>({state,pendingTaskMutations:1}),
    syncDerivedPoints:core.syncDerivedPoints,
    syncYouMatchups:core.syncYouMatchups,
    repairSeasonChampionshipData:core.repairSeasonChampionshipData
  });
  const you=result.state.matchups.find(m=>m.id==='you');
  assert.ok(you);
  assert.equal(you.scoreA,expected);
  assert.equal(you.playerAScore,expected);
  assert.equal(you.scoreB,57.4);
  assert.equal(result.state.matchups.find(m=>m.id==='npc').scoreA,60);
  assert.equal(result.state.matchups.find(m=>m.id==='npc').scoreB,50);
  assert.equal(result.auditPendingScoreCatchUp,true);
});

test('season and general history checks share a fresh lazy sentinel result per audit execution', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'audit.html'), 'utf8');
  const start = source.indexOf('let historyPreservationResult;');
  const end = source.indexOf('checks.push(...buildSeasonChampionshipAuditChecks',start);
  assert.ok(start>=0&&end>start);
  let runs=0, measured=0;
  const make=new Function('state','window','AUDIT_PAGE_ADAPTERS','runWeightVo2HistorySavePathAudit',
    source.slice(start,end)+'\nreturn getHistoryPreservationAudit;');
  const window = {TaskPointsPerf:{span(name){assert.equal(name,'audit.historyPreservation');return ()=>measured++;}}};
  const check = state => {runs++;return {status:state.notes?'PASS':'FAIL',details:[]};};
  const first=make({notes:'present'},window,Array(9),check);
  assert.equal(runs,0,'no work before a check requests it');
  assert.equal(first().status,'PASS');
  assert.equal(first().status,'PASS');
  assert.equal(runs,1);assert.equal(measured,1);
  const second=make({notes:''},window,Array(9),check);
  assert.equal(second().status,'FAIL');
  assert.equal(runs,2);assert.equal(measured,2);
  assert.match(source,/const weightHistoryAudit = getHistoryPreservationAudit\(\)/);
});
