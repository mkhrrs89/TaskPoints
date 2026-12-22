// Disposable browser-only integration; never uses user backups or a live origin.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const modules = ['scoring_core.js','phase2_dual_write.js','phase2_reset_hook.js','greed_gold_economy.js','gold_incident_repair_preview.js'];
const {loadProductionWorker}=require('../tests/worker_vm_loader.cjs');
const worker=loadProductionWorker(class UnusedHTMLRewriter {});
const env={ASSETS:{async fetch(req){
  const name=new URL(req.url).pathname.slice(1);
  if(!/^[a-zA-Z0-9_.-]+\.js$/.test(name)||!fs.existsSync(path.join(root,name)))return new Response('',{status:404});
  const file=path.join(root,name);
  return new Response(req.method==='HEAD'?null:fs.readFileSync(file,'utf8'),
    {headers:{'content-type':'text/javascript',etag:'"'+name+'-'+fs.statSync(file).size+'"'}});
}}};
// Exercise the exact production Settings collapse transform on real markup in
// Chromium, without booting the app or opening any real user storage.
const gateSource=fs.readFileSync(path.join(root,'mobile_boot_gate.js'),'utf8');
const collapseScript=new Function(gateSource.slice(0,gateSource.lastIndexOf('export { isHomePagePath, transformHomeBoot };'))+'\nreturn SETTINGS_COLLAPSE_SCRIPT;')();
const settingsFixture=fs.readFileSync(path.join(root,'settings.html'),'utf8')
  .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')
  .replace('<details class="glass space-y-3" id="dataManagementSection">',
    '<section class="glass" id="directHeadingRegression"><div class="text-lg font-semibold">Direct heading probe</div><p class="muted text-sm">Probe description</p><button type="button">Probe control</button></section><details class="glass space-y-3" id="dataManagementSection">')
  .replace('</body>',collapseScript+'</body>');
const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url,'http://localhost');
  const name = url.pathname.slice(1);
  if(name==='production-core.js'||(name==='scoring_core.js'&&!url.searchParams.has('raw'))){
    try{
      const response=await worker.fetch(new Request('http://localhost/scoring_core.js'),env,{});
      res.writeHead(response.status,{'content-type':'text/javascript','cache-control':'no-store'});
      res.end(await response.text());
    }catch(error){res.writeHead(500);res.end(String(error));}
    return;
  }
  if(name==='settings.html'){
    res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
    res.end(settingsFixture);
    return;
  }
  if(name==='styles.css'||name==='assets/tailwind.css'||name==='mobile_safe_area.css'){
    res.writeHead(200,{'content-type':'text/css'});
    res.end(fs.readFileSync(path.join(root,name)));
    return;
  }
  if(name==='storage_health.html'||name==='gold_incident_repair_preview.html'){
    res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
    res.end(fs.readFileSync(path.join(root,name)));
    return;
  }
  if (modules.includes(name)||name==='gold_incident_repair_apply.js'||['storage_health_codec.js','storage_health_readers.js','storage_health_ui.js','storage_health_phase5c.js','recovery_hold_completion.js'].includes(name)) {
    res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});
    res.end(fs.readFileSync(path.join(root,name)));
  } else {
    res.writeHead(200,{'content-type':'text/html','cache-control':'no-store'});
    res.end('<!doctype html><title>Disposable Gold integration</title>');
  }
});
const clone = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const before={version:1,launchDateKey:'2026-11-05',launchedAtISO:'2026-11-05T12:00:00.000Z',
    ignoredSameDayMatchupKeys:[],settledMatchupKeys:['id:old'],ignoredChampionKeys:['season1'],
    settledChampionKeys:[],interestRatePercent:5};
  const incident={version:1,launchDateKey:'2026-12-12',launchedAtISO:'2026-12-13T02:17:00.000Z',
    ignoredSameDayMatchupKeys:[],settledMatchupKeys:['id:new'],ignoredChampionKeys:[],settledChampionKeys:['season1']};
  const row=(id,type,amount,balanceAfter,extra={})=>({id,type,amount,balanceAfter,playerId:'A',...extra});
  const reference=[row('opening','opening_balance',100,100,{dateKey:before.launchDateKey,createdAtISO:before.launchedAtISO}),
    row('old-margin','matchup_margin',10,110,{matchupId:'old',dateKey:'2026-11-06'}),
    row('bonus','champion_bonus',25,135,{seasonId:'season1',dateKey:'2026-06-30'})];
  const evidence={format:'taskpoints-gold-incident-evidence-v1',beforeEconomy:before,incidentEconomy:incident,
    beforeLedgerCount:2,referenceLedger:clone(reference)};
  const state={goldEconomy:incident,goldLedger:[...reference,row('new-margin','matchup_margin',2,137,{matchupId:'new',dateKey:'2026-12-13'})],
    tasks:Array.from({length:200},(_,i)=>({id:'task-'+i,title:'Preserved title '.repeat(40),points:2})),
    completions:Array.from({length:400},(_,i)=>({id:'completion-'+i,taskId:'task-'+i%200,points:2,completedAtISO:'2026-12-12T10:00:00.000Z'})),
    players:[{id:'A',name:'Alice',active:true,imageId:'image-a'}],youImageId:'image-you',
    notes:'Keep exactly',matchups:[],gameHistory:[],seasonHistory:[],habits:[],schedule:[],reminders:[]};
  return {state,evidence};
}
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
  try {
    for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
      const settings=await browser.newPage({viewport});
      await settings.goto(origin+'/settings.html');
      assert.equal(await settings.evaluate(()=>window.__tpSettingsSectionsCollapsed),true);
      const shortcut=settings.locator('#goldIncidentRepairShortcut');
      const repair=settings.locator('#goldIncidentRepairSettingsSection');
      const probe=settings.locator('#directHeadingRegression');
      assert.equal(await shortcut.isVisible(),true);
      assert.equal(await repair.locator('summary').isVisible(),true);
      assert.equal(await repair.locator('a').isVisible(),false);
      await repair.locator('summary').click();
      assert.equal(await repair.locator('a').isVisible(),true);
      assert.equal(await probe.locator('summary').isVisible(),true);
      await probe.locator('summary').click();
      assert.equal(await probe.getByRole('button',{name:'Probe control'}).isVisible(),true);
      await shortcut.click();
      assert.equal(new URL(settings.url()).pathname,'/gold_incident_repair_preview.html');
      await settings.close();
    }
    console.log('PASS: Settings repair entry survives production collapse on mobile and desktop; direct heading cards preserved');
    const recovery=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:false});
    await recovery.goto(origin+'/fixture.html');
    await recovery.addScriptTag({url:origin+'/storage_health_codec.js'});
    const holdSeed=await recovery.evaluate(async()=>{
      const api=TaskPointsStorageHealth, raw=JSON.stringify({tasks:[{id:'task1'}],completions:[{id:'c1'}],players:[{id:'p1'}],goldLedger:[{id:'g1',amount:10}]});
      const counts=api.countsFor(api.parseStoredRaw(raw).state), hash=api.rawHash(raw);
      localStorage.setItem('taskpoints_v1',raw);
      localStorage.setItem('taskpoints_phase4_storage_mode_v1','off');
      localStorage.setItem('taskpoints_pending_player_edits_v1',JSON.stringify({version:1,edits:[]}));
      localStorage.setItem('taskpoints_emergency_recovery_hold_v1',JSON.stringify({active:true,reason:'manual_emergency_recovery',enteredAtISO:'2026-12-13T02:54:04.000Z'}));
      localStorage.setItem('taskpoints_storage_data_loss_guard_v1',JSON.stringify({enabled:true,phase5bLiveBundleDisabled:true,phase5cEnabled:true,phase5cHookInstalled:true,phase5cMirrorsCurrentSave:true,phase5cLastVerifiedRawHash:hash,phase5cLastVerifiedCounts:counts}));
      const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('taskpoints_verified_secondary_v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      await new Promise((resolve,reject)=>{const t=db.transaction('snapshots','readwrite');t.objectStore('snapshots').put({id:'latest',status:'passed_verification',raw,rawHash:hash,counts,verifiedAtISO:new Date().toISOString()});t.oncomplete=resolve;t.onabort=()=>reject(t.error);});db.close();
      const vault=await new Promise((resolve,reject)=>{const r=indexedDB.open('taskpoints_safety_vault_v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
      await new Promise((resolve,reject)=>{const t=vault.transaction('snapshots','readwrite');t.objectStore('snapshots').put({id:'latest',counts,raw,createdAtISO:new Date().toISOString(),reason:'startup-known-good'});t.oncomplete=resolve;t.onabort=()=>reject(t.error);});vault.close();
      return raw;
    });
    await recovery.goto(origin+'/storage_health.html');
    await recovery.waitForFunction(()=>typeof window.TaskPointsRecoveryHoldCompletion?.finish==='function');
    assert.ok(await recovery.locator('main > header').evaluate(e=>e.getBoundingClientRect().top)>=59,'Storage Health header must clear status bar even when standalone and touch are not reported');
    assert.equal(await recovery.locator('#finishRecoveryBtn').isVisible(),true);
    recovery.once('dialog',dialog=>dialog.dismiss());
    await recovery.locator('#finishRecoveryBtn').click();
    await recovery.waitForFunction(()=>document.getElementById('finishRecoveryStatus').textContent.includes('Cancelled'));
    assert.equal(await recovery.evaluate(()=>!!localStorage.getItem('taskpoints_emergency_recovery_hold_v1')),true);
    recovery.once('dialog',dialog=>dialog.accept());
    await recovery.locator('#finishRecoveryBtn').click();
    await recovery.waitForFunction(()=>document.getElementById('finishRecoveryStatus').textContent.includes('Recovery hold finished'));
    const finished=await recovery.evaluate(()=>({raw:localStorage.getItem('taskpoints_v1'),mode:localStorage.getItem('taskpoints_phase4_storage_mode_v1'),hold:localStorage.getItem('taskpoints_emergency_recovery_hold_v1')}));
    assert.equal(finished.raw,holdSeed);assert.equal(finished.mode,'off');assert.equal(finished.hold,null);assert.equal(await recovery.evaluate(()=>localStorage.getItem('taskpoints_pending_player_edits_v1')),'{"version":1,"edits":[]}');
    assert.equal(await recovery.evaluate(async()=> (await TaskPointsStorageHealth.verifySecondaryForRecoveryCompletion(localStorage.getItem('taskpoints_v1'))).verified),true);
    console.log('PASS: actual Storage Health recovery completion verifies independent IndexedDB copy, cancel and confirm; primary unchanged');
    await recovery.close();
    const context=await browser.newContext();
    const p=await context.newPage(), stale=await context.newPage();
    for(const page of [p,stale]){
      await page.goto(origin+'/fixture.html');
      await page.addScriptTag({url:origin+'/scoring_core.js?raw=1'});
    }
    const input=fixture();
    const before=await p.evaluate(({state})=>{
      const c=TaskPointsCore;
      const normalized=c.normalizeState(state);
      const built=c.buildOptimizedTaskPointsStorageRaw(normalized);
      localStorage.setItem('taskpoints_v1',built.chosenRaw);
      localStorage.setItem('taskpoints_phase4_storage_mode_v1','off');
      return {raw:built.chosenRaw,state:c.parseTaskPointsStorageJson(built.chosenRaw,null),encoding:built.chosenEncoding};
    },input);
    // Both pages observe the same primary. Schedule an old compression job.
    await stale.evaluate(raw=>TaskPointsCore.scheduleInteractiveRecompress('taskpoints_v1',raw),before.raw);
    for(const script of modules.slice(1))await p.addScriptTag({url:origin+'/'+script});
    const result=await p.evaluate(async evidence=>{
      const c=TaskPointsCore,planner=TaskPointsGoldIncidentRepairPreview,key='taskpoints_v1';
      const raw=localStorage.getItem(key),state=c.parseTaskPointsStorageJson(raw,null);
      const approved=planner.plan(state,evidence);
      const token=await c.createVerifiedGoldRepairBackup(raw,'gold-incident-repair');
      const recovery=await c.readVerifiedGoldRepairBackup();
      const committed=c.commitGoldIncidentRepair(raw,evidence,approved,token);
      const savedRaw=localStorage.getItem(key),saved=c.parseTaskPointsStorageJson(savedRaw,null);
      const afterPreview=planner.plan(saved,evidence);
      return {recovery:recovery.state,saved,savedRaw,verified:committed.verified,
        adjustments:committed.adjustments,again:afterPreview.corrections.length,
        metadataChanged:afterPreview.metadataChanged,guard:c.__storageDataLossGuardInstalled};
    },input.evidence);
    assert.equal(result.guard,true);
    assert.deepEqual(result.recovery,before.state);
    assert.equal(result.verified,true);
    assert.equal(result.saved.goldEconomy.launchDateKey,'2026-11-05');
    assert.equal(result.saved.goldEconomy.interestRatePercent,5);
    assert.equal(result.adjustments.length,1);
    assert.equal(result.adjustments[0].amount,-25);
    assert.deepEqual(result.saved.goldLedger.slice(0,before.state.goldLedger.length),before.state.goldLedger);
    const {goldEconomy,goldLedger,...rest}=result.saved;
    const {goldEconomy:old,goldLedger:ledger,...original}=before.state;
    assert.deepEqual(rest,original);
    assert.equal(result.again,0);
    assert.equal(result.metadataChanged,false);
    await stale.evaluate(()=>TaskPointsCore.flushPendingInteractiveRecompresses());
    assert.equal(await p.evaluate(()=>localStorage.getItem('taskpoints_v1')),result.savedRaw);
    // Ordinary stale snapshot save must retain the repaired Gold ledger/launch.
    const staleResult=await stale.evaluate(state=>{
      TaskPointsCore.saveStateSnapshot(state,{immediateWrite:true,savePath:'test-stale-page'});
      const c=TaskPointsCore;
      return c.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1'),null);
    },before.state);
    assert.deepEqual(staleResult.goldEconomy,result.saved.goldEconomy);
    assert.deepEqual(staleResult.goldLedger,result.saved.goldLedger);
    console.log('PASS: real browser codec, verified IndexedDB recovery, append-only repair, exact non-Gold preservation, idempotence, stale recompression and stale snapshot');
    await context.close();
    const second=await browser.newContext();
    const q=await second.newPage();
    await q.goto(origin+'/fixture.html');
    await q.addScriptTag({url:origin+'/scoring_core.js?raw=1'});
    await q.addScriptTag({url:origin+'/gold_incident_repair_preview.js'});
    const rejection=await q.evaluate(async ({state,evidence})=>{
      const c=TaskPointsCore, key='taskpoints_v1';
      const raw=c.buildOptimizedTaskPointsStorageRaw(c.normalizeState(state)).chosenRaw;
      localStorage.setItem(key,raw);
      const approved=TaskPointsGoldIncidentRepairPreview.plan(c.parseTaskPointsStorageJson(raw,null),evidence);
      const token=await c.createVerifiedGoldRepairBackup(raw,'gold-incident-repair');
      const newer={...c.parseTaskPointsStorageJson(raw,null),notes:'newer note'};
      const newerRaw=c.buildOptimizedTaskPointsStorageRaw(newer).chosenRaw;
      localStorage.setItem(key,newerRaw);
      let rejected=false;
      try{c.commitGoldIncidentRepair(raw,evidence,approved,token)}catch(e){rejected=/Saved data changed/.test(e.message)}
      return {rejected,preserved:localStorage.getItem(key)===newerRaw};
    },input);
    assert.deepEqual(rejection,{rejected:true,preserved:true});
    console.log('PASS: real browser stale preview rejected without overwriting a newer save');
    await second.close();
    // Seed with the raw codec, then navigate to a new page running the exact
    // versioned worker bundle. The preview intentionally does not load state
    // via a mutation-capable application read.
    const production=await browser.newContext();
    const seed=await production.newPage();
    await seed.goto(origin+'/fixture.html');
    await seed.addScriptTag({url:origin+'/scoring_core.js?raw=1'});
    const prodBefore=await seed.evaluate(({state})=>{
      const c=TaskPointsCore;
      const normalized=c.normalizeState(state);
      const raw=c.buildOptimizedTaskPointsStorageRaw(normalized).chosenRaw;
      localStorage.setItem('taskpoints_v1',raw);
      localStorage.setItem('taskpoints_phase4_storage_mode_v1','off');
      localStorage.setItem('taskpoints_emergency_recovery_hold_v1','{"active":true,"restored":true}');
      return {raw,state:c.parseTaskPointsStorageJson(raw,null)};
    },input);
    await seed.close();
    const full=await production.newPage();
    full.on('dialog',d=>d.dismiss());
    await full.goto(origin+'/fixture.html');
    await full.addScriptTag({url:origin+'/production-core.js'});
    await full.addScriptTag({url:origin+'/gold_incident_repair_preview.js'});
    const prod=await full.evaluate(async ({evidence,expected})=>{
      const c=TaskPointsCore,key='taskpoints_v1';
      if(!c.__storageDataLossGuardInstalled||!c.__recoveryWriteLockGuardInstalled)
        throw Error('Production bundle did not install both storage guards.');
      const raw=localStorage.getItem(key);
      if(raw!==expected)throw Error('Production runtime unexpectedly changed the primary during initialization.');
      const p=TaskPointsGoldIncidentRepairPreview.plan(c.parseTaskPointsStorageJson(raw,null),evidence);
      const token=await c.createVerifiedGoldRepairBackup(raw,'gold-incident-repair');
      const recovered=await c.readVerifiedGoldRepairBackup();
      const saved=c.commitGoldIncidentRepair(raw,evidence,p,token);
      const current=c.parseTaskPointsStorageJson(localStorage.getItem(key),null);
      return {recovered:recovered.state,current,verified:saved.verified,
        hold:localStorage.getItem('taskpoints_emergency_recovery_hold_v1'),
        mode:localStorage.getItem('taskpoints_phase4_storage_mode_v1')};
    },{evidence:input.evidence,expected:prodBefore.raw});
    assert.equal(prod.verified,true);
    assert.deepEqual(prod.recovered,prodBefore.state);
    assert.equal(prod.current.goldEconomy.launchDateKey,'2026-11-05');
    assert.deepEqual(prod.current.goldLedger.slice(0,prodBefore.state.goldLedger.length),prodBefore.state.goldLedger);
    const {goldEconomy:pe,goldLedger:pl,...po}=prod.current;
    const {goldEconomy:be,goldLedger:bl,...bo}=prodBefore.state;
    assert.deepEqual(po,bo);
    assert.equal(prod.hold,'{"active":true,"restored":true}');
    assert.equal(prod.mode,'off');
    console.log('PASS: actual worker-assembled production bundle, installed guards, preserved restored hold and exact non-Gold data');
    await production.close();
    const guarded=await browser.newContext();
    const seedPage=await guarded.newPage();
    await seedPage.goto(origin+'/fixture.html');
    await seedPage.addScriptTag({url:origin+'/scoring_core.js?raw=1'});
    const guardedRaw=await seedPage.evaluate(({state})=>{
      const c=TaskPointsCore;
      const raw=c.buildOptimizedTaskPointsStorageRaw(c.normalizeState(state)).chosenRaw;
      localStorage.setItem('taskpoints_v1',raw);
      localStorage.setItem('taskpoints_phase4_storage_mode_v1','off');
      return raw;
    },input);
    await seedPage.close();
    const previewPage=await guarded.newPage();
    previewPage.on('dialog',d=>d.dismiss());
    await previewPage.goto(origin+'/fixture.html');
    for(const script of ['storage_health_codec.js','gold_incident_repair_preview.js','gold_incident_repair_apply.js'])
      await previewPage.addScriptTag({url:origin+'/'+script});
    await previewPage.evaluate(evidence=>{
      const raw=localStorage.getItem('taskpoints_v1');
      window.approved={raw,evidence,preview:TaskPointsGoldIncidentRepairPreview.plan(
        TaskPointsStorageHealth.parseStoredRaw(raw).state,evidence)};
    },input.evidence);
    const blocker=await guarded.newPage();
    await blocker.goto(origin+'/fixture.html');
    await blocker.evaluate(()=>new Promise(resolve=>{
      navigator.locks.request('taskpoints_active_page_v1',{mode:'shared'},()=>new Promise(release=>{
        window.releaseTestLock=release;resolve();
      }));
    }));
    const rejected=await previewPage.evaluate(async ()=>{
      try{await TaskPointsGoldIncidentApply.apply(window.approved);return false;}
      catch(e){return /Another TaskPoints page is active/.test(e.message)&&!window.TaskPointsCore;}
    });
    assert.equal(rejected,true);
    assert.equal(await previewPage.evaluate(()=>localStorage.getItem('taskpoints_v1')),guardedRaw);
    await blocker.evaluate(()=>window.releaseTestLock());
    await blocker.close();
    const done=await previewPage.evaluate(async ()=>{
      const response=await TaskPointsGoldIncidentApply.apply(window.approved);
      const state=TaskPointsStorageHealth.parseStoredRaw(localStorage.getItem('taskpoints_v1')).state;
      return {verified:response.result.verified,warning:response.lockWarning,launch:state.goldEconomy.launchDateKey,
        ledgerCount:state.goldLedger.length,lock:JSON.parse(localStorage.getItem('taskpoints_recovery_write_lock_v1'))};
    });
    assert.equal(done.verified,true);
    assert.equal(done.warning,'');
    assert.equal(done.launch,'2026-11-05');
    assert.equal(done.ledgerCount,5);
    assert.equal(done.lock.reason,'gold_incident_repair_verified');
    assert.ok(Number(done.lock.committedAtMs)>0);
    console.log('PASS: real Web Locks rejects another active page, lazy production runtime and verified recovery commit succeed');
    await guarded.close();
    // Actual UI: preview does not load the mutation-capable runtime or write
    // data, cancel is harmless, and explicit confirmation uses the same
    // independently verified backup and exclusive-lock path.
    const ui=await browser.newContext();
    const uiSeed=await ui.newPage();
    await uiSeed.goto(origin+'/fixture.html');
    await uiSeed.addScriptTag({url:origin+'/scoring_core.js?raw=1'});
    const uiRaw=await uiSeed.evaluate(({state})=>{
      const c=TaskPointsCore;
      const raw=c.buildOptimizedTaskPointsStorageRaw(c.normalizeState(state)).chosenRaw;
      localStorage.setItem('taskpoints_v1',raw);
      localStorage.setItem('taskpoints_phase4_storage_mode_v1','off');
      return raw;
    },input);
    await uiSeed.close();
    const screen=await ui.newPage();
    await screen.goto(origin+'/gold_incident_repair_preview.html');
    assert.equal(await screen.locator('#apply').isDisabled(),true);
    await screen.locator('#evidence').setInputFiles({name:'evidence.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input.evidence))});
    await screen.locator('#preview').click();
    await screen.waitForFunction(()=>document.getElementById('status').textContent.includes('Read-only preview complete'));
    assert.equal(await screen.locator('#apply').isEnabled(),true);
    assert.equal(await screen.evaluate(()=>!window.TaskPointsCore&&localStorage.getItem('taskpoints_v1')),uiRaw);
    screen.once('dialog',d=>d.dismiss());
    await screen.locator('#apply').click();
    assert.equal(await screen.evaluate(()=>!window.TaskPointsCore&&localStorage.getItem('taskpoints_v1')),uiRaw);
    screen.once('dialog',d=>d.accept());
    await screen.locator('#apply').click();
    await screen.waitForFunction(()=>document.getElementById('status').textContent.includes('Gold incident repair complete'));
    const uiResult=await screen.evaluate(()=>{
      const state=TaskPointsStorageHealth.parseStoredRaw(localStorage.getItem('taskpoints_v1')).state;
      return {launch:state.goldEconomy.launchDateKey,rows:state.goldLedger.length,
        mode:localStorage.getItem('taskpoints_phase4_storage_mode_v1'),
        lock:JSON.parse(localStorage.getItem('taskpoints_recovery_write_lock_v1'))?.reason,
        disabled:document.getElementById('apply').disabled};
    });
    assert.deepEqual(uiResult,{launch:'2026-11-05',rows:5,mode:'off',lock:'gold_incident_repair_verified',disabled:true});
    console.log('PASS: actual preview page file selection, cancel, explicit confirmation and verified result');
    await ui.close();
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(String(error?.stack||error).slice(0,1800));process.exitCode=1;}).finally(()=>server.close());
