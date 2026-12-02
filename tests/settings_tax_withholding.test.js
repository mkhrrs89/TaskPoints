const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root,'settings.html'),'utf8');
const source = fs.readFileSync(path.join(root,'tax_withholding_settings.js'),'utf8');
const wageSource = fs.readFileSync(path.join(root,'hourly_wage_settings.js'),'utf8');
const coreSource = fs.readFileSync(path.join(root,'scoring_core.js'),'utf8');
const clone = x => JSON.parse(JSON.stringify(x));

function harness(initial={}) {
  let state = {
    tasks:[{id:'t'}], completions:[{id:'c'}], habits:[{id:'h'}],
    matchups:[{id:'m'}], goldEconomy:{interestRatePercent:6},
    hourlyWage:28.5, ...initial
  };
  let writes=0, failRead=false, failWrite=false;
  const elements = {
    takeHomeTaxPercentInput:{value:'',listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}},
    takeHomeTaxPercentForm:{dataset:{},listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}},
    takeHomeTaxPercentStatus:{textContent:'',style:{}}
  };
  const core={
    STORAGE_KEY:'taskpoints_v1',
    loadAppState(){if(failRead)throw Error('unreadable state');return{state:clone(state)};},
    readTaskPointsStoredState(){return clone(state);},
    saveAppState(patch,options){
      assert.equal(options.userInitiated,true);
      assert.equal(options.immediateWrite,true);
      assert.deepEqual(Object.keys(patch),['takeHomeTaxPercent']);
      writes++;
      if(!failWrite)state={...state,...patch};
      return{state:clone(state)};
    }
  };
  const context={
    document:{readyState:'complete',getElementById:id=>elements[id]||null},
    TaskPointsCore:core,console:{warn(){}},module:{exports:{}}
  };
  context.window=context;
  vm.runInNewContext(source,context,{filename:'tax_withholding_settings.js'});
  return{
    api:context.TaskPointsTaxWithholdingSettings, elements,
    state:()=>clone(state),writes:()=>writes,
    failRead(v){failRead=v;},failWrite(v){failWrite=v;},
    submit(){elements.takeHomeTaxPercentForm.listeners.submit({preventDefault(){}});}
  };
}

test('Tax withholding input is alongside Hourly Wage, retaining existing wage form',()=>{
  assert.match(html,/id="hourlyWageSettingsSection"/);
  assert.match(html,/id="hourlyWageSaveBtn"[^>]*>Save Wage/);
  assert.match(html,/id="takeHomeTaxPercentInput" type="number" inputmode="decimal" min="0" max="100" step="0.01"/);
  assert.match(html,/id="takeHomeTaxPercentSaveBtn"[^>]*>Save Tax Rate/);
  assert.match(html,/tax_withholding_settings\.js\?v=/);
  assert.match(wageSource,/hourlyWage: parsed\.amount/);
});

test('Tax save retains wage and other protected data',()=>{
  const h=harness(),before=h.state();
  h.elements.takeHomeTaxPercentInput.value='23.75';h.submit();
  assert.equal(h.state().takeHomeTaxPercent,23.75);
  assert.equal(h.state().hourlyWage,28.5);
  assert.match(h.elements.takeHomeTaxPercentStatus.textContent,/saved: 23\.75%/);
  for(const key of ['tasks','completions','habits','matchups','goldEconomy'])
    assert.deepEqual(h.state()[key],before[key]);
  assert.equal(h.api.init(),false,'no duplicate listeners');
  const again=harness(h.state());
  assert.equal(again.elements.takeHomeTaxPercentInput.value,'23.75');
});

test('Invalid tax percentages do not write',()=>{
  const h=harness();
  for(const invalid of ['-2','100.01','19.999','1e3','abc']){
    h.elements.takeHomeTaxPercentInput.value=invalid;h.submit();
    assert.equal(h.writes(),0,invalid);
  }
  h.elements.takeHomeTaxPercentInput.value='0';h.submit();
  assert.equal(h.state().takeHomeTaxPercent,0);
  h.elements.takeHomeTaxPercentInput.value='100';h.submit();
  assert.equal(h.state().takeHomeTaxPercent,100);
  h.elements.takeHomeTaxPercentInput.value='';h.submit();
  assert.equal(h.state().takeHomeTaxPercent,null);
  assert.equal(h.state().hourlyWage,28.5);
  assert.match(h.elements.takeHomeTaxPercentStatus.textContent,/cleared/);
});

test('Read failures and unverified writes do not claim success',()=>{
  const h=harness({takeHomeTaxPercent:12});
  h.failRead(true);h.elements.takeHomeTaxPercentInput.value='30';h.submit();
  assert.equal(h.writes(),0);
  h.failRead(false);h.failWrite(true);h.submit();
  assert.equal(h.state().takeHomeTaxPercent,12);
  assert.match(h.elements.takeHomeTaxPercentStatus.textContent,/Could not verify/);
});

test('Full app backup normalization preserves independent wage and tax fields',()=>{
  assert.match(coreSource,/function normalizeState\(s\)\s*\{[\s\S]*?const normalized = \{\s*\.\.\.src,/);
  assert.match(coreSource,/const mergedSnapshot = deepMerge\(existing, nextState \|\| \{\}\)/);
  assert.match(coreSource,/function normalizeImportedFullBackupState\(/);
  assert.match(coreSource,/function compactStateForLocalStorage\(/);
  assert.match(source,/saveAppState\(\{ takeHomeTaxPercent: parsed\.percent \}/);
});

function realPayStorage() {
  const records = new Map();
  const storage = {
    getItem: key => records.get(key) ?? null,
    setItem: (key, value) => records.set(key, String(value)),
    removeItem: key => records.delete(key),
    key: index => [...records.keys()][index] ?? null,
    get length() { return records.size; }
  };
  const quiet = {log(){},warn(){},error(){},debug(){},info(){}};
  const win = {localStorage: storage};
  win.window = win;
  const core = new Function('window','localStorage','console',coreSource+';return window.TaskPointsCore;')(win, storage, quiet);
  const original = core.normalizeState({tasks:[],completions:[],habits:[],hourlyWage:27.35,takeHomeTaxPercent:21.25});
  storage.setItem('taskpoints_v1', JSON.stringify(original));
  const read = () => core.readTaskPointsStoredState('taskpoints_v1');
  const save = (next, options={}) => core.saveStateSnapshot(next, {immediateWrite:true,...options});
  const legacy = {...original};
  delete legacy.hourlyWage;
  delete legacy.takeHomeTaxPercent;
  return {core,storage,win,original,legacy,read,save};
}

test('Real shared storage preserves pay fields against stale and partial page saves',()=>{
  const h=realPayStorage();
  h.save({...h.original,hourlyWage:1,takeHomeTaxPercent:null});
  assert.equal(h.read().hourlyWage,27.35);
  assert.equal(h.read().takeHomeTaxPercent,21.25);
  h.save(h.legacy);
  h.core.writeTaskPointsStoredState(h.legacy);
  assert.equal(h.read().hourlyWage,27.35);
  assert.equal(h.read().takeHomeTaxPercent,21.25);
  h.save({...h.original,hourlyWage:null,takeHomeTaxPercent:0},{allowDestructiveOverwrite:true,source:'unrelated-reset'});
  assert.equal(h.read().hourlyWage,27.35);
  assert.equal(h.read().takeHomeTaxPercent,21.25);
});

test('Explicit settings edits, zero and deliberate clears survive stale saves',()=>{
  const h=realPayStorage();
  h.core.saveAppState({hourlyWage:0},{immediateWrite:true,savePath:'settings-hourly-wage'});
  assert.equal(h.read().hourlyWage,0);
  assert.equal(h.read().takeHomeTaxPercent,21.25);
  h.core.saveAppState({takeHomeTaxPercent:null},{immediateWrite:true,savePath:'settings-take-home-tax-percent'});
  h.save(h.original);
  assert.equal(h.read().hourlyWage,0);
  assert.equal(h.read().takeHomeTaxPercent,null);
});

test('Serialized full backup restores both pay fields; old backups preserve missing values',()=>{
  const h=realPayStorage();
  const payload=JSON.parse(JSON.stringify({exportType:'taskpoints_full_backup',version:2,state:h.read()}));
  const fresh=realPayStorage();
  fresh.storage.removeItem('taskpoints_v1');
  fresh.save(fresh.core.normalizeImportedFullBackupState(payload.state,{}),{source:'settings-import',allowDestructiveOverwrite:true});
  assert.equal(fresh.read().hourlyWage,27.35);
  assert.equal(fresh.read().takeHomeTaxPercent,21.25);
  for(const source of ['settings-import','toolbar-import','index-full-import','startup-recovery']){
    const imported=h.core.normalizeImportedFullBackupState({...h.legacy,hourlyWage:42,takeHomeTaxPercent:0},h.read());
    h.save(imported,{source,allowDestructiveOverwrite:true});
    assert.equal(h.read().hourlyWage,42);
    assert.equal(h.read().takeHomeTaxPercent,0);
    h.save(h.core.normalizeImportedFullBackupState(h.legacy,h.read()),{source,allowDestructiveOverwrite:true});
    assert.equal(h.read().hourlyWage,42);
    assert.equal(h.read().takeHomeTaxPercent,0);
  }
  h.save(h.core.normalizeImportedFullBackupState({...h.legacy,hourlyWage:null},h.read()),{source:'settings-import',allowDestructiveOverwrite:true});
  assert.equal(h.read().hourlyWage,null);
  assert.equal(h.read().takeHomeTaxPercent,0);
});

test('Home JSON snapshot and shared ZIP/JSON snapshot reader use committed pay fields',()=>{
  const h=realPayStorage();
  const home=fs.readFileSync(path.join(root,'index.html'),'utf8');
  const toolbar=fs.readFileSync(path.join(root,'toolbar.js'),'utf8');
  const stale={...h.original,hourlyWage:1,takeHomeTaxPercent:99};
  const homeSource=home.slice(home.indexOf('function copyCurrentPaySettings('),home.indexOf('async function applyImportedState(rootOrPayload)'));
  const makeHomeSnapshot=new Function('window','localStorage','STORAGE_KEY','state','flushPendingHabitSave','ensureUpcomingSchedule','loadProjectsFromStorage','stripLegacyImageFields','getCurrentNotesForExport',homeSource+';return getTaskPointsExportSnapshot();');
  const exported=makeHomeSnapshot(h.win,h.storage,'taskpoints_v1',stale,()=>{},()=>false,()=>[],x=>x,()=>'');
  assert.equal(exported.state.hourlyWage,27.35);
  assert.equal(exported.state.takeHomeTaxPercent,21.25);
  const toolbarSource=toolbar.slice(toolbar.indexOf('function loadFreshExportStateFallback('),toolbar.indexOf('function maybeShowStartupRecoveryPrompt('));
  const api={...h.core,loadAppState:()=>({state:{...stale}})};
  const fresh=new Function('window','TaskPointsCore','STORAGE_KEY_FALLBACK','loadRawStateFallback',toolbarSource+';return loadFreshExportStateFallback();')({TaskPointsCore:api},api,'taskpoints_v1',()=>stale);
  assert.equal(fresh.hourlyWage,27.35);
  assert.equal(fresh.takeHomeTaxPercent,21.25);
  assert.match(toolbar,/function exportDataFallback\(\)[\s\S]*?loadFreshExportStateFallback\(\)/);
  assert.match(toolbar,/function exportBackupWithImagesFallback\(\)[\s\S]*?loadFreshExportStateFallback\(\)/);
});
