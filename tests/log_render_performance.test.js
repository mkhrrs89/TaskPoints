const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const logSource = fs.readFileSync(path.join(__dirname,'..','log.html'),'utf8');
const coreSource = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');

function harness({legacy=false}={}) {
 const window={TP_DEBUG_PERF:false,scrollTo(){}};
 const timings=[];
 window.TaskPointsPerf={span(name,detail){return ()=>timings.push({name,detail});}};
 new Function('window','localStorage','console',coreSource)(window,{getItem:()=>null,setItem(){},removeItem(){}},{warn(){},error(){},debug(){},log(){}});
 const core=window.TaskPointsCore;
 const allDays=[];for(let day='2026-11-01';day<='2026-12-16';day=core.addDaysToDateKey(day,1))allDays.push(day);
 const habit={id:'h',category:'habit',streakMultiplierEnabled:true,streakMultiplierStartDateKey:allDays[0],doneKeys:allDays.filter((_,i)=>i%7!==0),daysPerCompleteWeek:4,pointsPerDay:3};
 const state={habits:[habit],scoringSettings:{},completions:allDays.flatMap((day,i)=>[
 {id:'t'+i,title:'Task '+i,source:'task',points:i%8+1,completedAtISO:day+'T09:00:00'},
 ...(habit.doneKeys.includes(day)?[{id:'h'+i,title:'[Habit] H',habitId:'h',source:'habit',points:3,dayKey:day,completedAtISO:day+'T12:00:00',completionFraction:i%3?.5:1}]:[])
 ])};
 state.completions.push({id:'bad',title:'Invalid date',dayKey:'2026-12-17',completedAtISO:'bad',points:2});
 let aggregateCalls=0,inertiaCalls=0,batchCalls=0,directCalls=0;
 const api={...core,aggregateCompletionsByDate(...args){aggregateCalls++;return core.aggregateCompletionsByDate(...args)},computeInertia(...args){inertiaCalls++;return core.computeInertia(...args)},pointsForCompletion(...args){directCalls++;return core.pointsForCompletion(...args)}};
 if(legacy){delete api.computeInertiaForDates;delete api.pointsForCompletionBatch;}
 else api.pointsForCompletionBatch=(...args)=>{batchCalls++;return core.pointsForCompletionBatch(...args)};
 window.TaskPointsCore=api;
 class E{constructor(){this.children=[];this.style={};this.classList={add(){}};this.html='';}
 appendChild(x){this.children.push(x);return x;}
 set innerHTML(v){this.html=v;this.children=[];}
 get innerHTML(){return this.html;}
 querySelectorAll(){return [];}
 }
 const elements={logList:new E(),empty:new E(),logPagination:new E()};
 const doc={createDocumentFragment:()=>new E(),createElement:()=>new E()};
 const extract=(name,next)=>{const a=logSource.indexOf('function '+name+'('),b=logSource.indexOf('function '+next+'(',a+1);assert.ok(a>=0&&b>a);return logSource.slice(a,b)};
 const code=extract('fromKey','computePreviousDueDate')+extract('getCompletionPoints','syncDerivedPointsIfNeeded')+extract('formatDayLabel','niceISO');
 const page=new Function('window','TaskPointsCore','state','document','$','performance','console','DAYS_PER_PAGE','let currentLogPage=0,logEnhancedReady=true;'+code+';return {getBaseRows,getLogPageScope,buildVisibleInertiaEntries,renderRows,renderFull,selectPage:i=>{currentLogPage=i}};')(window,api,state,doc,id=>elements[id],{now:()=>0},{log(){}},15);
 return {state,core,page,elements,timings,counts:()=>({aggregateCalls,inertiaCalls,batchCalls,directCalls})};
}
test('Log optimized and legacy render identical rows, inertia, and pagination for all pages',()=>{
 const optimized=harness(),legacy=harness({legacy:true});
 for(let i=0;i<4;i++){
  for(const h of [optimized,legacy]){h.page.selectPage(i);h.page.renderFull();}
  // Each harness has its own simulated Element class. Compare rendered data, not prototypes or handlers.
  assert.deepEqual(JSON.parse(JSON.stringify(optimized.elements.logList)),JSON.parse(JSON.stringify(legacy.elements.logList)));
  assert.equal(optimized.elements.logPagination.innerHTML,legacy.elements.logPagination.innerHTML);
 }
 assert.equal(optimized.counts().aggregateCalls,4);
 assert.equal(optimized.counts().inertiaCalls,0);
 assert.equal(optimized.counts().directCalls,0);
 assert.equal(optimized.counts().batchCalls,4);
 assert.ok(legacy.counts().inertiaCalls>30);
 assert.ok(legacy.counts().directCalls>30);
 assert.equal(optimized.timings.filter(t=>t.name==='log.inertia').length,4);
 assert.equal(optimized.timings.filter(t=>t.name==='log.render.rows').length,4);
});
test('Log cached timestamp sort and page grouping preserve original ordering and invalid date fallback',()=>{
 const h=harness(),rows=h.page.getBaseRows();
 const reference=h.state.completions.slice().filter(Boolean).sort((a,b)=>new Date(b.completedAtISO)-new Date(a.completedAtISO));
 assert.deepEqual(rows.map(c=>c.id),reference.map(c=>c.id));
 const allKeys=Array.from(new Set(reference.map(c=>{const d=new Date(c.completedAtISO);return isNaN(d)?c.dayKey:h.core.dateKey(d)}).filter(Boolean)));
 for(let i=0;i<4;i++){h.page.selectPage(i);const scope=h.page.getLogPageScope(rows);assert.deepEqual(scope.pageKeys,allKeys.slice(i*15,i*15+15));}
});

function attachPagination(h) {
  const buttons = {};
  h.elements.logPagination.querySelectorAll = selector => {
    if (selector !== 'button[data-page]') return [];
    return ['next', 'prev'].map(action => {
      buttons[action] = { getAttribute: () => action };
      return buttons[action];
    });
  };
  h.page.renderFull();
  return action => buttons[action].onclick();
}

function comparePage(h, index) {
  const fresh = harness();
  Object.assign(fresh.state, JSON.parse(JSON.stringify(h.state)));
  fresh.page.selectPage(index);
  fresh.page.renderFull();
  assert.equal(JSON.stringify(h.elements.logList), JSON.stringify(fresh.elements.logList));
  assert.equal(h.elements.logPagination.innerHTML, fresh.elements.logPagination.innerHTML);
}

test('Older and Newer reuse one aggregation and match fresh pages in both directions', () => {
  for (const legacy of [false, true]) {
    const h = harness({legacy});
    const click = attachPagination(h);
    let page = 0;
    for (const action of ['next','next','next','prev','prev','prev']) {
      click(action);
      page += action === 'next' ? 1 : -1;
      comparePage(h, page);
    }
    assert.equal(h.counts().aggregateCalls, 1);
  }
});

test('Log pagination rebuilds after date edits, deletion, replacement and settings changes', () => {
  const h = harness();
  const click = attachPagination(h);
  h.state.completions[0].completedAtISO = '2026-11-22T09:00:00';
  h.page.renderFull();
  click('next');
  comparePage(h, 1);
  assert.equal(h.counts().aggregateCalls, 2);
  h.state.completions.splice(4, 1);
  click('prev');
  comparePage(h, 0);
  h.state.completions = h.state.completions.map(c => ({...c, points: 7}));
  click('next');
  comparePage(h, 1);
  h.state.scoringSettings = {};
  click('prev');
  comparePage(h, 0);
  assert.equal(h.counts().aggregateCalls, 5);
});
