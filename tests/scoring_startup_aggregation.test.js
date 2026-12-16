const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '..', 'scoring_core.js'), 'utf8');

function harness() {
  const window = {};
  let reads = 0;
  const storage = { getItem(){ reads++; return null; }, setItem(){}, removeItem(){} };
  new Function('window','localStorage','console',source)(window,storage,{warn(){},error(){},debug(){},log(){}});
  return {core:window.TaskPointsCore, reads:()=>reads};
}
function fixture(core) {
  const days=[];
  for(let key='2026-10-12';key<='2026-12-09';key=core.addDaysToDateKey(key,1)) days.push(key);
  const habits=[
    {id:'a',category:'habit',streakMultiplierEnabled:true,streakMultiplierStartDateKey:'2026-10-12',daysPerCompleteWeek:4,pointsPerDay:10,doneKeys:days.filter((_,i)=>i%6!==4),manualStreakFreezeDays:['2026-11-04']},
    {id:'b',category:'vice',streakMultiplierEnabled:true,streakMultiplierStartDateKey:'2026-10-12',daysPerCompleteWeek:3,pointsPerDay:5,doneKeys:days.filter((_,i)=>i%5!==4),failedKeys:['2026-11-15','2026-12-09']},
    {id:'same',category:'vice',streakMultiplierEnabled:true,streakMultiplierStartDateKey:'2026-10-12',daysPerCompleteWeek:2,pointsPerDay:5,doneKeys:days.slice(-4)}
  ];
  const completions=habits.flatMap(h=>h.doneKeys.map((key,i)=>({id:h.id+key,source:h.category,habitId:h.id,dayKey:key,completedAtISO:key+'T12:00:00',points:i%5===0?5:10,completionFraction:i%5===0?.5:1})));
  completions.unshift({...completions[2],completionFraction:.5,points:5});
  completions.unshift({...completions.at(-1),source:'habit',completionFraction:.5,points:5});
  return {habits,completions,scoringSettings:{}};
}
function referenceDaily(core,rows,state) {
  const totals={};
  for(const row of rows) {
    const day=core.dateKey(new Date(row.completedAtISO));
    totals[day]=core.roundPoints((totals[day]||0)+core.pointsForCompletion(row,state),2);
  }
  return totals;
}
const filtered=state=>state.completions.filter(r=>r.dayKey>='2026-11-10'&&r.dayKey<='2026-11-23');

test('ordinary completions avoid settings reads while formula and flex paths retain outputs',()=>{
 const {core,reads}=harness();const before=reads();
 for(let i=0;i<50;i++)assert.equal(core.deriveCompletionPoints({title:'Ordinary task',points:3}),null);
 assert.equal(reads()-before,0);
 const state={scoringSettings:{sleep:{baseMultiplier:1.2},work:{hoursMax:null},calories:{target:2200},mood:{multiplier:2,offset:1}},flexActions:[{id:'f',points:2.5}]};
 for(const [entry,expected,formula] of [
  [{title:'Sleep Score (80)'},core.roundPoints(core.sleepPoints(80,0,state)),'sleep'],
  [{title:'Work Score (8) Hours 7'},core.roundPoints(core.workPoints(8,7,state)),'work'],
  [{title:'Calories (1800)'},core.caloriesToPoints(1800,state),'calories'],
  [{title:'Mood Score (3)'},core.roundPoints(core.moodPoints(3,state)),'mood'],
  [{title:'Calories',points:1800},core.caloriesToPoints(1800,state),'calories'],
  [{title:'Calories',caloriesNotTracked:true,points:99},0,'calories'],
  [{title:'Flex',flexId:'f'},2.5,'flex']
 ]){const result=core.deriveCompletionPoints(entry,state);assert.equal(result?.formula,formula);assert.equal(result?.points,expected);}
});
test('indexed aggregation matches direct streak scores with duplicate rows, manual freezes, vice failures and filtered history',()=>{
 const {core}=harness();const state=fixture(core);
 for(const rows of [state.completions,filtered(state)]){
  assert.deepEqual(core.aggregateCompletionsByDate(rows,state).dailyTotals,referenceDaily(core,rows,state));
 }
});
test('freeze history is scanned once per aggregate and not scanned for ordinary tasks',()=>{
 const {core}=harness();const state=fixture(core);const rows=filtered(state);let scans=0;
 state.completions.push({get source(){scans++;return 'task';}});
 core.aggregateCompletionsByDate(rows,state);assert.equal(scans,1);
 core.aggregateCompletionsByDate(rows,state);assert.equal(scans,2);
 core.aggregateCompletionsByDate([{title:'Task',points:2,completedAtISO:'2026-12-01T12:00:00'}],state);assert.equal(scans,2);
});
test('index is rebuilt after history changes without mutating input',()=>{
 const {core}=harness();const state=fixture(core);const rows=filtered(state);const before=JSON.stringify(state);
 core.aggregateCompletionsByDate(rows,state);assert.equal(JSON.stringify(state),before);
 for(const row of state.completions)if(row.source==='habit')row.completionFraction=1;
 const after=JSON.stringify(state);
 assert.deepEqual(core.aggregateCompletionsByDate(rows,state).dailyTotals,referenceDaily(core,rows,state));assert.equal(JSON.stringify(state),after);
});

test('shared habit lookup preserves first strict-ID match and fresh state across aggregates',()=>{
 const {core}=harness();
 const dates=['2026-12-30','2026-12-31','2027-01-01'];
 const first={id:'x',category:'habit',streakMultiplierEnabled:true,streakMultiplierStartDateKey:dates[0],doneKeys:dates,pointsPerDay:4};
 const second={...first,streakMultiplierEnabled:false};
 const numeric={...first,id:7};
 const state={habits:[first,second,numeric],scoringSettings:{},completions:[]};
 state.completions=dates.flatMap(day=>['x',7,'7'].map(habitId=>({source:'habit',habitId,dayKey:day,completedAtISO:day+'T12:00:00',points:10})));
 assert.deepEqual(core.aggregateCompletionsByDate(state.completions,state).dailyTotals,referenceDaily(core,state.completions,state));
 state.habits.reverse();
 assert.deepEqual(core.aggregateCompletionsByDate(state.completions,state).dailyTotals,referenceDaily(core,state.completions,state));
});

test('calendar lookup reuse preserves week and month boundaries and row order',()=>{
 const {core}=harness();
 const rows=[
  {title:'Task',points:2,completedAtISO:'2026-12-27T23:59:59'},
  {title:'Task',points:3,completedAtISO:'2026-12-28T00:00:01'},
  {title:'Task',points:4,completedAtISO:'2027-01-01T12:00:00'},
  {title:'Task',points:-1,completedAtISO:'2026-12-28T23:59:59'},
  {title:'Task',points:5,completedAtISO:'2027-01-04T12:00:00'},
  {title:'Task',points:100,completedAtISO:'invalid'}
 ];
 const result=core.aggregateCompletionsByDate(rows,{scoringSettings:{}});
 assert.deepEqual(result.dailyTotals,{'2026-12-27':2,'2026-12-28':2,'2027-01-01':4,'2027-01-04':5});
 assert.deepEqual(result.weeklyTotals,{'2026-W52':2,'2026-W53':6,'2027-W01':5});
 assert.deepEqual(result.monthlyTotals,{'2026-12':4,'2027-01':9});
});

test('Log batch scoring matches each direct score with full history and filtered rows',()=>{
 const {core}=harness(),state=fixture(core);
 const rows=filtered(state).concat([{title:'Sleep Score (80)',points:10},{title:'Ordinary',points:5},{title:'Inertia Bonus — Avg 10',source:'inertia',points:1.5}]);
 const expected=rows.map(row=>core.pointsForCompletion(row,state));let scans=0;
 state.completions.push({get source(){scans++;return 'task'}});
 assert.deepEqual(core.pointsForCompletionBatch(rows,state),expected);
 assert.equal(scans,1);
});
test('Log inertia batch matches independent calls even across missing days',()=>{
 const {core}=harness();
 const totals={'2026-12-01':12,'2026-12-03':27,'2026-12-07':-4,'2026-12-08':16};
 const dates=['2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-07','2026-12-08','2026-12-09','invalid','2026-12-02'];
 const settings={scoringSettings:{}};
 const actual=core.computeInertiaForDates(totals,dates,settings);
 for(const date of dates)assert.deepEqual(actual.get(date),core.computeInertia(totals,date,settings));
 assert.equal(core.computeInertiaForDates(totals,[],settings).size,0);
});
