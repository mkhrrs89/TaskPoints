const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const home=read('index.html'),week=read('week.html'),archive=read('archive.html'),css=read('styles.css'),toolbar=read('toolbar.js'),coreSource=read('scoring_core.js'),journal=read('task_mutation_journal.js');
function part(s,a,b){const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return s.slice(i,j);}
test('Urgent is offered in both creation forms and the Home editor and validation accepts it',()=>{
  for(const source of [home,week]){
    const select=part(source,'<select id="importanceInput"','</select>');
    assert.match(select,/<option>High<\/option>\s*<option>Urgent<\/option>\s*<option>Critical<\/option>/);
    assert.match(select,/<option selected>Medium<\/option>/);
  }
  assert.match(home,/<option \$\{t.importance==='Urgent'\?'selected':''\}>Urgent<\/option>/);
  assert.match(home,/\['Low','Medium','High','Urgent','Critical'\]\.includes\(impVal\)/);
});
test('importance sorting places Urgent precisely between Critical and High',()=>{
  const source=home.split('\n').find(line=>line.startsWith('function cmpImportance('));
  const cmp=vm.runInNewContext(source+'\ncmpImportance',{});
  const tasks=['Medium','Critical','Low','Urgent','High'].map(importance=>({importance}));
  assert.deepEqual(tasks.sort((a,b)=>cmp(b,a)).map(t=>t.importance),['Critical','Urgent','High','Medium','Low']);
});
test('Home, Week, and Archive use dedicated Urgent styling, with existing colors intact',()=>{
  for(const source of [home,week,archive])assert.match(source,/importance === 'Urgent'\) [a-zA-Z]+\.push\('urgent-card'\)/);
  assert.match(week,/Urgent:\s*'tag tag-urgent'/);assert.match(week,/Urgent:\s*'U'/);
  assert.match(archive,/Urgent:\s*'tag-urgent'/);
  assert.match(css,/\.urgent-card\s*\{[^}]*#a65308,[^}]*#773b08/);
  assert.match(css,/\.urgent-card \.btn-check,[\s\S]*?color:#ffffff !important/);
  assert.match(css,/\.tag-urgent\s*\{/);
  assert.match(css,/\.critical-card\s*\{[^}]*rgba\(153, 27, 27, 0\.34\)/);
  assert.match(css,/\.high-card\s*\{[^}]*rgba\(180, 83, 9, 0\.24\)/);
});
test('Daily Brief includes and ranks Urgent while excluding lower importance from top priority list',()=>{
  const format=part(toolbar,'function formatBriefTaskLine(','function getCompletionPointsForBrief(');
  const source=part(toolbar,'function buildDailyBriefMarkdown(','  const lines = [');
  const ctx={dateKeyFromDate:()=> '2026-12-10'};
  const fn=vm.runInNewContext(format+'\n'+source+'\nreturn topPriorityTasks.map(formatBriefTaskLine);}\nbuildDailyBriefMarkdown',ctx);
  const input={tasks:['High','Low','Urgent','Critical','Medium'].map(importance=>({title:importance,importance}))};
  assert.deepEqual(Array.from(fn(input)),['Critical [Critical]','Urgent [Urgent]','High [High]']);
});
test('Critical Tasks Island still excludes Urgent, even when due or overdue',()=>{
  const source=part(toolbar,'function getCriticalDueList(','const CRITICAL_ISLAND_NAV_INTENT_KEY');
  const fn=vm.runInNewContext(source+'\ngetCriticalDueList',{window:{},todayKeyFallback:()=> '2026-12-10'});
  const result=fn({tasks:['Urgent','Critical','High'].map(importance=>({id:importance,importance,dueDateISO:'2026-12-09'}))});
  assert.deepEqual(Array.from(result,t=>t.id),['Critical']);
});
test('Urgent survives real task journal replay and backup normalization, without changing score or notes',()=>{
  const data={tasks:[{id:'a',title:'A',importance:'High',points:7,notes:'a\nb',notesMode:'checklist',notesCheckedLines:[0]},{id:'b',title:'B',importance:'Critical',points:3}],completions:[{id:'existing',points:9}]};
  const records=new Map(),localStorage={getItem:k=>records.get(k)??null,setItem:(k,v)=>records.set(k,String(v)),removeItem:k=>records.delete(k),key:i=>Array.from(records.keys())[i]||null,get length(){return records.size}};
  const ctx={localStorage,console:{warn(){},error(){},log(){}},document:{readyState:'loading',addEventListener(){}},addEventListener(){},setTimeout:()=>1,clearTimeout(){}};
  ctx.window=ctx;ctx.globalThis=ctx;
  vm.runInNewContext(coreSource,ctx);vm.runInNewContext(journal,ctx);
  const core=ctx.TaskPointsCore;
  core.journalTaskMutation({task:{...data.tasks[0],importance:'Urgent'}});
  const replay=core.applyPendingTaskMutations(data);
  assert.equal(replay.tasks.find(t=>t.id==='a').importance,'Urgent');
  assert.equal(replay.tasks.find(t=>t.id==='b').importance,'Critical');
  assert.equal(replay.completions[0].points,9);
  const imported=core.normalizeImportedFullBackupState(JSON.parse(JSON.stringify({state:replay})),{});
  const saved=imported.tasks.find(t=>t.id==='a');
  assert.equal(saved.importance,'Urgent');assert.equal(saved.points,7);assert.deepEqual(Array.from(saved.notesCheckedLines),[0]);
  assert.equal(imported.tasks.find(t=>t.id==='b').importance,'Critical');
});

test('Urgent uses saturated orange instead of red-brown midpoint, across all views',()=>{
  const rule=css.match(/\.urgent-card\s*\{([^}]+)\}/)[1];
  const stops=Array.from(rule.matchAll(/#([0-9a-f]{6})/g),m=>m[1].match(/../g).map(x=>parseInt(x,16)));
  assert.deepEqual(stops,[[166,83,8],[119,59,8]]);
  // Both endpoints are orange (green approximately halfway from blue to red),
  // not the previous red-brown gradient.
  for(const [r,g,b] of stops)assert.ok((g-b)/(r-b)>.4 && (g-b)/(r-b)<.6);
  assert.match(css,/\.urgent-card \.btn-check,[^}]*#a65308,[^}]*#773b08/);
  assert.match(css,/\.tag-urgent\s*\{[^}]*#a65308,[^}]*#773b08/);
  assert.match(week,/\.task\.urgent-card\s*\{[^}]*#7d430d,[^}]*#522b0b/);
  for(const page of [home,week,archive])assert.match(page,/styles\.css\?v=20261211-(?:urgent-orange-3|critical-shake-1)/);
});
