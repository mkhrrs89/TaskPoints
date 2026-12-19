const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sources = Object.fromEntries(['scoring_core.js','index.html'].map(name=>[name,fs.readFileSync(path.join(__dirname,'..',name),'utf8')]));

function loadCore() {
 const marks=[];
 const window={TaskPointsPerf:{mark(name,data){if(name==='home.derived.streakReuse')marks.push(data);}}};
 new Function('window','localStorage','console',sources['scoring_core.js'])(window,{getItem:()=>null,setItem(){},removeItem(){}},{warn(){},error(){},debug(){},log(){}});
 return {core:window.TaskPointsCore,marks};
}
function fixture(core) {
 const days=[];
 for(let day='2026-10-12';day<='2026-12-16';day=core.addDaysToDateKey(day,1))days.push(day);
 const habits=Array.from({length:4},(_,i)=>({id:'h'+i,category:i%2?'vice':'habit',streakMultiplierEnabled:true,streakMultiplierStartDateKey:days[0],daysPerCompleteWeek:4,pointsPerDay:3,doneKeys:days.filter((_,j)=>(j+i)%6!==0),failedKeys:[],manualStreakFreezeDays:['2026-11-12']}));
 const completions=habits.flatMap(h=>h.doneKeys.map((k,i)=>({id:h.id+k,source:h.category,habitId:h.id,dayKey:k,completedAtISO:k+'T12:00:00',points:i%5===0?1.5:3,completionFraction:i%5===0?.5:1})));
 completions.push({title:'Calories (1800)',completedAtISO:'2026-12-16T12:00:00',points:10},{title:'Normal',completedAtISO:'bad',points:3},{title:'No date',points:99});
 return {habits,completions,scoringSettings:{}};
}
function check(core,aggregate,state) {
 const actual=aggregate(state.completions,state);
 assert.deepEqual(actual.agg,core.aggregateCompletionsByDate(state.completions,state));
 assert.equal(actual.lifetimePoints,state.completions.filter(c=>c?.completedAtISO).reduce((sum,c)=>sum+core.pointsForCompletion(c,state),0));
 return actual;
}
test('Home aggregate matches canonical totals and lifetime including invalid dated rows and calorie bonus',()=>{
 const {core,marks}=loadCore();const state=fixture(core),aggregate=core.createHomeCompletionAggregator();
 check(core,aggregate,state);assert.ok(marks.at(-1).calculated>0);
 check(core,aggregate,state);assert.equal(marks.at(-1).calculated,0);
 assert.ok(marks.at(-1).reused>0);
});
test('one habit backfill recalculates only affected habit; fraction and freeze edits invalidate it',()=>{
 const {core,marks}=loadCore();const state=fixture(core),aggregate=core.createHomeCompletionAggregator();
 check(core,aggregate,state);
 const h=state.habits[0],day=h.doneKeys[20];
 h.doneKeys=h.doneKeys.filter(k=>k!==day);state.completions=state.completions.filter(c=>c.id!==h.id+day);
 check(core,aggregate,state);assert.equal(marks.at(-1).calculated,h.doneKeys.length);assert.ok(marks.at(-1).reused>0);
 const row=state.completions.find(c=>c.habitId===h.id);row.completionFraction=row.completionFraction===1?.5:1;
 check(core,aggregate,state);assert.equal(marks.at(-1).calculated,h.doneKeys.length);
 h.manualStreakFreezeDays.push('2026-11-20');check(core,aggregate,state);assert.equal(marks.at(-1).calculated,h.doneKeys.length);
 const v=state.habits[1];v.failedKeys.push(v.doneKeys[10]);check(core,aggregate,state);assert.equal(marks.at(-1).calculated,v.doneKeys.length);
});
test('formula settings always recompute, and replacement state resets cache',()=>{
 const {core,marks}=loadCore();let state=fixture(core),aggregate=core.createHomeCompletionAggregator();
 check(core,aggregate,state);state.scoringSettings={calories:{target:1600}};
 check(core,aggregate,state);assert.equal(marks.at(-1).calculated,0);
 state=JSON.parse(JSON.stringify(state));check(core,aggregate,state);assert.ok(marks.at(-1).calculated>0);assert.equal(marks.at(-1).reused,0);
});
test('Home derived cache uses shared batch aggregator and preserves display indexes and legacy fallback',()=>{
 const {core,marks}=loadCore(),state=fixture(core);
 const src=sources['index.html'],start=src.indexOf('const _derived = {'),end=src.indexOf('// ---------- /Derived cache ----------',start);
 const code=src.slice(start,end);
 const window={TaskPointsCore:core};
 const api=new Function('state','window','dateKey','getCompletionPoints','aggregateCompletionsByDate',code+';return {getDerived,markCompletionsDirty};')(state,window,core.dateKey,c=>core.pointsForCompletion(c,state),c=>core.aggregateCompletionsByDate(c,state));
 const first=api.getDerived();assert.deepEqual(first.agg,core.aggregateCompletionsByDate(state.completions,state));assert.equal(first.caloriesEntries.length,1);
 const count=marks.length;api.getDerived();assert.equal(marks.length,count);
 state.completions.push({title:'Mood Score (3)',points:3,completedAtISO:'2026-12-16T12:00:00'});
 api.markCompletionsDirty();const second=api.getDerived();assert.equal(second.moodEntries.length,1);assert.equal(marks.at(-1).calculated,0);
 const expected=second.lifetimePoints;window.TaskPointsCore={};api.markCompletionsDirty();
 assert.equal(api.getDerived().lifetimePoints,expected);
});

test('Home indexes local days once and preserves history order across mixed bundles', () => {
  const { core } = loadCore();
  const page = sources['index.html'];
  const start = page.indexOf('const _derived = {');
  const fragment = page.slice(start, page.indexOf('// ---------- /Derived cache ----------', start));
  const rows = [
    { title: 'Mood Score A', completedAtISO: '2026-11-01T01:30:00-04:00', points: 1 },
    { title: 'Mood Score B', completedAtISO: '2026-11-01T01:30:00-05:00', points: 2 },
    { title: 'Mood Score C', completedAtISO: '2026-11-01T06:30:00Z', points: 3 },
    { title: 'Work Score', completedAtISO: '2026-12-01T02:00:00Z', points: 4 },
    { title: 'Calories (1900)', completedAtISO: '2026-03-08T03:01:00-04:00', points: 5 },
    { title: 'Sleep Score', completedAtISO: '2026-12-01T23:15:00-05:00', points: 6 },
    { title: 'Task', completedAtISO: '2026-11-01T06:30:00Z', points: 7 },
    { title: 'Mood Score invalid', completedAtISO: 'bad', points: 8 },
    { title: 'Work Score missing', points: 9 }
  ];
  const state = { completions: rows, habits: [] };
  const expected = new Map();
  for (const row of rows.slice(0, 7)) {
    const key = core.dateKey(new Date(row.completedAtISO));
    if (!expected.has(key)) expected.set(key, []);
    expected.get(key).push(row);
  }
  const old = core.createHomeCompletionAggregator();
  const legacy = { createHomeCompletionAggregator: () => (entries, settings) => old(entries, settings) };
  for (const bundle of [core, legacy, {}]) {
    let parsed = 0;
    class DisplayDate extends Date { constructor(...args) { super(...args); parsed++; } }
    const result = new Function('state', 'window', 'dateKey', 'getCompletionPoints',
      'aggregateCompletionsByDate', 'Date', fragment + ';return getDerived();')(
      state, { TaskPointsCore: bundle }, core.dateKey, c => core.pointsForCompletion(c, state),
      entries => core.aggregateCompletionsByDate(entries, state), DisplayDate);
    assert.equal(parsed, bundle === core ? 0 : 8);
    assert.deepEqual(result.byDay, expected);
    assert.deepEqual(result.moodEntries, [rows[1], rows[2], rows[0]]);
    assert.equal(result.workEntries[0], rows[3]);
    assert.equal(result.caloriesEntries[0], rows[4]);
    assert.equal(result.sleepEntries[0], rows[5]);
    assert.deepEqual(result.agg, core.aggregateCompletionsByDate(rows, state));
    assert.equal(result.lifetimePoints, rows.slice(0, 8).reduce((n,c) => n + core.pointsForCompletion(c,state), 0));
  }
});
