const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const html = read('settings.html');
const helper = html.match(/<script id="tp-settings-on-demand">([\s\S]*?)<\/script>/)[1];
function element(extra={}) {
  return {tagName:'DETAILS',open:false,dataset:{},value:'',style:{},textContent:'',
    events:{},addEventListener(name,fn){(this.events[name] ||= []).push(fn);},
    fire(name,event={}){for(const fn of this.events[name]||[])fn(event);},...extra};
}
function page(elements={}) {
  const ctx={document:{readyState:'complete',getElementById:id=>elements[id]||null},
    console:{error(){},warn(){}},location:{pathname:'/settings.html'}};
  ctx.window=ctx;ctx.globalThis=ctx;
  vm.runInNewContext(helper,ctx);
  return ctx;
}
test('closed panels do no work; open or keyboard focus initializes once; reopened panels retain drafts',()=>{
  const section=element(),ctx=page({section});let reads=0;
  ctx.TaskPointsSettingsStartup.whenSectionOpened('section',()=>reads++);
  assert.equal(reads,0);
  section.fire('toggle');section.fire('focusin');assert.equal(reads,0);
  section.open=true;section.fire('focusin');section.fire('toggle');assert.equal(reads,1);
  section.open=false;section.fire('toggle');section.open=true;section.fire('toggle');
  assert.equal(reads,1);
  assert.equal(ctx.__tpSettingsLazyInitializersInstalled,true);
});
test('already open, missing, and untransformed sections still initialize; thrown initializer may retry',()=>{
  const open=element({open:true}),ordinary=element({tagName:'SECTION'}),closed=element();
  const ctx=page({open,ordinary,closed});let count=0;
  for(const id of ['open','ordinary','missing'])ctx.TaskPointsSettingsStartup.whenSectionOpened(id,()=>count++);
  assert.equal(count,3);
  ctx.TaskPointsSettingsStartup.whenSectionOpened('closed',()=>{count++;if(count===4)throw Error('retry');});
  closed.open=true;closed.fire('toggle');closed.fire('focusin');closed.fire('toggle');
  assert.equal(count,5);
});
test('all expensive Settings startup panels are on demand and action handlers remain present',()=>{
  const boot=html.slice(html.indexOf("document.addEventListener('DOMContentLoaded', () => {"));
  for(const id of ['scoringSettingsSection','habitTagColorsSection','timeOfDayColorsSection','habitCalendarReportSection','storageHealthSection','healthDataManagerSection','missingScoresSection','shadowMigrationSection']){
    assert.ok(boot.includes("'"+id+"'"),id);
  }
  for(const fn of ['renderScoringSettings','renderHabitTagColors','renderTimeOfDayColors','renderHabitCalendarSelector','renderStorageHealthPanel','renderHealthDataManager']){
    assert.doesNotMatch(boot.slice(0,boot.indexOf('const scoringInputIds')),new RegExp('scheduleRender\\('+fn+'\\)'));
  }
  assert.match(boot,/storageHealthRefreshBtn.*renderStorageHealthPanel/);
  assert.match(boot,/runShadowMigrationBtn.*handleRunShadowMigration/);
  assert.match(boot,/settingsResetBtn.*handleSettingsReset/);
  assert.match(html,/if \(type === "flex"\) \{\s*populateMissingFlexOptions\(\)/);
  assert.match(html,/getHealthMetricSortedEntries\(mode, current\)/);
  const worker=read('mobile_boot_gate.js');
  assert.match(worker,/if \(!isSettingsPage \|\| window\.__tpSettingsLazyInitializersInstalled\) return/);
});
test('wage and tax scripts avoid state reads before opening, then load and save through existing verification',()=>{
  const section=element(),wage=element(),tax=element(),wf=element(),tf=element();
  const els={hourlyWageSettingsSection:section,hourlyWageInput:wage,takeHomeTaxPercentInput:tax,
    hourlyWageForm:wf,takeHomeTaxPercentForm:tf,hourlyWageStatus:element(),takeHomeTaxPercentStatus:element()};
  const ctx=page(els);let reads=0,writes=0;
  let saved={tasks:[],completions:[],habits:[],hourlyWage:32.7,takeHomeTaxPercent:22};
  ctx.TaskPointsCore={loadAppState(){reads++;return {state:{...saved}};},
    readTaskPointsStoredState(){return {...saved};},
    saveAppState(patch){writes++;saved={...saved,...patch};return {state:{...saved}};}};
  vm.runInNewContext(read('hourly_wage_settings.js'),ctx);
  vm.runInNewContext(read('tax_withholding_settings.js'),ctx);
  assert.equal(reads,0);
  saved.hourlyWage=35;
  section.open=true;section.fire('toggle');
  assert.equal(reads,2);assert.equal(wage.value,'35.00');assert.equal(tax.value,'22.00');
  section.fire('focusin');assert.equal(reads,2);
  wage.value='36';wf.fire('submit',{preventDefault(){}});
  tax.value='21';tf.fire('submit',{preventDefault(){}});
  assert.equal(writes,2);assert.equal(saved.hourlyWage,36);assert.equal(saved.takeHomeTaxPercent,21);
});
test('Gold interest settings read is delayed until the panel opens, with the Home install path intact',()=>{
  const section=element(),form=element(),input=element(),status=element(),next=element();
  const ctx=page({goldInterestSettingsSection:section,goldInterestRateForm:form,goldInterestRateInput:input,goldInterestRateStatus:status,goldInterestNextSeasonDate:next});
  let reads=0;
  ctx.localStorage={getItem(){reads++;return null;}};
  const source=read('gold_season_interest.js');
  vm.runInNewContext(source,ctx);
  assert.equal(reads,0);
  assert.equal(form.dataset.installed,undefined);
  section.open=true;section.fire('toggle');
  assert.equal(form.dataset.installed,'1');
  assert.equal(form.events.submit.length,1);
  section.fire('focusin');assert.equal(form.events.submit.length,1);
  assert.match(source,/ensureSeasonDecision\(\), 0/);
});