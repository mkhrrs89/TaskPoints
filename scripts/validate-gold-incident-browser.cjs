// Disposable browser-only integration; never uses user backups or a live origin.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const modules = ['scoring_core.js','phase2_dual_write.js','phase2_reset_hook.js','greed_gold_economy.js','gold_incident_repair_preview.js'];
const server = http.createServer((req,res)=>{
  const name = new URL(req.url,'http://localhost').pathname.slice(1);
  if (modules.includes(name)) {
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
    const context=await browser.newContext();
    const p=await context.newPage(), stale=await context.newPage();
    for(const page of [p,stale]){
      await page.goto(origin+'/fixture.html');
      await page.addScriptTag({url:origin+'/scoring_core.js'});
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
    await q.addScriptTag({url:origin+'/scoring_core.js'});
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
  } finally { await browser.close(); }
}
main().catch(error=>{console.error(String(error?.stack||error).slice(0,1800));process.exitCode=1;}).finally(()=>server.close());
