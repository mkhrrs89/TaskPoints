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

test('Average daily hours short of eight times after-tax hourly wage',()=>{
  const result=weekly([entry('2026-11-23',8),entry('2026-11-24',8),
    entry('2026-11-25',8),entry('2026-11-26',8),entry('2026-11-27',5)]);
  assert.equal(result.logged,37);
  assert.equal(result.remaining,3);
  assert.equal(context.missed(result.completedWorkdayAverage,25,20),12);
  assert.equal(context.missed(7,25,20),20);
});

test('Missing wage or tax is unknown rather than zero; explicit zero values are valid',()=>{
  assert.equal(context.missed(40,null,20),null);
  assert.equal(context.missed(40,25,undefined),null);
  assert.equal(context.missed(40,'',20),null);
  assert.equal(context.missed(40,25,''),null);
  assert.equal(context.missed(40,0,20),0);
  assert.equal(context.missed(0,25,0),200);
  assert.equal(context.missed(null,25,20),null);
});

test('40 hours and overtime including 79 hours never show negative missed money',()=>{
  for(const hours of [40,42.5,79]){
    const result=weekly([entry('2026-11-28',hours)]);
    assert.equal(result.remaining,0);
    assert.equal(context.missed(result.completedWorkdayAverage,30,18.5),0);
  }
});

test('Fractional hours, withholding boundaries and invalid rates',()=>{
  const result=weekly([entry('2026-11-25',8),entry('2026-11-26',7.75)]);
  assert.equal(result.remaining,24.25);
  assert.equal(context.missed(result.completedWorkdayAverage,29.75,22.5),2.88);
  assert.equal(context.missed(40,25,100),0);
  for(const args of [[-1,25,20],[8,-3,20],[8,25,-1],[8,25,101],[8,NaN,10]]){
    assert.equal(context.missed(...args),null);
  }
});

test('Live display updates for changed logged hours and pay settings without any writes',()=>{
  class FixedDate extends Date {
    constructor(...args){super(...(args.length?args:[new Date('2026-11-28T12:00:00')]));}
  }
  const entries=[entry('2026-11-27',7)];
  const state={hourlyWage:30,takeHomeTaxPercent:20};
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
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'$24.00');
  entries[0].workHours=5;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'$72.00');
  state.takeHomeTaxPercent=25;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'$67.50');
  state.hourlyWage=null;
  render();
  assert.equal(nodes.get('homeWorkMissedTakeHome').textContent,'—');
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

test('No logged workdays, future entries, weekend auto-zero and prior weeks do not inflate the daily estimate',()=>{
  const result=weekly([entry('2026-11-22',12),entry('2026-11-23',7),entry('2026-11-24',6),
    entry('2026-11-28',0,0),entry('2026-11-29',12)],'2026-11-24');
  assert.equal(result.completedWorkdayAverage,6.5);
  assert.equal(context.missed(result.completedWorkdayAverage,25,20),30);
  const empty=weekly([entry('2026-11-28',0,0)],'2026-11-24');
  assert.equal(context.missed(empty.completedWorkdayAverage,25,20),null);
});
test('PTO, overtime offset and fractional average use the original unrounded hours',()=>{
  const result=weekly([entry('2026-11-23',8,0),entry('2026-11-24',6),entry('2026-11-25',9)],'2026-11-25');
  assert.equal(context.missed(result.completedWorkdayAverage,30,20),8);
});
