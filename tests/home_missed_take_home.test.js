const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const home = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

function extract(name) {
  const begin = home.indexOf('function ' + name + '(');
  assert.notEqual(begin, -1, name + ' exists');
  const start = home.indexOf('{', begin);
  let depth = 0;
  for (let i = start; i < home.length; i++) {
    if (home[i] === '{') depth++;
    if (home[i] === '}' && --depth === 0) return home.slice(begin, i + 1);
  }
  throw Error('Unclosed helper: ' + name);
}
const context = {
  dateKey: d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),
  console
};
vm.createContext(context);
vm.runInContext([
  'const HOME_WORK_HOURS_GOAL=40;',
  extract('calculateHomeWeeklyWorkHours'),
  extract('calculateHomeMissedTakeHome'),
  'this.weekly=calculateHomeWeeklyWorkHours;',
  'this.missed=calculateHomeMissedTakeHome;'
].join('\n'),context);

const entry=(day,hours,score=5)=>({
 title:'Work Score ('+score+') — Hours '+hours,
 source:'work', workHours:hours, completedAtISO:day+'T12:00:00.000Z'
});
const weekly=(entries,day='2026-11-28')=>context.weekly(entries,new Date(day+'T12:00:00'));

test('New missed-pay amount appears immediately beside logged hours while existing controls remain',()=>{
  const widget = home.match(/<section id="homeWorkHoursSection"[\s\S]*?<\/section>/)?.[0]||'';
  for(const id of ['homeWorkHoursLogged','homeWorkMissedTakeHome',
    'homeWorkHoursRemaining','homeWorkHoursProgress','homeWorkHoursAverage',
    'homeWorkHoursWeek','homeWorkHoursStatus'])
    assert.match(widget,new RegExp('id="'+id+'"'));
  assert.ok(widget.indexOf('homeWorkHoursLogged')<widget.indexOf('homeWorkMissedTakeHome'));
  assert.ok(widget.indexOf('homeWorkMissedTakeHome')<widget.indexOf('homeWorkHoursRemaining'));
  assert.match(css,/\.home-work-hours-missed-value\s*\{/);
  assert.match(css,/grid-template-columns:\s*minmax\(0,\s*0\.8fr\)\s*minmax\(0,\s*1\.2fr\)\s*minmax\(0,\s*0\.85fr\)/);
});

test('Cumulative logged-weekday shortfall times after-tax hourly wage',()=>{
  const result=weekly([entry('2026-11-23',8),entry('2026-11-24',8),
    entry('2026-11-25',8),entry('2026-11-26',8),entry('2026-11-27',5)]);
  assert.equal(result.logged,37);
  assert.equal(result.remaining,3);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),60);
  assert.equal(context.missed(7,1,25,20),20);
});

test('Missing wage or tax is unknown rather than zero; explicit zero values are valid',()=>{
  assert.equal(context.missed(40,5,null,20),null);
  assert.equal(context.missed(40,5,25,undefined),null);
  assert.equal(context.missed(40,5,'',20),null);
  assert.equal(context.missed(40,5,25,''),null);
  assert.equal(context.missed(39,5,0,20),0);
  assert.equal(context.missed(0,1,25,0),200);
  assert.equal(context.missed(null,1,25,20),null);
});

test('40 hours is neutral and overtime produces a surplus at the configured take-home rate',()=>{
  for(const [hours,expected] of [[40,0],[42.5,-50],[79,-780]]){
    const result=weekly([entry('2026-11-23',8),entry('2026-11-24',8),
      entry('2026-11-25',8),entry('2026-11-26',8),entry('2026-11-27',hours-32)]);
    assert.equal(result.remaining,0);
    assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),expected);
  }
  const tuesday=weekly([entry('2026-11-23',9)],'2026-11-24');
  assert.equal(context.missed(tuesday.loggedWeekdayHours,tuesday.loggedWeekdays,25,20),-20);
  assert.equal(context.missed(8.25,1,29.75,22.5),-5.76);
  assert.equal(context.missed(8.00001,1,25,20),0);
  assert.equal(context.missed(9,1,25,100),0);
});

test('Fractional hours, withholding boundaries and invalid rates',()=>{
  const result=weekly([entry('2026-11-25',8),entry('2026-11-26',7.75)]);
  assert.equal(result.remaining,24.25);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,29.75,22.5),5.76);
  assert.equal(context.missed(39,5,25,100),0);
  for(const args of [[-1,1,25,20],[8,1,-3,20],[8,1,25,-1],[8,1,25,101],[8,1,NaN,10],[8,-1,25,20],[8,6,25,20]]){
    assert.equal(context.missed(...args),null);
  }
});

// Exercise the production Home loader, not an artificially populated UI state.
function loadSavedHomeState(saved) {
  return new Function('getCachedStorageState','loadProjectsFromStorage',
    'normalizeHexColor','normalizeHabitTagColors','window','console',
    extract('load')+'\nreturn load();')(
      ()=>saved, ()=>[], ()=>null, ()=>({}), {},
      {error(error){throw Error('Home load failed: '+error);}}
    );
}

test('Home boot preserves both saved pay settings, explicit zero, clear and absent keys',()=>{
  const saved={tasks:[],completions:[],habits:[],hourlyWage:32.70,takeHomeTaxPercent:22.5};
  const loaded=loadSavedHomeState(saved);
  assert.equal(loaded.hourlyWage,32.70);
  assert.equal(loaded.takeHomeTaxPercent,22.5);
  const zero=loadSavedHomeState({...saved,hourlyWage:0,takeHomeTaxPercent:0});
  assert.equal(zero.hourlyWage,0);
  assert.equal(zero.takeHomeTaxPercent,0);
  const cleared=loadSavedHomeState({...saved,hourlyWage:null,takeHomeTaxPercent:null});
  assert.equal(cleared.hourlyWage,null);
  assert.equal(cleared.takeHomeTaxPercent,null);
  const legacy=loadSavedHomeState({tasks:[],completions:[],habits:[]});
  assert.equal(Object.hasOwn(legacy,'hourlyWage'),false);
  assert.equal(Object.hasOwn(legacy,'takeHomeTaxPercent'),false);
});

test('Live display updates for changed logged hours and pay settings without any writes',()=>{
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:[new Date('2026-11-28T12:00:00')]));}
  }
  const entries=[entry('2026-11-27',7)];
  const state=loadSavedHomeState({tasks:[],completions:entries,habits:[],hourlyWage:30,takeHomeTaxPercent:20});
  const nodes=new Map(['homeWorkHoursLogged','homeWorkMissedTakeHome','homeWorkHoursRemaining',
    'homeWorkHoursProgress','homeWorkHoursProgressTrack','homeWorkHoursWeek',
    'homeWorkHoursAverage','homeWorkHoursStatus'].map(id=>[id,{
      textContent:'',style:{},attributes:{},setAttribute(k,v){this.attributes[k]=v;}
    }]));
  const document={documentElement:{classList:{toggle(){}}}};
  const render=new Function('Date','document','$','getDerived','state',
    'calculateHomeWeeklyWorkHours','calculateHomeMissedTakeHome','formatHomeWorkHours',
    extract('renderHomeWorkHours')+'\nreturn renderHomeWorkHours;')(
      FixedDate,document,id=>nodes.get(id),()=>({workEntries:entries}),state,
      context.weekly,context.missed,v=>Number(v.toFixed(2)).toLocaleString('en-US',{maximumFractionDigits:2})
    );
  render();
  assert.equal(nodes.get('homeWorkHoursLogged').textContent,'7');
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'-$24.00');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#f87171');
  entries[0].workHours=5;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'-$72.00');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#f87171');
  state.takeHomeTaxPercent=25;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'-$67.50');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#f87171');
  entries[0].workHours=8;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'$0.00');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'');
  entries[0].workHours=9;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'$22.50');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#4ade80');
  assert.match(nodes.get('homeWorkMissedTakeHome').attributes['aria-label'],/Extra take-home pay/);
  entries[0].workHours=7;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'-$22.50');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#f87171');
  state.hourlyWage=null;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'—');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'');
  assert.doesNotMatch(extract('renderHomeWorkHours'),/\blocalStorage\b|\bsave\s*\(/);
});

test('Sunday hiding, 40-hour goal and midnight re-render remain intact',()=>{
  assert.match(home,/html\.tp-home-sunday #homeWorkHoursSection/);
  assert.match(home,/function startHomeWorkHoursWeekRollover\(\)/);
  assert.match(home,/renderHomeWorkHours\(\)/);
  assert.match(home,/const HOME_WORK_HOURS_GOAL = 40/);
});

test('Remaining Work Hours number and hrs stay together on iPhone', () => {
  const markup = home.match(/<section id="homeWorkHoursSection"[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(markup, /id="homeWorkHoursRemaining"[\s\S]*?hrs<\/span>/);
  assert.doesNotMatch(markup, /hrs left<\/span>/);
  const mobile = css.match(/@media\s*\(max-width:\s*480px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  const rule = mobile.match(/\.home-work-hours-remaining\s*>\s*div\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(rule, /white-space:\s*nowrap\s*;/);
  assert.match(rule, /transform:\s*translateX\(-6px\)\s*;/);
  assert.match(css, /\.home-work-hours-totals\s*\{\s*display:\s*grid/);
});

test('All three Work Hours values and captions use identical typography', () => {
  const markup = home.match(/<section id="homeWorkHoursSection"[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(markup, /id="homeWorkHoursLogged" class="home-work-hours-number"/);
  assert.match(markup, /id="homeWorkMissedTakeHome" class="home-work-hours-number home-work-hours-missed-value"/);
  assert.match(markup, /id="homeWorkHoursRemaining" class="home-work-hours-number"/);
  assert.match(markup, /home-work-hours-caption">Logged<\/span>/);
  assert.match(markup, /home-work-hours-caption">Missed take-home<\/span>/);
  assert.match(markup, /home-work-hours-caption">Until 40<\/span>/);

  const sharedNumber = css.match(/\.home-work-hours-number\s*\{([^}]+)\}/)?.[1] || '';
  const sharedCaption = css.match(/\.home-work-hours-caption\s*\{([^}]+)\}/)?.[1] || '';
  const middleOverride = css.match(/\.home-work-hours-missed-value\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(sharedNumber, /font-family:\s*'Teko'/);
  assert.match(sharedNumber, /font-size:\s*clamp\(2rem,\s*5vw,\s*2\.5rem\)/);
  assert.match(sharedNumber, /font-weight:\s*500/);
  assert.match(sharedCaption, /font-size:\s*0\.68rem/);
  assert.match(sharedCaption, /letter-spacing:\s*0\.08em/);
  assert.doesNotMatch(css, /\.home-work-hours-missed\s+\.home-work-hours-caption\s*\{/,
    'middle label should not override the shared caption typography');
  assert.match(middleOverride, /white-space:\s*nowrap/);
  assert.doesNotMatch(middleOverride, /\b(?:font-(?:family|size|weight)|color|line-height):/,
    'middle value must not override shared typography');
});

test('No logged workdays, future entries, weekends and prior weeks do not inflate the cumulative estimate',()=>{
  const result=weekly([entry('2026-11-22',12),entry('2026-11-23',7),entry('2026-11-24',6),
    entry('2026-11-28',0,0),entry('2026-11-29',12)],'2026-11-24');
  assert.equal(result.completedWorkdayAverage,6.5);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),60);
  const empty=weekly([entry('2026-11-28',0,0)],'2026-11-24');
  assert.equal(context.missed(empty.loggedWeekdayHours,empty.loggedWeekdays,25,20),0);
});
test('PTO, overtime offset and fractional hours use the original unrounded total',()=>{
  const result=weekly([entry('2026-11-23',8,0),entry('2026-11-24',6),entry('2026-11-25',9)],'2026-11-25');
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,30,20),24);
});


test('Thursday example: 23 hours across three recorded weekdays misses one hour of take-home',()=>{
  const result=weekly([entry('2026-11-23',8),entry('2026-11-24',7),entry('2026-11-25',8),entry('2026-11-27',1)],'2026-11-26');
  assert.equal(result.loggedWeekdayHours,23);
  assert.equal(result.loggedWeekdays,3);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),20);
});
test('Explicit zero-hour weekdays count; missing hours, duplicates and weekends do not add targets',()=>{
  const result=weekly([entry('2026-11-23',0,0),entry('2026-11-24',8),entry('2026-11-24',3),entry('2026-11-25',null),entry('2026-11-26',''),entry('2026-11-28',10)]);
  assert.equal(result.loggedWeekdayHours,8);
  assert.equal(result.loggedWeekdays,2);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),160);
  assert.equal(result.logged,18);
});
test('Overtime offsets missed hours; new week resets the amount',()=>{
  const rows=[entry('2026-11-23',6),entry('2026-11-25',10),entry('2026-11-28',6)];
  const result=weekly(rows);
  assert.equal(result.loggedWeekdays,2);
  assert.equal(context.missed(result.loggedWeekdayHours,result.loggedWeekdays,25,20),0);
  rows[1].workHours=11;
  const surplus=weekly(rows);
  assert.equal(context.missed(surplus.loggedWeekdayHours,surplus.loggedWeekdays,25,20),-20);
  const next=weekly(rows,'2026-11-30');
  assert.equal(next.loggedWeekdays,0);
  assert.equal(context.missed(next.loggedWeekdayHours,next.loggedWeekdays,25,20),0);
});


test('Home boot with 39.84 hours and saved settings displays the red negative shortfall',()=>{
  const entries=[entry('2026-11-30',8),entry('2026-12-01',8),entry('2026-12-02',8),entry('2026-12-03',8),entry('2026-12-04',7.84)];
  const state=loadSavedHomeState({tasks:[],habits:[],completions:entries,hourlyWage:30,takeHomeTaxPercent:25});
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:[new Date('2026-12-04T20:25:00')]));}
  }
  const nodes=new Map(['homeWorkHoursLogged','homeWorkMissedTakeHome','homeWorkHoursRemaining','homeWorkHoursProgress','homeWorkHoursProgressTrack','homeWorkHoursWeek','homeWorkHoursAverage','homeWorkHoursStatus'].map(id=>[id,{textContent:'',style:{},setAttribute(){}}]));
  const render=new Function('Date','document','$','getDerived','state','calculateHomeWeeklyWorkHours','calculateHomeMissedTakeHome','formatHomeWorkHours',extract('renderHomeWorkHours')+'\nreturn renderHomeWorkHours;')(FixedDate,{documentElement:{classList:{toggle(){}}}},id=>nodes.get(id),()=>({workEntries:state.completions}),state,context.weekly,context.missed,v=>String(Number(v.toFixed(2))));
  render();
  assert.equal(nodes.get('homeWorkHoursLogged').textContent,'39.84');
  assert.equal(nodes.get('homeWorkHoursRemaining').textContent,'0.16');
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'-$3.60');
  assert.equal(nodes.get('homeWorkMissedTakeHome').style.color,'#f87171');
});
