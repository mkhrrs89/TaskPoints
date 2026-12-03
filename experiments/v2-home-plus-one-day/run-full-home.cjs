'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os');
const {chromium}=require('playwright');
const {root,extract}=require('./home-source.cjs');
const prefix='/experiments/v2-home-plus-one-day/full/';
const marker='taskpoints_isolated_task_fixture_v1';
const oldDate='2026-11-15',newDate='2026-11-16';
const quietDate='2026-11-18';
const inboxEventId='record:2026-11-17:SYN';
const inboxKey='taskpoints_pending_inbox_state_v1';
let browser,server,origin;
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

before(async()=>{
  // Same script order as the actual worker, rather than a mocked Home core.
  const list=read('_worker.js').match(/const CORE_BUNDLE_ASSET_PATHS = Object\.freeze\((\[[\s\S]*?\])\);/)[1];
  const bundle=Array.from(list.matchAll(/'\/([^']+)'/g),m=>`\n;\n/* ${m[1]} */\n${read(m[1])}`).join('');
  server=http.createServer((req,res)=>{
    const request=new URL(req.url,'http://localhost');
    const file=request.pathname.startsWith(prefix)?request.pathname.slice(prefix.length):request.pathname.slice(1);
    try {
      if(file==='seed.html') {
        res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><title>Synthetic seed</title>');return;
      }
      if(['rollback.html','rollback.js'].some(asset=>request.pathname===prefix+asset)){
        res.writeHead(200,{'Content-Type':file.endsWith('.html')?'text/html':'text/javascript'});
        res.end(fs.readFileSync(path.join(__dirname,'full',file)));
        return;
      }
      if(file==='index.html'&&!request.pathname.startsWith(prefix)) {
        res.writeHead(302,{Location:prefix+'index.html'+request.search});res.end();return;
      }
      const resolved=path.resolve(root,file);
      const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.json':'application/json'}[path.extname(file)];
      if(!mime||!resolved.startsWith(root+path.sep)||file.startsWith('experiments/'))throw Error('Outside experiment');
      const homeBundle=file==='scoring_core.js'&&['index.html','inbox.html','today.html','game.html','matchups.html','week.html','trash.html','archive.html','log.html','settings.html','projects.html','notes.html','audit.html','achievements.html','schedule.html','season.html','tournament.html','gold_ledger.html','standings.html','rankings.html','gamehub.html'].some(page=>new URL(req.headers.referer||'http://localhost').pathname===prefix+page);
      const content=homeBundle?bundle:fs.readFileSync(resolved);
      res.writeHead(200,{'Content-Type':mime,'Cache-Control':'no-store'});
      res.end(content);
    }catch(_){res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium'});
  console.log('Chromium',browser.version(),'serves the full checked-in Home document and worker-ordered bundle on loopback');
});
after(async()=>{await browser?.close();if(server)await new Promise(r=>server.close(r));});

async function configureContext(context,testOrigin=origin){
  await context.route('**/*',route=>route.request().url().startsWith(testOrigin+'/')?route.continue():route.abort());
  const instrumentation = () => {
    if(!['localhost','127.0.0.1'].includes(location.hostname))return;
    window.__TASKPOINTS_OWNED_TASK_SYNTHETIC__=true;
    window.legacyWrites=[];
    window.ownedPaints=[];
    window.ownedTitles=[];
    new MutationObserver(()=>{
      if(!localStorage.getItem('taskpoints_isolated_task_fixture_v1'))return;
      const label=document.querySelector('.task-priority-card[data-task-id="t1"] .task-meta-line')?.textContent;
      if(label && ownedPaints.at(-1)!==label)ownedPaints.push(label);
      const title=document.querySelector('[data-task-card-body="t1"] .task-title')?.textContent;
      if(title && ownedTitles.at(-1)!==title)ownedTitles.push(title);
    }).observe(document,{subtree:true,childList:true});
    Error.stackTraceLimit=36;
    const set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
    Storage.prototype.setItem=function(key,value){
      if (this===localStorage && window.failNotesDraft && key.startsWith('taskpoints_isolated_notes_draft_v1:'))
        throw new DOMException('Synthetic Notes draft quota','QuotaExceededError');
      if(this===localStorage && window.blockCollectionAcknowledgement && key==='taskpoints_isolated_task_fixture_v1'
        && JSON.parse(value).phase==='sealed') throw new DOMException('Synthetic interrupted acknowledgement','QuotaExceededError');
      if(this===localStorage && window.failOwnedCreateDraft && key.startsWith('taskpoints_isolated_task_create_pending_v1:'))
        throw new DOMException('Synthetic draft quota','QuotaExceededError');
      if(this===localStorage && window.failDetachedEvidence && key==='taskpoints_pending_task_mutations_v1')
        throw new DOMException('Synthetic detached quota','QuotaExceededError');
      if(this===localStorage && window.blockSourceSeal && key==='taskpoints_isolated_profile_handoff_source_v1')
        throw new DOMException('Synthetic handoff quota','QuotaExceededError');
      if(this===localStorage&&this.getItem(key)!==String(value)) {
        const entry={key,stack:new Error().stack.split('\n').slice(2,36)};
        if(key==='taskpoints_v1'&&window.TaskPointsCore?.parseTaskPointsStorageJson){
          try {
            entry.inboxBefore=TaskPointsCore.parseTaskPointsStorageJson(this.getItem(key))?.inboxMessages?.length||0;
            entry.inboxAfter=TaskPointsCore.parseTaskPointsStorageJson(String(value))?.inboxMessages?.length||0;
          }catch(_){/* Tracing must never change the write path. */}
        }
        legacyWrites.push(entry);
      }
      return set.call(this,key,value);
    };
    Storage.prototype.removeItem=function(key){
      if(this===localStorage&&this.getItem(key)!==null)legacyWrites.push({key,stack:new Error().stack.split('\n').slice(2,5)});
      return remove.call(this,key);
    };
  };
  await context.addInitScript({content: `(${instrumentation})();\n${fs.readFileSync(path.join(__dirname,'full-home-owner.js'),'utf8')}`});
}
async function fixture(t,provided,{beforeHome,coldCanonical=false}={}){
  let context=provided||await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  if(!provided){const seededContext=context;t.after(()=>seededContext.close());}
  await configureContext(context);
  let page=await context.newPage();
  const errors=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',dialog=>dialog.dismiss());
  await page.clock.install({time:new Date(quietDate+'T17:00:00Z')});
  await page.goto(origin+prefix+'seed.html');
  await page.addScriptTag({path:path.join(root,'scoring_core.js')});
  await page.evaluate(({oldDate,quietDate})=>{
    const snapshot={
      tasks:[{id:'t1',title:'Synthetic V2 target',status:'active',dueDateISO:oldDate,points:5,importance:'High',unknownTask:{keep:[0,null]}},
        {id:'t2',title:'Synthetic unrelated Task',status:'active',dueDateISO:oldDate,points:3,skills:[]}],
      habits:[{id:'h1',name:'Synthetic Habit',category:'habit',pointsPerDay:3,daysPerCompleteWeek:3,doneKeys:[],failedKeys:[],iceKeys:[],timeOfDay:''}],
      players:[{id:'SYN',pid:'SYN',name:'Synthetic Player',imageId:'synthetic-image',baseline:50}],
      gameHistory:[{id:'synthetic-game',dateISO:'2026-10-11',dateKey:'2026-10-11',playerId:'SYN',score:9},
        {id:'synthetic-inbox-score',dateISO:'2026-11-17',dateKey:'2026-11-17',playerId:'SYN',score:46}],
      goldEconomy:{version:1,launchDateKey:'2026-11-05',launchedAtISO:'2026-11-05T12:00:00Z',balances:{SYN:7}},
      goldLedger:[{id:'synthetic-gold',type:'opening_balance',playerId:'SYN',dateKey:'2026-11-05',amount:7,balanceAfter:7}],
      inboxStartedDateKey:'2026-11-01',goldTheftTop50InboxStartedDateKey:'2026-11-01',
      completions:[],reminders:[],matchups:[{id:'synthetic-inbox-game',dateKey:'2026-11-17',dateISO:'2026-11-17',
        playerAId:'SYN',playerBId:'YOU',scoreA:46,scoreB:0,winnerId:'SYN',matchupType:'exhibition'}],schedule:[],opponentDripSchedules:[],
      flexActions:[{id:'synthetic-flex',name:'Synthetic Flex',points:2,order:1,unknown:'keep'}],
      notes:'Synthetic Notes',scoringSettings:{},habitTagColors:{},unknownRoot:{keep:true}
    };
    localStorage.setItem('taskpoints_v1',TaskPointsCore.serializeTaskPointsStoredState(snapshot));
    localStorage.setItem('taskpoints_notes_v1',snapshot.notes);
    localStorage.setItem('taskpoints_notes_authoritative_v1','1');
    localStorage.setItem('tp_projects_v1',JSON.stringify([{id:'synthetic-project',name:'Synthetic Project',unknown:'keep'}]));
    localStorage.setItem('synthetic_unknown_key','{opaque unrecognized data');
    localStorage.setItem('taskpoints_quarantined_snapshot','{opaque snapshot evidence');
    sessionStorage.setItem('tpBootSeenThisSession','1');
    return TaskPointsCore.saveImageBlob('synthetic-image',new Blob([new Uint8Array([0,17,254,255])],{type:'image/png'}));
  },{oldDate,quietDate});
  await page.goto(origin+prefix+'inbox.html');
  const generated=await page.evaluate(id=>{
    const result=TaskPointsInbox.populate({force:true});
    const saved=TaskPointsCore.readTaskPointsStoredState();
    return {changed:result.changed,message:saved.inboxMessages?.find(item=>item.id===id),
      journaled:TaskPointsCore.getInboxMutationJournalStatus().pending};
  },inboxEventId).catch(error=>{throw new Error([error.message,...errors].join('\n'));});
  assert.equal(generated.changed,true);
  assert.equal(generated.journaled,true);
  assert.equal(generated.message?.title,'Top-50 score');
  await page.clock.fastForward(9000);
  await page.waitForFunction(({id,key})=>localStorage.getItem(key)===null
    && TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).inboxMessages?.some(item=>item.id===id),{id:inboxEventId,key:inboxKey});
  const message=generated.message;
  if(beforeHome)await beforeHome(page,message);
  if(coldCanonical){
    // The producer may already have made a verified native mirror. A fresh
    // profile with the actual canonical bytes exercises the fallback without
    // touching that backup or overriding any startup safety guard.
    const source=await page.evaluate(()=>Object.entries(localStorage));
    context=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
    const coldContext=context;
    t.after(()=>coldContext.close());
    await configureContext(context);
    page=await context.newPage();
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>dialog.dismiss());
    await page.clock.setFixedTime(new Date(quietDate+'T18:00:00Z'));
    await page.goto(origin+prefix+'seed.html');
    await page.evaluate(entries=>{
      for(const [key,value] of entries)localStorage.setItem(key,value);
      sessionStorage.setItem('tpBootSeenThisSession','1');
    },source);
  }
  await page.goto(origin+prefix+'index.html');await waitHome(page);
  assert.deepEqual(errors,[],'uncaught full Home startup errors');
  return {page,context,errors,message};
}
async function waitHome(page){
  await page.waitForFunction(()=>window.TaskPointsHomeLiveState?.getState()?.tasks?.length===2
    && document.querySelector('[data-task-action="bump"][data-task-id="t1"]')
    && document.querySelector('#habitsList .habitDay[data-habit="h1"]')
    && (!document.getElementById('bootSplash')||getComputedStyle(document.getElementById('bootSplash')).opacity==='0'),null,{timeout:14000});
  // Main now settles its first-of-day Game and Gold state after reveal.
  // Take preservation baselines after that ordinary writer has finished.
  await page.waitForFunction(()=>typeof homeMorningSimulationScheduled==='undefined'
    || !homeMorningSimulationScheduled);
}
const owned=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedOwnedTasks());
const dates=page=>page.evaluate(()=>{
  const backing=TaskPointsHomeLiveState.getState();
  const owner=window.TaskPointsOwnedTaskExperiment;
  const home=owner?.isEnabled() ? owner.taskView(backing) : backing;
  return {home:home.tasks.find(t=>t.id==='t1')?.dueDateISO,
    legacy:TaskPointsCore.readTaskPointsStoredState().tasks.find(t=>t.id==='t1').dueDateISO};
});
async function partOfState(page){return page.evaluate(async inboxEventId=>{
  const s=TaskPointsCore.readTaskPointsStoredState();
  const image=await TaskPointsCore.getImageBlob('synthetic-image');
  // Home adds three derived display counters during ordinary saves. Compare
  // all persisted Habit fields apart from those generated counters.
  const {__completion,__failedStreak,__streak,...habit}=s.habits.find(h=>h.id==='h1');
  return {task:s.tasks.find(t=>t.id==='t2'),habit,
    game:s.gameHistory.find(g=>g.id==='synthetic-game'||g.playerId==='SYN'),
    gold:s.goldLedger?.find(g=>g.id==='synthetic-gold'),inbox:s.inboxMessages?.find(r=>r.id===inboxEventId),
    projects:localStorage.getItem('tp_projects_v1'),notes:localStorage.getItem('taskpoints_notes_v1'),
    flex:s.flexActions?.find(action=>action.id==='synthetic-flex'),
    unknownTask:s.tasks.find(t=>t.id==='t1')?.unknownTask,
    unknownRaw:localStorage.getItem('synthetic_unknown_key'),
    quarantine:localStorage.getItem('taskpoints_quarantined_snapshot'),
    image:[...new Uint8Array(await image.arrayBuffer())]};
},inboxEventId);}
async function installOwner(page){
  await page.evaluate(async marker=>{
    const api=TaskPointsStateRuntimeV2;
    if(localStorage.getItem(marker)===null){
      const fixture={id:crypto.randomUUID(),syntheticOnly:true,homeTaskId:'t1',phase:'prepared'};
      localStorage.setItem(marker,JSON.stringify(fixture));
      await api.initializeIsolatedTaskOwner(TaskPointsCore.readTaskPointsStoredState());
      localStorage.setItem(marker,JSON.stringify({...fixture,phase:'sealed'}));
    }
    await TaskPointsOwnedTaskExperiment.refresh(() => renderTasks());
  },marker);
}
async function press(page){
  const card=page.locator('.task-priority-card[data-task-id="t1"]');
  const body=card.locator('[data-task-card-body="t1"]');
  if(await body.getAttribute('aria-expanded')==='false')await body.click();
  await page.evaluate(()=>{window.ownerOutcome=null;});
  await card.locator('[data-task-action="bump"]').click();
  await page.waitForFunction(()=>window.ownerOutcome!==null&&window.ownerOutcome!==undefined);
  return page.evaluate(()=>ownerOutcome);
}
async function acknowledged(t,context){
  const f=await fixture(t,context);
  // Ordinary boot/initial IndexedDB maintenance may queue writes. Measure on
  // the same calm initial state used by an existing idle Home tab.
  await f.page.evaluate(()=>TaskPointsCore.flushPendingSaves());
  await installOwner(f.page);
  const admission=await owned(f.page);assert.equal(admission.sourceDrift,false);
  assert.deepEqual(await press(f.page),{ok:true,date:newDate});
  await assertShown(f.page,newDate);
  return f;
}

test('full Home click commits V2 with ordinary startup running, and cold reload displays the V2 date before accepting another action',async t=>{
  const {page}=await acknowledged(t);
  const before=await owned(page);
  assert.equal(before.journal.length,1);
  const cardDate=page.locator('.task-priority-card[data-task-id="t1"] .task-meta-line');
  assert.match(await cardDate.textContent(),/Nov 16/);
  await page.reload();await waitHome(page);
  await assertShown(page,newDate);
  const after=await owned(page);
  assert.deepEqual(after.journal,before.journal);
  assert.equal(after.tasks[0].dueDateISO,newDate);
  assert.match(await cardDate.textContent(),/Nov 16/);
  assert.ok((await page.evaluate(()=>ownedPaints)).every(text=>!text.includes('Nov 15')),'must never paint the legacy owned date on reopen');
  assert.equal(after.sourceDrift,false);
  assert.deepEqual(await press(page),{ok:true,date:'2026-11-17'});
  assert.equal((await owned(page)).journal.length,2);
  assert.equal((await dates(page)).legacy,oldDate);
});

async function assertShown(page,expected){
  assert.deepEqual(await dates(page),{home:expected,legacy:oldDate});
  const label=page.locator('.task-priority-card[data-task-id="t1"] .task-meta-line');
  assert.match(await label.textContent(),new RegExp('Nov '+Number(expected.slice(-2))));
}
async function assertV2(page,expected){
  const current=await owned(page);
  assert.deepEqual(current.journal,expected.journal);
  assert.deepEqual(current.tasks,expected.tasks);
  assert.equal(current.tasks.find(t=>t.id==='t1').dueDateISO,newDate);
  return current;
}

test('Home to Notes and back retains the acknowledged Task date while the other post-startup records survive navigation',async t=>{
  const {page}=await acknowledged(t),before=await owned(page),unrelated=await partOfState(page);
  for(const collection of ['task','habit','game','gold','inbox','projects','notes','flex','unknownTask'])assert.ok(unrelated[collection],collection+' witness missing');
  assert.deepEqual(unrelated.image,[0,17,254,255]);
  assert.equal(unrelated.unknownRaw,'{opaque unrecognized data');
  assert.equal(unrelated.quarantine,'{opaque snapshot evidence');
  await page.locator('a.desktop-header-notes-link').click();
  await page.waitForURL('**/notes.html');
  assert.equal(await page.locator('#notesInput').inputValue(),'Synthetic Notes');
  await page.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(page);
  await assertShown(page,newDate);
  assert.equal((await assertV2(page,before)).sourceDrift,false);
  assert.deepEqual(await partOfState(page),unrelated);
});

test('ordinary Home save serializes only the V1 backing date and does not invalidate V2',async t=>{
  const {page}=await acknowledged(t),before=await owned(page),unrelated=await partOfState(page);
  const write=await page.evaluate(()=>{
    legacyWrites.length=0;
    TaskPointsHomeLiveState.getState().syntheticTaskSaveWitness='Verified ordinary Task compatibility save';
    const saved=save('home-task-compatibility-witness',{immediateWrite:true,userInitiated:true});
    const witness=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).syntheticTaskSaveWitness;
    return {saved,writes:legacyWrites,witness};
  });
  assert.equal(write.saved,true);
  assert.ok(write.writes.some(e=>e.key==='taskpoints_v1'));
  assert.equal(write.witness,'Verified ordinary Task compatibility save');
  await assertShown(page,newDate);
  assert.equal((await assertV2(page,before)).sourceDrift,false);
  assert.deepEqual(await partOfState(page),unrelated);
  await page.reload();await waitHome(page);
  await assertShown(page,newDate);
});

test('V1 Task compaction preserves an unrelated edit and lifecycle refresh keeps the V2 date',async t=>{
  const {page}=await acknowledged(t),before=await owned(page),unrelated=await partOfState(page);
  const result=await page.evaluate(()=>{
    TaskPointsCore.journalTaskUpdates(['t2'],task=>{task.title='Synthetic unrelated journal edit';task.updatedAtISO=new Date().toISOString();return true;});
    const flushed=TaskPointsCore.flushPendingTaskMutations();
    return {flushed,remaining:TaskPointsCore.readPendingTaskMutations().record.tasks.length};
  });
  assert.deepEqual(result,{flushed:true,remaining:0});
  assert.equal((await dates(page)).legacy,oldDate);
  assert.equal((await assertV2(page,before)).sourceDrift,false);
  const actual=await partOfState(page);
  assert.equal(actual.task.title,'Synthetic unrelated journal edit');
  assert.deepEqual({...actual,task:unrelated.task},unrelated);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks.find(t=>t.id==='t2').title),'Synthetic unrelated journal edit');
  await page.evaluate(()=>window.TaskPointsStateRevision.bump('synthetic-cross-page-revision'));
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.waitForFunction(()=>document.querySelector('[data-task-card-body="t2"]')?.textContent.includes('Synthetic unrelated journal edit'));
  await assertShown(page,newDate);
  await assertV2(page,before);
});

test('verified-secondary maintenance and native startup retain V2 display and allow the next edit',async t=>{
  const {page}=await acknowledged(t),before=await owned(page);
  const result=await page.evaluate(async()=>{
    const core=TaskPointsCore,raw=localStorage.getItem('taskpoints_v1');legacyWrites.length=0;
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
    const snapshot=await new Promise((resolve,reject)=>{
      const q=indexedDB.open(core.PHASE5C_VERIFIED_SECONDARY_DB_NAME);
      q.onsuccess=()=>{
        const db=q.result,read=db.transaction(core.PHASE5C_VERIFIED_SECONDARY_STORE_NAME).objectStore(core.PHASE5C_VERIFIED_SECONDARY_STORE_NAME).get(core.HOME_NATIVE_SNAPSHOT_ID);
        read.onsuccess=()=>{db.close();resolve(read.result);};read.onerror=()=>{db.close();reject(read.error);};
      };q.onerror=()=>reject(q.error);
    });
    return {rawUnchanged:localStorage.getItem('taskpoints_v1')===raw,phase:core.getPhase5CVerifiedSecondaryStatus(),
      nativeDate:snapshot?.state?.tasks?.find(t=>t.id==='t1')?.dueDateISO,writes:legacyWrites};
  });
  assert.equal(result.rawUnchanged,true);
  assert.equal(result.phase.homeNativeStatus,'passed_verification');
  assert.equal(result.nativeDate,oldDate);
  assert.ok(result.writes.some(w=>w.key==='taskpoints_storage_data_loss_guard_v1'));
  assert.equal((await assertV2(page,before)).sourceDrift,false);
  await page.reload();await waitHome(page);
  await assertShown(page,newDate);
  assert.equal(await page.evaluate(()=>window.__TP_HOME_BOOT_SOURCE),'indexeddb-native');
  await assertV2(page,before);
  assert.deepEqual(await press(page),{ok:true,date:'2026-11-17'});
});

test('competing legacy Task edit in another full Home tab survives and causes V2 admission and rollback to refuse',async t=>{
  const {page,context}=await acknowledged(t),before=await owned(page);
  const peer=await context.newPage();
  await peer.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await peer.goto(origin+prefix+'index.html');await waitHome(peer);
  await peer.evaluate(()=>TaskPointsCore.journalTaskUpdates(['t1'],task=>{task.dueDateISO='2026-11-14';return true;}));
  assert.equal((await dates(peer)).legacy,'2026-11-14');
  assert.equal((await assertV2(page,before)).sourceDrift,true);
  await installOwner(peer);
  const outcome=await press(peer);
  assert.deepEqual(outcome,{ok:false,error:'legacy_source_changed_preserved_reconciliation_required'});
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/legacy_source_changed/);
  await assertV2(page,before);
  assert.equal((await dates(peer)).legacy,'2026-11-14');
  assert.equal(await peer.evaluate(()=>TaskPointsCore.flushPendingTaskMutations()),true);
  assert.equal(await peer.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.tasks.length),0);
  assert.equal((await assertV2(page,before)).sourceDrift,true,'the compacted competing canonical Task also conflicts');
});

test('full Home IndexedDB quota failure has no success and reload keeps the original V2 date',async t=>{
  const {page}=await fixture(t);
  await installOwner(page);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(this.name==='mutations'&&record?.type==='isolated-task-update')throw new DOMException('synthetic owned quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  });
  const outcome=await press(page);
  assert.deepEqual(outcome,{ok:false,error:'synthetic owned quota'});
  assert.deepEqual(await dates(page),{home:oldDate,legacy:oldDate});
  assert.equal((await owned(page)).journal.length,0);
  await page.reload();await waitHome(page);
  assert.equal((await owned(page)).tasks[0].dueDateISO,oldDate);
});

test('rollback from the acknowledged full Home commit freezes V2 and a fresh full Home can read the detached Task checkpoint',async t=>{
  const {page}=await acknowledged(t),before=await owned(page);
  await page.evaluate(()=>{
    TaskPointsCore.journalTaskUpdates(['t2'],task=>{task.title='Synthetic latest second Task';return true;});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected unrelated compaction');
  });
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1));
  const current=await assertV2(page,before);
  assert.equal(current.meta.mode,'rollback-frozen');
  assert.equal(checkpoint.v2Frozen,true);
  assert.equal(checkpoint.snapshot.tasks.find(t=>t.id==='t1').dueDateISO,newDate);
  assert.equal((await dates(page)).legacy,oldDate);
  const fresh=await fixture(t);
  await fresh.page.evaluate(snapshot=>localStorage.setItem('taskpoints_v1',TaskPointsCore.serializeTaskPointsStoredState(snapshot)),checkpoint.snapshot);
  await fresh.page.reload();await waitHome(fresh.page);
  assert.deepEqual(await dates(fresh.page),{home:newDate,legacy:newDate});
  assert.equal(await fresh.page.locator('[data-task-card-body="t2"] .task-title').textContent(),'Synthetic latest second Task');
  assert.deepEqual(checkpoint.snapshot.tasks.find(t=>t.id==='t1').unknownTask,{keep:[0,null]});
  assert.equal(new Map(checkpoint.currentLegacySource).get('synthetic_unknown_key'),'{opaque unrecognized data');
  assert.equal(await fresh.page.evaluate(async()=>!(await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
  assert.equal((await dates(page)).legacy,oldDate);
});


test('after Chromium process restart full Home renders the acknowledged V2 date',async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-full-home-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await acknowledged(t,context),before=await owned(page);
  await context.close();context=await launch();await configureContext(context);
  const reopened=await context.newPage();
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  await assertShown(reopened,newDate);
  await assertV2(reopened,before);
});


test('ordinary Home startup preserves the notification created and compacted by the real Inbox',async t=>{
  const {page,message}=await fixture(t,undefined,{coldCanonical:true});
  const evidence=await page.evaluate(id=>({
    marker:localStorage.getItem('taskpoints_isolated_task_fixture_v1'),
    boot:window.__TP_HOME_BOOT_SOURCE,
    processed:TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).inboxProcessedEventIds?.[id],
    normalSave:legacyWrites.some(w=>w.key==='taskpoints_v1'&&w.stack.some(frame=>frame.includes(' at save '))),
    message:TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).inboxMessages?.find(m=>m.id===id),
    writes:legacyWrites.filter(e=>e.key==='taskpoints_v1'&&e.inboxBefore>e.inboxAfter)
  }),message.id);
  assert.equal(evidence.marker,null);
  assert.match(evidence.boot,/^localStorage:/);
  assert.deepEqual(evidence.message,message,JSON.stringify(evidence.writes));
  assert.equal(evidence.processed,true);
  assert.equal(evidence.normalSave,true,'ordinary Home startup must exercise the snapshot writer');
  assert.equal(evidence.writes.length,0);
});


test('malformed V1 Task journal remains byte-for-byte intact, blocks V2 edits and leaves the verified date visible',async t=>{
  const {page}=await acknowledged(t),before=await owned(page);
  const malformed='{damaged synthetic Task journal';
  await page.evaluate(value=>localStorage.setItem('taskpoints_pending_task_mutations_v1',value),malformed);
  const rejected=await press(page);
  assert.deepEqual(rejected,{ok:false,error:'legacy_source_changed_preserved_reconciliation_required'});
  assert.match(await page.locator('#taskList [role="status"]').textContent(),/paused/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_pending_task_mutations_v1')),malformed);
  await assertShown(page,newDate);await assertV2(page,before);
});

test('a lifecycle refresh sees V2 edits from another Home tab even without a V1 revision change',async t=>{
  const {page,context}=await acknowledged(t);
  const peer=await context.newPage();
  await peer.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await peer.goto(origin+prefix+'index.html');await waitHome(peer);await assertShown(peer,newDate);
  const v1Revision=await page.evaluate(()=>localStorage.getItem('taskpoints_state_revision_v1'));
  assert.deepEqual(await press(peer),{ok:true,date:'2026-11-17'});
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_state_revision_v1')),v1Revision);
  // A tab that has not refreshed cannot overwrite the newer V2 edit.
  const stale=await press(page);
  assert.deepEqual(stale,{ok:false,error:'owned_task_stale_edit'});
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await assertShown(page,'2026-11-17');
  assert.equal((await owned(page)).journal.length,2);
});

async function interruptOwnedWrite(page,phase){
  await page.evaluate(phase=>{
    const transaction=IDBDatabase.prototype.transaction;
    let committed=false;
    IDBDatabase.prototype.transaction=function(stores,mode,...options){
      const owned=this.name==='taskpoints_state_v2'&&Array.isArray(stores)&&stores.includes('tasks');
      if(owned&&mode==='readonly'&&committed&&phase==='after commit'&&!window.allowOwnedReadback)throw Error('synthetic readback unavailable');
      const tx=transaction.call(this,stores,mode,...options);
      if(owned&&mode==='readwrite'){
        tx.addEventListener('complete',()=>{committed=true;window.ownedInterruptionReached=true;});
        if(phase==='before commit'){
          const store=tx.objectStore('mutations'),add=store.add.bind(store),getStore=tx.objectStore.bind(tx);
          store.add=(...args)=>{
            const request=add(...args);
            request.addEventListener('success',()=>{
              window.ownedInterruptionReached=true;
              const hold=()=>store.get('synthetic-hold').addEventListener('success',hold,{once:true});hold();
            });
            return request;
          };
          tx.objectStore=name=>name==='mutations'?store:getStore(name);
        }
      }
      return tx;
    };
  },phase);
}

for(const phase of ['before commit','after commit'])test(`full Home interrupted ${phase} reopens with exactly the committed V2 state`,async t=>{
  const {page,context}=await acknowledged(t);
  await interruptOwnedWrite(page,phase);
  await page.evaluate(()=>{window.ownerOutcome=null;document.querySelector('[data-task-action="bump"][data-task-id="t1"]').click();});
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  await page.close();
  const reopened=await context.newPage();
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  await assertShown(reopened,phase==='after commit'?'2026-11-17':newDate);
  assert.equal((await owned(reopened)).journal.length,phase==='after commit'?2:1);
});


test('rollback refuses unreadable Inbox journal evidence and preserves both stores',async t=>{
  const {page}=await acknowledged(t),before=await owned(page);
  const raw='{unreadable synthetic Inbox evidence';
  await page.evaluate(value=>localStorage.setItem('taskpoints_pending_inbox_state_v1',value),raw);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/rollback_unreadable_legacy_journal/);
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_pending_inbox_state_v1')),raw);
  assert.equal((await assertV2(page,before)).meta.mode,'owned');
  await assertShown(page,newDate);
});

test('an unreadable V2 receipt chain withholds the owned card on startup instead of displaying the legacy date',async t=>{
  const {page}=await acknowledged(t),before=await owned(page);
  await page.evaluate(id=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('taskpoints_state_v2');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('mutations','readwrite');
      tx.objectStore('mutations').delete(id);
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }),before.journal[0].id);
  await page.reload();
  const notice=page.locator('#taskList [role="status"]');
  await page.waitForFunction(()=>document.querySelector('#taskList [role="status"]')?.textContent.includes('V2 Task unavailable'));
  assert.match(await notice.textContent(),/owned_task_journal_incomplete/);
  assert.equal(await page.locator('.task-priority-card[data-task-id="t1"]').count(),0);
  assert.equal(await page.locator('.task-priority-card[data-task-id="t2"]').count(),1);
  assert.deepEqual(await page.evaluate(()=>ownedPaints),[]);
  assert.equal((await dates(page)).legacy,oldDate);
});


function inboxState(page,id=inboxEventId){
  return page.evaluate(({id,key})=>{
    const canonical=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1'));
    const effective=TaskPointsCore.readTaskPointsStoredState();
    return {canonical:canonical.inboxMessages?.find(m=>m.id===id),
      effective:effective.inboxMessages?.find(m=>m.id===id),journal:localStorage.getItem(key),processed:canonical.inboxProcessedEventIds?.[id]};
  },{id,key:inboxKey});
}

async function saveOrdinaryHome(page){
  assert.equal(await page.evaluate(()=>{
    TaskPointsHomeLiveState.getState().syntheticInboxSaveWitness='Synthetic regular Home save';
    return save('inbox-preservation-home-save',{immediateWrite:true,userInitiated:true});
  }),true);
  assert.equal(await page.evaluate(()=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).syntheticInboxSaveWitness),'Synthetic regular Home save');
}

test('pending Inbox edits survive startup and ordinary Home save, then compact and reopen in Inbox',async t=>{
  let edited,pending;
  const {page,message}=await fixture(t,undefined,{beforeHome:async(page,message)=>{
    edited={...message,read:true,unknownInboxField:{retained:['exact',null]}};
    pending=await page.evaluate(({edited,key})=>{
      TaskPointsCore.mergeAndSaveState({inboxMessages:[edited]},{savePath:'inbox-auto-populate',immediateWrite:true});
      return localStorage.getItem(key);
    },{edited,key:inboxKey});
  }});
  const loaded=await inboxState(page);
  assert.deepEqual(loaded.canonical,message);
  assert.deepEqual(loaded.effective,edited);
  assert.equal(loaded.journal,pending);
  await saveOrdinaryHome(page);
  assert.deepEqual(await inboxState(page),loaded);
  await page.reload();await waitHome(page);
  assert.deepEqual((await inboxState(page)).effective,edited);
  await page.clock.fastForward(9000);
  await page.waitForFunction(key=>localStorage.getItem(key)===null,inboxKey);
  assert.deepEqual((await inboxState(page)).canonical,edited,'the compacted edit must be durable before navigation');
  await page.goto(origin+prefix+'inbox.html');
  const reopened=await inboxState(page);
  assert.deepEqual(reopened.canonical,edited,
    'the compacted edit must survive Inbox startup: '+JSON.stringify({reopened,writes:await page.evaluate(()=>legacyWrites.filter(w=>w.key==='taskpoints_v1'))}));
  await page.locator('#inboxMessages').getByText('Top-50 score',{exact:true}).waitFor();
});

test('an explicit empty Inbox journal compacts the deletion and stale Home state cannot resurrect it',async t=>{
  const {page,message}=await fixture(t);
  const stale=await page.evaluate(()=>structuredClone(TaskPointsCore.readTaskPointsStoredState()));
  await page.evaluate(()=>TaskPointsCore.mergeAndSaveState({inboxMessages:[]},{savePath:'inbox-auto-populate',immediateWrite:true}));
  assert.deepEqual((await inboxState(page)).canonical,message);
  assert.equal((await inboxState(page)).effective,undefined);
  await saveOrdinaryHome(page);
  assert.equal((await inboxState(page)).effective,undefined);
  await page.clock.fastForward(9000);
  await page.waitForFunction(key=>localStorage.getItem(key)===null,inboxKey);
  assert.equal((await inboxState(page)).canonical,undefined);
  await page.evaluate(stale=>TaskPointsCore.saveStateSnapshot(stale,{immediateWrite:true,savePath:'stale-home-snapshot'}),stale);
  await page.reload();await waitHome(page);
  const persisted=await inboxState(page);
  assert.equal(persisted.canonical,undefined);
  assert.equal(persisted.effective,undefined);
  assert.equal(persisted.processed,true);
  await page.goto(origin+prefix+'inbox.html');
  assert.equal(await page.evaluate(()=>TaskPointsInbox.populate({force:true}).changed),false);
  assert.equal(await page.locator('#inboxMessages > *').count(),0);
});

test('malformed Inbox evidence is preserved; fallback allows addition and refuses deletion',async t=>{
  const raw='{malformed Inbox evidence';
  const {page,message}=await fixture(t,undefined,{beforeHome:page=>page.evaluate(({raw,key})=>localStorage.setItem(key,raw),{raw,key:inboxKey})});
  const initial=await inboxState(page);
  assert.deepEqual(initial.canonical,message);
  assert.deepEqual(initial.effective,message);
  assert.equal(initial.journal,raw);
  await saveOrdinaryHome(page);
  await assert.rejects(page.evaluate(()=>TaskPointsCore.mergeAndSaveState({inboxMessages:[]},
    {savePath:'inbox-auto-populate',immediateWrite:true})),/fallback cannot replace messages/);
  assert.deepEqual(await inboxState(page),initial);
  const extra={...message,id:'synthetic-additive-fallback'};
  await page.evaluate(extra=>{
    const inboxMessages=TaskPointsCore.readTaskPointsStoredState().inboxMessages;
    return TaskPointsCore.mergeAndSaveState({inboxMessages:[...inboxMessages,extra]},
      {savePath:'inbox-auto-populate',immediateWrite:true});
  },extra);
  await page.reload();await waitHome(page);
  assert.deepEqual(await inboxState(page),initial);
  assert.deepEqual((await inboxState(page,extra.id)).canonical,extra);
});

const originalTitle='Synthetic V2 target';
const newerTitle='Synthetic V2 title & "quoted"';
const editCard=page=>page.locator('.task-priority-card[data-task-id="t1"]');
const titleField=page=>editCard(page).locator('input[data-field="title"]');
const titleSave=page=>editCard(page).locator('[data-task-action="task-save"]');
const backingTask=page=>page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks.find(task=>task.id==='t1'));

async function openTaskEdit(page){
  const card=editCard(page),body=card.locator('[data-task-card-body="t1"]');
  if(await body.getAttribute('aria-expanded')==='false')await body.click();
  await card.locator('[data-task-action="edit"]').click();
}

async function submitTaskEdit(page){
  await page.evaluate(()=>{window.ownerOutcome=null;});
  await titleSave(page).click();
  await page.waitForFunction(()=>window.ownerOutcome!=null);
  return page.evaluate(()=>window.ownerOutcome);
}

async function assertHomeTitle(page,title){
  await page.waitForFunction(title=>document.querySelector('[data-task-card-body="t1"] .task-title')?.textContent===title,title);
}

async function freshTaskOwner(t){
  const f=await fixture(t);
  await f.page.evaluate(()=>TaskPointsCore.flushPendingSaves());
  await installOwner(f.page);
  assert.equal((await owned(f.page)).sourceDrift,false);
  return f;
}

test('real Home title edit commits in V2 and survives Notes, ordinary save, compaction, maintenance and reload',async t=>{
  const {page,errors}=await acknowledged(t);
  const before=await owned(page),legacy=await backingTask(page),unrelated=await partOfState(page);
  await openTaskEdit(page);
  assert.equal(await titleField(page).inputValue(),originalTitle);
  assert.equal(await editCard(page).locator('[data-field="due"]').inputValue(),newDate);
  assert.equal(await editCard(page).locator('[data-field="due"]').isEnabled(),true);
  assert.equal(await editCard(page).locator('[data-field="repeat"]').isEnabled(),true);
  assert.equal(await editCard(page).locator('[data-field="points"]').isEnabled(),true);
  await page.evaluate(()=>{legacyWrites.length=0;});
  await titleField(page).fill('  '+newerTitle+'  ');
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:newDate,title:newerTitle});
  await assertHomeTitle(page,newerTitle);
  const after=await owned(page),row=after.tasks.find(task=>task.id==='t1'),receipt=after.journal[1];
  assert.equal(after.journal.length,2);
  assert.deepEqual(after.journal[0],before.journal[0]);
  assert.equal(receipt.intent.operation,'home-task-title-edit');
  assert.equal(receipt.intent.title,newerTitle);
  assert.equal(receipt.priorRevision,1);
  assert.deepEqual(row,{...before.tasks[0],title:newerTitle,updatedAtISO:row.updatedAtISO});
  assert.deepEqual(receipt.after,row);
  assert.deepEqual(await backingTask(page),legacy);
  assert.equal(await page.evaluate(()=>legacyWrites.some(w=>['taskpoints_v1','taskpoints_pending_task_mutations_v1'].includes(w.key))),false);
  assert.deepEqual(await partOfState(page),unrelated);

  await page.locator('a.desktop-header-notes-link').click();
  await page.waitForURL('**/notes.html');
  assert.equal(await page.locator('#notesInput').inputValue(),unrelated.notes);
  await page.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(page);
  await assertHomeTitle(page,newerTitle);
  await saveOrdinaryHome(page);
  await assertHomeTitle(page,newerTitle);
  await page.evaluate(async()=>{
    const core=TaskPointsCore;
    core.journalTaskUpdates(['t2'],task=>{task.title='Synthetic latest unrelated Task';return true;});
    if(!core.flushPendingTaskMutations())throw Error('Expected unrelated Task journal compaction');
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
    if(core.getPhase5CVerifiedSecondaryStatus().homeNativeStatus!=='passed_verification')
      throw Error('Expected verification of native Home maintenance snapshot');
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  });
  await assertHomeTitle(page,newerTitle);
  await page.reload();await waitHome(page);
  await assertHomeTitle(page,newerTitle);
  assert.equal(await page.evaluate(()=>window.__TP_HOME_BOOT_SOURCE),'indexeddb-native');
  assert.equal(await page.evaluate(()=>ownedTitles.includes('Synthetic V2 target')),false,'cold Home must never paint the legacy title');
  // Ordinary Home save materializes the existing default skills array.
  assert.deepEqual(await backingTask(page),{skills:[],...legacy});
  assert.equal((await assertV2(page,after)).sourceDrift,false);
  const preserved=await partOfState(page);
  assert.equal(preserved.task.title,'Synthetic latest unrelated Task');
  assert.deepEqual({...preserved,task:unrelated.task},unrelated);
  assert.deepEqual(errors,[]);
});

test('V2 title editor keeps the existing blank-title rule, and disabled ownership uses the ordinary V1 editor',async t=>{
  const {page}=await fixture(t);
  await openTaskEdit(page);
  assert.equal(await editCard(page).locator('[data-field="points"]').isEnabled(),true);
  await titleField(page).fill('  Synthetic V1 title  ');
  await editCard(page).locator('[data-field="points"]').fill('8');
  await titleSave(page).click();
  await assertHomeTitle(page,'Synthetic V1 title');
  const legacy=await backingTask(page);
  assert.equal(legacy.title,'Synthetic V1 title');
  assert.equal(legacy.points,8);
  assert.equal(await page.evaluate(async()=>!(await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
  await page.evaluate(()=>TaskPointsCore.flushPendingTaskMutations());
  await installOwner(page);
  const before=await owned(page);
  await openTaskEdit(page);
  await titleField(page).fill('   ');
  await titleSave(page).click();
  await assertHomeTitle(page,legacy.title);
  assert.deepEqual(await owned(page),before);
  assert.deepEqual(await backingTask(page),legacy);
});

test('stale title editor keeps its draft and refuses the competing edit even after a lifecycle refresh',async t=>{
  const {page,context}=await freshTaskOwner(t);
  await openTaskEdit(page);
  await titleField(page).fill('Synthetic uncommitted draft');
  const peer=await context.newPage();
  await peer.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await peer.goto(origin+prefix+'index.html');await waitHome(peer);
  await openTaskEdit(peer);
  await titleField(peer).fill(newerTitle);
  assert.deepEqual(await submitTaskEdit(peer),{ok:true,date:oldDate,title:newerTitle});
  await page.evaluate(async()=>{
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
    await TaskPointsOwnedTaskExperiment.refresh();
  });
  assert.equal(await titleField(page).inputValue(),'Synthetic uncommitted draft');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'owned_task_stale_edit'});
  assert.equal(await titleField(page).inputValue(),'Synthetic uncommitted draft');
  assert.equal((await owned(page)).journal.length,1);
  await editCard(page).locator('[data-task-action="task-cancel"]').click();
  await assertHomeTitle(page,newerTitle);
  await openTaskEdit(page);
  assert.equal(await titleField(page).inputValue(),newerTitle);
  await titleField(page).fill('Synthetic reviewed title');
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:oldDate,title:'Synthetic reviewed title'});
  assert.equal((await owned(page)).journal.length,2);
  assert.equal((await backingTask(page)).title,originalTitle);
});

test('legacy competing Task title is preserved and blocks V2 edits and rollback after compaction',async t=>{
  const {page}=await freshTaskOwner(t);
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  assert.equal((await submitTaskEdit(page)).ok,true);
  await assertHomeTitle(page,newerTitle);
  const before=await owned(page);
  await openTaskEdit(page);
  await titleField(page).fill('Synthetic competing V2 title');
  await page.evaluate(()=>{
    TaskPointsCore.journalTaskUpdates(['t1'],task=>{task.title='Synthetic competing legacy title';return true;});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected competing Task journal compaction');
  });
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'legacy_source_changed_preserved_reconciliation_required'});
  await editCard(page).locator('[data-task-action="task-cancel"]').click();
  await assertHomeTitle(page,newerTitle);
  const after=await owned(page);
  assert.deepEqual(after.tasks,before.tasks);
  assert.deepEqual(after.journal,before.journal);
  assert.equal(after.sourceDrift,true);
  assert.equal((await backingTask(page)).title,'Synthetic competing legacy title');
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/legacy_source_changed/);
});

test('quota failure leaves the title uncommitted and unchanged, then an identical retry saves once',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(!window.ownedQuotaRecovered&&record?.intent?.operation==='home-task-title-edit')
        throw new DOMException('synthetic title quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  });
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic title quota'});
  assert.deepEqual(await owned(page),before);
  assert.equal(await titleField(page).inputValue(),newerTitle);
  assert.equal((await backingTask(page)).title,originalTitle);
  await page.evaluate(()=>{window.ownedQuotaRecovered=true;});
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:oldDate,title:newerTitle});
  await assertHomeTitle(page,newerTitle);
  assert.equal((await owned(page)).journal.length,1);
});

test('title Save does not report success without readback, and retries with the original receipt ID',async t=>{
  const {page}=await freshTaskOwner(t);
  await interruptOwnedWrite(page,'after commit');
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  await page.evaluate(()=>{
    const button=document.querySelector('[data-task-action="task-save"][data-task-id="t1"]');
    button.click();
    button.click();
  });
  await page.waitForFunction(()=>window.ownerOutcome!=null);
  assert.deepEqual(await page.evaluate(()=>ownerOutcome),{ok:false,error:'synthetic readback unavailable'});
  assert.equal(await editCard(page).locator('.task-title').count(),0,'failed readback cannot paint a success');
  await page.evaluate(async()=>{window.allowOwnedReadback=true;await TaskPointsOwnedTaskExperiment.refresh();});
  const before=await owned(page);
  assert.equal(before.journal.length,1);
  assert.equal(await titleField(page).inputValue(),newerTitle);
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:oldDate,title:newerTitle});
  await assertHomeTitle(page,newerTitle);
  assert.deepEqual(await owned(page),before);
  const receipt=before.journal[0];
  await assert.rejects(page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({...intent,title:'Synthetic different payload'}),receipt.intent),/owned_task_action_id_conflict/);
  assert.equal((await backingTask(page)).title,originalTitle);
});

for(const phase of ['before commit','after commit'])test(`interrupted title Save ${phase} reopens with exactly the committed title`,async t=>{
  const {page,context}=await freshTaskOwner(t);
  await interruptOwnedWrite(page,phase);
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  await page.evaluate(()=>document.querySelector('[data-task-action="task-save"][data-task-id="t1"]').click());
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  await page.close();
  const reopened=await context.newPage();
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  const committed=phase==='after commit';
  await assertHomeTitle(reopened,committed?newerTitle:originalTitle);
  assert.equal((await owned(reopened)).journal.length,committed?1:0);
  assert.equal((await backingTask(reopened)).title,originalTitle);
});

async function openRollbackHome(t,transfer,time=quietDate+'T17:00:00Z'){
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());
  await configureContext(fresh);
  const destination=await fresh.newPage();
  await destination.clock.setFixedTime(new Date(time));
  await destination.goto(origin+prefix+'seed.html');
  await destination.addScriptTag({path:path.join(root,'scoring_core.js')});
  await destination.evaluate(async({checkpoint,image,marker})=>{
    for(const [key,value] of checkpoint.currentLegacySource){
      if(key!==marker&&value!==null)localStorage.setItem(key,value);
    }
    localStorage.setItem('taskpoints_v1',TaskPointsCore.serializeTaskPointsStoredState(checkpoint.snapshot));
    sessionStorage.setItem('tpBootSeenThisSession','1');
    await TaskPointsCore.saveImageBlob('synthetic-image',new Blob([new Uint8Array(image)],{type:'image/png'}));
  },{...transfer,marker});
  await destination.goto(origin+prefix+'index.html');await waitHome(destination);
  return destination;
}

test('Chromium restart and detached fresh-profile rollback preserve the verified V2 title and unrelated data',async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-home-title-edit-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await acknowledged(t,context);
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:newDate,title:newerTitle});
  await assertHomeTitle(page,newerTitle);
  const before=await owned(page),preserved=await partOfState(page);
  await context.close();context=await launch();await configureContext(context);
  const reopened=await context.newPage();
  reopened.on('dialog',dialog=>dialog.dismiss());
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  await assertHomeTitle(reopened,newerTitle);
  await assertShown(reopened,newDate);
  await assertV2(reopened,before);
  assert.deepEqual(await partOfState(reopened),preserved);
  const transfer=await reopened.evaluate(async()=>{
    const checkpoint=await TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2);
    const blob=await TaskPointsCore.getImageBlob('synthetic-image');
    return {checkpoint,image:[...new Uint8Array(await blob.arrayBuffer())]};
  });
  const {checkpoint}=transfer;
  assert.deepEqual(checkpoint.receipts,before.journal);
  assert.equal(checkpoint.v2Frozen,true);
  await openTaskEdit(reopened);
  await titleField(reopened).fill('Synthetic rejected after rollback');
  assert.deepEqual(await submitTaskEdit(reopened),{ok:false,error:'rollback_frozen_no_task_writes'});

  const destination=await openRollbackHome(t,transfer);
  await assertHomeTitle(destination,newerTitle);
  assert.deepEqual(await dates(destination),{home:newDate,legacy:newDate});
  assert.equal((await backingTask(destination)).title,newerTitle);
  assert.deepEqual(await partOfState(destination),preserved);
  assert.equal(await destination.evaluate(async()=>!(await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
  assert.equal((await backingTask(reopened)).title,originalTitle);
  await assertV2(reopened,before);
});

test('reopen refuses a title receipt that also changes an unrelated field, even if the V2 row matches',async t=>{
  const {page}=await freshTaskOwner(t);
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  assert.equal((await submitTaskEdit(page)).ok,true);
  await assertHomeTitle(page,newerTitle);
  const {rows,journal}=await owned(page);
  const receipt=journal[0],row=rows.find(candidate=>candidate.id==='t1');
  row.value.points+=1;
  receipt.after.points=row.value.points;
  await page.evaluate(({row,receipt})=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('taskpoints_state_v2');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['tasks','mutations'],'readwrite');
      tx.objectStore('tasks').put(row);
      tx.objectStore('mutations').put(receipt);
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }),{row,receipt});
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#taskList [role="status"]')?.textContent.includes('owned_task_journal_conflict'));
  assert.equal(await editCard(page).count(),0);
  assert.deepEqual(await page.evaluate(()=>ownedTitles),[]);
  assert.equal((await backingTask(page)).title,originalTitle);
  assert.equal(await page.locator('[data-task-card-body="t2"] .task-title').textContent(),'Synthetic unrelated Task');
});

const classificationOperation='home-task-classification-edit';
const classificationTags=['Work','Planning & "review" <draft>','Work'];
const classificationFields={importance:'Critical',tags:classificationTags};
const importanceField=page=>editCard(page).locator('[data-field="importance"]');
const tagsField=page=>editCard(page).locator('[data-field="tags"]');
const ownedTask=snapshot=>snapshot.tasks.find(task=>task.id==='t1');

async function fillClassification(page){
  await importanceField(page).selectOption('Critical');
  await tagsField(page).fill('  Work, , Planning & "review" <draft>, Work  ');
}

async function assertHomeClassification(page,importance,tags){
  const card=editCard(page);
  const cssClass=importance==='Critical'?'critical-card':importance==='High'?'high-card':'task-priority-'+importance.toLowerCase();
  await card.locator('[data-task-card-body="t1"]').waitFor();
  assert.ok((await card.getAttribute('class')).split(' ').includes(cssClass));
  assert.deepEqual(await card.locator('.task-tags .tag').allTextContents(),tags);
  assert.equal((await card.getAttribute('class')).split(' ').includes('task-work-tagged'),
    tags.some(tag=>tag.toLowerCase()==='work'));
}

for(const withPoints of [false,true])test(`real Home saves Importance, Tags and title${withPoints?' with Points':''} in one V2 receipt through navigation, legacy save, maintenance and reload`,async t=>{
  const pointsPatch=withPoints?{points:12.75}:{};
  const fields={...classificationFields,title:newerTitle,...pointsPatch};
  const {page,errors}=await acknowledged(t);
  const before=await owned(page),legacy=await backingTask(page),unrelated=await partOfState(page);
  await openTaskEdit(page);
  assert.equal(await importanceField(page).inputValue(),'High');
  assert.equal(await tagsField(page).inputValue(),'');
  assert.equal(await editCard(page).locator('[data-field="due"]').isEnabled(),true);
  assert.equal(await editCard(page).locator('[data-field="due"]').inputValue(),newDate);
  for(const field of ['repeat','repeatCustomCount','repeatCustomUnit'])
    assert.equal(await editCard(page).locator('[data-field="'+field+'"]').isEnabled(),true);
  await fillClassification(page);
  await titleField(page).fill('  '+newerTitle+'  ');
  if(withPoints)await pointsField(page).fill('12.75');
  await page.evaluate(()=>{legacyWrites.length=0;});
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:newDate,title:newerTitle,...classificationFields,...pointsPatch});
  await assertHomeTitle(page,newerTitle);
  await assertHomeClassification(page,'Critical',classificationTags);
  const after=await owned(page),task=ownedTask(after),receipt=after.journal.at(-1);
  assert.deepEqual(after.journal.slice(0,-1),before.journal);
  assert.equal(after.journal.length,2);
  assert.equal(receipt.intent.operation,withPoints?pointsOperation:classificationOperation);
  assert.deepEqual(receipt.intent.fields,fields);
  assert.deepEqual(task,{...ownedTask(before),...fields,updatedAtISO:task.updatedAtISO});
  assert.deepEqual(receipt.after,task);
  assert.deepEqual(await backingTask(page),legacy);
  assert.equal(await page.evaluate(()=>legacyWrites.some(w=>['taskpoints_v1','taskpoints_pending_task_mutations_v1'].includes(w.key))),false);
  assert.deepEqual(await partOfState(page),unrelated);

  await page.locator('a.desktop-header-notes-link').click();
  await page.waitForURL('**/notes.html');
  assert.equal(await page.locator('#notesInput').inputValue(),unrelated.notes);
  await page.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(page);
  await assertHomeClassification(page,'Critical',classificationTags);
  await saveOrdinaryHome(page);
  await assertHomeClassification(page,'Critical',classificationTags);
  await page.evaluate(async()=>{
    const core=TaskPointsCore;
    core.journalTaskUpdates(['t2'],task=>{task.title='Synthetic compacted unrelated edit';return true;});
    if(!core.flushPendingTaskMutations())throw Error('Expected unrelated Task journal compaction');
    if(core.readPendingTaskMutations().record.tasks.length)throw Error('Expected drained Task journal');
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
    if(core.getPhase5CVerifiedSecondaryStatus().homeNativeStatus!=='passed_verification')
      throw Error('Expected verified maintenance snapshot');
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  });
  await assertHomeClassification(page,'Critical',classificationTags);
  await page.setViewportSize({width:390,height:844});
  await page.reload();await waitHome(page);
  await assertHomeClassification(page,'Critical',classificationTags);
  assert.equal(await page.locator('#criticalTasksIsland').getAttribute('data-active'),'1');
  await assertHomeTitle(page,newerTitle);await assertShown(page,newDate);
  if(withPoints)await assertHomePoints(page,12.75);
  assert.equal(await page.evaluate(()=>window.__TP_HOME_BOOT_SOURCE),'indexeddb-native');
  assert.deepEqual(await backingTask(page),{skills:[],...legacy});
  assert.equal((await assertV2(page,after)).sourceDrift,false);
  const preserved=await partOfState(page);
  assert.equal(preserved.task.title,'Synthetic compacted unrelated edit');
  assert.deepEqual({...preserved,task:unrelated.task},unrelated);
  await openTaskEdit(page);
  assert.equal(await importanceField(page).inputValue(),'Critical');
  assert.equal(await tagsField(page).inputValue(),classificationTags.join(', '));
  assert.deepEqual(errors,[]);
});

test('individual classification edits preserve untouched fields, normalize tags and clear tags explicitly',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page);
  await openTaskEdit(page);
  await importanceField(page).selectOption('Low');
  assert.equal((await submitTaskEdit(page)).ok,true);
  await assertHomeClassification(page,'Low',[]);
  let saved=await owned(page);
  assert.deepEqual(saved.journal[0].intent.fields,{importance:'Low'});
  assert.deepEqual(ownedTask(saved),{...ownedTask(before),importance:'Low',updatedAtISO:ownedTask(saved).updatedAtISO});
  await openTaskEdit(page);
  await tagsField(page).fill('  Alpha, , beta, Alpha  ');
  assert.equal((await submitTaskEdit(page)).ok,true);
  const tags=['Alpha','beta','Alpha'];
  await assertHomeClassification(page,'Low',tags);
  saved=await owned(page);
  assert.deepEqual(saved.journal[1].intent.fields,{tags});
  await openTaskEdit(page);
  await tagsField(page).fill('Alpha,beta,, Alpha   ');
  await titleSave(page).click();
  await assertHomeClassification(page,'Low',tags);
  assert.deepEqual(await owned(page),saved,'the same normalized tags cause no write');
  await openTaskEdit(page);
  await tagsField(page).fill(' , ');
  assert.equal((await submitTaskEdit(page)).ok,true);
  await assertHomeClassification(page,'Low',[]);
  saved=await owned(page);
  assert.deepEqual(saved.journal[2].intent.fields,{tags:[]});
  assert.deepEqual(ownedTask(saved).tags,[]);
});

test('with ownership disabled the real V1 editor still saves Importance and Tags',async t=>{
  const {page}=await fixture(t);
  await openTaskEdit(page);
  await fillClassification(page);
  await titleSave(page).click();
  await assertHomeClassification(page,'Critical',classificationTags);
  const legacy=await backingTask(page);
  assert.equal(legacy.importance,'Critical');
  assert.deepEqual(legacy.tags,classificationTags);
  assert.equal(await page.evaluate(async()=>!(await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
});

for(const withPoints of [false,true])test(`a competing V2 edit refuses a stale classification draft${withPoints?' with Points':''}, and a compacted V1 edit pauses V2 and rollback`,async t=>{
  const {page,context}=await freshTaskOwner(t);
  await openTaskEdit(page);
  await fillClassification(page);
  if(withPoints)await pointsField(page).fill('17');
  const peer=await context.newPage();
  await peer.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await peer.goto(origin+prefix+'index.html');await waitHome(peer);
  await openTaskEdit(peer);
  await importanceField(peer).selectOption('Medium');
  await tagsField(peer).fill('Peer tags');
  if(withPoints)await pointsField(peer).fill('11');
  assert.equal((await submitTaskEdit(peer)).ok,true);
  await assertHomeClassification(peer,'Medium',['Peer tags']);
  await page.evaluate(()=>TaskPointsOwnedTaskExperiment.refresh());
  assert.equal(await importanceField(page).inputValue(),'Critical');
  assert.equal(await tagsField(page).inputValue(),'  Work, , Planning & "review" <draft>, Work  ');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'owned_task_stale_edit'});
  assert.equal(await importanceField(page).inputValue(),'Critical');
  assert.equal(await tagsField(page).inputValue(),'  Work, , Planning & "review" <draft>, Work  ');
  const saved=await owned(page);
  assert.equal(saved.journal.length,1);
  await editCard(page).locator('[data-task-action="task-cancel"]').click();
  await assertHomeClassification(page,'Medium',['Peer tags']);
  if(withPoints)await assertHomePoints(page,11);

  await openTaskEdit(page);
  await fillClassification(page);
  await page.evaluate(withPoints=>{
    TaskPointsCore.journalTaskUpdates(['t1'],task=>{task.tags=['Competing legacy'];if(withPoints)task.points=22;return true;});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected competing Task journal compaction');
  },withPoints);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'legacy_source_changed_preserved_reconciliation_required'});
  assert.deepEqual(await owned(page),{...saved,sourceDrift:true});
  assert.deepEqual((await backingTask(page)).tags,['Competing legacy']);
  if(withPoints)assert.equal((await backingTask(page)).points,22);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/legacy_source_changed/);
});

test('a quota failure leaves both classification fields uncommitted and allows an identical retry',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page),legacy=await backingTask(page);
  await page.evaluate(operation=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(!window.ownedQuotaRecovered&&record?.intent?.operation===operation)
        throw new DOMException('synthetic classification quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  },classificationOperation);
  await openTaskEdit(page);
  await fillClassification(page);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic classification quota'});
  assert.deepEqual(await owned(page),before);
  assert.deepEqual(await backingTask(page),legacy);
  assert.equal(await importanceField(page).inputValue(),'Critical');
  assert.equal(await tagsField(page).inputValue(),'  Work, , Planning & "review" <draft>, Work  ');
  await page.evaluate(()=>{window.ownedQuotaRecovered=true;});
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:oldDate,title:originalTitle,...classificationFields});
  await assertHomeClassification(page,'Critical',classificationTags);
  assert.equal((await owned(page)).journal.length,1);
});

test('classification Save refuses success without readback and retries the exact fields with one receipt',async t=>{
  const {page}=await freshTaskOwner(t);
  await interruptOwnedWrite(page,'after commit');
  await openTaskEdit(page);
  await fillClassification(page);
  await page.evaluate(()=>{
    const button=document.querySelector('[data-task-action="task-save"][data-task-id="t1"]');
    button.click();
    button.click();
  });
  await page.waitForFunction(()=>window.ownerOutcome!=null);
  assert.deepEqual(await page.evaluate(()=>ownerOutcome),{ok:false,error:'synthetic readback unavailable'});
  assert.equal(await editCard(page).locator('.task-title').count(),0);
  await page.evaluate(async()=>{window.allowOwnedReadback=true;await TaskPointsOwnedTaskExperiment.refresh();});
  const saved=await owned(page);
  assert.equal(saved.journal.length,1);
  await tagsField(page).fill('Different retry');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'Retry the unchanged pending Task action, or reopen Home to verify its outcome.'});
  await fillClassification(page);
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:oldDate,title:originalTitle,...classificationFields});
  await assertHomeClassification(page,'Critical',classificationTags);
  assert.deepEqual(await owned(page),saved);
  const {intent}=saved.journal[0];
  await assert.rejects(page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({...intent,fields:{...intent.fields,tags:[]}}),intent),/owned_task_action_id_conflict/);
});

for(const phase of ['before commit','after commit'])for(const withPoints of [false,true])test(`interrupted classification Save${withPoints?' with Points':''} ${phase} reopens with both fields or neither`,async t=>{
  const {page,context}=await freshTaskOwner(t),before=await owned(page);
  await interruptOwnedWrite(page,phase);
  await openTaskEdit(page);
  await fillClassification(page);
  if(withPoints)await pointsField(page).fill('9');
  await page.evaluate(()=>document.querySelector('[data-task-action="task-save"][data-task-id="t1"]').click());
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  await page.close();
  const reopened=await context.newPage();
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  const committed=phase==='after commit',after=await owned(reopened);
  await assertHomeClassification(reopened,committed?'Critical':'High',committed?classificationTags:[]);
  assert.equal(after.journal.length,committed?1:0);
  if(withPoints)await assertHomePoints(reopened,committed?9:5);
  if(committed)assert.deepEqual(after.journal[0].intent.fields,withPoints?{...classificationFields,points:9}:classificationFields);
  else assert.deepEqual(after,before);
});

test('Chromium restart and fresh V1 rollback preserve acknowledged classification, title, date and unrelated data',async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-home-classification-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await acknowledged(t,context);
  await openTaskEdit(page);
  await titleField(page).fill(newerTitle);
  await fillClassification(page);
  assert.deepEqual(await submitTaskEdit(page),{ok:true,date:newDate,title:newerTitle,...classificationFields});
  await assertHomeClassification(page,'Critical',classificationTags);
  const before=await owned(page),preserved=await partOfState(page);
  await context.close();context=await launch();await configureContext(context);
  const reopened=await context.newPage();
  reopened.on('dialog',dialog=>dialog.dismiss());
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  await assertHomeClassification(reopened,'Critical',classificationTags);
  await assertHomeTitle(reopened,newerTitle);await assertShown(reopened,newDate);
  await assertV2(reopened,before);
  assert.deepEqual(await partOfState(reopened),preserved);
  const journalKey='taskpoints_pending_task_mutations_v1';
  const pending=await reopened.evaluate(key=>{
    TaskPointsCore.journalTaskUpdates(['t2'],task=>{task.title='Synthetic pending unrelated edit';return true;});
    return localStorage.getItem(key);
  },journalKey);
  assert.ok(pending);
  const current=await partOfState(reopened);
  assert.equal(current.task.title,'Synthetic pending unrelated edit');
  assert.deepEqual({...current,task:preserved.task},preserved);
  const transfer=await reopened.evaluate(async()=>{
    const checkpoint=await TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2);
    const blob=await TaskPointsCore.getImageBlob('synthetic-image');
    return {checkpoint,image:[...new Uint8Array(await blob.arrayBuffer())]};
  });
  assert.deepEqual(transfer.checkpoint.receipts,before.journal);
  assert.equal(transfer.checkpoint.v2Frozen,true);
  assert.deepEqual(transfer.checkpoint.snapshot.tasks.find(task=>task.id==='t1'),ownedTask(before));
  assert.equal(new Map(transfer.checkpoint.currentLegacySource).get(journalKey),pending);
  await openTaskEdit(reopened);
  await tagsField(reopened).fill('Refused after freeze');
  assert.deepEqual(await submitTaskEdit(reopened),{ok:false,error:'rollback_frozen_no_task_writes'});

  const destination=await openRollbackHome(t,transfer);
  await assertHomeClassification(destination,'Critical',classificationTags);
  await assertHomeTitle(destination,newerTitle);
  assert.deepEqual(await dates(destination),{home:newDate,legacy:newDate});
  // Ordinary Home can materialize an empty skills array during a save.
  assert.deepEqual({skills:[],...(await backingTask(destination))},{skills:[],...ownedTask(before)});
  assert.deepEqual(await partOfState(destination),current);
  assert.equal(await destination.evaluate(async()=>!(await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
  await openTaskEdit(destination);
  assert.equal(await tagsField(destination).inputValue(),classificationTags.join(', '));
  await assertV2(reopened,before);
});

test('classification intent rejects non-editor fields, invalid Importance and malformed Tags',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page);
  const intent={operation:classificationOperation,taskId:'t1',generation:before.meta.generation,
    expectedRevision:0,expectedTask:ownedTask(before)};
  for(const fields of [{importance:'Critical',points:10},{importance:'Other'},{tags:['ok','']},{tags:['one,two']},{title:'Title only'}]){
    await assert.rejects(page.evaluate(({intent,fields})=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({
      ...intent,actionId:crypto.randomUUID(),fields
    }),{intent,fields}),/invalid_owned_task_intent/);
  }
  assert.deepEqual(await owned(page),before);
});

const pointsOperation='home-task-points-edit';
const pointsField=page=>editCard(page).locator('[data-field="points"]');
const assertHomePoints=(page,expected)=>page.waitForFunction(points=>
  document.querySelector('[data-task-card-body="t1"] .taskPointsNumber')?.textContent===String(points),expected);

function rewardEvidence(page){
  return page.evaluate(()=>{
    const core=TaskPointsCore,s=core.readTaskPointsStoredState();
    return {
      completions:s.completions,
      earned:s.completions.map(entry=>[entry.id,core.pointsForCompletion(entry,s)]),
      totals:core.aggregateCompletionsByDate(s.completions,s),
      gameHistory:s.gameHistory,
      matchups:s.matchups,
      goldLedger:s.goldLedger,
      goldEconomy:s.goldEconomy
    };
  });
}

test('Points edits keep real historical rewards and future V1 Done earns the new amount after restart and rollback',async t=>{
  // Run before Home's daily Game simulation window on every reopen.
  const time=quietDate+'T07:00:00Z';
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-home-points-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await fixture(t,context,{beforeHome:page=>page.clock.setFixedTime(new Date(time))});
  await page.clock.setFixedTime(new Date('2026-11-14T17:00:00Z'));
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="repeat"]').selectOption('daily');
  await titleSave(page).click();
  await editCard(page).locator('[data-task-action="complete"]').click();
  await page.locator('.task-priority-card[data-task-id="t2"] [data-task-action="complete"]').click();
  await page.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().completions.filter(c=>c.taskId==='t1'||c.taskId==='t2').length===2);
  assert.equal(await page.evaluate(()=>TaskPointsCore.flushPendingTaskMutations()),true);
  await page.clock.setFixedTime(new Date(time));
  await page.reload();await waitHome(page);
  await page.evaluate(()=>TaskPointsCore.flushPendingSaves());
  await page.evaluate(()=>{
    const core=TaskPointsCore;
    // Seal the fixture after the normal matchup and Gold reconciliation.
    // Main now does its first daily save before that derived-state pass.
    const settled=core.syncYouMatchups(core.readTaskPointsStoredState()).state;
    const saved=core.saveValidatedSnapshot(settled,{immediateWrite:true,savePath:'synthetic-points-backup'});
    if(saved?.blocked||saved?.skipped)throw Error('Synthetic backup save refused');
    core.clearStateHotCache();
  });
  const history=await rewardEvidence(page),preserved=await partOfState(page);
  assert.equal(preserved.task.status,'done');
  assert.equal(history.completions.find(c=>c.taskId==='t1').points,5);
  assert.equal(history.completions.find(c=>c.taskId==='t2').points,3);
  assert.equal(history.totals.dailyTotals['2026-11-14'],8);
  await installOwner(page);
  assert.equal((await owned(page)).sourceDrift,false);
  const backupKeys=['taskpoints_backup_latest','taskpoints_backup_prev1','taskpoints_backup_prev2','taskpoints_backup_prev3'];
  const backups=await page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),backupKeys);
  assert.ok(backups.some(value=>value!==null),'real rolling backup fixture');
  await openTaskEdit(page);
  await pointsField(page).fill('12.75');
  await page.evaluate(()=>{legacyWrites.length=0;});
  assert.equal((await submitTaskEdit(page)).points,12.75);
  await assertHomePoints(page,12.75);
  const committed=await owned(page);
  assert.deepEqual(committed.journal[0].intent.fields,{points:12.75});
  assert.deepEqual(await rewardEvidence(page),history);
  assert.deepEqual(await partOfState(page),preserved);
  assert.deepEqual(await page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),backupKeys),backups);
  assert.equal((await backingTask(page)).points,5);
  assert.equal(await page.evaluate(()=>legacyWrites.some(w=>['taskpoints_v1','taskpoints_pending_task_mutations_v1'].includes(w.key))),false);
  await editCard(page).locator('[data-task-action="complete"]').click();
  assert.deepEqual(await rewardEvidence(page),history);

  await context.close();context=await launch();await configureContext(context);
  const reopened=await context.newPage();
  await reopened.clock.setFixedTime(new Date(time));
  await reopened.goto(origin+prefix+'index.html');await waitHome(reopened);
  await assertHomePoints(reopened,12.75);
  assert.deepEqual((await owned(reopened)).journal,committed.journal);
  const afterRestart=await rewardEvidence(reopened);
  for(const key of ['completions','earned','totals'])assert.deepEqual(afterRestart[key],history[key]);
  // Ordinary boot can append a daily Game simulation and its Gold reward.
  // Existing rows must survive byte-for-byte, including linked matchup rewards.
  for(const key of ['gameHistory','matchups','goldLedger']){
    const previousIds=new Set(history[key].map(row=>row.id));
    assert.deepEqual(afterRestart[key].filter(row=>previousIds.has(row.id)),history[key]);
  }
  const transfer=await reopened.evaluate(async()=>{
    const checkpoint=await TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1);
    const blob=await TaskPointsCore.getImageBlob('synthetic-image');
    return {checkpoint,image:[...new Uint8Array(await blob.arrayBuffer())]};
  });
  assert.deepEqual(transfer.checkpoint.snapshot.completions,history.completions);
  assert.deepEqual(transfer.checkpoint.receipts,committed.journal);
  const restored=await openRollbackHome(t,transfer,time);
  await assertHomePoints(restored,12.75);
  assert.deepEqual(await rewardEvidence(restored),afterRestart);
  assert.deepEqual(await partOfState(restored),preserved);
  await editCard(restored).locator('[data-task-action="complete"]').click();
  await restored.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().completions.filter(c=>c.taskId==='t1').length===2);
  const future=await rewardEvidence(restored);
  const award=future.completions.find(entry=>!history.completions.some(old=>old.id===entry.id));
  assert.equal(award.taskId,'t1');
  assert.equal(award.points,12.75);
  assert.equal(future.earned.find(([id])=>id===award.id)[1],12.75);
  assert.equal(future.totals.dailyTotals['2026-11-14'],8);
  assert.equal(future.totals.dailyTotals[quietDate],12.75);
  assert.deepEqual(future.completions.filter(entry=>entry.id!==award.id),history.completions);
  assert.deepEqual(future.earned.filter(([id])=>id!==award.id),history.earned);
  assert.equal(await restored.evaluate(()=>TaskPointsCore.flushPendingTaskMutations()),true);
  await restored.reload();await waitHome(restored);
  assert.deepEqual((await rewardEvidence(restored)).completions,future.completions);
});

test('real V2 Points input keeps V1 numeric behavior for decimals, negatives, blank and exponent values',async t=>{
  const {page}=await freshTaskOwner(t);
  for(const [value,points] of [['-1.25',-1.25],['',0],['1e2',100]]){
    await openTaskEdit(page);
    await pointsField(page).fill(value);
    assert.equal((await submitTaskEdit(page)).points,points);
    await assertHomePoints(page,points);
  }
  assert.deepEqual((await owned(page)).journal.map(receipt=>receipt.intent.fields.points),[-1.25,0,100]);
  assert.equal((await backingTask(page)).points,5);
});

test('Points quota and unconfirmed readback retries preserve the original intent and award no completion',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page),history=await rewardEvidence(page);
  await page.evaluate(operation=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(!window.ownedQuotaRecovered&&record?.intent?.operation===operation)
        throw new DOMException('synthetic Points quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  },pointsOperation);
  await openTaskEdit(page);
  await pointsField(page).fill('9');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic Points quota'});
  assert.deepEqual(await owned(page),before);
  assert.equal(await pointsField(page).inputValue(),'9');
  await page.evaluate(()=>{window.ownedQuotaRecovered=true;});
  await interruptOwnedWrite(page,'after commit');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic readback unavailable'});
  await page.evaluate(async()=>{window.allowOwnedReadback=true;await TaskPointsOwnedTaskExperiment.refresh();});
  const unconfirmed=await owned(page);
  assert.equal(unconfirmed.journal.length,1);
  assert.equal((await submitTaskEdit(page)).points,9);
  await assertHomePoints(page,9);
  assert.deepEqual(await owned(page),unconfirmed);
  assert.deepEqual(await rewardEvidence(page),history);
});

test('Points receipt admission refuses strings, non-finite numbers and unrelated fields',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page);
  const intent={operation:pointsOperation,taskId:'t1',generation:before.meta.generation,
    expectedRevision:0,expectedTask:ownedTask(before)};
  for(const fields of [{points:'9'},{points:Infinity},{points:NaN},{points:5,dueDateISO:newDate}]){
    await assert.rejects(page.evaluate(({intent,fields})=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({
      ...intent,actionId:crypto.randomUUID(),fields
    }),{intent,fields}),/invalid_owned_task_intent/);
  }
  assert.deepEqual(await owned(page),before);
});


// History of the stale 5-point award is preserved in commit 31bc2d20.
async function todayCompletionPage(context,alias=false,viewport){
  const page=await context.newPage();
  if(viewport)await page.setViewportSize(viewport);
  const alerts=[];
  page.setDefaultTimeout(12000);
  page.on('dialog',async dialog=>{alerts.push(dialog.message());await dialog.dismiss();});
  await page.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await page.goto(origin+(alias?'/':prefix)+'today.html');
  return {page,alerts};
}
const todayTask=(page,id='t1')=>page.locator(`#todayList [data-kind="task"][data-id="${id}"]`);
const todayDone=(page,id)=>todayTask(page,id).locator('.today-check').dispatchEvent('click');
const homeDone=page=>editCard(page).locator('[data-task-action="complete"]').dispatchEvent('click');
const canonicalCompletions=page=>page.evaluate(()=>{
  const core=TaskPointsCore;
  return core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY)).completions;
});

function completionWriteEvidence(page){
  return page.evaluate(()=>{
    const keys=['taskpoints_v1','taskpoints_pending_task_mutations_v1','taskpoints_today_view_v1',
      'tpTodayScore','taskpoints_backup_latest','taskpoints_backup_prev1','taskpoints_backup_prev2',
      'taskpoints_backup_prev3','taskpoints_quarantined_snapshot'];
    return keys.map(k=>[k,localStorage.getItem(k)]);
  });
}

async function settleRollbackSourceMirror(page){
  await page.evaluate(async()=>{
    const core=TaskPointsCore;
    // A cold Home can still have an idle backfill that has not queued its
    // mirror yet. Complete it before taking a byte-for-byte source baseline.
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
    const mirror=core.getPhase5CVerifiedSecondaryStatus();
    if(!mirror.mirrorsCurrentSave||mirror.pendingWrite)
      throw Error('Expected the source mirror to be current before rollback: '+mirror.lastStatus);
  });
}

async function prepareCompletionBoundary(t,context){
  const f=await fixture(t,context),{page}=f;
  await page.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="due"]').fill(quietDate);
  await titleSave(page).click();
  await page.evaluate(day=>{
    TaskPointsCore.journalTaskUpdates(['t2'],task=>{task.dueDateISO=day;return true;});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected Task compaction');
  },quietDate);
  return f;
}

async function setOwnedCompletionPoints(page){
  await installOwner(page);
  assert.equal((await owned(page)).sourceDrift,false);
  await openTaskEdit(page);
  await pointsField(page).fill('12.75');
  assert.equal((await submitTaskEdit(page)).points,12.75);
  await assertHomePoints(page,12.75);
  assert.equal((await backingTask(page)).points,5);
  return owned(page);
}

test('shared Done admission stops the stale 5-point award in fresh and already open Today tabs before any legacy write',async t=>{
  const {page,context}=await prepareCompletionBoundary(t);
  const stale=await todayCompletionPage(context);
  assert.equal(await todayTask(stale.page).locator('.today-sub').textContent(),'5 pts');
  const verified=await setOwnedCompletionPoints(page);
  const fresh=await todayCompletionPage(context,true);
  const homeAlerts=[];
  page.on('dialog',dialog=>homeAlerts.push(dialog.message()));
  for(const peer of [stale,fresh]){
    assert.equal(await todayTask(peer.page).locator('.today-sub').textContent(),'5 pts');
    // Use the checked-in shared core even when the Today tab has no V2 adapter or injection flag.
    assert.equal(await peer.page.evaluate(()=>{
      delete window.__TASKPOINTS_OWNED_TASK_SYNTHETIC__;
      return typeof window.TaskPointsOwnedTaskExperiment;
    }),'undefined');
  }
  const history=await rewardEvidence(page),before=await completionWriteEvidence(page);
  assert.deepEqual(history.completions,[]);
  const participants=[page,stale.page,fresh.page];
  await Promise.all(participants.map(p=>p.evaluate(()=>{legacyWrites.length=0;})));
  await Promise.all([homeDone(page),todayDone(stale.page),todayDone(fresh.page)]);
  await Promise.all([homeDone(page),todayDone(stale.page),todayDone(fresh.page)]);
  for(const peer of [{alerts:homeAlerts},stale,fresh]){
    assert.equal(peer.alerts.length,2);
    assert.ok(peer.alerts.every(text=>text.includes('owned by the V2 experiment')));
  }
  assert.deepEqual(await completionWriteEvidence(page),before);
  assert.deepEqual(await rewardEvidence(page),history);
  assert.deepEqual(await page.evaluate(()=>TaskPointsHomeLiveState.getState().completions),[]);
  for(const participant of participants){
    assert.deepEqual(await participant.evaluate(()=>legacyWrites.filter(write=>
      write.stack.some(frame=>/completeTask|onListClick/.test(frame)))),[]);
  }
  await assertHomePoints(page,12.75);
  for(const peer of [stale,fresh]){
    assert.doesNotMatch(await todayTask(peer.page).getAttribute('class'),/is-done/);
  }
  assert.deepEqual(await owned(page),verified);

  await fresh.page.reload();
  await todayTask(fresh.page).waitFor();
  const reloadedBefore=await completionWriteEvidence(fresh.page);
  await todayDone(fresh.page);
  assert.equal(fresh.alerts.length,3);
  assert.deepEqual(await completionWriteEvidence(fresh.page),reloadedBefore);
  assert.equal(await fresh.page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions.length),0);
  assert.deepEqual(await owned(page),verified);
});

test('shared Done admission holds after restart with malformed evidence and after marker loss in an open tab',async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-done-admission-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await prepareCompletionBoundary(t,context);
  await setOwnedCompletionPoints(page);
  const malformed='{truncated synthetic owner marker';
  await page.evaluate(({key,value})=>localStorage.setItem(key,value),{key:marker,value:malformed});
  await context.close();
  context=await launch();
  await configureContext(context);
  const today=await todayCompletionPage(context);
  await todayTask(today.page).waitFor();
  const before=await completionWriteEvidence(today.page);
  await todayDone(today.page);
  assert.equal(today.alerts.length,1);
  assert.equal(await today.page.evaluate(key=>localStorage.getItem(key),marker),malformed);
  // Same-document loss does not dispatch a storage event. The startup/point-of-use
  // latch still prevents falling back to the legacy writer.
  await today.page.evaluate(key=>localStorage.removeItem(key),marker);
  await todayDone(today.page);
  assert.equal(today.alerts.length,2);
  assert.deepEqual(await completionWriteEvidence(today.page),before);
  assert.deepEqual(await today.page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions),[]);
});

test('Today can still complete an unrelated Task and a fresh V1 rollback awards the restored 12.75 Points once',async t=>{
  const {page,context}=await prepareCompletionBoundary(t);
  const verified=await setOwnedCompletionPoints(page);
  const today=await todayCompletionPage(context);
  await todayDone(today.page,'t2');
  await todayTask(today.page,'t2').and(today.page.locator('.is-done')).waitFor();
  assert.equal(today.alerts.length,0);
  const unrelatedAward=await canonicalCompletions(today.page);
  assert.equal(unrelatedAward.length,1);
  assert.equal(unrelatedAward[0].taskId,'t2');
  assert.equal(unrelatedAward[0].points,3);
  await page.waitForFunction(()=>TaskPointsCore.parseTaskPointsStorageJson(
    localStorage.getItem(TaskPointsCore.STORAGE_KEY)).completions.some(row=>row.taskId==='t2'));
  assert.deepEqual(await owned(page),verified);

  const transfer=await page.evaluate(async()=>{
    const checkpoint=await TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1);
    const blob=await TaskPointsCore.getImageBlob('synthetic-image');
    return {checkpoint,image:[...new Uint8Array(await blob.arrayBuffer())]};
  });
  assert.deepEqual(transfer.checkpoint.snapshot.completions,unrelatedAward);
  const restored=await openRollbackHome(t,transfer);
  const rollbackToday=await todayCompletionPage(restored.context());
  assert.equal(await todayTask(rollbackToday.page).locator('.today-sub').textContent(),'12.75 pts');
  await todayDone(rollbackToday.page);
  await todayTask(rollbackToday.page).and(rollbackToday.page.locator('.is-done')).waitFor();
  await todayDone(rollbackToday.page);
  assert.equal(rollbackToday.alerts.length,0);
  const rewards=await canonicalCompletions(rollbackToday.page);
  assert.equal(rewards.length,2);
  assert.equal(rewards.find(row=>row.taskId==='t1')?.points,12.75);
  assert.deepEqual(rewards.filter(row=>row.taskId!=='t1'),unrelatedAward);
  await rollbackToday.page.reload();
  assert.deepEqual(await canonicalCompletions(rollbackToday.page),rewards);
});


const ownedRewards=[
  {id:'synthetic-owned-current',taskId:'t1',title:'Synthetic V2 reward',points:12.75,completedAtISO:quietDate+'T16:00:00Z',unknown:{keep:true}},
  {id:'synthetic-owned-negative',taskId:'t1',title:'Synthetic negative reward',points:-2.25,completedAtISO:'2026-11-18T02:00:00Z'},
  {id:'synthetic-owned-zero',taskId:'t1',title:'Synthetic zero reward',points:0,completedAtISO:'2026-11-17T02:00:00Z'}
];
const unrelatedRewardRows=[
  {id:'synthetic-unrelated-current',taskId:'t2',title:'Synthetic unrelated reward',points:3,completedAtISO:quietDate+'T16:00:00Z'}
];

async function seedScoringReads(t,context,{oneOff=false,write=false,controls=false,recurrence,dueDateISO,create=false,week=false,log=false,completionEvidence=false,observedHistory=[]}={}){
  const f=await prepareCompletionBoundary(t,context);
  const legacyRewards=write?[...unrelatedRewardRows,...observedHistory]:[{...ownedRewards[0],points:5},...unrelatedRewardRows];
  const completionSeed=write?[...(oneOff?[]:ownedRewards.slice(1)),...observedHistory]:(oneOff?ownedRewards.slice(0,1):ownedRewards);
  await f.page.evaluate(async({marker,completionSeed,legacyRewards,day,oneOff,write,controls,recurrence,dueDateISO,create,week,log,completionEvidence})=>{
    const core=TaskPointsCore,snapshot=core.readTaskPointsStoredState();
    snapshot.completions=legacyRewards;
    if (create) snapshot.habits.find(row=>row.id==='h1').updatedAtISO=day+'T12:00:00Z';
    if (week) Object.assign(snapshot.tasks.find(row=>row.id==='t2'),{
      skipDates:[],tags:[],updatedAtISO:null,unknownWeekField:{keep:[0,null]}
    });
    const task=snapshot.tasks.find(row=>row.id==='t1');
    task.recurrence=recurrence || {mode:oneOff?'none':'daily'};
    if(write)task.postponedDays=3;
    if(dueDateISO!==undefined)task.dueDateISO=dueDateISO;
    if(oneOff&&!write)Object.assign(task,{status:'done',completedAtISO:completionSeed[0].completedAtISO});
    snapshot.scoringSettings={...snapshot.scoringSettings,inertia:{windowDays:7,multiplier:0}};
    snapshot.players.push({id:'SYN2',name:'Synthetic second player',baseline:50},{id:'SYN3',name:'Synthetic third player',baseline:50});
    snapshot.matchups.push({id:'synthetic-owned-matchup',date:day,dateKey:day,playerAId:'YOU',playerBId:'SYN',
      scoreA:8,scoreB:46,matchupType:'exhibition'});
    core.writeTaskPointsStoredState(snapshot);
    const fixture={id:crypto.randomUUID(),syntheticOnly:true,homeTaskId:'t1',completionRead:true,
      ...(write?{completionWrite:true}:{}),...(controls?{completionControls:true}:{}),...(create?{taskCreate:true}:{}),
      ...(week?{weekControls:true}:{}),...(log?{logControls:true}:{}),...(completionEvidence?{completionEvidence:true}:{}),phase:'prepared'};
    localStorage.setItem('taskpoints_isolated_task_scoring_read_v1',fixture.id);
    localStorage.setItem(marker,JSON.stringify(fixture));
    await TaskPointsStateRuntimeV2.initializeIsolatedTaskOwner(snapshot,{completionSeed});
    localStorage.setItem(marker,JSON.stringify({...fixture,phase:'sealed'}));
  },{marker,completionSeed,legacyRewards,day:quietDate,oneOff,write,controls,recurrence,dueDateISO,create,week,log,completionEvidence});
  await f.page.reload();
  if(oneOff&&!write)await f.page.waitForFunction(()=>TaskPointsHomeLiveState?.getState()?.tasks?.find(row=>row.id==='t1')?.status==='done');
  else await waitHome(f.page);
  return {...f,legacyRewards};
}

async function openScoringPage(context,file,testOrigin=origin){
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('dialog',dialog=>dialog.dismiss());
  await page.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await page.goto(testOrigin+prefix+file);
  return page;
}

async function scoresFromCore(page){
  return page.evaluate(()=>{
    const core=TaskPointsCore,source=core.readTaskPointsStoredState();
    const totals=core.youDailyTotalsWithInertia(source);
    const current=core.buildDaySnapshot(core.todayKey(),source);
    return {totals,entries:current.items.map(row=>[row.id,row.points]),
      selectedLegacy:source.completions.find(row=>row.taskId==='t1')?.points};
  });
}

async function rollbackLoader(context,testOrigin=origin){
  const page=await context.newPage();
  await page.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await page.goto(testOrigin+prefix+'rollback.html');
  return page;
}

function restoreCompletionCheckpoint(page,checkpoint){
  return page.evaluate(serialized=>TaskPointsStateRuntimeV2.restoreIsolatedTaskCompletionRollback(JSON.parse(serialized)),
    JSON.stringify(checkpoint));
}

const deletedReward={id:'synthetic-deleted-reward',taskId:'t2',title:'Synthetic deleted reward',points:100,
  completedAtISO:quietDate+'T14:00:00Z'};

for(const oneOff of [false,true])test(`completion rollback restores a ${oneOff?'one-off':'recurring'} Task and all rewards through ordinary V1 startup, saving, and Chromium restart`,async t=>{
  const {page}=await seedScoringReads(t,undefined,{oneOff});
  const rewards=oneOff?ownedRewards.slice(0,1):ownedRewards;
  if(!oneOff){
    await openTaskEdit(page);await pointsField(page).fill('19');
    assert.equal((await submitTaskEdit(page)).points,19);
  }
  await page.evaluate(async deleted=>{
    const core=TaskPointsCore;
    const state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    state.completions.push(deleted);
    core.writeTaskPointsStoredState(state);
    localStorage.setItem('taskpoints_backup_prev3',core.serializeTaskPointsStoredState(state));
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
    core.journalTaskMutation({completionDeleteId:deleted.id});
    core.journalTaskUpdates(['t2'],row=>{row.title='Synthetic pending Task title';return true;});
    if(core.readTaskPointsStoredState().completions.some(row=>row.id===deleted.id))throw Error('Expected pending deletion');
    await core.saveImageBlob('synthetic-orphan-image',new Blob([new Uint8Array([12,0,255])],{type:'image/webp'}));
  },deletedReward);
  const transferable=await page.evaluate(revision=>{
    const before=Object.entries(localStorage).sort();
    return TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision).then(checkpoint=>({
      checkpoint,before,after:Object.entries(localStorage).sort()
    }));
  },oneOff?0:1);
  const {checkpoint}=transferable;
  assert.deepEqual(transferable.after,transferable.before,'Preparing a checkpoint does not change source V1 bytes');
  assert.deepEqual(checkpoint.completions,rewards);
  assert.equal((await owned(page)).meta.mode,'rollback-frozen');
  assert.equal((await backingTask(page)).points,5);
  assert.deepEqual(checkpoint.snapshot.completions,[rewards[0],...unrelatedRewardRows,deletedReward,...rewards.slice(1)]);
  assert.deepEqual(checkpoint.expected.completions,[rewards[0],...unrelatedRewardRows,...rewards.slice(1)]);
  assert.ok(checkpoint.databases.find(db=>db.name==='taskpoints_verified_secondary_v1')?.stores.some(store=>store.rows.length));

  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-completion-rollback-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let fresh=await launch();
  t.after(async()=>{await fresh.close();fs.rmSync(profile,{recursive:true,force:true});});
  await configureContext(fresh);
  const destination=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(destination,checkpoint),{verified:true,checksum:checkpoint.checksum});
  assert.deepEqual(await destination.evaluate(()=>Object.entries(localStorage).sort()),checkpoint.currentLegacySource
    .filter(([key])=>key!=='taskpoints_isolated_task_scoring_read_v1')
    .map(([key,value])=>[key,key==='taskpoints_v1'?checkpoint.raw:value]).sort());
  assert.deepEqual(await destination.evaluate(()=>TaskPointsCore.readTaskPointsStoredState()),checkpoint.expected);
  assert.deepEqual(await destination.evaluate(async()=>{
    const blob=await TaskPointsCore.getImageBlob('synthetic-orphan-image');
    return [blob.type,[...new Uint8Array(await blob.arrayBuffer())]];
  }),['image/webp',[12,0,255]]);
  assert.equal(await destination.evaluate(()=>TaskPointsCore.getTaskMutationJournalStatus().completionDeletes),1);
  await destination.evaluate(()=>sessionStorage.setItem('tpBootSeenThisSession','1'));
  await destination.goto(origin+prefix+'index.html');
  await destination.waitForFunction(()=>window.TaskPointsHomeLiveState?.getState()?.tasks?.length===2);
  assert.equal(await destination.evaluate(()=>computeTodayPoints()),15.8);
  assert.equal(await destination.evaluate(()=>TaskPointsCore.usesIsolatedTaskScoring()),false);
  assert.equal((await backingTask(destination)).points,oneOff?5:19);
  assert.equal((await backingTask(destination)).status,oneOff?'done':'active');
  if(oneOff)assert.equal((await backingTask(destination)).completedAtISO,ownedRewards[0].completedAtISO);
  const readV1Rewards=page=>page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions);
  assert.deepEqual(await readV1Rewards(destination),checkpoint.expected.completions);
  const today=await todayCompletionPage(fresh);
  await todayTask(today.page,'t2').and(today.page.locator('.is-done')).waitFor();
  if(oneOff)assert.equal(await todayTask(today.page).count(),0);
  else {
    await todayTask(today.page).and(today.page.locator('.is-done')).waitFor();
    await todayDone(today.page);
  }
  assert.deepEqual(await readV1Rewards(today.page),checkpoint.expected.completions);
  const game=await openScoringPage(fresh,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(()=>computeTodayPoints()),15.8);
  const scores=await scoresFromCore(game);
  assert.equal(scores.totals[quietDate],15.75);
  if(!oneOff){
    assert.equal(scores.totals['2026-11-17'],-2.25);
    assert.equal(scores.totals['2026-11-16'],0);
  }
  const matchups=await openScoringPage(fresh,'matchups.html');
  const action=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=action.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await action.click();
  await matchups.waitForFunction(oneOff=>{
    const state=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    return state.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75
      && (oneOff || state.matchups.find(row=>row.id==='synthetic-inbox-game')?.scoreB===-2.25);
  },oneOff);
  await destination.reload();
  await destination.waitForFunction(()=>window.TaskPointsHomeLiveState?.getState()?.tasks?.length===2);
  assert.equal(await destination.evaluate(()=>save('home-detached-rollback-roundtrip',{userInitiated:true})),true);
  assert.deepEqual(await readV1Rewards(destination),checkpoint.expected.completions);
  assert.deepEqual(await canonicalCompletions(destination),checkpoint.expected.completions);
  await fresh.close();fresh=await launch();await configureContext(fresh);
  const reopened=await openScoringPage(fresh,'index.html');
  await reopened.waitForFunction(()=>window.TaskPointsHomeLiveState?.getState()?.tasks?.length===2);
  assert.equal(await reopened.evaluate(()=>computeTodayPoints()),15.8);
  assert.deepEqual(await readV1Rewards(reopened),checkpoint.expected.completions);
  assert.equal(await reopened.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t2').title),
    'Synthetic pending Task title');
});

for(const [fault,refusal] of [
  ['duplicate sealed ID',/isolated_completion_seed_unverified/],
  ['missing V2 completion',/isolated_completion_rows_unverified/],
  ['competing V1 completion ID',/rollback_completion_evidence_conflict/],
  ['owned completion tombstone',/rollback_completion_evidence_conflict/],
  ['malformed Inbox journal',/rollback_unreadable_legacy_journal/],
  ['malformed Task journal',/legacy_source_changed_preserved_reconciliation_required/],
  ['interrupted freeze',/indexeddb_transaction_aborted/]
])test(`completion rollback refuses ${fault} without changing the source or freezing V2`,async t=>{
  const {page}=await seedScoringReads(t);
  await settleRollbackSourceMirror(page);
  const evidence=await page.evaluate(async({fault,ownedRewards})=>{
    const core=TaskPointsCore,runtime=TaskPointsStateRuntimeV2;
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open(runtime.DB_NAME);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    if(fault==='duplicate sealed ID'||fault==='missing V2 completion'){
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(['meta','completions'],'readwrite');
        tx.oncomplete=resolve;tx.onabort=reject;
        if(fault==='missing V2 completion')tx.objectStore('completions').delete('isolated-score:'+ownedRewards[1].id);
        else {
          const store=tx.objectStore('meta'),request=store.get('isolated-task-owner-v1');
          request.onsuccess=()=>{const row=request.result;row.scoringSeed.push(row.scoringSeed[0]);store.put(row);};
        }
      });
    }
    if(fault==='owned completion tombstone')core.journalTaskMutation({completionDeleteId:ownedRewards[1].id});
    if(fault==='malformed Inbox journal')localStorage.setItem('taskpoints_pending_inbox_state_v1','{synthetic Inbox bytes');
    if(fault==='malformed Task journal')localStorage.setItem('taskpoints_pending_task_mutations_v1','{synthetic Task bytes');
    if(fault==='competing V1 completion ID'){
      const state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
      state.completions.push({...ownedRewards[1],taskId:'t2'});
      core.writeTaskPointsStoredState(state);
    }
    const inspect=async()=>({
      storage:Object.entries(localStorage).sort(),
      v2:await Promise.all(['tasks','mutations','meta','completions'].map(name=>new Promise((resolve,reject)=>{
        const request=db.transaction(name).objectStore(name).getAll();
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
      })))
    });
    const before=await inspect(),put=IDBObjectStore.prototype.put;
    if(fault==='interrupted freeze')IDBObjectStore.prototype.put=function(row,...args){
      const request=put.call(this,row,...args);
      if(this.name==='meta'&&row.mode==='rollback-frozen')this.transaction.abort();
      return request;
    };
    const result=await runtime.prepareIsolatedTaskRollback(0).then(()=>null,error=>error.message);
    IDBObjectStore.prototype.put=put;
    const after=await inspect();
    db.close();
    return {before,after,result};
  },{fault,ownedRewards});
  assert.match(evidence.result,refusal);
  assert.deepEqual(evidence.after,evidence.before);
});

for(const phase of ['before','after'])test(`detached import interruption ${phase} the canonical write is quarantined and never changes the source`,async t=>{
  const {page}=await seedScoringReads(t);
  await settleRollbackSourceMirror(page);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(0));
  const source=await completionWriteEvidence(page);
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-interrupted-rollback-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let fresh=await launch();
  t.after(async()=>{await fresh.close();fs.rmSync(profile,{recursive:true,force:true});});
  await configureContext(fresh);
  const importer=await rollbackLoader(fresh);
  const corrupt=structuredClone(checkpoint);
  corrupt.snapshot.completions[0].points=999;
  await assert.rejects(restoreCompletionCheckpoint(importer,corrupt),/rollback_detached_checkpoint_unverified/);
  assert.deepEqual(await importer.evaluate(async()=>[localStorage.length,(await indexedDB.databases()).length]),[0,0]);
  await importer.evaluate(phase=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(this===localStorage&&key==='taskpoints_v1'){
        if(phase==='after')set.call(this,key,value);
        throw new DOMException('Synthetic interruption with images and journals staged','AbortError');
      }
      return set.call(this,key,value);
    };
  },phase);
  await assert.rejects(restoreCompletionCheckpoint(importer,checkpoint),/Synthetic interruption/);
  await fresh.close();fresh=await launch();await configureContext(fresh);
  const restarted=await rollbackLoader(fresh);
  assert.deepEqual(await restarted.evaluate(()=>legacyWrites),[]);
  assert.deepEqual(await restarted.evaluate(()=>[
    localStorage.getItem('taskpoints_v1'),JSON.parse(localStorage.getItem('taskpoints_recovery_write_lock_v1')).active
  ]),[phase==='after'?checkpoint.raw:null,true]);
  await assert.rejects(restoreCompletionCheckpoint(restarted,checkpoint),/rollback_fresh_profile_required/);
  assert.deepEqual(await completionWriteEvidence(page),source);
  assert.deepEqual(await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(0)),checkpoint);
  const retry=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>retry.close());
  await configureContext(retry);
  assert.deepEqual(await restoreCompletionCheckpoint(await rollbackLoader(retry),checkpoint),{verified:true,checksum:checkpoint.checksum});
});

test('verified completion reads agree across real Home, Today, Game, and persisted matchups after Chromium restart',async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-verified-scores-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page,legacyRewards}=await seedScoringReads(t,context);
  const homeScore=await page.evaluate(async()=>{
    try {
      return {score:computeTodayPoints(),painted:document.getElementById('todayScoreIslandValue')?.textContent,
        receipt:await TaskPointsStateRuntimeV2.readIsolatedTaskScoring().then(read=>read.completions)};
    }catch(error){return {error:error.message,runtime:await TaskPointsStateRuntimeV2.readIsolatedTaskScoring().then(()=>true,e=>e.message)};}
  });
  assert.equal(homeScore.score,15.8,JSON.stringify(homeScore));
  await page.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='15.8');
  assert.equal(await page.evaluate(()=>computeTodayPoints()),15.8);
  const before=await scoresFromCore(page);
  assert.equal(before.totals[quietDate],15.75);
  assert.equal(before.totals['2026-11-17'],-2.25);
  assert.equal(before.totals['2026-11-16'],0);
  assert.equal(before.selectedLegacy,5);
  assert.deepEqual(before.entries,[['synthetic-unrelated-current',3],['synthetic-owned-current',12.75]]);
  assert.deepEqual(await scoresFromCore(page),before,'repeated reads never add another reward');

  const today=await todayCompletionPage(context);
  const selected=todayTask(today.page);
  assert.equal(await selected.locator('.today-sub').textContent(),'12.75 pts');
  assert.match(await selected.getAttribute('class'),/is-done/);
  assert.deepEqual(await scoresFromCore(today.page),before);

  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(()=>computeTodayPoints()),15.8);
  assert.deepEqual(await scoresFromCore(game),before);

  const matchups=await openScoringPage(context,'matchups.html');
  const scoringErrors=[];
  matchups.on('console',msg=>{if(['error','warning'].includes(msg.type()))scoringErrors.push(msg.text());});
  matchups.on('pageerror',error=>scoringErrors.push(error.message));
  const action=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=action.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await action.click();
  await matchups.waitForFunction(()=>{
    const s=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    return s.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75
      && s.matchups.find(row=>row.id==='synthetic-inbox-game')?.scoreB===-2.25;
  },null,{timeout:3500}).catch(async error=>{
    const evidence=await matchups.evaluate(()=>{
      const s=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
      return s.matchups.map(row=>[row.id,row.scoreA,row.scoreB]);
    });
    throw Error(JSON.stringify({scoringErrors,evidence}),{cause:error});
  });
  const persisted=await matchups.evaluate(()=>{
    const core=TaskPointsCore;
    return core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY)).completions;
  });
  assert.deepEqual(persisted,legacyRewards,'V1 retains its original completion rows');

  await context.close();context=await launch();await configureContext(context);
  const reopened=await openScoringPage(context,'index.html');
  await waitHome(reopened);
  const afterRestart=await reopened.evaluate(async()=>{
    try {return {score:computeTodayPoints(),painted:document.getElementById('todayScoreIslandValue')?.textContent};}
    catch(error){
      const {meta,sourceDrift}=await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks();
      const core=TaskPointsCore,current=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
      return {error:error.message,sourceDrift,seed:meta.homeTaskEvidence,
        current:{task:current.tasks.find(row=>row.id==='t1'),linked:current.completions.filter(row=>row.taskId==='t1'),
          journal:core.readPendingTaskMutations(),generation:localStorage.getItem('taskpoints_state_v2_generation_v1')}};
    }
  });
  assert.equal(afterRestart.score,15.8,JSON.stringify(afterRestart));
  assert.deepEqual(await scoresFromCore(reopened),before);
  await reopened.locator('a.desktop-header-notes-link').click();
  await reopened.waitForURL('**/notes.html');
  await reopened.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(reopened);
  assert.equal(await reopened.evaluate(()=>computeTodayPoints()),15.8);
  assert.deepEqual(await scoresFromCore(reopened),before);
  assert.deepEqual((await backingTask(reopened)).recurrence,{mode:'daily'});
  const checkpoint=await reopened.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(0));
  assert.deepEqual(checkpoint.completions,ownedRewards);
});

test('verified scoring reads preserve unrelated journal edits through compaction and maintenance',async t=>{
  const {page}=await seedScoringReads(t);
  const v2=await owned(page);
  await page.evaluate(()=>{
    const core=TaskPointsCore;
    core.journalTaskMutation({completionUpsert:{id:'synthetic-unrelated-extra',taskId:'t2',
      title:'Synthetic extra reward',points:1.25,completedAtISO:TaskPointsCore.todayKey()+'T17:00:00Z'}});
  });
  assert.equal((await scoresFromCore(page)).totals[quietDate],17);
  await page.evaluate(async()=>{
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected unrelated journal compaction');
    TaskPointsCore.queuePhase5CVerifiedSecondaryWrite();
    await TaskPointsCore.flushPhase5CVerifiedSecondaryWrites();
  });
  await page.reload();await waitHome(page);
  assert.equal((await scoresFromCore(page)).totals[quietDate],17);
  assert.deepEqual(await owned(page),v2);
});

for(const fault of ['missing completion','corrupt completion','missing receipt','missing ownership','competing legacy edit','malformed journal','interrupted read','recovery hold']){
  test(`verified scoring refuses persisted matchup writes after ${fault}`,async t=>{
    const {page,context}=await seedScoringReads(t);
    const matchups=await openScoringPage(context,'matchups.html');
    const action=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
    await action.waitFor();
    if(fault==='missing receipt'){
      await openTaskEdit(page);await pointsField(page).fill('19');
      assert.equal((await submitTaskEdit(page)).points,19);
    }
    await matchups.evaluate(async ({fault,marker})=>{
      if(fault==='missing ownership'){
        localStorage.removeItem(marker);
        return;
      }
      if(fault==='competing legacy edit'){
        TaskPointsCore.journalTaskUpdates(['t1'],row=>{row.points=77;return true;});
        return;
      }
      if(fault==='malformed journal'){
        localStorage.setItem('taskpoints_pending_task_mutations_v1','{synthetic corrupt journal');
        return;
      }
      if(fault==='recovery hold'){
        localStorage.setItem('taskpoints_recovery_write_lock_v1','{synthetic recovery evidence');
        return;
      }
      if(fault==='interrupted read'){
        const transaction=IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction=function(names,mode,...args){
          if(this.name==='taskpoints_state_v2'&&mode==='readonly'&&names.includes('completions'))
            throw new DOMException('synthetic interrupted read','AbortError');
          return transaction.call(this,names,mode,...args);
        };
        return;
      }
      await new Promise((resolve,reject)=>{
        const request=indexedDB.open('taskpoints_state_v2');
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result;
          const storeName=fault==='missing receipt'?'mutations':'completions';
          const tx=db.transaction(storeName,'readwrite'),store=tx.objectStore(storeName);
          if(fault==='missing receipt') store.clear();
          else if(fault==='missing completion') store.delete('isolated-score:synthetic-owned-current');
          else {
            const row=store.get('isolated-score:synthetic-owned-current');
            row.onsuccess=()=>store.put({...row.result,value:{...row.result.value,points:500}});
          }
          tx.oncomplete=()=>{db.close();resolve();};
          tx.onabort=()=>{db.close();reject(tx.error);};
        };
      });
    },{fault,marker});
    const before=await completionWriteEvidence(matchups);
    await action.dispatchEvent('click');
    // Join the real control's fresh read before checking the durable bytes.
    assert.equal(await matchups.evaluate(()=>TaskPointsCore.refreshIsolatedTaskScoring()),false);
    assert.deepEqual(await completionWriteEvidence(matchups),before);
    await assert.rejects(matchups.evaluate(()=>{
      const core=TaskPointsCore,source=core.readTaskPointsStoredState();
      return core.buildDaySnapshot(core.todayKey(),source);
    }),/Verified Task completions are unavailable/);
    const rejected=await matchups.evaluate(()=>{
      const core=TaskPointsCore,source=core.readTaskPointsStoredState();
      source.matchups[0].scoreB=9000;
      try {core.writeTaskPointsStoredState(source);return '';}
      catch(error){return error.message;}
    });
    assert.match(rejected,/freshly verified Task completions/);
    assert.deepEqual(await completionWriteEvidence(matchups),before);
  });
}

const todayKey='taskpoints_today_view_v1';
const seededTodayList={
  version:1,unknownRoot:{bytes:[0,255],label:'Synthetic Today metadata'},
  tasksByDay:{
    [quietDate]:['t2','t1','t1'],
    '2026-11-17':['t1','historical-other'],
    '2026-11-16':['t1'],
    '2026-11-15':['t1','unaffected']
  },
  orderByDay:{
    [quietDate]:['note:n1','future:opaque','task:t1','habit:h1','task:t2','task:t1'],
    '2026-11-17':['task:t1','task:historical-other'],
    '2026-11-16':['task:t1'],
    '2026-11-15':['task:t1','task:unaffected']
  },
  notesByDay:{[quietDate]:[{id:'n1',text:'Synthetic preserved note',done:false,unknown:{keep:true}}]},
  selectedHabitIdsByDay:{[quietDate]:['h1']},
  dayKey:'2026-11-17',taskIds:['t1','historical-other'],order:['task:t1','note:older']
};
const cleanedTodayList=structuredClone(seededTodayList);
for(const day of [quietDate,'2026-11-17','2026-11-16']){
  cleanedTodayList.tasksByDay[day]=cleanedTodayList.tasksByDay[day].filter(id=>id!=='t1');
  cleanedTodayList.orderByDay[day]=cleanedTodayList.orderByDay[day].filter(key=>key!=='task:t1');
}
cleanedTodayList.taskIds=['historical-other'];
cleanedTodayList.order=['note:older'];

const todayBytes=page=>page.evaluate(key=>localStorage.getItem(key),todayKey);
const writeTodayFixture=(page,raw)=>page.evaluate(({key,raw})=>localStorage.setItem(key,raw),{key:todayKey,raw});

async function waitTodayBytes(page,expected){
  await page.waitForFunction(({key,expected})=>localStorage.getItem(key)===expected,
    {key:todayKey,expected});
}

async function assertCheckedOwnedTask(page){
  const item=todayTask(page).and(page.locator('.is-done'));
  await item.waitFor();
  assert.equal(await item.locator('.today-sub').textContent(),'12.75 pts');
}

test('verified Today cleanup preserves current and historical days, ordering and unrelated data across navigation and legacy replay',async t=>{
  const {page,context}=await seedScoringReads(t);
  const v2=await owned(page);
  const original=JSON.stringify(seededTodayList),cleaned=JSON.stringify(cleanedTodayList);
  await page.evaluate(key=>new Promise(resolve=>{
    navigator.locks.request(key,()=>new Promise(release=>{window.releaseTodayLock=release;resolve();}));
  }),todayKey);
  await writeTodayFixture(page,original);
  const today=await todayCompletionPage(context);
  await assertCheckedOwnedTask(today.page);
  assert.equal(await todayBytes(today.page),original,'checked before cleanup can acquire the lock');
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.evaluate(()=>window.releaseTodayLock());
  await waitTodayBytes(today.page,cleaned);
  assert.equal(await today.page.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()),false,'replay is a no-op');
  assert.deepEqual(await owned(page),v2);

  await today.page.reload();
  await assertCheckedOwnedTask(today.page);
  assert.equal(await todayBytes(today.page),cleaned);
  // Simulate an old list snapshot restoring membership. The current Today
  // reader keeps the authoritative check and replays the targeted cleanup.
  await writeTodayFixture(page,original);
  await waitTodayBytes(today.page,cleaned);
  await assertCheckedOwnedTask(today.page);
  await today.page.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(today.page);
  assert.equal(await todayBytes(today.page),cleaned);
});

test('competing Today tabs rebase real note additions and refuse an obsolete order edit',async t=>{
  const {page,context}=await seedScoringReads(t);
  await writeTodayFixture(page,JSON.stringify(seededTodayList));
  const left=await todayCompletionPage(context),right=await todayCompletionPage(context);
  const clean=JSON.stringify(cleanedTodayList);
  await waitTodayBytes(left.page,clean);
  await waitTodayBytes(right.page,clean);
  await left.page.locator('#noteInput').fill('Synthetic note from left');
  await right.page.locator('#noteInput').fill('Synthetic note from right');
  await Promise.all([left.page.locator('#addNoteBtn').click(),right.page.locator('#addNoteBtn').click()]);
  await right.page.waitForFunction(({day,key})=>JSON.parse(localStorage.getItem(key)).notesByDay[day].length===3,
    {day:quietDate,key:todayKey});
  const raw=await todayBytes(right.page),actual=JSON.parse(raw);
  const newNotes=actual.notesByDay[quietDate].slice(1);
  assert.deepEqual(newNotes.map(note=>note.text).sort(),['Synthetic note from left','Synthetic note from right']);
  for(const note of newNotes)assert.ok(actual.orderByDay[quietDate].includes('note:'+note.id));
  actual.notesByDay[quietDate]=actual.notesByDay[quietDate].slice(0,1);
  actual.orderByDay[quietDate]=actual.orderByDay[quietDate].filter(key=>!newNotes.some(note=>key==='note:'+note.id));
  assert.deepEqual(actual,cleanedTodayList);
  await assert.rejects(left.page.evaluate(expected=>TaskPointsCore.reconcileIsolatedTodayList(db=>{
    db.orderByDay[TaskPointsCore.todayKey()]=[];
  },expected),clean),/Today list changed while editing/);
  assert.equal(await todayBytes(right.page),raw);
  await assertCheckedOwnedTask(right.page);
  await right.page.locator('#clearDoneBtn').click();
  await todayTask(right.page).waitFor({state:'hidden'});
  const dismissed=JSON.parse(await todayBytes(right.page));
  assert.equal(dismissed.verifiedCompletionDismissalsByDay[quietDate],'synthetic-owned-current');
  assert.deepEqual(dismissed.tasksByDay,{...cleanedTodayList.tasksByDay,[quietDate]:[]});
  assert.deepEqual(dismissed.orderByDay[quietDate],
    JSON.parse(raw).orderByDay[quietDate].filter(key=>key!=='task:t2'));
  assert.deepEqual(dismissed.notesByDay[quietDate].slice(1),newNotes);
  await right.page.reload();
  await right.page.locator('#todayList').getByText('Synthetic preserved note').waitFor();
  assert.equal(await todayTask(right.page).count(),0);
  assert.equal((await scoresFromCore(right.page)).totals[quietDate],15.75);
});

for(const phase of ['before','after'])test(`verified Today cleanup resumes after Chromium restart ${phase} the localStorage update`,async t=>{
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-today-reconcile-'));
  const launch=()=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId:'America/New_York'
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  const {page}=await seedScoringReads(t,context);
  const original=JSON.stringify(seededTodayList),cleaned=JSON.stringify(cleanedTodayList);
  await writeTodayFixture(page,original);
  await context.addInitScript(({key,phase})=>{
    if(!location.pathname.endsWith('/today.html'))return;
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,value){
      if(this===localStorage&&name===key&&!window.todayInterrupted){
        if(phase==='after')set.call(this,name,value);
        window.todayInterrupted=true;
        throw new DOMException('Synthetic interruption around Today write','AbortError');
      }
      return set.call(this,name,value);
    };
  },{key:todayKey,phase});
  const interrupted=await todayCompletionPage(context);
  await interrupted.page.waitForFunction(()=>window.todayInterrupted===true);
  await assertCheckedOwnedTask(interrupted.page);
  assert.equal(await todayBytes(interrupted.page),phase==='before'?original:cleaned);
  await context.close();
  context=await launch();
  await configureContext(context);
  const restored=await todayCompletionPage(context);
  await waitTodayBytes(restored.page,cleaned);
  await assertCheckedOwnedTask(restored.page);
  assert.equal(await restored.page.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()),false);
});

test('verified Today cleanup preserves malformed bytes while rendering the verified completion',async t=>{
  const {page,context}=await seedScoringReads(t);
  for(const malformed of ['{truncated Today list','{"version":1,"tasksByDay":{"2026-11-18":{"invalid":true}}}']){
    await writeTodayFixture(page,malformed);
    const today=await todayCompletionPage(context);
    await assertCheckedOwnedTask(today.page);
    await today.page.locator('#noteInput').fill('Keep this unsaved text');
    await today.page.locator('#addNoteBtn').click();
    await today.page.waitForFunction(()=>document.getElementById('noteInput')?.value==='Keep this unsaved text');
    await assert.rejects(today.page.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()));
    assert.equal(await todayBytes(today.page),malformed);
    assert.equal(await today.page.locator('#noteInput').inputValue(),'Keep this unsaved text');
    await today.page.close();
  }
});

const prepareCompletion=(page,source)=>page.evaluate(source=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion(source),source);
const commitCompletion=(page,intent)=>page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskCompletion(intent),intent);
const verifiedRewards=page=>page.evaluate(async()=> (await TaskPointsStateRuntimeV2.readIsolatedTaskScoring()).completions);

async function completionProfile(t){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tp-completion-transaction-'));
  const launch=(timezoneId='America/New_York')=>chromium.launchPersistentContext(profile,{
    executablePath:process.env.BOUNDARY_CHROMIUM_PATH||'/usr/bin/chromium',serviceWorkers:'block',timezoneId
  });
  let context=await launch();
  t.after(async()=>{await context.close();fs.rmSync(profile,{recursive:true,force:true});});
  return {context,async restart(timezoneId){
    await context.close();context=await launch(timezoneId);await configureContext(context);
    return context;
  }};
}

test('V2 completion transaction serializes Home and Today tabs, verifies scores and rolls back one fractional reward',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await seedScoringReads(t,profile.context,{write:true});
  await openTaskEdit(page);await pointsField(page).fill('12.75');
  assert.equal((await submitTaskEdit(page)).points,12.75);
  const peer=await todayCompletionPage(context);
  await todayDone(peer.page);
  assert.match(peer.alerts.at(-1) || '',/owned by the V2 experiment/);
  const homeIntent=await prepareCompletion(page,'home');
  const todayIntent=await prepareCompletion(peer.page,'today');
  assert.equal(homeIntent.expectedRevision,1);
  assert.equal(todayIntent.expectedRevision,1);
  assert.notEqual(homeIntent.actionId,todayIntent.actionId);

  // Disable Web Locks on these two test pages only. Exactly-once admission
  // has to survive on the shared IndexedDB transaction alone.
  for(const p of [page,peer.page])await p.evaluate(()=>{
    window.requestLock=LockManager.prototype.request;
    LockManager.prototype.request=()=>Promise.reject(Error('No Web Locks in this test'));
  });
  const attempts=[{page,intent:homeIntent},{page:peer.page,intent:todayIntent}];
  const results=await Promise.allSettled(attempts.map(({page,intent})=>commitCompletion(page,intent)));
  for(const p of [page,peer.page])await p.evaluate(()=>{LockManager.prototype.request=window.requestLock;});
  assert.equal(results.filter(row=>row.status==='fulfilled').length,1,
    results.map(row=>row.status==='fulfilled'?row.status:row.reason.message).join('\n'));
  const winner=results.findIndex(row=>row.status==='fulfilled');
  assert.match(results[1-winner].reason.message,/owned_completion_already_awarded/);
  const {receipt,confirmedDurable,replayed}=results[winner].value;
  assert.equal(confirmedDurable,true);
  assert.equal(replayed,false);
  assert.deepEqual(receipt.intent,attempts[winner].intent);
  assert.equal(receipt.priorRevision,1);
  assert.equal(receipt.revision,2);
  assert.equal(receipt.completion.points,12.75);
  assert.equal(receipt.completion.completedAtISO,quietDate+'T17:00:00.000Z');
  assert.equal(receipt.after.dueDateISO,'2026-11-19');
  assert.equal(receipt.after.originalDueDateISO,receipt.before.originalDueDateISO);
  assert.equal(receipt.after.postponedDays,0);
  assert.equal(receipt.after.completedAtISO,null);
  assert.deepEqual(receipt.after.unknownTask,receipt.before.unknownTask);
  const previouslyEarned=[...ownedRewards.slice(1),receipt.completion];
  for(const row of await Promise.all(attempts.flatMap(({page})=>[1,2,3].map(()=>commitCompletion(page,receipt.intent)))))
    assert.deepEqual(row,{confirmedDurable:true,replayed:true,receipt});
  assert.deepEqual(await verifiedRewards(page),previouslyEarned);
  await assert.rejects(commitCompletion(page,{...receipt.intent,source:attempts[1-winner].intent.source}),/owned_task_action_id_conflict/);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);

  await peer.page.close();
  await writeTodayFixture(page,JSON.stringify(seededTodayList));
  assert.equal(await todayBytes(page),JSON.stringify(seededTodayList));
  const reopenedContext=await profile.restart();
  const reopened=await openScoringPage(reopenedContext,'index.html');
  await waitHome(reopened);
  assert.deepEqual(await prepareCompletion(reopened,receipt.intent.source),receipt.intent,'same-day retry recovers the durable intent');
  assert.deepEqual(await commitCompletion(reopened,receipt.intent),{confirmedDurable:true,replayed:true,receipt});
  await waitTodayBytes(reopened,JSON.stringify(cleanedTodayList));
  const today=await todayCompletionPage(reopenedContext);
  await assertCheckedOwnedTask(today.page);
  assert.equal(await today.page.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()),false);
  await todayDone(today.page);
  assert.deepEqual(await canonicalCompletions(reopened),legacyRewards);
  await reopened.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='15.8');
  const game=await openScoringPage(reopenedContext,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  const gameScore=await game.evaluate(async()=>{
    // Player cards can paint before the independent completion read.
    if(!await TaskPointsCore.refreshIsolatedTaskScoring(true))throw Error('Game completion proof unavailable');
    return computeTodayPoints();
  });
  assert.equal(gameScore,15.8);
  const totals=(await scoresFromCore(game)).totals;
  assert.equal(totals[quietDate],15.75);
  assert.equal(totals['2026-11-17'],-2.25);
  assert.equal(totals['2026-11-16'],0);
  const matchups=await openScoringPage(reopenedContext,'matchups.html');
  const action=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=action.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await action.click();
  await matchups.waitForFunction(()=>{
    const s=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    return s.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75
      && s.matchups.find(row=>row.id==='synthetic-inbox-game')?.scoreB===-2.25;
  });
  await openTaskEdit(reopened);await pointsField(reopened).fill('19');
  assert.equal((await submitTaskEdit(reopened)).points,19);
  assert.deepEqual(await verifiedRewards(reopened),previouslyEarned);
  assert.deepEqual(await commitCompletion(reopened,receipt.intent),{confirmedDurable:true,replayed:true,receipt});
  assert.deepEqual(await canonicalCompletions(reopened),legacyRewards);

  // Store new evidence without changing the unrelated recorded source.
  await today.page.close();await game.close();await matchups.close();
  const checkpoint=await reopened.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(3));
  assert.deepEqual(checkpoint.receipts.filter(row=>row.type==='isolated-task-completion'),[receipt]);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const home=await openScoringPage(fresh,'index.html');
  await waitHome(home);
  assert.equal(await home.evaluate(()=>computeTodayPoints()),15.8);
  assert.equal((await backingTask(home)).points,19);
  assert.equal((await backingTask(home)).dueDateISO,'2026-11-19');
  assert.deepEqual(await canonicalCompletions(home),[...legacyRewards,...previouslyEarned]);
  assert.equal(await home.evaluate(()=>save('home-completion-transaction-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(home),[...legacyRewards,...previouslyEarned]);
});

test('V2 completion transaction closes a one-off Task and refuses another award on a later day',async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true,oneOff:true});
  await openTaskEdit(page);await pointsField(page).fill('-3.25');
  assert.equal((await submitTaskEdit(page)).points,-3.25);
  const intent=await prepareCompletion(page,'home');
  const {receipt}=await commitCompletion(page,intent);
  assert.equal(receipt.completion.points,-3.25);
  assert.equal(receipt.after.status,'done');
  assert.equal(receipt.after.completedAtISO,receipt.completion.completedAtISO);
  assert.equal(receipt.after.dueDateISO,receipt.before.dueDateISO);
  assert.equal(receipt.after.postponedDays,receipt.before.postponedDays);
  await page.clock.setFixedTime(new Date('2026-11-19T17:00:00Z'));
  assert.deepEqual(await commitCompletion(page,intent),{confirmedDurable:true,replayed:true,receipt});
  await assert.rejects(commitCompletion(page,await prepareCompletion(page,'home')),/invalid_owned_completion_task_or_day/);
  assert.deepEqual(await verifiedRewards(page),[receipt.completion]);
});

test('V2 completion transaction refuses stale Points and midnight rollover, then records a zero reward on the new local day',async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true});
  const stale=await prepareCompletion(page,'home');
  await openTaskEdit(page);await pointsField(page).fill('0');
  assert.equal((await submitTaskEdit(page)).points,0);
  await assert.rejects(commitCompletion(page,stale),/owned_task_stale_edit/);
  await page.clock.setFixedTime(new Date('2026-11-19T04:59:59Z'));
  const old=await prepareCompletion(page,'home');
  assert.equal(old.day,quietDate);
  await page.clock.setFixedTime(new Date('2026-11-19T05:00:00Z'));
  await assert.rejects(commitCompletion(page,old),/owned_completion_day_changed/);
  const current=await prepareCompletion(page,'home');
  assert.equal(current.day,'2026-11-19');
  const {receipt}=await commitCompletion(page,current);
  assert.equal(receipt.completion.points,0);
  assert.equal(receipt.completion.completedAtISO,'2026-11-19T05:00:00.000Z');
  assert.deepEqual(await verifiedRewards(page),[...ownedRewards.slice(1),receipt.completion]);
  // The seeded rewards occupy their original local days as well.
  await page.clock.setFixedTime(new Date('2026-11-18T02:00:00Z'));
  const seededDay=await prepareCompletion(page,'home');
  assert.equal(seededDay.day,'2026-11-17');
  await assert.rejects(commitCompletion(page,seededDay),/owned_completion_already_awarded/);
});

for(const fault of ['quota','abort'])test(`V2 completion transaction rolls back every store on ${fault} and allows the identical retry`,async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true});
  const intent=await prepareCompletion(page,'home');
  const before=await owned(page);
  const history=await verifiedRewards(page);
  await page.evaluate(fault=>{
    const {add,put}=IDBObjectStore.prototype;
    window.restoreStoreMethods=()=>Object.assign(IDBObjectStore.prototype,{add,put});
    if(fault==='quota')IDBObjectStore.prototype.add=function(row,...args){
      if(row?.type==='isolated-task-completion')throw new DOMException('Synthetic completion quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    else IDBObjectStore.prototype.put=function(row,...args){
      const request=put.call(this,row,...args);
      if(this.name==='meta'&&row?.id==='isolated-task-owner-v1'&&row.revision===1)
        request.addEventListener('success',()=>this.transaction.abort(),{once:true});
      return request;
    };
  },fault);
  await assert.rejects(commitCompletion(page,intent),fault==='quota'?/QuotaExceededError/:/indexeddb_transaction_aborted/);
  await page.evaluate(()=>restoreStoreMethods());
  assert.deepEqual(await owned(page),before);
  assert.deepEqual(await verifiedRewards(page),history);
  assert.equal((await commitCompletion(page,intent)).receipt.revision,1);
});

for(const phase of ['before commit','after commit'])test(`V2 completion transaction survives a tab closing ${phase} and retries after Chromium restart`,async t=>{
  const profile=await completionProfile(t);
  const {page}=await seedScoringReads(t,profile.context,{write:true});
  const intent=await prepareCompletion(page,'home');
  await interruptOwnedWrite(page,phase);
  await page.evaluate(intent=>{
    window.completionOutcome=null;
    TaskPointsStateRuntimeV2.commitIsolatedTaskCompletion(intent).then(
      value=>{window.completionOutcome=value;},error=>{window.completionOutcome={error:error.message};}
    );
  },intent);
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.completionOutcome?.confirmedDurable),true);
  await page.close();
  const context=await profile.restart();
  const home=await openScoringPage(context,'index.html');
  await waitHome(home);
  const committed=phase==='after commit';
  const before=await verifiedRewards(home);
  assert.equal(before.length,committed?3:2);
  const persisted=(await owned(home)).journal[0];
  if(committed)assert.deepEqual(await prepareCompletion(home,'home'),intent);
  const first=await commitCompletion(home,intent);
  assert.equal(first.replayed,committed);
  if(committed)assert.deepEqual(first.receipt,persisted);
  assert.deepEqual(await commitCompletion(home,intent),{...first,replayed:true});
  assert.deepEqual(await verifiedRewards(home),[...ownedRewards.slice(1),first.receipt.completion]);
});

for(const fault of ['missing receipt','missing reward','contradictory reward'])test(`V2 completion transaction refuses ${fault} for retry, scoring and rollback`,async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true});
  const intent=await prepareCompletion(page,'home');
  const result=await commitCompletion(page,intent);
  await page.evaluate(async({fault,receipt})=>{
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    try {
      await new Promise((resolve,reject)=>{
        const tx=db.transaction(['completions','mutations'],'readwrite');
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
        const rewards=tx.objectStore('completions'),receipts=tx.objectStore('mutations');
        const key='isolated-done-day:t1:'+receipt.intent.day;
        if(fault==='missing receipt')receipts.delete(receipt.id);
        else if(fault==='missing reward')rewards.delete(key);
        else {
          const read=rewards.get(key);
          read.onsuccess=()=>{
            const row=read.result;
            row.value.points=999;
            rewards.put(row);
            receipts.put({...receipt,completion:row.value});
          };
        }
      });
    }finally{db.close();}
  },{fault,receipt:result.receipt});
  const refusal=/owned_task_journal_incomplete|isolated_completion_rows_unverified|owned_completion_receipt_conflict/;
  await assert.rejects(commitCompletion(page,intent),refusal);
  await assert.rejects(verifiedRewards(page),refusal);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),refusal);
});

for(const [recurrence,dueDateISO,expected] of [
  [{mode:'everyWeekday'},'2026-11-13','2026-11-16'],
  [{mode:'weekly'},null,'2026-11-25'],
  [{mode:'monthly'},'2026-01-31','2026-03-03'],
  [{mode:'yearly'},'2024-02-29','2025-03-01'],
  [{mode:'custom',customUnit:'day',customCount:3},quietDate,'2026-11-21'],
  [{mode:'custom',customUnit:'week',customCount:2},quietDate,'2026-12-02'],
  [{mode:'custom',customUnit:'month',customCount:2},'2026-12-31','2027-03-03'],
  [{mode:'custom',customUnit:'year',customCount:2},'2024-02-29','2026-03-01']
])test(`V2 completion transaction keeps Home and Today recurrence for ${recurrence.customUnit || recurrence.mode}`,async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true,recurrence,dueDateISO});
  const todaySource=read('today.html');
  const todayRule=extract(todaySource,'addDays')+'\n'+extract(todaySource,'computeNextDueDate');
  const intent=await prepareCompletion(page,'home');
  const before=(await owned(page)).tasks.find(row=>row.id==='t1');
  const expectedDates=await page.evaluate(({task,todayRule})=>[
    computeNextDueDate(task),
    new Function('task','dayKeyNow',todayRule+'\nreturn computeNextDueDate(task);')(task,TaskPointsCore.todayKey)
  ],{task:before,todayRule});
  assert.deepEqual(expectedDates,[expected,expected]);
  const {receipt}=await commitCompletion(page,intent);
  assert.equal(receipt.after.dueDateISO,expected);
  assert.equal(receipt.after.postponedDays,0);
});

test('V2 completion transaction refuses a changed local time zone and a competing legacy Task edit',async t=>{
  const {page}=await seedScoringReads(t,undefined,{write:true});
  const intent=await prepareCompletion(page,'home');
  const before=await owned(page);
  const zone=await page.evaluate(()=>{
    const DateTimeFormat=Intl.DateTimeFormat;
    window.restoreTimeZone=()=>{Intl.DateTimeFormat=DateTimeFormat;};
    Intl.DateTimeFormat=(...args)=>{
      const formatter=DateTimeFormat(...args);
      const options=formatter.resolvedOptions();
      formatter.resolvedOptions=()=>({...options,timeZone:'America/Chicago'});
      return formatter;
    };
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  });
  assert.equal(zone,'America/Chicago');
  await assert.rejects(commitCompletion(page,intent),/isolated_completion_time_zone_or_selection_changed/);
  await page.evaluate(()=>{
    restoreTimeZone();
    if(!TaskPointsCore.journalTaskUpdates(['t1'],task=>{task.points=42;return true;}))
      throw Error('Expected competing legacy edit to be journaled');
  });
  await assert.rejects(commitCompletion(page,intent),/isolated_completion_source_conflict/);
  const current=await owned(page);
  assert.equal(current.sourceDrift,true);
  assert.deepEqual(current.rows,before.rows);
  assert.deepEqual(current.journal,before.journal);
});

test('V2 completion transaction is held for ordinary seeded reads and metric-derived rewards',async t=>{
  const {page}=await seedScoringReads(t);
  await assert.rejects(prepareCompletion(page,'home'),/isolated_completion_write_not_selected/);
  await assert.rejects(commitCompletion(page,{}),/isolated_completion_write_not_selected/);

  const {page:writer}=await seedScoringReads(t,undefined,{write:true});
  await openTaskEdit(writer);await titleField(writer).fill('Mood Score (50)');
  assert.equal((await submitTaskEdit(writer)).ok,true);
  const before=await owned(writer);
  await assert.rejects(commitCompletion(writer,await prepareCompletion(writer,'home')),/owned_completion_requires_metric_scoring/);
  assert.deepEqual(await owned(writer),before);
  assert.deepEqual(await verifiedRewards(writer),ownedRewards.slice(1));
});

const homeDoneButton=page=>editCard(page).locator('[data-task-action="complete"]');
const todayCheck=page=>todayTask(page).locator('.today-check');
const pointsFeedback=page=>page.locator('#pointsToastContainer .points-toast');
const realDoneToday=context=>todayCompletionPage(context,false,{width:390,height:844});

async function completionReceipts(page){
  return (await owned(page)).journal.filter(row=>row.type==='isolated-task-completion');
}

async function waitOwnedReward(home, today, points, total, {oneOff=false}={}){
  const row=todayTask(today).and(today.locator('.is-done'));
  await row.waitFor();
  assert.equal(await row.locator('.today-sub').textContent(),points+' pts');
  await home.waitForFunction(total=>document.getElementById('todayScoreIslandValue')?.textContent===total,total);
  await today.waitForFunction(total=>document.getElementById('todayScoreIslandValue')?.textContent===total,total);
  if(oneOff)await editCard(home).waitFor({state:'detached'});
  else await home.locator('[data-task-id="t1"][aria-label="Done today"]:disabled').waitFor({state:'attached'});
}

async function delayDoneCommit(page){
  await page.evaluate(()=>{
    const commit=TaskPointsStateRuntimeV2.commitIsolatedTaskCompletion;
    TaskPointsStateRuntimeV2.commitIsolatedTaskCompletion=async intent=>{
      window.realDoneIntent=intent;
      await new Promise(resolve=>{window.releaseRealDone=resolve;});
      return commit(intent);
    };
    window.restoreDoneCommit=()=>{TaskPointsStateRuntimeV2.commitIsolatedTaskCompletion=commit;};
  });
}

test('real V2 Done control on Home awards the latest Points and refreshes open Today, Game, and Matchups views',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  const today=(await realDoneToday(context)).page;
  const game=await openScoringPage(context,'game.html');
  const matchups=await openScoringPage(context,'matchups.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  await matchups.locator('#matchupsChronological .matchup-collapsible-header').first().waitFor();
  await todayCheck(today).waitFor();
  assert.equal(await todayTask(today).locator('.today-sub').textContent(),'5 pts');
  const unrelated=await partOfState(page);
  await openTaskEdit(page);await pointsField(page).fill('12.75');
  assert.equal((await submitTaskEdit(page)).points,12.75);
  await today.waitForFunction(()=>document.querySelector('#todayList [data-id="t1"] .today-sub')?.textContent==='12.75 pts');
  await page.evaluate(()=>{
    const animate=animateTaskCompletion;
    window.doneAnimations=[];
    animateTaskCompletion=(id,onDone)=>{
      animate(id,onDone);
      doneAnimations.push({id,dusting:document.querySelector('[data-task-id="t1"]')?.classList.contains('task-dusting')});
    };
  });
  await delayDoneCommit(page);
  await homeDoneButton(page).click();
  await page.waitForFunction(()=>Boolean(window.realDoneIntent));
  assert.equal(await homeDoneButton(page).getAttribute('aria-busy'),'true');
  assert.deepEqual(await completionReceipts(page),[]);
  assert.equal(await pointsFeedback(page).count(),0);
  await page.evaluate(()=>releaseRealDone());
  await pointsFeedback(page).filter({hasText:/^\+12\.75 pts$/}).waitFor();
  await waitOwnedReward(page,today,12.75,'15.8');
  assert.deepEqual(await page.evaluate(()=>doneAnimations),[{id:'t1',dusting:true}]);
  assert.deepEqual(await dates(page),{home:'2026-11-19',legacy:quietDate});
  const [receipt]=await completionReceipts(page);
  assert.equal(receipt.intent.source,'home');
  assert.equal(receipt.completion.points,12.75);
  assert.equal(receipt.after.postponedDays,0);
  assert.deepEqual(await verifiedRewards(page),[...ownedRewards.slice(1),receipt.completion]);
  await game.waitForFunction(()=>computeTodayPoints()===15.8);
  await matchups.waitForFunction(()=>state.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.deepEqual(await partOfState(page),unrelated);
  const persist=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=persist.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await persist.click();
  await matchups.waitForFunction(()=>{
    const raw=localStorage.getItem(TaskPointsCore.STORAGE_KEY);
    return TaskPointsCore.parseTaskPointsStorageJson(raw).matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75;
  });
  await today.close();await game.close();await matchups.close();

  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2));
  assert.deepEqual(checkpoint.receipts.find(row=>row.id===receipt.id),receipt);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const restored=await openScoringPage(fresh,'index.html');
  await waitHome(restored);
  assert.equal(await restored.evaluate(()=>computeTodayPoints()),15.8);
  assert.equal((await backingTask(restored)).dueDateISO,'2026-11-19');
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...ownedRewards.slice(1),receipt.completion]);
  assert.equal(await restored.evaluate(()=>save('real-done-v1-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...ownedRewards.slice(1),receipt.completion]);
});

test('real V2 Done control on Today closes a one-off Task and refreshes Home without reload',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true,oneOff:true});
  await openTaskEdit(page);await pointsField(page).fill('-2.25');
  assert.equal((await submitTaskEdit(page)).points,-2.25);
  const today=(await realDoneToday(context)).page;
  await todayCheck(today).click();
  await waitOwnedReward(page,today,-2.25,'0.8',{oneOff:true});
  await pointsFeedback(today).filter({hasText:/^-2\.25 pts$/}).waitFor();
  const [receipt]=await completionReceipts(page);
  assert.equal(receipt.intent.source,'today');
  assert.equal(receipt.after.status,'done');
  assert.equal(receipt.after.completedAtISO,receipt.completion.completedAtISO);
  assert.equal(receipt.after.dueDateISO,quietDate);
  assert.equal((await backingTask(page)).status,'active');
  assert.deepEqual(await canonicalCompletions(today),legacyRewards);
  await todayCheck(today).dispatchEvent('click');
  assert.deepEqual(await completionReceipts(page),[receipt]);
});

test('real V2 Done controls clicked simultaneously award once with only the verified winner showing feedback',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  await openTaskEdit(page);await pointsField(page).fill('12.75');
  assert.equal((await submitTaskEdit(page)).points,12.75);
  const {page:today,alerts}=await realDoneToday(context);
  await Promise.all([delayDoneCommit(page),delayDoneCommit(today)]);
  await Promise.all([homeDoneButton(page).click(),todayCheck(today).click()]);
  await Promise.all([page,today].map(peer=>peer.waitForFunction(()=>Boolean(window.realDoneIntent))));
  await Promise.all([homeDone(page),todayDone(today),homeDone(page),todayDone(today)]);
  assert.deepEqual(await completionReceipts(page),[]);
  assert.equal(await pointsFeedback(page).count()+await pointsFeedback(today).count(),0);
  const intents=await Promise.all([page,today].map(peer=>peer.evaluate(()=>realDoneIntent)));
  assert.deepEqual(intents.map(row=>row.source),['home','today']);
  assert.ok(intents.every(row=>row.expectedRevision===1));
  await Promise.all([page,today].map(peer=>peer.evaluate(()=>releaseRealDone())));
  await waitOwnedReward(page,today,12.75,'15.8');
  const receipts=await completionReceipts(page);
  assert.equal(receipts.length,1);
  const winner=receipts[0].intent.source==='home'?page:today;
  const loser=winner===page?today:page;
  assert.equal(await pointsFeedback(winner).filter({hasText:/^\+12\.75 pts$/}).count(),1);
  assert.equal(await pointsFeedback(loser).count(),0);
  assert.deepEqual(alerts,[]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

for(const phase of ['before commit','after commit'])test(`real V2 Done control restart recovers an interruption ${phase}`,async t=>{
  const profile=await completionProfile(t);
  if(phase==='after commit')await profile.context.addInitScript(key=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(name,value){
      if(this===localStorage&&name===key&&window.blockTodayCleanup){
        window.cleanupInterrupted=true;
        throw new DOMException('synthetic cleanup interruption','AbortError');
      }
      return set.call(this,name,value);
    };
  },todayKey);
  const {page,context,legacyRewards}=await seedScoringReads(t,profile.context,{write:true,controls:true});
  const peer=(await realDoneToday(context)).page;
  const original=structuredClone(cleanedTodayList);
  original.tasksByDay[quietDate]=['t2','t1'];
  original.orderByDay[quietDate].push('task:t1');
  await writeTodayFixture(page,JSON.stringify(original));
  if(phase==='after commit')for(const tab of [page,peer])await tab.evaluate(()=>{window.blockTodayCleanup=true;});

  const intent=await prepareCompletion(page,'home');
  await interruptOwnedWrite(page,phase);
  await homeDoneButton(page).click();
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.equal(await pointsFeedback(page).count(),0);
  await page.close();
  if(phase==='after commit'){
    await todayTask(peer).and(peer.locator('.is-done')).waitFor();
    await peer.waitForFunction(()=>window.cleanupInterrupted===true);
    assert.equal(await todayBytes(peer),JSON.stringify(original));
  }

  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');
  await waitHome(home);
  const today=(await realDoneToday(reopened)).page;
  assert.deepEqual(await prepareCompletion(home,'home'),intent);
  if(phase==='before commit'){
    assert.deepEqual(await completionReceipts(home),[]);
    await homeDoneButton(home).click();
  }
  await waitOwnedReward(home,today,5,'8.0');
  await waitTodayBytes(home,JSON.stringify(cleanedTodayList));
  const receipts=await completionReceipts(home);
  assert.equal(receipts.length,1);
  assert.deepEqual(receipts[0].intent,intent);
  assert.deepEqual(await canonicalCompletions(home),legacyRewards);
  if(phase==='after commit')assert.equal(await pointsFeedback(home).count()+await pointsFeedback(today).count(),0);
});

test('real V2 Done control refuses a stale prepared revision and retries from the latest Points',async t=>{
  const {page,context}=await seedScoringReads(t,undefined,{write:true,controls:true});
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  const alerts=[];
  page.on('dialog',dialog=>alerts.push(dialog.message()));
  await delayDoneCommit(page);
  await homeDoneButton(page).click();
  await page.waitForFunction(()=>Boolean(window.realDoneIntent));
  await openTaskEdit(peer);await pointsField(peer).fill('12.75');
  assert.equal((await submitTaskEdit(peer)).points,12.75);
  await page.evaluate(()=>{releaseRealDone();restoreDoneCommit();});
  await page.waitForFunction(()=>document.querySelector('[data-task-id="t1"][data-task-action="complete"]')?.getAttribute('aria-busy')===null);
  assert.match(alerts.at(-1) || '',/Task changed/);
  assert.deepEqual(await completionReceipts(page),[]);
  assert.equal(await pointsFeedback(page).count(),0);
  await homeDoneButton(page).click();
  await pointsFeedback(page).filter({hasText:/^\+12\.75 pts$/}).waitFor();
  const receipts=await completionReceipts(page);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].completion.points,12.75);
});

test('real V2 Done control recovers the exact receipt after a lost response with Today open alone',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  await page.close();
  const {page:today,alerts}=await realDoneToday(context);
  await todayCheck(today).waitFor();
  await today.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2, commit=runtime.commitIsolatedTaskCompletion, read=runtime.readIsolatedTaskScoring;
    runtime.commitIsolatedTaskCompletion=async intent=>{
      window.lostDoneResponse=(await commit(intent)).receipt.id;
      throw Error('synthetic response lost after commit');
    };
    runtime.readIsolatedTaskScoring=useProof=>useProof ? read(proof=>useProof({...proof,findReceipt(intent){
      const receipt=proof.findReceipt(intent);
      window.recoveredDoneReceipt=receipt?.id;
      return receipt;
    }})) : read();
  });
  await todayCheck(today).click();
  await today.waitForFunction(()=>window.recoveredDoneReceipt && recoveredDoneReceipt===window.lostDoneResponse);
  await todayTask(today).and(today.locator('.is-done')).waitFor();
  await today.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='8.0');
  assert.equal(await pointsFeedback(today).count(),0);
  assert.deepEqual(alerts,[]);
  const rewards=await verifiedRewards(today);
  assert.equal(rewards.length,3);
  assert.equal(rewards.at(-1).points,5);
  assert.deepEqual(await canonicalCompletions(today),legacyRewards);
});

test('real V2 Done control in a stale Today tab keeps the legacy hold when its opt-in is revoked',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  const {page:today,alerts}=await realDoneToday(context);
  await todayCheck(today).waitFor();
  await today.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2, prepare=runtime.prepareIsolatedTaskCompletion;
    runtime.prepareIsolatedTaskCompletion=async source=>{
      const intent=await prepare(source);
      await new Promise(resolve=>{window.resumeDoneAdmission=resolve;});
      return intent;
    };
  });
  await todayCheck(today).click();
  await today.waitForFunction(()=>Boolean(window.resumeDoneAdmission));
  await page.evaluate(marker=>{
    const fixture=JSON.parse(localStorage.getItem(marker));
    localStorage.setItem(marker,JSON.stringify({...fixture,completionControls:false}));
  },marker);
  await Promise.all([today.waitForEvent('dialog'),today.evaluate(()=>resumeDoneAdmission())]);
  assert.match(alerts.at(-1) || '',/could not be confirmed/);
  await todayDone(today);
  assert.match(alerts.at(-1) || '',/owned by the V2 experiment/);
  assert.deepEqual(await completionReceipts(page),[]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.equal(await pointsFeedback(today).count(),0);
});

for(const fault of ['metric reward','time zone','quota'])test(`real V2 Done control refuses ${fault} without an award or legacy fallback`,async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  if(fault==='metric reward'){
    await openTaskEdit(page);await titleField(page).fill('Mood Score (50)');
    assert.equal((await submitTaskEdit(page)).ok,true);
  }
  const {page:today,alerts}=await realDoneToday(context);
  await todayCheck(today).waitFor();
  await today.evaluate(fault=>{
    const {add}=IDBObjectStore.prototype;
    if(fault==='quota')IDBObjectStore.prototype.add=function(row,...args){
      if(row?.type==='isolated-task-completion')throw new DOMException('synthetic quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    if(fault==='time zone'){
      const DateTimeFormat=Intl.DateTimeFormat;
      Intl.DateTimeFormat=(...args)=>{
        const formatter=DateTimeFormat(...args);
        const options=formatter.resolvedOptions();
        formatter.resolvedOptions=()=>({...options,timeZone:'America/Chicago'});
        return formatter;
      };
    }
  },fault);
  await todayCheck(today).click();
  await today.waitForFunction(()=>document.querySelector('#todayList [data-id="t1"]')?.getAttribute('aria-busy')===null);
  const message=fault==='metric reward'?/separate scoring rule/:fault==='time zone'?/time zone/:/could not be confirmed/;
  assert.match(alerts.at(-1) || '',message);
  assert.deepEqual(await completionReceipts(page),[]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.equal(await pointsFeedback(today).count()+await pointsFeedback(page).count(),0);
  assert.doesNotMatch(await todayTask(today).getAttribute('class'),/is-done/);
});

const dueOperation='home-task-due-date-edit';
const dueField=page=>editCard(page).locator('[data-field="due"]');

async function editDue(page,value){
  const group=editCard(page).locator('xpath=ancestor::section[contains(@class,"task-date-group")][1]');
  const header=group.locator('.task-date-group-header');
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await openTaskEdit(page);
  await dueField(page).fill(value);
  const outcome=await submitTaskEdit(page);
  assert.equal(outcome.ok,true,JSON.stringify(outcome));
  assert.equal(outcome.date,value || null);
}

async function waitDueView(page,day){
  await page.waitForFunction(day=>
    TaskPointsOwnedTaskExperiment.taskView(TaskPointsHomeLiveState.getState()).tasks.find(row=>row.id==='t1')?.dueDateISO===day,
  day);
}

test('V2 direct Due Date Save combines all editor fields, refreshes Today and Critical Tasks, and survives restart and rollback to V1',async t=>{
  const profile=await completionProfile(t);
  const legacyDue='2026-11-20';
  const recurrence={mode:'custom',customCount:2,customUnit:'week',unknown:{keep:true}};
  const {page,context,legacyRewards}=await seedScoringReads(t,profile.context,{write:true,controls:true,recurrence,dueDateISO:legacyDue});
  // Settle the fixture's previous-day matchup scores using the normal
  // verified scoring scope before testing an ordinary non-scoring save.
  assert.equal(await page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(
    ()=>save('due-date-fixture-score-baseline',{userInitiated:true}))),true);
  const {page:today}=await realDoneToday(context);
  const mobile=await context.newPage();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await mobile.goto(origin+prefix+'index.html');await waitHome(mobile);
  assert.equal(await todayTask(today).count(),0);
  const preserved=await partOfState(page), history=await rewardEvidence(page);
  const before=await owned(page);
  await openTaskEdit(page);
  assert.equal(await dueField(page).inputValue(),legacyDue);
  assert.equal(await dueField(page).isEnabled(),true);
  for(const key of ['repeat','repeatCustomCount','repeatCustomUnit'])
    assert.equal(await editCard(page).locator(`[data-field="${key}"]`).isEnabled(),true);
  await dueField(page).fill(quietDate);
  await titleField(page).fill('Synthetic dated Task');
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  await editCard(page).locator('[data-field="tags"]').fill('migration, date');
  await pointsField(page).fill('12.75');
  await page.evaluate(()=>{legacyWrites.length=0;});
  const result=await submitTaskEdit(page);
  assert.deepEqual(result,{ok:true,date:quietDate,title:'Synthetic dated Task',importance:'Critical',tags:['migration','date'],points:12.75});
  const committed=await owned(page), row=ownedTask(committed), receipt=committed.journal[0];
  const fields={dueDateISO:quietDate,title:result.title,importance:result.importance,tags:result.tags,points:result.points};
  assert.equal(committed.journal.length,1);
  assert.equal(receipt.intent.operation,dueOperation);
  assert.deepEqual(receipt.intent.fields,fields);
  assert.deepEqual(row,{...ownedTask(before),...fields,updatedAtISO:receipt.after.updatedAtISO});
  assert.deepEqual(receipt.after,row);
  assert.deepEqual(row.recurrence,recurrence);
  assert.deepEqual(await dates(page),{home:quietDate,legacy:legacyDue});
  assert.match(await editCard(page).locator('.task-meta-line').textContent(),/Due today/);
  assert.equal(await page.evaluate(()=>legacyWrites.some(row=>['taskpoints_v1','taskpoints_pending_task_mutations_v1'].includes(row.key))),false);
  await todayCheck(today).waitFor();
  assert.equal(await todayTask(today).locator('.today-sub').textContent(),'12.75 pts');
  for(const peer of [today,mobile])
    await peer.locator('#criticalTasksIsland[data-active="1"]').waitFor({state:'attached'});
  assert.deepEqual(await rewardEvidence(page),history);
  assert.deepEqual(await verifiedRewards(page),ownedRewards.slice(1));
  assert.deepEqual(await partOfState(page),preserved);

  await page.locator('a.desktop-header-notes-link').click();await page.waitForURL('**/notes.html');
  await page.getByRole('link',{name:'Main',exact:true}).first().click();
  await waitHome(page);await waitDueView(page,quietDate);
  await saveOrdinaryHome(page);
  await page.evaluate(async()=>{
    const core=TaskPointsCore;
    core.journalTaskUpdates(['t2'],task=>{task.title='Unrelated journal edit';return true;});
    if(!core.flushPendingTaskMutations())throw Error('Expected journal compaction');
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
  });
  assert.deepEqual(await dates(page),{home:quietDate,legacy:legacyDue});
  assert.deepEqual((await owned(page)).journal,[receipt]);

  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');await waitHome(home);
  await waitDueView(home,quietDate);
  assert.deepEqual((await owned(home)).journal,[receipt]);
  const {page:todayReopened}=await realDoneToday(restarted);
  await todayCheck(todayReopened).click();
  await waitOwnedReward(home,todayReopened,12.75,'15.8');
  const [completion]=await completionReceipts(home);
  assert.equal(completion.intent.source,'today');
  assert.equal(completion.after.dueDateISO,'2026-12-02');
  assert.equal(completion.after.postponedDays,0);
  assert.deepEqual(completion.after.recurrence,recurrence);
  assert.deepEqual(await verifiedRewards(home),[...ownedRewards.slice(1),completion.completion]);
  assert.deepEqual(await canonicalCompletions(home),legacyRewards);
  const completedHistory=await rewardEvidence(home);
  await editDue(home,'2026-12-04');
  assert.deepEqual(await rewardEvidence(home),completedHistory);
  assert.deepEqual(await verifiedRewards(home),[...ownedRewards.slice(1),completion.completion]);
  const finalEdit=(await owned(home)).journal[2];
  assert.equal(finalEdit.after.postponedDays,2);
  await todayReopened.close();

  const checkpoint=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(3));
  assert.deepEqual(checkpoint.receipts,[receipt,completion,finalEdit]);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(await rollbackLoader(fresh),checkpoint),{verified:true,checksum:checkpoint.checksum});
  const restored=await openScoringPage(fresh,'index.html');await waitHome(restored);
  assert.deepEqual(await dates(restored),{home:'2026-12-04',legacy:'2026-12-04'});
  await assertHomeTitle(restored,result.title);await assertHomePoints(restored,result.points);
  assert.deepEqual((await backingTask(restored)).tags,result.tags);
  assert.equal((await backingTask(restored)).importance,result.importance);
  assert.deepEqual((await backingTask(restored)).recurrence,recurrence);
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...ownedRewards.slice(1),completion.completion]);
  assert.equal(await restored.evaluate(()=>computeTodayPoints()),15.8);
  assert.equal(await restored.evaluate(()=>save('due-date-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...ownedRewards.slice(1),completion.completion]);
  assert.equal((await partOfState(restored)).task.title,'Unrelated journal edit');
});

test('V2 direct Due Date Save preserves the calendar and postponement across DST, local midnight, leap dates, and clearing',async t=>{
  const {page}=await freshTaskOwner(t);
  await page.clock.setFixedTime(new Date('2026-11-01T03:59:00Z')); // October 31 in New York.
  const steps=[
    ['2026-10-31',0], ['2026-11-02',2], ['2024-02-29',2],
    ['0001-01-01',2], ['',2], ['9999-12-30',2], ['',2], [newDate,2]
  ];
  for(const [value,postponedDays] of steps){
    await editDue(page,value);
    const after=ownedTask(await owned(page));
    assert.equal(after.dueDateISO,value || null);
    assert.equal(after.originalDueDateISO,oldDate);
    assert.equal(after.postponedDays,postponedDays);
    if(value==='2026-10-31'){
      assert.match(await editCard(page).locator('.task-meta-line').textContent(),/Due today/);
      await page.clock.setFixedTime(new Date('2026-11-01T04:01:00Z'));
      await page.evaluate(()=>renderTasks());
      assert.match(await editCard(page).locator('.task-meta-line').textContent(),/1d overdue/);
    }
    if(!value)assert.match(await editCard(page).locator('.task-meta-line').textContent(),/No due date/);
  }
  assert.deepEqual(await press(page),{ok:true,date:'2026-11-17'});
  assert.equal(ownedTask(await owned(page)).postponedDays,3);
  assert.equal((await backingTask(page)).dueDateISO,oldDate);
});

for(const oneOff of [false,true])test(`V2 direct Due Date Save clears a ${oneOff?'one-off':'recurring'} Task and real Home Done follows its existing rule`,async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true,oneOff});
  const {page:today}=await realDoneToday(context);
  await todayCheck(today).waitFor();
  await openTaskEdit(page);
  await dueField(page).evaluate(input=>{
    input.value='';
    input.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const edit=await submitTaskEdit(page);
  assert.equal(edit.ok,true);
  assert.equal(edit.date,null);
  await todayTask(today).waitFor({state:'detached'});
  assert.deepEqual(await dates(page),{home:null,legacy:quietDate});
  await homeDoneButton(page).click();
  await waitOwnedReward(page,today,5,'8.0',{oneOff});
  const [receipt]=await completionReceipts(page);
  assert.equal(receipt.before.dueDateISO,null);
  assert.equal(receipt.intent.source,'home');
  assert.equal(receipt.after.dueDateISO,oneOff?null:'2026-11-19');
  assert.equal(receipt.after.completedAtISO,oneOff?receipt.completion.completedAtISO:null);
  assert.equal(receipt.after.status,oneOff?'done':'active');
  assert.equal(receipt.after.postponedDays,oneOff?3:0);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

test('V2 direct Due Date Save refuses incomplete or impossible dates and Repeat changes in date-only receipts',async t=>{
  const {page}=await freshTaskOwner(t);
  const before=await owned(page),alerts=[];
  page.on('dialog',dialog=>alerts.push(dialog.message()));
  await openTaskEdit(page);
  await titleField(page).fill('Uncommitted title alongside invalid date');
  await dueField(page).evaluate(input=>{
    // A partial native date can expose an empty value with invalid input.
    input.value='';
    Object.defineProperty(input,'validity',{value:{valid:false}});
    input.dispatchEvent(new Event('input',{bubbles:true}));
  });
  await page.evaluate(()=>renderTasks());
  await titleSave(page).click();
  assert.match(alerts.at(-1) || '',/Enter a valid due date/);
  assert.deepEqual(await owned(page),before);
  assert.equal(await titleField(page).inputValue(),'Uncommitted title alongside invalid date');
  const intent={operation:dueOperation,taskId:'t1',generation:before.meta.generation,
    expectedRevision:0,expectedTask:ownedTask(before)};
  for(const fields of [{dueDateISO:''},{dueDateISO:'2026-02-29'},{dueDateISO:'2026-04-31'},
    {dueDateISO:'0000-01-01'},{dueDateISO:'2026-11-18T00:00:00Z'},{dueDateISO:'10000-01-01'},
    {dueDateISO:newDate,recurrence:{mode:'daily'}},{dueDateISO:newDate,postponedDays:90}]){
    await assert.rejects(page.evaluate(({intent,fields})=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({
      ...intent,actionId:crypto.randomUUID(),fields
    }),{intent,fields}),/invalid_owned_task_intent/);
  }
  assert.deepEqual(await owned(page),before);
  assert.equal(await dueField(page).evaluate(input=>{
    input.value='10000-01-01';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return input.value;
  }),'10000-01-01');
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'invalid_owned_task_intent'});
  assert.deepEqual(await owned(page),before);
  await dueField(page).fill(newDate);
  assert.equal((await submitTaskEdit(page)).date,newDate);
});

test('V2 direct Due Date Save and +1 Day reject each other’s stale revisions',async t=>{
  const {page,context}=await freshTaskOwner(t);
  const peer=await openScoringPage(context,'index.html');await waitHome(peer);
  await openTaskEdit(page);
  await dueField(page).fill('2026-11-14');
  assert.deepEqual(await press(peer),{ok:true,date:newDate});
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'owned_task_stale_edit'});
  assert.equal(await dueField(page).inputValue(),'2026-11-14');
  await editCard(page).locator('[data-task-action="task-cancel"]').click();
  await editDue(page,'2026-11-17');
  assert.deepEqual(await press(peer),{ok:false,error:'owned_task_stale_edit'});
  const state=await owned(peer);
  assert.deepEqual(state.journal.map(row=>row.intent.operation),['home-plus-one-day',dueOperation]);
  assert.equal(ownedTask(state).dueDateISO,'2026-11-17');
  assert.equal(ownedTask(state).postponedDays,2);
});

test('V2 direct Due Date Save preserves one receipt and its draft across quota, repeated Save and lost readback',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page),history=await rewardEvidence(page);
  await page.evaluate(operation=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(!window.dueQuotaRecovered&&record?.intent?.operation===operation)
        throw new DOMException('synthetic date quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  },dueOperation);
  await openTaskEdit(page);await dueField(page).fill(newDate);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic date quota'});
  assert.deepEqual(await owned(page),before);
  assert.equal(await dueField(page).inputValue(),newDate);
  await page.evaluate(()=>{window.dueQuotaRecovered=true;});
  await interruptOwnedWrite(page,'after commit');
  await page.evaluate(()=>{
    window.ownerOutcome=null;
    const save=document.querySelector('[data-task-action="task-save"][data-task-id="t1"]');
    save.click();save.click();
  });
  await page.waitForFunction(()=>window.ownerOutcome!==null);
  assert.deepEqual(await page.evaluate(()=>ownerOutcome),{ok:false,error:'synthetic readback unavailable'});
  await page.evaluate(async()=>{window.allowOwnedReadback=true;await TaskPointsOwnedTaskExperiment.refresh();});
  assert.equal(await dueField(page).inputValue(),newDate);
  const beforeRetry=await owned(page);
  assert.equal(beforeRetry.journal.length,1);
  assert.equal((await submitTaskEdit(page)).date,newDate);
  assert.deepEqual(await owned(page),beforeRetry);
  assert.deepEqual(await rewardEvidence(page),history);
});

test('V2 direct Due Date Save interruption before commit survives Chromium restart without a partial edit',async t=>{
  const profile=await completionProfile(t);
  const {page}=await fixture(t,profile.context);
  await installOwner(page);
  await openTaskEdit(page);await dueField(page).fill(newDate);
  await titleField(page).fill('Interrupted title');
  await interruptOwnedWrite(page,'before commit');
  await titleSave(page).click();
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  await page.close();
  const context=await profile.restart();
  const home=await openScoringPage(context,'index.html');await waitHome(home);
  assert.deepEqual((await owned(home)).journal,[]);
  assert.deepEqual(await dates(home),{home:oldDate,legacy:oldDate});
  await assertHomeTitle(home,originalTitle);
  await editDue(home,newDate);
  assert.equal((await owned(home)).journal.length,1);
});

test('V2 direct Due Date Save leaves ordinary V1 clearing and forward moves on the original Save path',async t=>{
  const {page}=await fixture(t);
  for(const [key,expected] of [[newDate,1],['',1],[quietDate,1]]){
    await openTaskEdit(page);await dueField(page).fill(key);await titleSave(page).click();
    await page.waitForFunction(key=>TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t1')?.dueDateISO===(key || null),key);
    const row=await backingTask(page);
    assert.equal(row.postponedDays,expected);
    assert.equal(row.originalDueDateISO,oldDate);
  }
  assert.equal(await page.evaluate(async()=>!(await indexedDB.databases()).some(row=>row.name===TaskPointsStateRuntimeV2.DB_NAME)),true);
});

test('V2 direct Due Date Save records the first date on an undated Task and refuses altered postponement evidence',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(()=>{
    const state=TaskPointsCore.readTaskPointsStoredState();
    const task=state.tasks.find(row=>row.id==='t1');
    task.dueDateISO=null;
    delete task.originalDueDateISO;
    TaskPointsCore.writeTaskPointsStoredState(state);
  });
  await page.reload();await waitHome(page);await installOwner(page);
  assert.equal(ownedTask(await owned(page)).originalDueDateISO,undefined);
  await editDue(page,quietDate);
  const committed=await owned(page),receipt=committed.journal[0];
  assert.equal(receipt.after.originalDueDateISO,quietDate);
  assert.equal(receipt.after.postponedDays,0);
  await page.evaluate(id=>new Promise((resolve,reject)=>{
    const open=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(['tasks','mutations'],'readwrite');
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
      const tasks=tx.objectStore('tasks'),mutations=tx.objectStore('mutations');
      const row=tasks.get('t1'),record=mutations.get(id);
      row.onsuccess=()=>{row.result.value.postponedDays=3;tasks.put(row.result);};
      record.onsuccess=()=>{record.result.after.postponedDays=3;mutations.put(record.result);};
    };
  }),receipt.id);
  await assert.rejects(owned(page),/owned_task_journal_conflict/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/owned_task_journal_conflict/);
  assert.equal((await backingTask(page)).dueDateISO,null);
});

const repeatOperation='home-task-repeat-edit';
const repeatField=(page,key='repeat')=>editCard(page).locator(`[data-field="${key}"]`);
const weekTask=page=>page.locator('#weekGrid [data-task-id="t1"]');

async function openRepeatEditor(page){
  const group=editCard(page).locator('xpath=ancestor::section[contains(@class,"task-date-group")][1]');
  const header=group.locator('.task-date-group-header');
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await openTaskEdit(page);
}

async function setRepeatControls(page,mode,count,unit){
  await repeatField(page).selectOption(mode);
  const custom=editCard(page).locator('.repeat-custom-row');
  assert.equal(await custom.isVisible(),mode==='custom');
  if(mode==='custom'){
    if(count!==undefined)await repeatField(page,'repeatCustomCount').fill(String(count));
    if(unit!==undefined)await repeatField(page,'repeatCustomUnit').selectOption(unit);
  }
}

async function saveRepeat(page,settings){
  await openRepeatEditor(page);
  await setRepeatControls(page,settings.mode,settings.customCount,settings.customUnit);
  const result=await submitTaskEdit(page);
  assert.equal(result.ok,true,JSON.stringify(result));
  return result;
}

for(const [mode,unit,count,source,base,next] of [
  ['none',null,null,'today',quietDate,quietDate],
  ['daily',null,null,'home',null,'2026-11-19'],
  ['everyWeekday',null,null,'home','2026-11-13','2026-11-16'],
  ['weekly',null,null,'today',quietDate,'2026-11-25'],
  ['monthly',null,null,'home','2026-01-31','2026-03-03'],
  ['yearly',null,null,'home','2024-02-29','2025-03-01'],
  ['custom','day',3,'today',quietDate,'2026-11-21'],
  ['custom','week',2,'today',quietDate,'2026-12-02'],
  ['custom','month',2,'home','2026-10-31','2026-12-31'],
  ['custom','year',2,'home','2024-02-29','2026-03-01']
])test(`V2 Repeat editor saves ${unit || mode} and real ${source} Done applies it once`,async t=>{
  const metadata={opaque:{preserve:[0,false,null]}};
  const starting={mode:mode==='none'?'daily':'none',...metadata};
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,
    {write:true,controls:true,recurrence:starting,dueDateISO:base ?? quietDate});
  const expectedSettings=mode==='custom'?{mode,customCount:count,customUnit:unit}:{mode};
  const rewardBefore=await verifiedRewards(page);
  const persisted=await backingTask(page);
  const before=ownedTask(await owned(page));
  await openRepeatEditor(page);
  assert.equal(await repeatField(page).inputValue(),starting.mode);
  await setRepeatControls(page,mode,count,unit);
  if(base===null)await dueField(page).fill('');
  const result=await submitTaskEdit(page),expected={...expectedSettings,...metadata};
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.deepEqual(result.recurrence,expected);
  const committed=await owned(page),edited=ownedTask(committed);
  assert.deepEqual(edited,{...before,...(base===null?{dueDateISO:null}:{}),recurrence:expected,updatedAtISO:edited.updatedAtISO});
  assert.equal(committed.journal.length,1);
  assert.equal(committed.journal[0].intent.operation,repeatOperation);
  assert.deepEqual(committed.journal[0].intent.fields.recurrence,expectedSettings);
  assert.deepEqual(await verifiedRewards(page),rewardBefore);
  assert.deepEqual(await backingTask(page),persisted);
  const {page:today}=await realDoneToday(context);
  if(source==='home')await homeDoneButton(page).click();
  else await todayCheck(today).click();
  await waitOwnedReward(page,today,5,'8.0',{oneOff:mode==='none'});
  const [receipt]=await completionReceipts(page);
  assert.equal(receipt.intent.source,source);
  assert.equal(receipt.before.dueDateISO,base);
  assert.equal(receipt.after.dueDateISO,next);
  assert.equal(receipt.after.status,mode==='none'?'done':'active');
  assert.equal(receipt.after.completedAtISO,mode==='none'?receipt.completion.completedAtISO:null);
  assert.equal(receipt.after.postponedDays,mode==='none'?before.postponedDays:0);
  assert.deepEqual(receipt.after.recurrence,expected);
  await todayDone(today);
  assert.deepEqual(await completionReceipts(page),[receipt]);
  assert.deepEqual(await verifiedRewards(page),[...rewardBefore,receipt.completion]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

test('V2 Repeat editor saves the whole editor atomically and survives Week, Today, maintenance, restart, and V1 rollback',async t=>{
  const profile=await completionProfile(t);
  const baselineDue='2026-11-20';
  const metadata={opaque:{mustKeep:true}};
  const {page,context,legacyRewards}=await seedScoringReads(t,profile.context,{
    write:true,controls:true,recurrence:{mode:'weekly',...metadata},dueDateISO:baselineDue
  });
  assert.equal(await page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(
    ()=>save('repeat-fixture-score-baseline',{userInitiated:true}))),true);
  const week=await openScoringPage(context,'week.html');
  await week.locator(`#weekGrid [data-day-key="${baselineDue}"] [data-task-id="t1"]`).waitFor();
  const weekAlerts=[];
  week.on('dialog',dialog=>weekAlerts.push(dialog.message()));
  const {page:today}=await realDoneToday(context);
  const unrelated=await partOfState(page),rewards=await rewardEvidence(page),before=await owned(page);
  assert.equal(await todayTask(today).count(),0);
  await openRepeatEditor(page);
  await setRepeatControls(page,'custom',2,'week');
  await titleField(page).fill('Synthetic repeating Task');
  await dueField(page).fill(quietDate);
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  await tagsField(page).fill('repeat, migration');
  await pointsField(page).fill('12.75');
  await page.evaluate(()=>{legacyWrites.length=0;});
  const outcome=await submitTaskEdit(page);
  const settings={mode:'custom',customCount:2,customUnit:'week'};
  assert.deepEqual(outcome,{ok:true,date:quietDate,title:'Synthetic repeating Task',points:12.75,
    importance:'Critical',tags:['repeat','migration'],recurrence:{...settings,...metadata}});
  const ownedAfter=await owned(page),repeatReceipt=ownedAfter.journal[0];
  assert.equal(ownedAfter.journal.length,1);
  assert.equal(repeatReceipt.intent.operation,repeatOperation);
  const fields={recurrence:settings,dueDateISO:quietDate,title:outcome.title,points:outcome.points,importance:outcome.importance,tags:outcome.tags};
  assert.deepEqual(repeatReceipt.intent.fields,fields);
  assert.deepEqual(ownedTask(ownedAfter),{...ownedTask(before),...fields,recurrence:outcome.recurrence,updatedAtISO:repeatReceipt.after.updatedAtISO});
  assert.equal(await page.evaluate(()=>legacyWrites.some(row=>['taskpoints_v1','taskpoints_pending_task_mutations_v1'].includes(row.key))),false);
  await todayCheck(today).waitFor();
  assert.equal(await todayTask(today).locator('.today-sub').textContent(),'12.75 pts');
  await today.locator('#criticalTasksIsland[data-active="1"]').waitFor({state:'attached'});
  const shifted=week.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="t1"]`);
  await shifted.waitFor();
  assert.equal(await shifted.locator('.task-title').textContent(),outcome.title);
  await shifted.locator('button[title="Done"]').click();
  assert.match(weekAlerts.at(-1) || '',/paused for the V2-owned Task/);
  assert.deepEqual(await completionReceipts(page),[]);
  assert.deepEqual(await rewardEvidence(page),rewards);
  assert.deepEqual(await partOfState(page),unrelated);

  await page.locator('a.desktop-header-notes-link').click();await page.waitForURL('**/notes.html');
  await page.getByRole('link',{name:'Main',exact:true}).first().click();await waitHome(page);
  await saveOrdinaryHome(page);
  await page.evaluate(async()=> {
    const core=TaskPointsCore;
    core.journalTaskUpdates(['t2'],task=>{task.title='Repeat test unrelated journal';return true;});
    if(!core.flushPendingTaskMutations())throw Error('Expected journal compaction');
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
  });
  assert.deepEqual(await dates(page),{home:quietDate,legacy:baselineDue});
  assert.deepEqual((await owned(page)).journal,[repeatReceipt]);

  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');await waitHome(home);
  const weekAgain=await openScoringPage(reopened,'week.html');
  await weekAgain.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="t1"]`).waitFor();
  const {page:todayAgain}=await realDoneToday(reopened);
  await openRepeatEditor(home);
  assert.equal(await repeatField(home).inputValue(),'custom');
  assert.equal(await repeatField(home,'repeatCustomCount').inputValue(),'2');
  assert.equal(await repeatField(home,'repeatCustomUnit').inputValue(),'week');
  await editCard(home).locator('[data-task-action="task-cancel"]').click();
  await todayCheck(todayAgain).click();
  await waitOwnedReward(home,todayAgain,12.75,'15.8');
  const [completion]=await completionReceipts(home);
  assert.equal(completion.after.dueDateISO,'2026-12-02');
  assert.equal(completion.after.postponedDays,0);
  await weekTask(weekAgain).waitFor({state:'detached'});
  const nextWeek=weekAgain.locator('#weekTasksSection [data-week-nav="next"]');
  await nextWeek.click();await nextWeek.click();
  await weekAgain.locator('#weekGrid [data-day-key="2026-12-02"] [data-task-id="t1"]').waitFor();
  const previouslyEarned=await verifiedRewards(home);
  await openRepeatEditor(home);
  await setRepeatControls(home,'monthly');
  await dueField(home).fill('2026-11-23');
  const latest=await submitTaskEdit(home);
  assert.equal(latest.ok,true,JSON.stringify(latest));
  assert.deepEqual(latest.recurrence,{mode:'monthly',...metadata});
  assert.deepEqual(await verifiedRewards(home),previouslyEarned);
  assert.deepEqual(await canonicalCompletions(home),legacyRewards);
  await weekAgain.locator('#weekTasksSection [data-week-nav="prev"]').click();
  await weekAgain.locator('#weekGrid [data-day-key="2026-11-23"] [data-task-id="t1"]').waitFor();
  await weekAgain.close();
  await todayAgain.close();

  const checkpoint=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(3));
  assert.deepEqual(checkpoint.receipts.slice(0,2),[repeatReceipt,completion]);
  assert.deepEqual(checkpoint.completions,previouslyEarned);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(await rollbackLoader(fresh),checkpoint),{verified:true,checksum:checkpoint.checksum});
  const restored=await openScoringPage(fresh,'index.html');await waitHome(restored);
  const restoredTask=await backingTask(restored),current=checkpoint.snapshot.tasks.find(task=>task.id==='t1');
  assert.deepEqual(restoredTask,current);
  assert.deepEqual(restoredTask.recurrence,{mode:'monthly',...metadata});
  assert.equal(restoredTask.dueDateISO,'2026-11-23');
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...previouslyEarned]);
  assert.equal(await restored.evaluate(()=>computeTodayPoints()),15.8);
  assert.equal((await partOfState(restored)).task.title,'Repeat test unrelated journal');
  assert.equal(await restored.evaluate(()=>save('repeat-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...previouslyEarned]);
  await openRepeatEditor(restored);
  assert.equal(await repeatField(restored).inputValue(),'monthly');
  assert.equal(await editCard(restored).locator('.repeat-custom-row').isVisible(),false);
});

test('V2 Repeat editor keeps the V1 defaults and parsing, and clears custom settings when recurrence is disabled',async t=>{
  const {page}=await freshTaskOwner(t);
  const {page:legacy}=await fixture(t);
  const examples=[
    ['',undefined,{mode:'custom',customCount:1,customUnit:'day'}],
    ['0','week',{mode:'custom',customCount:1,customUnit:'week'}],
    ['-3','month',{mode:'custom',customCount:1,customUnit:'month'}],
    ['2.9','year',{mode:'custom',customCount:2,customUnit:'year'}],
    ['1e2','invalidUnit',{mode:'custom',customCount:1,customUnit:'day'}]
  ];
  for(const [count,unit,expected] of examples){
    for(const tab of [page,legacy]){
      await openRepeatEditor(tab);
      await setRepeatControls(tab,'custom',count,unit==='invalidUnit'?undefined:unit);
      if(unit==='invalidUnit')await repeatField(tab,'repeatCustomUnit').evaluate(select=>{
        select.value='invalidUnit';
        select.dispatchEvent(new Event('change',{bubbles:true}));
      });
      if(tab===page){
        assert.deepEqual((await submitTaskEdit(tab)).recurrence,expected);
      }else{
        await titleSave(tab).click();
        await tab.waitForFunction(expected=>{
          const task=TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t1');
          return JSON.stringify(task.recurrence)===JSON.stringify(expected);
        },expected);
      }
    }
  }
  assert.deepEqual((await saveRepeat(page,{mode:'none'})).recurrence,{mode:'none'});
  assert.deepEqual(ownedTask(await owned(page)).recurrence,{mode:'none'});
  await openRepeatEditor(page);
  assert.equal(await repeatField(page).inputValue(),'none');
  assert.equal(await editCard(page).locator('.repeat-custom-row').isVisible(),false);
  assert.equal(await repeatField(page,'repeatCustomCount').inputValue(),'1');
  assert.equal(await repeatField(page,'repeatCustomUnit').inputValue(),'day');
  const before=await owned(page);
  await titleSave(page).click(); // Unchanged fields have no receipt.
  await editCard(page).locator('[data-task-card-body="t1"]').waitFor();
  assert.deepEqual(await owned(page),before);
  assert.deepEqual(before.journal.map(entry=>entry.intent.fields.recurrence),
    [...examples.map(entry=>entry[2]),{mode:'none'}]);
  assert.deepEqual(await press(page),{ok:true,date:newDate});
  assert.deepEqual(ownedTask(await owned(page)).recurrence,{mode:'none'});
});

test('V2 Repeat editor refuses malformed settings and changes to opaque metadata through the transaction',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page);
  const basis={operation:repeatOperation,taskId:'t1',generation:before.meta.generation,
    expectedRevision:0,expectedTask:ownedTask(before)};
  const invalid=[
    null, {mode:'unknown'}, {mode:'daily',customCount:5}, {mode:'custom'}, {mode:'custom',customCount:'2',customUnit:'year'},
    {mode:'custom',customCount:0,customUnit:'day'}, {mode:'custom',customCount:1.5,customUnit:'day'},
    {mode:'custom',customCount:Infinity,customUnit:'month'}, {mode:'custom',customCount:2,customUnit:'fortnight'},
    {mode:'custom',customCount:2,customUnit:'day',opaque:{overwrite:true}}
  ].map(recurrence=>({recurrence}));
  for(const fields of [...invalid,{recurrence:{mode:'daily'},completedAtISO:'2026-11-18T16:00:00Z'},
    {recurrence:{mode:'daily'},dueDateISO:'2026-02-31'},{recurrence:{mode:'daily'},points:Infinity}]){
    await assert.rejects(page.evaluate(({basis,fields})=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({
      ...basis,actionId:crypto.randomUUID(),fields
    }),{basis,fields}),/invalid_owned_task_intent/);
  }
  assert.deepEqual(await owned(page),before);
});

test('V2 Repeat editor preserves a stale draft and refuses a competing tab’s newer Task revision',async t=>{
  const {page,context}=await freshTaskOwner(t);
  const peer=await openScoringPage(context,'index.html');await waitHome(peer);
  await openRepeatEditor(page);
  await setRepeatControls(page,'custom',4,'month');
  await dueField(page).fill(newDate);
  assert.equal((await saveRepeat(peer,{mode:'weekly'})).ok,true);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await page.waitForFunction(()=>TaskPointsOwnedTaskExperiment.taskView(TaskPointsHomeLiveState.getState())
    .tasks.find(row=>row.id==='t1')?.recurrence?.mode==='weekly');
  assert.equal(await repeatField(page).inputValue(),'custom');
  assert.equal(await repeatField(page,'repeatCustomCount').inputValue(),'4');
  assert.equal(await repeatField(page,'repeatCustomUnit').inputValue(),'month');
  assert.equal(await dueField(page).inputValue(),newDate);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'owned_task_stale_edit'});
  const stored=await owned(peer);
  assert.equal(stored.journal.length,1);
  assert.deepEqual(ownedTask(stored).recurrence,{mode:'weekly'});
  assert.equal(ownedTask(stored).dueDateISO,oldDate);
  await editCard(page).locator('[data-task-action="task-cancel"]').click();
  await openRepeatEditor(page);
  assert.equal(await repeatField(page).inputValue(),'weekly');
});

test('V2 Repeat editor retries a quota failure and a lost response with one receipt despite repeated Save',async t=>{
  const {page}=await freshTaskOwner(t),before=await owned(page),legacy=await backingTask(page);
  await page.evaluate(operation=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(record,...args){
      if(!window.repeatQuotaRecovered&&record?.intent?.operation===operation)
        throw new DOMException('synthetic repeat quota','QuotaExceededError');
      return add.call(this,record,...args);
    };
  },repeatOperation);
  await openRepeatEditor(page);await setRepeatControls(page,'custom',3,'week');await dueField(page).fill(newDate);
  assert.deepEqual(await submitTaskEdit(page),{ok:false,error:'synthetic repeat quota'});
  assert.deepEqual(await owned(page),before);
  assert.equal(await repeatField(page,'repeatCustomCount').inputValue(),'3');
  await page.evaluate(()=>{window.repeatQuotaRecovered=true;});
  await interruptOwnedWrite(page,'after commit');
  await page.evaluate(()=>{
    window.ownerOutcome=null;
    const save=document.querySelector('[data-task-action="task-save"][data-task-id="t1"]');
    save.click();save.click();
  });
  await page.waitForFunction(()=>window.ownerOutcome!==null);
  assert.deepEqual(await page.evaluate(()=>ownerOutcome),{ok:false,error:'synthetic readback unavailable'});
  await page.evaluate(async()=>{window.allowOwnedReadback=true;await TaskPointsOwnedTaskExperiment.refresh();});
  assert.equal(await repeatField(page).inputValue(),'custom');
  assert.equal(await repeatField(page,'repeatCustomUnit').inputValue(),'week');
  assert.equal(await dueField(page).inputValue(),newDate);
  const committed=await owned(page);
  assert.equal(committed.journal.length,1);
  assert.deepEqual((await submitTaskEdit(page)).recurrence,{mode:'custom',customCount:3,customUnit:'week'});
  assert.deepEqual(await owned(page),committed);
  assert.deepEqual(await backingTask(page),legacy);
});

for(const phase of ['before commit','after commit'])test(`V2 Repeat editor interruption ${phase} reopens with the whole Task revision or none`,async t=>{
  const profile=await completionProfile(t);
  const {page}=await fixture(t,profile.context);
  await installOwner(page);
  const before=await owned(page);
  const recurrence={mode:'custom',customCount:2,customUnit:'year'};
  await openRepeatEditor(page);await setRepeatControls(page,'custom',2,'year');
  await dueField(page).fill(newDate);await titleField(page).fill('Repeat restart Task');
  await interruptOwnedWrite(page,phase);
  await titleSave(page).click();
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  await page.close();
  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');await waitHome(home);
  const recovered=await owned(home);
  if(phase==='before commit'){
    assert.deepEqual(recovered,before);
    assert.equal((await saveRepeat(home,recurrence)).ok,true);
  } else {
    assert.equal(recovered.journal.length,1);
    assert.deepEqual(ownedTask(recovered),{...ownedTask(before),title:'Repeat restart Task',
      recurrence,dueDateISO:newDate,postponedDays:1,updatedAtISO:recovered.journal[0].after.updatedAtISO});
    await openRepeatEditor(home);
    assert.equal(await repeatField(home).inputValue(),'custom');
    assert.equal(await repeatField(home,'repeatCustomUnit').inputValue(),'year');
    await titleSave(home).click();
    await editCard(home).locator('[data-task-card-body="t1"]').waitFor();
    assert.deepEqual(await owned(home),recovered);
  }
  assert.equal((await owned(home)).journal.length,1);
  assert.equal((await backingTask(home)).dueDateISO,oldDate);
});

test('V2 Repeat editor missing receipt stops owned scheduling views, Done and rollback',async t=>{
  const {page,context,legacyRewards}=await seedScoringReads(t,undefined,{write:true,controls:true});
  const before=await backingTask(page);
  await saveRepeat(page,{mode:'weekly'});
  const receipt=(await owned(page)).journal[0];
  await page.evaluate(id=>new Promise((resolve,reject)=>{
    const open=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('mutations','readwrite');
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
      tx.objectStore('mutations').delete(id);
    };
  }),receipt.id);
  const invalid=/owned_task_journal_incomplete/;
  await assert.rejects(owned(page),invalid);
  await assert.rejects(prepareCompletion(page,'home'),invalid);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),invalid);
  await page.reload();
  await page.getByRole('status').getByText(/V2 Task unavailable.*owned_task_journal_incomplete/).waitFor();
  assert.equal(await editCard(page).count(),0);
  const week=await openScoringPage(context,'week.html');
  await week.locator('#weekGrid [data-day-key]').first().waitFor();
  assert.equal(await weekTask(week).count(),0);
  const {page:today,alerts}=await realDoneToday(context);
  await todayTask(today).getByText('Verified completion unavailable').waitFor();
  await Promise.all([today.waitForEvent('dialog'),todayCheck(today).click()]);
  assert.match(alerts.at(-1) || '',/could not be confirmed/);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.deepEqual(await backingTask(page),before);
});

const withTaskCreation = (t,context)=>seedScoringReads(t,context,{write:true,controls:true,create:true});
const createReceipts = async page=>(await owned(page)).journal.filter(row=>row.type==='home-task-create');
const taskCard = (page,id)=>page.locator(`#taskList .task-priority-card[data-task-id="${id}"]`);
const addButton = page=>page.locator('#addTaskModal #addBtn');
const createDraft = (title,changes={})=>({title,importance:'Medium',dueDateISO:null,
  points:0,recurrence:{mode:'none'},tags:[],...changes});
const pendingCreates = page=>page.evaluate(()=>Object.keys(localStorage)
  .filter(key=>key.startsWith(TaskPointsCore.ISOLATED_TASK_CREATE_PENDING_PREFIX))
  .map(key=>[key,JSON.parse(localStorage.getItem(key))]));
const directCreate = (page,intent)=>page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTaskCreation(intent),intent);
const putCreateForm = async (page,{title,due,points,importance,repeat,count,unit,tags,quickDue}={})=>{
  await page.locator('#openAddTaskBtn').click();
  if(title!==undefined)await page.locator('#titleInput').fill(title);
  if(due!==undefined)await page.locator('#dueDateInput').fill(due);
  if(points!==undefined)await page.locator('#pointsInput').fill(points);
  if(importance)await page.locator('#importanceInput').selectOption(importance);
  if(repeat)await page.locator('#repeatInput').selectOption(repeat);
  if(count!==undefined)await page.locator('#repeatCustomCount').fill(count);
  if(unit)await page.locator('#repeatCustomUnit').selectOption(unit);
  if(tags!==undefined)await page.locator('#tagsInput').fill(tags);
  if(quickDue)await page.locator(quickDue).click();
};
async function saveCreateForm(page){
  await addButton(page).click();
  await page.locator('#addTaskModal').waitFor({state:'hidden'});
  const result = await page.evaluate(()=>window.ownerOutcome);
  assert.equal(result?.ok,true,JSON.stringify(result));
  return result.taskId;
}
async function expandCreated(page,id){
  const card=taskCard(page,id);
  const body=card.locator(`[data-task-card-body="${id}"]`);
  if(await body.getAttribute('aria-expanded')==='false')await body.click();
  return card;
}
async function openCreatedEditor(page,id){
  await (await expandCreated(page,id)).locator('[data-task-action="edit"]').click();
  return taskCard(page,id);
}
async function assertCreationOutsideV1(page,ids){
  assert.deepEqual(await page.evaluate(ids=>{
    const {tasks,completions}=TaskPointsCore.readTaskPointsStoredState();
    const journal=TaskPointsCore.readPendingTaskMutations().record;
    return [...tasks,...journal.tasks].filter(row=>ids.includes(row.id))
      .concat([...completions,...journal.completionUpserts].filter(row=>ids.includes(row.taskId)));
  },ids),[]);
}

test('V2 Home Add Task uses the real form, all fields and note navigation, Done, scoring, restart and fresh V1 rollback',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await withTaskCreation(t,profile.context);
  const today=await openScoringPage(context,'today.html');
  const week=await openScoringPage(context,'week.html');
  const before=await partOfState(page);
  assert.ok(before.inbox);
  const checkInbox = async (tab,stage)=>assert.deepEqual((await inboxState(tab)).effective,before.inbox,stage);
  assert.equal(await page.evaluate(()=>typeof TaskPointsCore.getTaskCreateFastPathStatus),'function');
  await putCreateForm(page,{title:'   Synthetic New Recurring Task   ',importance:'Critical',repeat:'custom',
    count:'2.9',unit:'day',points:'12.75',tags:' trial , , next , trial ',
    quickDue:'#addTaskQuickDueRow .addTaskTodayBtn:not(#quickDueTomorrowBtn)'});
  const id=await saveCreateForm(page);
  const [created]=await createReceipts(page);
  assert.equal(created.taskId,id);
  assert.ok(id.startsWith('v2-task-') && id!=='t1');
  assert.deepEqual(created.intent.fields,createDraft('Synthetic New Recurring Task',{importance:'Critical',dueDateISO:quietDate,
    points:12.75,recurrence:{mode:'custom',customCount:2,customUnit:'day'},tags:['trial','next','trial']}));
  assert.equal(created.after.originalDueDateISO,quietDate);
  assert.equal(created.after.createdAtISO,created.after.updatedAtISO);
  assert.equal(created.after.postponedDays,0);
  assert.deepEqual(created.after.skills,[]);
  assert.deepEqual(created.after.skipDates,[]);
  assert.equal(created.after.status,'active');
  assert.equal(await page.evaluate(()=>TaskPointsCore.getTaskCreateFastPathStatus().fastPathHits),0);
  await assertCreationOutsideV1(page,[id]);
  await checkInbox(page,'after Task creation');
  await taskCard(page,id).locator('.task-title').filter({hasText:'Synthetic New Recurring Task'}).waitFor();
  const mobile=await context.newPage();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await mobile.goto(origin+prefix+'index.html');
  await mobile.locator('#criticalTasksIsland[data-active="1"]').waitFor({state:'attached'});
  await mobile.close();
  await checkInbox(page,'after Critical Tasks startup');
  await todayTask(today,id).waitFor();
  await week.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="${id}"]`).waitFor();

  // Save every previously migrated field on a Task without a V1 backing row.
  let editor=await openCreatedEditor(page,id);
  await editor.locator('[data-field="title"]').fill('Synthetic edited recurring Task');
  await editor.locator('[data-field="importance"]').selectOption('High');
  await editor.locator('[data-field="tags"]').fill('new, edited');
  await editor.locator('[data-field="points"]').fill('9.25');
  await editor.locator('[data-field="due"]').fill('2026-11-17');
  await editor.locator('[data-field="repeat"]').selectOption('daily');
  await editor.locator('[data-task-action="task-save"]').click();
  await taskCard(page,id).locator('.task-title').filter({hasText:'Synthetic edited recurring Task'}).waitFor();
  await checkInbox(page,'after edit Save');
  assert.deepEqual((await owned(page)).journal.at(-1).intent.fields,{title:'Synthetic edited recurring Task',
    dueDateISO:'2026-11-17',importance:'High',tags:['new','edited'],points:9.25,recurrence:{mode:'daily'}});
  await (await expandCreated(page,id)).locator('[data-task-action="bump"]').click();
  await page.waitForFunction(id=>window.ownerOutcome?.ok && document.querySelector(`[data-task-id="${id}"] .task-meta-line`)
    && ownerOutcome.date==='2026-11-18',id);
  await checkInbox(page,'after +1 Day');
  const activeToday=structuredClone(cleanedTodayList);
  activeToday.tasksByDay[quietDate]=['t2',id];
  activeToday.orderByDay[quietDate].push('task:'+id);
  await writeTodayFixture(page,JSON.stringify(activeToday));
  await checkInbox(page,'after Today list setup');
  await todayTask(today,id).locator('.today-check').click();
  await todayTask(today,id).and(today.locator('.is-done')).waitFor();
  await page.waitForFunction(id=>document.querySelector(`#taskList [data-task-id="${id}"] [aria-label="Done today"]`)?.disabled,id);
  const recurring = (await completionReceipts(page)).find(row=>row.taskId===id);
  assert.equal(recurring.intent.source,'today');
  assert.equal(recurring.completion.points,9.25);
  assert.equal(recurring.after.dueDateISO,'2026-11-19');
  assert.equal(recurring.after.postponedDays,0);
  await checkInbox(page,'after Today Done');
  await week.locator(`#weekGrid [data-day-key="2026-11-19"] [data-task-id="${id}"]`).waitFor();

  await putCreateForm(page,{title:'Synthetic New One-off Task',due:quietDate,points:'-2.5'});
  const oneOffId=await saveCreateForm(page);
  await checkInbox(page,'after second Task creation');
  await taskCard(page,oneOffId).locator('[data-task-action="complete"]').click();
  await todayTask(today,oneOffId).and(today.locator('.is-done')).waitFor();
  await waitTodayBytes(page,JSON.stringify(cleanedTodayList));
  const completion = (await completionReceipts(page)).find(row=>row.taskId===oneOffId);
  assert.equal(completion.intent.source,'home');
  assert.equal(completion.completion.points,-2.5);
  assert.equal(completion.after.status,'done');
  await assertCreationOutsideV1(page,[id,oneOffId]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  const rewards=await verifiedRewards(page);
  assert.deepEqual(rewards.slice(-2),[recurring.completion,completion.completion]);
  assert.equal((await scoresFromCore(page)).totals[quietDate],9.75);
  await checkInbox(page,'after both completion controls');
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal((await scoresFromCore(game)).totals[quietDate],9.75);
  await checkInbox(game,'after Game startup');
  await today.close();await week.close();await game.close();
  const matchups=await openScoringPage(context,'matchups.html');
  const sync=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=sync.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await sync.click();
  await matchups.waitForFunction(()=>{
    const s=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    return s.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===9.75;
  });
  await checkInbox(matchups,'after Matchups scoring');
  await matchups.close();

  // An unrelated pending edit must survive compaction and rollback.
  await page.evaluate(()=>{
    const t=TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t2');
    TaskPointsCore.journalTaskMutation({task:{...t,unknownCreateWitness:{keep:true}}});
    if (!TaskPointsCore.flushPendingTaskMutations()) throw Error('Expected unrelated Task compaction');
  });
  await checkInbox(page,'after unrelated Task compaction');
  await page.reload();await waitHome(page);
  await saveOrdinaryHome(page);
  await checkInbox(page,'after ordinary save');
  await page.evaluate(async()=>{
    TaskPointsCore.queuePhase5CVerifiedSecondaryWrite();
    await TaskPointsCore.flushPhase5CVerifiedSecondaryWrites();
  });
  await checkInbox(page,'after maintenance');
  await page.locator('a.desktop-header-notes-link').click();await page.waitForURL('**/notes.html');
  await page.getByRole('link',{name:'Main',exact:true}).first().click();
  await taskCard(page,id).waitFor();
  await page.reload();
  await taskCard(page,id).waitFor();
  await checkInbox(page,'after Notes navigation and reload');
  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');
  await taskCard(home,id).locator('.task-title').filter({hasText:'Synthetic edited recurring Task'}).waitFor();
  assert.deepEqual(await verifiedRewards(home),rewards);
  await assertCreationOutsideV1(home,[id,oneOffId]);
  assert.deepEqual((await partOfState(home)).image,before.image);
  await checkInbox(home,'after Chromium restart');
  const revision=(await owned(home)).meta.revision;
  const backup = await home.evaluate(()=>{
    const key='taskpoints_backup_prev3';
    const raw=JSON.stringify({timestamp:new Date().toISOString(),reason:'synthetic Add Task rollback fixture',
      storageKey:TaskPointsCore.STORAGE_KEY,state:TaskPointsCore.readTaskPointsStoredState()});
    localStorage.setItem(key,raw);
    return [key,raw];
  });
  const checkpoint=await home.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  assert.deepEqual(checkpoint.expected.inboxMessages.find(row=>row.id===inboxEventId),before.inbox,'in detached checkpoint');
  assert.equal(checkpoint.snapshot.tasks.filter(row=>[id,oneOffId].includes(row.id)).length,2);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),backup[0]),backup[1]);
  const restored=await openScoringPage(fresh,'index.html');
  await taskCard(restored,id).waitFor();
  await checkInbox(restored,'after fresh V1 startup');
  const restoredState=await restored.evaluate(()=>TaskPointsCore.readTaskPointsStoredState());
  assert.deepEqual(restoredState.tasks.find(row=>row.id===id),recurring.after);
  assert.deepEqual(restoredState.tasks.find(row=>row.id===oneOffId),completion.after);
  assert.deepEqual(restoredState.tasks.find(row=>row.id==='t2').unknownCreateWitness,{keep:true});
  assert.deepEqual(restoredState.completions,[...legacyRewards,...rewards]);
  assert.equal((await scoresFromCore(restored)).totals[quietDate],9.75);
  assert.equal(await restored.evaluate(()=>save('create-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(restored),[...legacyRewards,...rewards]);
  const after=await partOfState(restored);
  for(const key of ['habit','game','gold','inbox','flex','projects','notes','quarantine','image','unknownRaw','unknownTask'])
    assert.deepEqual(after[key],before[key],key);
});

test('V2 Home Add Task preserves blank-title validation, form defaults, weekdays and normal V1 creation',async t=>{
  const {page}=await withTaskCreation(t);
  const alerts=[];page.on('dialog',dialog=>alerts.push(dialog.message()));
  await putCreateForm(page,{title:'   '});
  await addButton(page).click();
  assert.equal(alerts.at(-1),'Enter a task name');
  assert.deepEqual(await createReceipts(page),[]);
  assert.deepEqual(await pendingCreates(page),[]);
  await page.locator('#titleInput').fill('Synthetic Default Task');
  const defaultId=await saveCreateForm(page);
  assert.deepEqual((await createReceipts(page))[0].intent.fields,createDraft('Synthetic Default Task'));
  assert.equal((await createReceipts(page))[0].after.originalDueDateISO,null);
  await putCreateForm(page,{title:'Synthetic Weekday Task',due:'2026-11-13',repeat:'weekdays'});
  const weekday=await saveCreateForm(page);
  assert.deepEqual((await createReceipts(page))[1].after.recurrence,{mode:'everyWeekday'});
  await taskCard(page,weekday).locator('[data-task-action="complete"]').click();
  await page.waitForFunction(async id=>(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks())
    .journal.some(row=>row.taskId===id && row.completion),weekday);
  assert.equal((await completionReceipts(page)).find(row=>row.taskId===weekday).after.dueDateISO,'2026-11-16');
  await assertCreationOutsideV1(page,[defaultId,weekday]);
  const {page:legacy}=await fixture(t);
  await putCreateForm(legacy,{title:'Synthetic Normal V1 Add Task',repeat:'weekdays',points:'3.75'});
  await addButton(legacy).click();
  await legacy.locator('#addTaskModal').waitFor({state:'hidden'});

  // The baseline full-Home fixture renders this V1 add in live memory but
  // does not persist it. Assert the existing route and fields independently
  // of that known fixture behavior. The fast-path unit suite tests persistence.
  const v1=await legacy.evaluate(()=>TaskPointsHomeLiveState.getState().tasks.find(row=>row.title==='Synthetic Normal V1 Add Task'));
  assert.ok(v1);
  assert.deepEqual(await pendingCreates(legacy),[]);
  await assert.rejects(owned(legacy),/isolated_task_fixture_not_ready/);
  assert.equal(v1.points,3.75);
  assert.deepEqual(v1.recurrence,{mode:'weekdays'});
  assert.equal(v1.id.startsWith('v2-task-'),false);
});

test('V2 Home Add Task keeps two simultaneous intentional same-name submissions and suppresses repeat taps',async t=>{
  const {page,context}=await withTaskCreation(t);
  const peer=await openScoringPage(context,'index.html');await waitHome(peer);
  await Promise.all([page,peer].map(tab=>putCreateForm(tab,{title:'Synthetic Same Name'})));
  for(const tab of [page,peer])await tab.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskCreation;
    runtime.commitIsolatedOwnedTaskCreation=intent=>new Promise(resolve=>{
      window.createIntent=intent;
      window.releaseCreate=()=>{runtime.commitIsolatedOwnedTaskCreation=commit;resolve(commit(intent));};
    });
  });
  await Promise.all([page,peer].map(async tab=>{
    await addButton(tab).click();
    await tab.waitForFunction(()=>window.createIntent);
    await tab.evaluate(()=>{for(let i=0;i<8;i++) document.getElementById('addBtn').click();});
  }));
  assert.equal((await pendingCreates(page)).length,2);
  assert.deepEqual(await createReceipts(page),[]);
  await Promise.all([page,peer].map(tab=>tab.evaluate(()=>{releaseCreate();})));
  await Promise.all([page,peer].map(tab=>tab.locator('#addTaskModal').waitFor({state:'hidden'})));
  const receipts=await createReceipts(page);
  assert.equal(receipts.length,2);
  assert.equal(new Set(receipts.map(row=>row.taskId)).size,2);
  assert.ok(receipts.every(row=>row.after.title==='Synthetic Same Name'));
  assert.deepEqual(await Promise.all(receipts.map(receipt=>directCreate(peer,receipt.intent))),
    receipts.map(receipt=>({confirmedDurable:true,replayed:true,receipt})));
  assert.deepEqual(await pendingCreates(page),[]);
  await assertCreationOutsideV1(page,receipts.map(row=>row.taskId));
});

test('V2 Home Add Task refuses collisions and concurrently replays the same identity exactly once',async t=>{
  const {page,context}=await withTaskCreation(t);
  const peer=await openScoringPage(context,'index.html');await waitHome(peer);
  const before=await owned(page),intent={actionId:'4ac4391d-87e3-4bc9-a9a7-2ebfad25d415',
    taskId:'v2-task-32607f1b-c221-49cb-a8a6-15309c6adccb',generation:before.meta.generation,
    fields:createDraft('Synthetic ID collision')};
  const id=intent.taskId;
  await assert.rejects(page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),id),/task_outside_home_ownership/);
  await page.evaluate(id=>TaskPointsCore.journalTaskMutation({task:{id,title:'Synthetic unexpected legacy UUID',status:'trashed'}}),id);
  const legacyJournal=await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw);
  await assert.rejects(directCreate(page,intent),/owned_task_create_id_conflict/);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw),legacyJournal);
  const working={...intent,actionId:'4ac4391d-87e3-4bc9-a9a7-2ebfad25d416',
    taskId:'v2-task-32607f1b-c221-49cb-a8a6-15309c6adcdd'};
  const results=await Promise.all([directCreate(page,working),directCreate(peer,working)]);
  assert.equal(results.filter(row=>row.replayed).length,1);
  assert.deepEqual(results[0].receipt,results[1].receipt);
  const [result]=results;
  const replayOnly=(page,intent)=>page.evaluate(intent=>TaskPointsStateRuntimeV2
    .commitIsolatedOwnedTaskCreation(intent,{replayOnly:true}),intent);
  assert.deepEqual(await replayOnly(peer,working),{confirmedDurable:true,replayed:true,receipt:result.receipt});
  await assert.rejects(replayOnly(page,{...working,actionId:'4ac4391d-87e3-4bc9-a9a7-2ebfad25d417'}),
    /owned_task_create_pending_draft_missing/);
  await assert.rejects(directCreate(page,{...working,actionId:'4ac4391d-87e3-4bc9-a9a7-2ebfad25d417'}),
    /owned_task_create_id_conflict/);
  await assert.rejects(directCreate(page,{...working,fields:{...working.fields,points:15}}),/owned_task_action_id_conflict/);
  const snapshot=await owned(page);
  assert.equal(snapshot.meta.revision,1);
  assert.equal(snapshot.journal[0].taskId,result.receipt.taskId);
  assert.ok(snapshot.ownedIds.includes(result.receipt.taskId));
  assert.ok(!snapshot.ownedIds.includes(id));
});

test('V2 Home Add Task keeps the original draft across quota, transaction abort and a lost response',async t=>{
  const {page}=await withTaskCreation(t);
  const alerts=[];page.on('dialog',dialog=>alerts.push(dialog.message()));
  await putCreateForm(page,{title:'Synthetic Retry Task',due:quietDate,points:'0'});
  await page.evaluate(()=>{window.failOwnedCreateDraft=true;});
  await addButton(page).click();
  await page.waitForFunction(()=>window.ownerOutcome?.ok===false);
  assert.match(alerts.at(-1),/draft quota/);
  assert.deepEqual(await pendingCreates(page),[]);
  assert.deepEqual(await createReceipts(page),[]);
  assert.equal(await page.locator('#titleInput').inputValue(),'Synthetic Retry Task');
  await page.evaluate(()=>{
    window.failOwnedCreateDraft=false;
    const original=IDBObjectStore.prototype.add;
    let remaining=2;
    IDBObjectStore.prototype.add=function(value,...args){
      if(this.name==='mutations' && value.type==='home-task-create' && remaining){
        if(remaining--===2)throw new DOMException('Synthetic transaction quota','QuotaExceededError');
        this.transaction.abort();
        throw new DOMException('Synthetic transaction abort','AbortError');
      }
      return original.call(this,value,...args);
    };
  });
  await addButton(page).click();
  await page.waitForFunction(()=>window.ownerOutcome?.error==='Synthetic transaction quota');
  const draft=await pendingCreates(page);
  assert.equal(draft.length,1);
  assert.deepEqual(await createReceipts(page),[]);
  assert.equal(await addButton(page).textContent(),'Retry Add Task');
  await addButton(page).click();
  await page.waitForFunction(()=>window.ownerOutcome?.error==='Synthetic transaction abort');
  assert.deepEqual(await pendingCreates(page),draft);
  assert.deepEqual(await createReceipts(page),[]);
  await page.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2, original=runtime.commitIsolatedOwnedTaskCreation;
    runtime.commitIsolatedOwnedTaskCreation=async intent=>{
      runtime.commitIsolatedOwnedTaskCreation=original;
      window.lostCreate=(await original(intent)).receipt;
      throw Error('Synthetic response lost');
    };
  });
  await addButton(page).click();
  await page.waitForFunction(()=>window.ownerOutcome?.error==='Synthetic response lost');
  const [receipt]=await createReceipts(page);
  assert.equal(receipt.intent.actionId,draft[0][1].intent.actionId);
  assert.deepEqual(await pendingCreates(page),draft);
  assert.equal(await saveCreateForm(page),receipt.taskId);
  assert.equal(await page.evaluate(()=>ownerOutcome.replayed),true);
  assert.deepEqual(await createReceipts(page),[receipt]);
  assert.deepEqual(await pendingCreates(page),[]);
  await assertCreationOutsideV1(page,[receipt.taskId]);
});

for(const phase of ['before commit','after commit'])test(`V2 Home Add Task resumes a Chromium interruption ${phase} with the exact draft and one receipt`,async t=>{
  const profile=await completionProfile(t);
  const {page}=await withTaskCreation(t,profile.context);
  await putCreateForm(page,{title:'Synthetic Interrupted Add',points:'-1.75',repeat:'custom',count:'',unit:'week'});
  await interruptOwnedWrite(page,phase);
  await addButton(page).click();
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  const draft=await pendingCreates(page);
  assert.equal(draft.length,1);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  assert.deepEqual(draft[0][1].intent.fields.recurrence,{mode:'custom',customCount:1,customUnit:'week'});
  const reloaded=await profile.restart();
  const home=await openScoringPage(reloaded,'index.html');await waitHome(home);
  assert.deepEqual(await pendingCreates(home),draft);
  assert.equal((await createReceipts(home)).length,phase==='after commit'?1:0);
  const revision=(await owned(home)).meta.revision;
  await assert.rejects(home.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision),
    /rollback_pending_task_create_requires_recovery/);
  await putCreateForm(home);
  assert.equal(await home.locator('#titleInput').inputValue(),'Synthetic Interrupted Add');
  assert.equal(await addButton(home).textContent(),'Retry Add Task');
  const id=await saveCreateForm(home);
  assert.equal(id,draft[0][1].intent.taskId);
  assert.deepEqual((await createReceipts(home)).map(row=>row.taskId),[id]);
  await assertCreationOutsideV1(home,[id]);
});

test('V2 Home Add Task withholds a corrupted creation receipt and refuses replay, Done and rollback',async t=>{
  const {page,context}=await withTaskCreation(t);
  await putCreateForm(page,{title:'Synthetic unverified creation',due:quietDate,points:'17'});
  const id=await saveCreateForm(page);
  const [receipt]=await createReceipts(page);
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const req=indexedDB.open('taskpoints_state_v2');
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('mutations','readwrite');
      tx.objectStore('mutations').put({...receipt,after:{...receipt.after,title:'Synthetic corrupt receipt'}});
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
    };
  }),receipt);
  await assert.rejects(directCreate(page,receipt.intent),/owned_task_create_receipt_conflict/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/owned_task_create_receipt_conflict/);
  await assert.rejects(page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),id),
    /owned_task_create_receipt_conflict/);
  await page.reload();
  await page.getByRole('status').filter({hasText:'owned_task_create_receipt_conflict'}).waitFor();
  assert.equal(await taskCard(page,id).count(),0);
  const today=await openScoringPage(context,'today.html');
  assert.equal(await todayTask(today,id).count(),0);
  assert.equal(await today.evaluate(id=>Boolean(TaskPointsCore.getLegacyTaskCompletionHold(id)),id),true);
  await assertCreationOutsideV1(page,[id]);
});

const trashClock=quietDate+'T17:00:00.000Z';
const setTrashClock=(page,ms=0)=>page.clock.setFixedTime(new Date(Date.parse(trashClock)+ms));
const seedTrash = async (t,context,options={})=>{
  const result=await seedScoringReads(t,context,{write:true,controls:true,dueDateISO:quietDate,...options});
  await setTrashClock(result.page);
  return result;
};
const trashReceipts=async page=>(await owned(page)).journal.filter(row=>row.type==='isolated-task-trash');
const trashUndo=(page,id)=>page.locator(`[data-owned-trash*="-${id}-"]`).getByRole('button',{name:'Undo',exact:true});
const trashListing=(page,title)=>page.locator('#trashList .glass').filter({hasText:title});
const trashedTask=async (page,id)=> (await owned(page)).tasks.find(row=>row.id===id);
const trashCommit=(page,intent)=>page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTaskTrash(intent),intent);
const deleteIntent=async (page,id)=>{
  const snap=await owned(page);
  return {operation:'home-move-to-trash',taskId:id,generation:snap.meta.generation,
    expectedRevision:snap.rows.find(row=>row.id===id).ownerRevision};
};
const undoIntent=deletion=>({operation:'home-undo-trash',taskId:deletion.taskId,generation:deletion.generation,
  expectedRevision:deletion.revision,deletionId:deletion.id});
async function clickTaskDelete(page,id,{accept=true,editing=false}={}){
  const card=taskCard(page,id);
  const group=card.locator('xpath=ancestor::section[contains(@class,"task-date-group")][1]').locator('.task-date-group-header');
  if(await group.getAttribute('aria-expanded')==='false')await group.click();
  if(!editing)await expandCreated(page,id);
  const control=card.locator(`[data-task-action="${editing?'task-delete':'delete'}"]`);
  await control.waitFor();
  await page.evaluate(()=>{window.ownerOutcome=null;});
  const response=page.waitForEvent('dialog');
  const click=control.click();
  const dialog=await response;
  assert.equal(dialog.type(),'confirm');
  assert.equal(dialog.message(),'Move this task to Trash?');
  if(accept)await dialog.accept();
  else await dialog.dismiss();
  await click;
}
async function useUndo(page,id){
  await page.evaluate(()=>{window.ownerOutcome=null;});
  await trashUndo(page,id).click();
  await page.waitForFunction(()=>window.ownerOutcome?.ok===true);
}

test('V2 Home Trash and Undo use the real controls and refresh open Home, Today, Critical, Week and Trash views',async t=>{
  const {page,context,legacyRewards}=await seedTrash(t);
  // The ordinary fixture dismisses dialogs. This test owns each confirmation.
  page.removeAllListeners('dialog');
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  assert.equal((await submitTaskEdit(page)).importance,'Critical');
  const peer=await openScoringPage(context,'index.html');
  const today=await openScoringPage(context,'today.html');
  const week=await openScoringPage(context,'week.html');
  const trash=await openScoringPage(context,'trash.html');
  await today.setViewportSize({width:390,height:844});
  await today.reload();
  const critical=today.locator('#criticalTasksIsland[data-active="1"]');
  await critical.waitFor({state:'attached'});
  await todayTask(today).waitFor();
  const scheduled=week.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="t1"]`);
  await scheduled.waitFor();
  const original=structuredClone(cleanedTodayList);
  original.tasksByDay[quietDate]=['t2','t1'];
  original.orderByDay[quietDate].push('task:t1');
  await writeTodayFixture(page,JSON.stringify(original));

  await clickTaskDelete(page,'t1',{accept:false});
  assert.deepEqual(await trashReceipts(page),[]);
  const before=await trashedTask(page,'t1');
  const rewards=await verifiedRewards(page);
  const totals=(await scoresFromCore(page)).totals;
  const preservation=await partOfState(page);
  await clickTaskDelete(page,'t1');
  await trashUndo(page,'t1').waitFor();
  assert.equal(await trashUndo(page,'t1').count(),1);
  await taskCard(peer,'t1').waitFor({state:'detached'});
  await todayTask(today).waitFor({state:'detached'});
  await critical.waitFor({state:'detached'});
  await scheduled.waitFor({state:'detached'});
  await trashListing(trash,before.title).waitFor();
  await waitTodayBytes(today,JSON.stringify(cleanedTodayList));
  const [deletion]=await trashReceipts(page);
  assert.deepEqual(deletion.before,before);
  assert.deepEqual(deletion.after,{...before,prevStatus:'active',status:'trashed',
    deletedAt:trashClock,deletedAtISO:trashClock,deletedFrom:'TasksScreen',updatedAtISO:trashClock});
  assert.deepEqual(await verifiedRewards(page),rewards);
  assert.deepEqual((await scoresFromCore(page)).totals,totals);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.equal((await backingTask(page)).status,'active');
  assert.deepEqual(await partOfState(page),preservation);
  const confirmation=trash.waitForEvent('dialog');
  await trashListing(trash,before.title).getByRole('button',{name:'Delete Forever',exact:true}).click();
  assert.equal((await confirmation).message(),'Delete forever? This cannot be undone.');
  assert.deepEqual(await trashReceipts(page),[deletion]);

  await useUndo(peer,'t1');
  await taskCard(page,'t1').waitFor();
  await todayTask(today).waitFor();
  await critical.waitFor({state:'attached'});
  await scheduled.waitFor();
  await trashListing(trash,before.title).waitFor({state:'detached'});
  const [,undo]=await trashReceipts(page);
  assert.equal(undo.intent.deletionId,deletion.id);
  assert.deepEqual(undo.after,{...before,prevStatus:null,deletedAt:null,deletedAtISO:null,deletedFrom:null,updatedAtISO:trashClock});
  assert.equal((await owned(page)).tasks.filter(row=>row.id==='t1').length,1);
  assert.deepEqual(await verifiedRewards(page),rewards);
  assert.deepEqual((await scoresFromCore(page)).totals,totals);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.deepEqual(await partOfState(page),preservation);
});

test('V2 Home Trash rolls back a deleted created Task and a restored original Task with historical rewards',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await seedTrash(t,profile.context,{create:true});
  const before=await partOfState(page);
  await putCreateForm(page,{title:'Synthetic Recurring To Trash',repeat:'daily',due:quietDate,points:'9.25'});
  const created=await saveCreateForm(page);
  await taskCard(page,created).locator('[data-task-action="complete"]').click();
  await page.waitForFunction(async id=>(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks())
    .journal.some(row=>row.taskId===id && row.completion),created);
  const rewards=await verifiedRewards(page);
  assert.equal(rewards.find(row=>row.taskId===created).points,9.25);
  page.removeAllListeners('dialog');
  await clickTaskDelete(page,'t1');
  await useUndo(page,'t1');
  await setTrashClock(page,1000);
  await clickTaskDelete(page,created);
  await trashUndo(page,created).waitFor();
  await taskCard(page,created).waitFor({state:'detached'});
  await assertCreationOutsideV1(page,[created]);
  const deleted=await trashedTask(page,created);
  const restored=await trashedTask(page,'t1');
  assert.equal(deleted.status,'trashed');
  assert.equal(restored.status,'active');
  // Settle Matchups through its verified writer before a non-scoring save.
  const matchups=await openScoringPage(context,'matchups.html');
  const sync=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=sync.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await sync.click();
  await matchups.waitForFunction(()=>{
    const state=TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    return state.matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===12.25;
  });
  await matchups.close();
  await page.reload();
  await waitHome(page);
  assert.equal(await taskCard(page,created).count(),0);
  await saveOrdinaryHome(page);
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');
  await setTrashClock(home,5500);
  await taskCard(home,'t1').waitFor();
  assert.equal(await taskCard(home,created).count(),0);
  assert.equal(await trashUndo(home,created).count(),0);
  assert.deepEqual(await verifiedRewards(home),rewards);
  assert.equal((await scoresFromCore(home)).totals[quietDate],12.25);

  const trashedList=structuredClone(cleanedTodayList);
  trashedList.tasksByDay[quietDate]=['t2',created];
  trashedList.orderByDay[quietDate].push('task:'+created);
  // Keep an unfinished cleanup in the exact detached source, as after an
  // interruption. Production-style storage changes are not used here.
  const checkpoint=await home.evaluate(async ({key,list})=>{
    const revision=(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks()).meta.revision;
    localStorage.setItem(key,list);
    const runtime=TaskPointsStateRuntimeV2,read=runtime.readIsolatedTaskScoring;
    runtime.readIsolatedTaskScoring=()=>Promise.reject(Error('synthetic interrupted Today cleanup'));
    try { return await runtime.prepareIsolatedTaskRollback(revision); }
    finally { runtime.readIsolatedTaskScoring=read; }
  },{key:todayKey,list:JSON.stringify(trashedList)});
  assert.deepEqual(JSON.parse(checkpoint.todayAfterTrash),cleanedTodayList);
  assert.equal(new Map(checkpoint.currentLegacySource).get(todayKey),JSON.stringify(trashedList));
  assert.deepEqual(checkpoint.completions,rewards);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  assert.equal(await todayBytes(loader),JSON.stringify(cleanedTodayList));
  const v1=await openScoringPage(fresh,'index.html');
  await taskCard(v1,'t1').waitFor();
  assert.equal(await taskCard(v1,created).count(),0);
  const v1Tasks=await v1.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks);
  assert.deepEqual(v1Tasks.filter(row=>row.id===created),[deleted]);
  assert.deepEqual(v1Tasks.filter(row=>row.id==='t1'),[restored]);
  const v1Trash=await openScoringPage(fresh,'trash.html');
  await trashListing(v1Trash,deleted.title).waitFor();
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...rewards]);
  assert.equal((await scoresFromCore(v1)).totals[quietDate],12.25);
  assert.equal(await v1.evaluate(()=>save('trash-rollback',{userInitiated:true})),true);
  const after=await partOfState(v1);
  // The legacy save may materialize this nullable Habit metadata default.
  assert.deepEqual({updatedAtISO:null,...after.habit},{updatedAtISO:null,...before.habit});
  for(const key of ['inbox','game','gold','flex','projects','notes','image','unknownTask','unknownRaw','quarantine'])
    assert.deepEqual(after[key],before[key],key);
});

test('V2 Home Trash resolves competing Delete, Edit, Done and Undo requests against one Task revision',async t=>{
  const {page,context}=await seedTrash(t);
  const peer=await openScoringPage(context,'index.html');
  const today=await openScoringPage(context,'today.html');
  await setTrashClock(peer);await setTrashClock(today);
  const start=await deleteIntent(page,'t1');
  const original=await trashedTask(page,'t1');
  const staleEdit={operation:'home-task-title-edit',actionId:'synthetic-pending-edit',taskId:'t1',
    generation:start.generation,expectedRevision:start.expectedRevision,expectedTask:original,title:'Competing editor'};
  const done=await prepareCompletion(today,'today');
  const outcomes=await Promise.allSettled([
    trashCommit(page,start),trashCommit(peer,start),
    peer.evaluate(i=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask(i),staleEdit),commitCompletion(today,done)
  ]);
  const snapshot=await owned(page);
  assert.equal(snapshot.meta.revision,1);
  assert.equal(snapshot.journal.length,1);
  const winner=snapshot.journal[0];
  if(winner.type==='isolated-task-trash'){
    const deletes=outcomes.slice(0,2).map(row=>row.value);
    assert.deepEqual(deletes.map(row=>row.receipt),[winner,winner]);
    assert.equal(deletes.filter(row=>row.replayed).length,1);
    assert.ok(outcomes.slice(2).every(row=>row.status==='rejected'));
  } else {
    assert.equal(outcomes.filter(row=>row.status==='fulfilled').length,1);
    await trashCommit(page,await deleteIntent(page,'t1'));
  }
  const deletion=(await trashReceipts(page))[0];
  const staleDone=await prepareCompletion(today,'today');
  if(staleDone.expectedRevision===deletion.revision)
    await assert.rejects(commitCompletion(today,staleDone),/invalid_owned_completion_task_or_day|already_awarded/);
  const tombstone=await trashedTask(page,'t1');
  const forbidden={...staleEdit,actionId:'synthetic-edit-trashed',expectedRevision:deletion.revision,expectedTask:tombstone};
  await assert.rejects(peer.evaluate(i=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask(i),forbidden),/owned_task_already_trashed/);
  const bump=await peer.evaluate(i=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({...i,operation:'home-plus-one-day',
    actionId:'synthetic-bump-trashed',mutate:()=>true}).then(()=>null,error=>error.message),forbidden);
  assert.equal(bump,'owned_task_already_trashed');
  const undo=undoIntent(deletion);
  const retries=await Promise.all([trashCommit(page,undo),trashCommit(peer,undo)]);
  assert.equal(retries.filter(row=>row.replayed).length,1);
  assert.deepEqual(retries[0].receipt,retries[1].receipt);
  await trashCommit(peer,await deleteIntent(peer,'t1'));
  const after=await owned(page);
  assert.equal((await trashCommit(page,undo)).replayed,true);
  assert.deepEqual(await owned(page),after);
  assert.equal((await trashedTask(page,'t1')).status,'trashed');
  assert.equal((await completionReceipts(page)).length,Number(winner.type==='isolated-task-completion'));
});

test('V2 Home Trash Undo expires at the original deadline and a completed one-off keeps its earned record',async t=>{
  const {page}=await seedTrash(t,undefined,{oneOff:true});
  await homeDoneButton(page).click();
  await page.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks()).tasks
    .find(row=>row.id==='t1').status==='done');
  const history=await verifiedRewards(page);
  const original=await trashedTask(page,'t1');
  assert.equal(history.length,1);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  assert.equal(deletion.after.prevStatus,'done');
  assert.equal(deletion.after.completedAtISO,original.completedAtISO);
  await setTrashClock(page,4499);
  const {receipt:undo}=await trashCommit(page,undoIntent(deletion));
  assert.equal(undo.after.status,'done');
  assert.equal(undo.after.completedAtISO,original.completedAtISO);
  const {receipt:second}=await trashCommit(page,await deleteIntent(page,'t1'));
  await setTrashClock(page,8999);
  await assert.rejects(trashCommit(page,undoIntent(second)),/owned_task_undo_expired/);
  const last=await owned(page);
  assert.equal((await trashCommit(page,undoIntent(deletion))).replayed,true);
  assert.deepEqual(await owned(page),last);
  await page.reload();
  await taskCard(page,'t2').waitFor();
  assert.equal(await trashUndo(page,'t1').count(),0);
  assert.deepEqual(await verifiedRewards(page),history);
});

for(const operation of ['delete','undo'])for(const phase of ['before commit','after commit'])test(
  `V2 Home Trash ${operation} interruption ${phase} recovers on Chromium restart without duplicate receipts`,async t=>{
  const profile=await completionProfile(t);
  const {page}=await seedTrash(t,profile.context);
  page.removeAllListeners('dialog');
  const intent=await deleteIntent(page,'t1');
  let deletion, pending;
  if(operation==='undo'){
    await clickTaskDelete(page,'t1');
    await trashUndo(page,'t1').waitFor();
    [deletion]=await trashReceipts(page);
    pending=undoIntent(deletion);
  } else pending=intent;
  await interruptOwnedWrite(page,phase);
  if(operation==='undo')await trashUndo(page,'t1').click();
  else await clickTaskDelete(page,'t1');
  // After commit the injected readback error may appear before the tab closes.
  page.on('dialog',dialog=>dialog.dismiss());
  await page.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');await setTrashClock(home,300);
  await taskCard(home,'t2').waitFor();
  const initial=await trashReceipts(home);
  assert.equal(initial.length,Number(operation==='undo')+Number(phase==='after commit'));
  if(operation==='delete'&&phase==='before commit')await taskCard(home,'t1').waitFor();
  if(initial.at(-1)?.intent.operation==='home-move-to-trash')await trashUndo(home,'t1').waitFor();
  const result=await trashCommit(home,pending);
  assert.equal(result.replayed,phase==='after commit');
  assert.equal((await trashReceipts(home)).length,operation==='delete'?1:2);
  assert.equal((await trashedTask(home,'t1')).status,operation==='delete'?'trashed':'active');
  assert.equal((await owned(home)).tasks.filter(row=>row.id==='t1').length,1);
});

test('V2 Home Trash quota refusal leaves state untouched and corrupted receipt cannot restore or roll back',async t=>{
  const {page,context}=await seedTrash(t);
  page.removeAllListeners('dialog');
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row,...args){
      if(row?.type==='isolated-task-trash'&&window.refuseTrashWrite)throw new DOMException('Synthetic Trash quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    window.refuseTrashWrite=true;
  });
  const before=await owned(page);
  // Handle confirmations in the helper and dismiss only the quota alert.
  const messages=[];
  page.on('dialog',d=>{if(d.type()==='alert'){messages.push(d.message());return d.dismiss();}});
  await clickTaskDelete(page,'t1');
  await page.waitForFunction(()=>window.ownerOutcome?.ok===false);
  assert.match(messages.at(-1)||'',/Synthetic Trash quota/);
  assert.deepEqual(await owned(page),before);
  assert.equal(await trashUndo(page,'t1').count(),0);
  await page.evaluate(()=>{window.refuseTrashWrite=false;});
  await clickTaskDelete(page,'t1',{editing:false});
  await trashUndo(page,'t1').waitFor();
  const [receipt]=await trashReceipts(page);
  const trashed=await owned(page);
  await page.evaluate(()=>{window.refuseTrashWrite=true;window.ownerOutcome=null;});
  await trashUndo(page,'t1').click();
  await page.waitForFunction(()=>window.ownerOutcome?.ok===false);
  assert.deepEqual(await owned(page),trashed);
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const open=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction('mutations','readwrite');
      tx.objectStore('mutations').put({...receipt,after:{...receipt.after,prevStatus:'done'}});
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
    };
  }),receipt);
  await assert.rejects(owned(page),/owned_task_trash_receipt_conflict/);
  await assert.rejects(trashCommit(page,undoIntent(receipt)),/owned_task_trash_receipt_conflict/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/owned_task_trash_receipt_conflict/);
  const trash=await openScoringPage(context,'trash.html');
  await trash.locator('#empty').waitFor();
  await page.reload();
  await page.getByRole('status').filter({hasText:'owned_task_trash_receipt_conflict'}).waitFor();
  assert.equal(await taskCard(page,'t1').count(),0);
  assert.equal(await trashUndo(page,'t1').count(),0);
  assert.equal((await backingTask(page)).status,'active');
});

test('V2 Home Trash holds malformed Today data and survives a legacy backup, compaction and recovery lock',async t=>{
  const {page,context}=await seedTrash(t);
  const before=await partOfState(page);
  const backup=await page.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY));
  const malformed='{"tasksByDay":{"broken":123}}';
  const intent=await deleteIntent(page,'t1');
  await writeTodayFixture(page,malformed);
  const {receipt:deletion}=await trashCommit(page,intent);
  await taskCard(page,'t1').waitFor({state:'detached'});
  const today=await openScoringPage(context,'today.html');
  assert.equal(await todayTask(today).count(),0);
  await assert.rejects(today.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()),/unreadable/);
  assert.equal(await todayBytes(today),malformed);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/unreadable/);
  assert.equal((await owned(page)).meta.mode,'owned');

  // Replay the pre-delete V1 snapshot with the experiment and its V2
  // database still sealed. This simulates stale backup contents.
  await page.evaluate(backup=>localStorage.setItem(TaskPointsCore.STORAGE_KEY,backup),backup);
  const pending=await page.evaluate(()=>{
    const t=TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t1');
    TaskPointsCore.journalTaskMutation({task:{...t,title:'Synthetic stale legacy Task'}});
    return TaskPointsCore.readPendingTaskMutations().raw;
  });
  assert.equal((await owned(page)).sourceDrift,true);
  assert.equal((await trashedTask(page,'t1')).status,'trashed');
  await assert.rejects(trashCommit(page,undoIntent(deletion)),/isolated_completion_source_conflict/);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw),pending);
  await page.evaluate(()=>{
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected legacy Task journal compaction');
    localStorage.setItem('taskpoints_recovery_write_lock_v1','{"active":true}');
  });
  await assert.rejects(trashCommit(page,undoIntent(deletion)),/recovery_evidence_blocks_task_write/);
  await page.evaluate(backup=>{
    localStorage.removeItem('taskpoints_recovery_write_lock_v1');
    localStorage.setItem(TaskPointsCore.STORAGE_KEY,backup);
  },backup);
  await page.reload();
  await taskCard(page,'t2').waitFor();
  assert.equal(await taskCard(page,'t1').count(),0);
  assert.deepEqual(await trashReceipts(page),[deletion]);
  assert.deepEqual(await partOfState(page),before);
  assert.equal(await todayBytes(page),malformed);
});

test('V2 Home Trash editor Delete and toast Undo recover lost responses by verifying the exact receipts',async t=>{
  const {page}=await seedTrash(t);
  page.removeAllListeners('dialog');
  await openTaskEdit(page);
  await titleField(page).fill('Unsaved draft that should not be stored');
  const original=await trashedTask(page,'t1');
  await page.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskTrash;
    window.lostTrashResponses=[];
    runtime.commitIsolatedOwnedTaskTrash=async intent=>{
      const result=await commit(intent);
      lostTrashResponses.push(result.receipt.id);
      throw Error('Synthetic lost Trash response');
    };
  });
  await clickTaskDelete(page,'t1',{editing:true});
  await trashUndo(page,'t1').waitFor();
  assert.equal(await page.evaluate(()=>ownerOutcome?.ok),true);
  await useUndo(page,'t1');
  const receipts=await trashReceipts(page);
  assert.equal(receipts.length,2);
  assert.deepEqual(await page.evaluate(()=>lostTrashResponses),receipts.map(row=>row.id));
  assert.equal(receipts[0].before.title,original.title);
  assert.equal((await trashedTask(page,'t1')).title,original.title);
  assert.equal(await titleField(page).count(),0);
  assert.equal((await owned(page)).tasks.filter(row=>row.id==='t1').length,1);
});

const restoreIntent=deletion=>({...undoIntent(deletion),operation:'trash-restore'});
const restorationReceipts=async page=>(await trashReceipts(page)).filter(row=>row.intent.operation==='trash-restore');
const trashRestore=(page,id)=>page.locator(`#trashList [data-action="restore"][data-id="${id}"]`);
const readTrashProof=(page,id)=>page.evaluate(id=>TaskPointsStateRuntimeV2.readIsolatedTaskScoring(proof=>({
  task:proof.tasks.find(row=>row.id===id),deletion:proof.deletions.find(row=>row.taskId===id),
  rewards:proof.completions
})),id);
async function restoreViaTrash(trash,id){
  const button=trashRestore(trash,id);
  await button.click();
  await button.waitFor({state:'detached'});
}
test('V2 Trash Restore reopens after expiry and restart, resumes the real Home and Today Task lifecycle, and leaves old rewards intact',async t=>{
  const profile=await completionProfile(t);
  const {page,legacyRewards}=await seedTrash(t,profile.context);
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  assert.equal((await submitTaskEdit(page)).importance,'Critical');
  const original=await trashedTask(page,'t1');
  const before=await partOfState(page);
  const history=await verifiedRewards(page);
  const expectedToday=structuredClone(cleanedTodayList);
  expectedToday.tasksByDay[quietDate]=['t2','t1'];
  expectedToday.orderByDay[quietDate].push('task:t1');
  await writeTodayFixture(page,JSON.stringify(expectedToday));
  page.removeAllListeners('dialog');
  await clickTaskDelete(page,'t1');
  await trashUndo(page,'t1').waitFor();
  await waitTodayBytes(page,JSON.stringify(cleanedTodayList));
  const [deletion]=await trashReceipts(page);

  const context=await profile.restart();
  const home=await openScoringPage(context,'index.html');
  await setTrashClock(home,5000);
  await taskCard(home,'t2').waitFor();
  assert.equal(await trashUndo(home,'t1').count(),0);
  assert.equal(await taskCard(home,'t1').count(),0);
  await assert.rejects(trashCommit(home,undoIntent(deletion)),/owned_task_undo_expired/);
  await assert.rejects(trashCommit(home,restoreIntent(deletion)),/isolated_task_trash_not_selected/);
  const today=await openScoringPage(context,'today.html');
  await today.setViewportSize({width:390,height:844});
  await today.reload();
  const critical=today.locator('#criticalTasksIsland[data-active="1"]');
  const week=await openScoringPage(context,'week.html');
  const slot=week.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="t1"]`);
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,5000);
  assert.equal(await critical.count(),0);
  assert.equal(await todayTask(today).count(),0);
  assert.equal(await slot.count(),0);
  assert.equal(await trashRestore(trash,'t1').getAttribute('data-deletion-id'),deletion.id);

  await restoreViaTrash(trash,'t1');
  await taskCard(home,'t1').waitFor();
  await todayTask(today).waitFor();
  await critical.waitFor({state:'attached'});
  await slot.waitFor();
  const [receipt]=await restorationReceipts(home);
  const restoredAt=new Date(Date.parse(trashClock)+5000).toISOString();
  assert.deepEqual(receipt.after,{...original,prevStatus:null,deletedAtISO:null,deletedAt:null,deletedFrom:null,updatedAtISO:restoredAt});
  assert.deepEqual(receipt.before,deletion.after);
  assert.equal(receipt.intent.deletionId,deletion.id);
  assert.deepEqual(await verifiedRewards(home),history);
  assert.deepEqual(await canonicalCompletions(home),legacyRewards);
  assert.deepEqual(await partOfState(home),before);
  assert.equal(await todayBytes(today),JSON.stringify(cleanedTodayList));

  await openTaskEdit(home);
  await titleField(home).fill('Restored synthetic Task');
  await pointsField(home).fill('9.25');
  assert.equal((await submitTaskEdit(home)).points,9.25);
  await setTrashClock(home,5500);
  assert.deepEqual(await press(home),{ok:true,date:'2026-11-19'});
  await homeDoneButton(home).click();
  await home.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks())
    .journal.some(row=>row.type==='isolated-task-completion'&&row.taskId==='t1'));
  const [done]=await completionReceipts(home);
  assert.equal(done.completion.points,9.25);
  assert.equal(done.after.dueDateISO,'2026-11-20');
  assert.equal(done.after.postponedDays,0);
  assert.deepEqual(await verifiedRewards(home),[...history,done.completion]);
  await setTrashClock(home,6000);
  home.removeAllListeners('dialog');
  await clickTaskDelete(home,'t1');
  await trashUndo(home,'t1').waitFor();
  await trashRestore(trash,'t1').waitFor();
  const newer=(await trashReceipts(home)).at(-1);
  assert.notEqual(newer.id,deletion.id);
  assert.deepEqual(await trashCommit(trash,restoreIntent(deletion)),{confirmedDurable:true,replayed:true,receipt});
  assert.equal((await trashedTask(home,'t1')).status,'trashed');
  assert.deepEqual(await verifiedRewards(home),[...history,done.completion]);
});

test('V2 Trash Restore keeps a V2-created completed one-off done and imports that restoration and reward exactly once into fresh V1',async t=>{
  const {page,context,legacyRewards}=await seedTrash(t,undefined,{create:true});
  const before=await partOfState(page);
  await putCreateForm(page,{title:'Synthetic Completed Restore',due:quietDate,points:'-2.75'});
  const id=await saveCreateForm(page);
  const today=await openScoringPage(context,'today.html');
  await todayTask(today,id).locator('.today-check').click();
  await todayTask(today,id).and(today.locator('.is-done')).waitFor();
  const [done]=await completionReceipts(page);
  assert.deepEqual([done.taskId,done.after.status,done.completion.points],[id,'done',-2.75]);
  // A completed one-off has already left the Home active list.
  const {receipt:deleteReceipt}=await trashCommit(page,await deleteIntent(page,id));
  assert.equal(deleteReceipt.after.prevStatus,'done');
  assert.equal(deleteReceipt.after.completedAtISO,done.completion.completedAtISO);
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,5000);
  await restoreViaTrash(trash,id);
  const [restored]=await restorationReceipts(page);
  assert.deepEqual(restored.after,{...done.after,deletedAtISO:null,updatedAtISO:restored.committedAtISO});
  await taskCard(page,id).waitFor({state:'detached'});
  assert.deepEqual(await verifiedRewards(page),[...ownedRewards.slice(1),done.completion]);
  await today.close();await trash.close();
  await assertCreationOutsideV1(page,[id]);
  const revision=(await owned(page)).meta.revision;
  const checkpoint=await page.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  assert.deepEqual(checkpoint.snapshot.tasks.filter(row=>row.id===id),[restored.after]);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const v1=await openScoringPage(fresh,'index.html');
  await taskCard(v1,'t1').waitFor();
  const rows=await v1.evaluate(id=>TaskPointsCore.readTaskPointsStoredState().tasks.filter(row=>row.id===id),id);
  assert.deepEqual(rows,[restored.after]);
  assert.equal(await taskCard(v1,id).count(),0);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...checkpoint.completions]);
  assert.equal((await scoresFromCore(v1)).totals[quietDate],0.25);
  const v1Trash=await openScoringPage(fresh,'trash.html');
  await v1Trash.locator('#empty').waitFor();
  assert.equal(await v1.evaluate(()=>save('trash-restore-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...checkpoint.completions]);
  const after=await partOfState(v1);
  for(const key of ['inbox','game','gold','flex','projects','notes','image','unknownTask','unknownRaw','quarantine'])
    assert.deepEqual(after[key],before[key],key);
});

test('V2 Trash Restore serializes two real Restore clicks, refuses stale deletion evidence and preserves the Home Undo race',async t=>{
  const {page,context}=await seedTrash(t);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const left=await openScoringPage(context,'trash.html');
  const right=await openScoringPage(context,'trash.html');
  for(const tab of [left,right])await tab.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2, commit=runtime.commitIsolatedOwnedTaskTrash;
    window.requestedRestores=[];
    runtime.commitIsolatedOwnedTaskTrash=intent=>new Promise(resolve=>{
      requestedRestores.push(intent);
      window.releaseRestore=()=>{
        runtime.commitIsolatedOwnedTaskTrash=commit;
        resolve(commit(intent).then(result=>{window.completedRestore=result;return result;}));
      };
    });
  });
  await Promise.all([left,right].map(tab=>trashRestore(tab,'t1').click()));
  await Promise.all([left,right].map(tab=>tab.waitForFunction(()=>window.requestedRestores.length===1)));
  await left.evaluate(()=>document.querySelector('#trashList [data-action="restore"]').click());
  assert.equal(await left.evaluate(()=>requestedRestores.length),1);
  await Promise.all([left,right].map(tab=>tab.evaluate(()=>releaseRestore())));
  await Promise.all([left,right].map(tab=>trashRestore(tab,'t1').waitFor({state:'detached'})));
  const results=await Promise.all([left,right].map(tab=>tab.evaluate(()=>completedRestore)));
  assert.equal(results.filter(row=>row.replayed).length,1);
  assert.deepEqual(results[0].receipt,results[1].receipt);
  assert.equal(results[0].receipt.intent.deletionId,deletion.id);
  const {receipt:newer}=await trashCommit(page,await deleteIntent(page,'t1'));
  await trashRestore(left,'t1').waitFor();
  const bad={...restoreIntent(newer),deletionId:deletion.id};
  await assert.rejects(trashCommit(left,bad),/owned_task_restore_stale/);
  const race=await Promise.allSettled([trashCommit(left,restoreIntent(newer)),trashCommit(page,undoIntent(newer))]);
  assert.equal(race.filter(row=>row.status==='fulfilled').length,1);
  assert.equal((await trashedTask(page,'t1')).status,'active');
  assert.equal((await trashReceipts(page)).length,4);
  assert.deepEqual(await completionReceipts(page),[]);
});

test('V2 Trash Restore refuses quota without hiding the Task and recovers a lost response through the original receipt',async t=>{
  const {page,context}=await seedTrash(t);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,5000);
  const alerts=[];trash.on('dialog',dialog=>alerts.push(dialog.message()));
  await trash.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row,...args){
      if(row?.intent?.operation==='trash-restore'&&window.restoreQuota)
        throw new DOMException('Synthetic Restore quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    window.restoreQuota=true;
  });
  const failed=trash.waitForEvent('dialog');
  await trashRestore(trash,'t1').click();
  assert.match((await failed).message(),/Synthetic Restore quota/);
  assert.deepEqual(await trashReceipts(page),[deletion]);
  assert.equal((await trashedTask(page,'t1')).status,'trashed');
  assert.equal(await trashRestore(trash,'t1').getAttribute('data-deletion-id'),deletion.id);
  await trash.evaluate(()=>{
    window.restoreQuota=false;
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskTrash;
    runtime.commitIsolatedOwnedTaskTrash=async intent=>{
      runtime.commitIsolatedOwnedTaskTrash=commit;
      window.lostRestore=(await commit(intent)).receipt;
      throw Error('Synthetic lost Restore response');
    };
  });
  await restoreViaTrash(trash,'t1');
  const [saved]=await restorationReceipts(page);
  assert.deepEqual(await trash.evaluate(()=>lostRestore),saved);
  assert.deepEqual(await trashCommit(trash,restoreIntent(deletion)),{confirmedDurable:true,replayed:true,receipt:saved});
  assert.equal(alerts.length,1);
  assert.equal((await owned(page)).tasks.filter(row=>row.id==='t1').length,1);
});

for(const phase of ['before commit','after commit'])test(
  `V2 Trash Restore interruption ${phase} recovers the original action after Chromium restart`,async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await seedTrash(t,profile.context);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,5000);
  await interruptOwnedWrite(trash,phase);
  await trashRestore(trash,'t1').click();
  await trash.waitForFunction(()=>window.ownedInterruptionReached===true);
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');
  await setTrashClock(home,6000);
  const reopened=await openScoringPage(restarted,'trash.html');
  await setTrashClock(reopened,6000);
  if(phase==='before commit'){
    assert.equal((await restorationReceipts(home)).length,0);
    await restoreViaTrash(reopened,'t1');
  } else {
    await taskCard(home,'t1').waitFor();
    assert.equal(await trashRestore(reopened,'t1').count(),0);
  }
  const [receipt]=await restorationReceipts(home);
  assert.equal(receipt.intent.deletionId,deletion.id);
  assert.deepEqual(await trashCommit(reopened,restoreIntent(deletion)),{confirmedDurable:true,replayed:true,receipt});
  assert.equal((await owned(home)).tasks.filter(row=>row.id==='t1'&&row.status==='active').length,1);
  assert.deepEqual(await completionReceipts(home),[]);
});

test('V2 Trash Restore rejects an invalid receipt chain and retains the legacy backup, journals and scoring history',async t=>{
  const {page,context}=await seedTrash(t);
  const backup=await page.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY));
  const history=await verifiedRewards(page);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,5000);
  await restoreViaTrash(trash,'t1');
  const [restored]=await restorationReceipts(page);
  const title=await page.evaluate(backup=>{
    localStorage.setItem(TaskPointsCore.STORAGE_KEY,backup);
    const other=TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t2');
    const title='Unrelated pending Task edit survives Restore';
    TaskPointsCore.journalTaskMutation({task:{...other,title}});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected unrelated Task compaction');
    TaskPointsCore.queuePhase5CVerifiedSecondaryWrite();
    return title;
  },backup);
  await page.evaluate(()=>TaskPointsCore.flushPhase5CVerifiedSecondaryWrites());
  assert.equal((await partOfState(page)).task.title,title);
  assert.deepEqual(await verifiedRewards(page),history);
  assert.deepEqual((await trashedTask(page,'t1')),restored.after);
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mutations','readwrite');
      tx.objectStore('mutations').put({...receipt,after:{...receipt.after,completedAtISO:'2026-11-03T17:00:00Z'}});
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
    };
  }),restored);
  await assert.rejects(readTrashProof(trash,'t1'),/owned_task_trash_receipt_conflict/);
  await assert.rejects(trashCommit(trash,restoreIntent(deletion)),/owned_task_trash_receipt_conflict/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2)),/owned_task_trash_receipt_conflict/);
  await page.reload();
  await page.getByRole('status').filter({hasText:'owned_task_trash_receipt_conflict'}).waitFor();
  assert.equal(await taskCard(page,'t1').count(),0);
  assert.equal((await partOfState(page)).task.title,title);
});

const foreverIntent=deletion=>({...undoIntent(deletion),operation:'trash-delete-forever'});
const foreverReceipts=async page=>(await trashReceipts(page)).filter(row=>row.intent.operation==='trash-delete-forever');
const foreverButton=(page,id)=>page.locator(`#trashList [data-action="delete"][data-id="${id}"]`);
async function clickDeleteForever(trash,id,accept=true){
  const handle=async dialog=>{
    assert.equal(dialog.type(),'confirm');
    assert.equal(dialog.message(),'Delete forever? This cannot be undone.');
    if(accept)await dialog.accept();
    else await dialog.dismiss();
  };
  // This helper handles the confirmation. Tests can attach their own alert
  // handler for refusals when a write is faulted.
  const confirmation=trash.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='confirm'});
  const click=foreverButton(trash,id).click();
  await handle(await confirmation);
  await click;
}

async function ordinaryLegacyTrash(t,source='TasksScreen'){
  const {page,context}=await prepareCompletionBoundary(t);
  await setTrashClock(page);
  const reward={id:'legacy-trash-earned',taskId:'t1',title:'Legacy Trash reward',points:8.25,
    completedAtISO:'2026-11-17T15:00:00.000Z',source:'task',legacyRewardField:{keep:true}};
  await page.evaluate(reward=>{
    const state=TaskPointsCore.readTaskPointsStoredState();
    state.completions=[reward,...state.completions];
    TaskPointsCore.writeTaskPointsStoredState(state);
  },reward);
  await page.reload();
  await waitHome(page);
  if (source==='WeekScreen') {
    const week=await openScoringPage(context,'week.html');
    week.removeAllListeners('dialog');
    week.once('dialog',dialog=>dialog.accept());
    await weekTask(week).getByRole('button',{name:'Delete task'}).click();
    await weekTask(week).waitFor({state:'detached'});
    await week.close();
  } else {
    page.removeAllListeners('dialog');
    await clickTaskDelete(page,'t1');
    await page.evaluate(()=>TaskPointsCore.flushPendingTaskMutations());
  }
  await page.waitForFunction(()=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY))
    .tasks.find(row=>row.id==='t1')?.status==='trashed');
  return {page,context,reward};
}

async function adoptLegacyTrash(page,log=false){
  return page.evaluate(async ({marker,log})=>{
    const core=TaskPointsCore,seed={id:crypto.randomUUID(),syntheticOnly:true,homeTaskId:'t1',
      completionRead:true,completionWrite:true,completionControls:true,adoptLegacyTrash:true,
      ...(log?{logControls:true}:{}),phase:'prepared'};
    const baseline=core.readTaskPointsStoredState();
    localStorage.setItem('taskpoints_isolated_task_scoring_read_v1',seed.id);
    localStorage.setItem(marker,JSON.stringify(seed));
    const admitted=await TaskPointsStateRuntimeV2.initializeIsolatedTaskOwner(baseline);
    localStorage.setItem(marker,JSON.stringify({...seed,phase:'sealed'}));
    return admitted;
  },{marker,log});
}

test('V2 permanent Trash baseline uses ordinary V1 Delete Forever and keeps its linked reward and score',async t=>{
  const {page,context,reward}=await ordinaryLegacyTrash(t);
  const before=await scoresFromCore(page);
  const trash=await openScoringPage(context,'trash.html');
  trash.removeAllListeners('dialog');
  await clickDeleteForever(trash,'t1',false);
  assert.equal(await foreverButton(trash,'t1').count(),1);
  await clickDeleteForever(trash,'t1');
  await foreverButton(trash,'t1').waitFor({state:'detached'});
  await trash.reload();
  await trash.locator('#empty').waitFor();
  assert.deepEqual((await canonicalCompletions(trash)).filter(row=>row.taskId==='t1'),[reward]);
  assert.equal((await scoresFromCore(trash)).totals['2026-11-17'],before.totals['2026-11-17']);
});

test('V2 permanent Trash deletes selected and created Tasks through real controls and guards restart and fresh V1 rollback',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await seedTrash(t,profile.context,{create:true});
  const before=await partOfState(page);
  const old=await owned(page);
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  assert.equal((await submitTaskEdit(page)).importance,'Critical');
  const today=await openScoringPage(context,'today.html');
  await today.setViewportSize({width:390,height:844});
  await today.reload();
  const critical=today.locator('#criticalTasksIsland[data-active="1"]');
  await critical.waitFor({state:'attached'});
  const week=await openScoringPage(context,'week.html');
  await weekTask(week).waitFor();
  await putCreateForm(page,{title:'Synthetic permanent recurring Task',due:quietDate,repeat:'daily',points:'9.25'});
  const created=await saveCreateForm(page);
  const [createdReceipt]=await createReceipts(page);
  await taskCard(page,created).locator('[data-task-action="complete"]').click();
  await page.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='12.3');
  const rewards=await verifiedRewards(page);
  assert.equal(rewards.find(row=>row.taskId===created)?.points,9.25);
  const scores=(await scoresFromCore(page)).totals;
  assert.equal(scores[quietDate],12.25);
  const {receipt:first}=await trashCommit(page,await deleteIntent(page,'t1'));
  const {receipt:second}=await trashCommit(page,await deleteIntent(page,created));
  const trash=await openScoringPage(context,'trash.html');
  trash.removeAllListeners('dialog');
  const original=structuredClone(cleanedTodayList);
  original.tasksByDay['2026-11-17'].push('t1',created);
  original.orderByDay['2026-11-17'].push('task:t1','task:'+created);
  const expectedToday=structuredClone(cleanedTodayList);
  expectedToday.tasksByDay['2026-11-15']=['unaffected'];
  expectedToday.orderByDay['2026-11-15']=['task:unaffected'];
  await writeTodayFixture(page,JSON.stringify(original));

  await clickDeleteForever(trash,'t1',false);
  assert.deepEqual(await foreverReceipts(page),[]);
  await clickDeleteForever(trash,'t1');
  await foreverButton(trash,'t1').waitFor({state:'detached'});
  await clickDeleteForever(trash,created);
  await foreverButton(trash,created).waitFor({state:'detached'});
  await waitTodayBytes(today,JSON.stringify(expectedToday));
  const snapshot=await owned(page);
  assert.deepEqual(snapshot.permanentIds,['t1',created]);
  assert.ok(snapshot.rows.every(row=>!snapshot.permanentIds.includes(row.id)));
  const [one,two]=await foreverReceipts(page);
  assert.deepEqual([one.before,two.before],[first.after,second.after]);
  assert.deepEqual([one.after,two.after],[null,null]);
  assert.deepEqual(await verifiedRewards(page),rewards);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  assert.deepEqual((await scoresFromCore(page)).totals,scores);
  await critical.waitFor({state:'detached'});
  for(const id of ['t1',created]){
    await taskCard(page,id).waitFor({state:'detached'});
    await todayTask(today,id).waitFor({state:'detached'});
    await week.locator(`#weekGrid [data-task-id="${id}"]`).waitFor({state:'detached'});
  }

  await assert.rejects(trashCommit(page,undoIntent(first)),/owned_task_permanently_deleted/);
  await assert.rejects(trashCommit(trash,restoreIntent(second)),/owned_task_permanently_deleted/);
  await assert.rejects(prepareCompletion(page,'home'),/owned_task_permanently_deleted/);
  await assert.rejects(page.evaluate(({old})=>TaskPointsStateRuntimeV2.commitIsolatedOwnedTask({
    operation:'home-task-title-edit',actionId:'stale-after-permanent-delete',taskId:'t1',generation:old.meta.generation,
    expectedRevision:0,expectedTask:old.tasks.find(row=>row.id==='t1'),title:'Stale edit'
  }),{old}),/owned_task_stale_edit/);
  await assert.rejects(directCreate(page,{...createdReceipt.intent,actionId:'0a123456-1234-4123-a123-123456789abc'}),
    /owned_task_create_id_conflict/);
  assert.deepEqual(await trashCommit(trash,foreverIntent(first)),{confirmedDurable:true,replayed:true,receipt:one});

  const beforeBackup=await page.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY));
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');
  await taskCard(home,'t2').waitFor();
  assert.equal(await taskCard(home,'t1').count(),0);
  assert.equal(await taskCard(home,created).count(),0);
  const reTrash=await openScoringPage(restarted,'trash.html');
  await reTrash.locator('#empty').waitFor();
  assert.deepEqual(await trashCommit(reTrash,foreverIntent(second)),{confirmedDurable:true,replayed:true,receipt:two});
  await reTrash.close();
  await home.evaluate(raw=>{
    localStorage.setItem('taskpoints_backup_prev3',raw);
    localStorage.setItem(TaskPointsCore.STORAGE_KEY,raw);
  },beforeBackup);
  assert.deepEqual((await owned(home)).permanentIds,['t1',created]);
  const revision=(await owned(home)).meta.revision;
  const checkpoint=await home.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  assert.deepEqual(checkpoint.permanentIds,['t1',created]);
  assert.deepEqual(checkpoint.snapshot.tasks.map(row=>row.id),['t2']);
  assert.deepEqual(checkpoint.completions,rewards);

  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  assert.equal(await loader.evaluate(()=>localStorage.getItem('taskpoints_backup_prev3')),beforeBackup);
  const v1=await openScoringPage(fresh,'index.html');
  await taskCard(v1,'t2').waitFor();
  const assertRetired=async()=>assert.deepEqual(await v1.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks.map(row=>row.id)),['t2']);
  await assertRetired();
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...rewards]);
  assert.deepEqual((await scoresFromCore(v1)).totals,scores);
  assert.equal(await v1.evaluate(()=>save('permanent-trash-rollback',{userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...rewards]);
  await assert.rejects(v1.evaluate(raw=>TaskPointsCore.writeTaskPointsStoredState(TaskPointsCore.parseTaskPointsStorageJson(raw)),beforeBackup),
    /forbids restoring permanently deleted Tasks/);
  await assert.rejects(v1.evaluate(()=>TaskPointsCore.journalTaskMutation({task:{id:'t1',title:'Stale Task'}})),
    /forbids changing a permanently deleted Task/);
  await assert.rejects(owned(v1),/detached_rollback_task_authority_is_v1/);
  await assertRetired();
  const staleJournal=await v1.evaluate(({beforeBackup,reward})=>{
    const row=TaskPointsCore.parseTaskPointsStorageJson(beforeBackup).tasks.find(row=>row.id==='t1');
    const raw=JSON.stringify({schemaVersion:1,tasks:[row],completionUpserts:[{...reward,points:99}],
      completionDeletes:[],updatedAtISO:new Date().toISOString()});
    localStorage.setItem('taskpoints_pending_task_mutations_v1',raw);
    if(TaskPointsCore.flushPendingTaskMutations())throw Error('Stale journal compacted');
    return raw;
  },{beforeBackup,reward:rewards.at(-1)});
  await assertRetired();
  assert.equal(await v1.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw),staleJournal);
  assert.equal((await scoresFromCore(v1)).totals[quietDate],scores[quietDate]);
  await v1.reload();
  await taskCard(v1,'t2').waitFor();
  assert.equal(await taskCard(v1,'t1').count(),0);
  await assertRetired();
  const after=await partOfState(v1);
  for(const key of ['task','habit','inbox','game','gold','flex','projects','notes','image','unknownRaw','quarantine'])
    assert.deepEqual(after[key],before[key],key);
});

test('V2 permanent Trash competing Restore and Delete Forever cannot both commit',async t=>{
  const {page,context}=await seedTrash(t);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const left=await openScoringPage(context,'trash.html');
  const right=await openScoringPage(context,'trash.html');
  left.removeAllListeners('dialog');
  for(const tab of [left,right])await tab.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskTrash;
    window.trashRequests=[];
    runtime.commitIsolatedOwnedTaskTrash=intent=>new Promise((resolve,reject)=>{
      trashRequests.push(intent);
      window.releaseTrash=()=>{
        runtime.commitIsolatedOwnedTaskTrash=commit;
        commit(intent).then(resolve,reject);
      };
    });
  });
  await Promise.all([clickDeleteForever(left,'t1'),trashRestore(right,'t1').click()]);
  for(const tab of [left,right])await tab.waitForFunction(()=>window.trashRequests.length===1);
  await left.evaluate(()=>document.querySelector('#trashList [data-action="delete"]').click());
  assert.equal(await left.evaluate(()=>trashRequests.length),1);
  assert.deepEqual(await trashReceipts(page),[deletion]);
  left.on('dialog',dialog=>dialog.dismiss());
  await Promise.all([left,right].map(tab=>tab.evaluate(()=>releaseTrash())));
  await Promise.all([left,right].map(tab=>foreverButton(tab,'t1').waitFor({state:'detached'})));
  const [,winning]=await trashReceipts(page);
  assert.equal((await trashReceipts(page)).length,2);
  if(winning.after===null){
    assert.deepEqual(await trashCommit(left,foreverIntent(deletion)),{confirmedDurable:true,replayed:true,receipt:winning});
    await assert.rejects(trashCommit(right,restoreIntent(deletion)),/owned_task_permanently_deleted/);
  } else {
    assert.equal(winning.after.status,'active');
    await assert.rejects(trashCommit(left,foreverIntent(deletion)),/owned_task_stale_edit/);
  }
  assert.deepEqual(await completionReceipts(page),[]);
});

test('V2 permanent Trash quota refuses deletion and a lost response recovers exactly one tombstone',async t=>{
  const {page,context}=await seedTrash(t);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  trash.removeAllListeners('dialog');
  trash.on('dialog',dialog=>{if(dialog.type()==='alert')return dialog.dismiss();});
  await trash.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row,...args){
      if(window.foreverQuota&&row?.intent?.operation==='trash-delete-forever')
        throw new DOMException('Synthetic Delete Forever quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    window.foreverQuota=true;
  });
  const failure=trash.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='alert'});
  await clickDeleteForever(trash,'t1');
  assert.match((await failure).message(),/Synthetic Delete Forever quota/);
  assert.deepEqual(await trashReceipts(page),[deletion]);
  assert.equal(await foreverButton(trash,'t1').getAttribute('data-deletion-id'),deletion.id);
  await trash.evaluate(()=>{
    window.foreverQuota=false;
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskTrash;
    runtime.commitIsolatedOwnedTaskTrash=async intent=>{
      runtime.commitIsolatedOwnedTaskTrash=commit;
      window.lostForever=(await commit(intent)).receipt;
      throw Error('Synthetic lost Delete Forever response');
    };
  });
  await clickDeleteForever(trash,'t1');
  await foreverButton(trash,'t1').waitFor({state:'detached'});
  const [saved]=await foreverReceipts(page);
  assert.deepEqual(await trash.evaluate(()=>lostForever),saved);
  assert.deepEqual(await trashCommit(trash,foreverIntent(deletion)),{confirmedDurable:true,replayed:true,receipt:saved});
});

for(const phase of ['before commit','after commit'])test(
  `V2 permanent Trash interruption ${phase} recovers exactly one tombstone after Chromium restart`,async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await seedTrash(t,profile.context);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  trash.removeAllListeners('dialog');
  trash.on('dialog',dialog=>{if(dialog.type()==='alert')return dialog.dismiss();});
  await interruptOwnedWrite(trash,phase);
  await clickDeleteForever(trash,'t1');
  await trash.waitForFunction(()=>window.ownedInterruptionReached===true);
  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');
  const peer=await openScoringPage(reopened,'trash.html');
  await taskCard(home,'t2').waitFor();
  if(phase==='before commit'){
    assert.deepEqual(await foreverReceipts(home),[]);
    peer.removeAllListeners('dialog');
    await clickDeleteForever(peer,'t1');
    await foreverButton(peer,'t1').waitFor({state:'detached'});
  } else await peer.locator('#empty').waitFor();
  const [receipt]=await foreverReceipts(home);
  assert.deepEqual(await trashCommit(peer,foreverIntent(deletion)),{confirmedDurable:true,replayed:true,receipt});
  assert.deepEqual((await owned(home)).permanentIds,['t1']);
  assert.equal(await taskCard(home,'t1').count(),0);
});

test('V2 permanent Trash refuses a malformed tombstone without exposing a live row or authorizing rollback',async t=>{
  const {page,context}=await seedTrash(t);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  const {receipt}=await trashCommit(trash,foreverIntent(deletion));
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mutations','readwrite');
      tx.objectStore('mutations').put({...receipt,intent:{...receipt.intent,deletionId:'invalid-deletion'}});
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>{db.close();reject(tx.error);};
    };
  }),receipt);
  const conflict=/owned_task_restore_stale|owned_task_trash_receipt_conflict/;
  await assert.rejects(owned(page),conflict);
  await assert.rejects(trashCommit(trash,foreverIntent(deletion)),conflict);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2)),conflict);
  await page.reload();
  await page.getByRole('status').filter({hasText:conflict}).waitFor();
  assert.equal(await taskCard(page,'t1').count(),0);
});

for(const action of ['restore','delete'])test(`V2 permanent Trash adopts a real sealed V1 deletion for ${action} with its original reward`,async t=>{
  const provenance=action==='restore' ? 'TasksScreen' : 'WeekScreen';
  const {page,context,reward}=await ordinaryLegacyTrash(t,provenance);
  const original=await backingTask(page);
  assert.equal(original.deletedFrom,provenance);
  await adoptLegacyTrash(page);
  const before=await owned(page);
  assert.deepEqual(before.journal,[]);
  const [source]=before.deletions;
  assert.equal(source.type,'sealed-v1-trash');
  assert.equal(source.deletedAtISO,original.deletedAtISO);
  assert.equal(source.committedAtISO,undefined);
  assert.deepEqual(await verifiedRewards(page),[reward]);
  await assert.rejects(trashCommit(page,undoIntent(source)),/owned_task_undo_expired/);
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,10000);
  if(action==='restore')await restoreViaTrash(trash,'t1');
  else {
    trash.removeAllListeners('dialog');
    await clickDeleteForever(trash,'t1');
    await foreverButton(trash,'t1').waitFor({state:'detached'});
  }
  const [receipt]=await trashReceipts(page);
  assert.equal(receipt.intent.deletionId,source.id);
  assert.equal(receipt.priorRevision,0);
  if(action==='restore')assert.equal(receipt.after.status,original.prevStatus);
  else assert.equal(receipt.after,null);
  assert.deepEqual(await verifiedRewards(page),[reward]);
  assert.equal((await backingTask(page)).status,'trashed');
});

test('V2 permanent Trash refuses ambiguous V1 deletion provenance and pending competing evidence',async t=>{
  const {page}=await ordinaryLegacyTrash(t);
  const canonical=await page.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY));
  for(const changes of [{prevStatus:null},{deletedFrom:null},{deletedAt:'2026-11-12T01:00:00.000Z'},{hidden:true}]){
    const bad=await page.evaluate(({canonical,changes})=>{
      const state=TaskPointsCore.parseTaskPointsStorageJson(canonical);
      Object.assign(state.tasks.find(row=>row.id==='t1'),changes);
      return TaskPointsCore.writeTaskPointsStoredState(state);
    },{canonical,changes});
    await assert.rejects(adoptLegacyTrash(page),/isolated_legacy_trash_lineage_unverified/);
    assert.equal(await page.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY)),bad);
  }
  await page.evaluate(canonical=>{
    localStorage.setItem(TaskPointsCore.STORAGE_KEY,canonical);
    TaskPointsCore.journalTaskMutation({task:{...TaskPointsCore.readTaskPointsStoredState().tasks.find(row=>row.id==='t1'),title:'Conflicting Task evidence'}});
  },canonical);
  const pending=await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw);
  await assert.rejects(adoptLegacyTrash(page),/owned_home_task_seed_has_competing_evidence/);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().raw),pending);
  assert.equal(await page.evaluate(async()=> (await indexedDB.databases()).some(db=>db.name===TaskPointsStateRuntimeV2.DB_NAME)),false);
});

const schedulePast='2026-11-16';
const scheduleKind=row=>row.intent.operation==='home-task-schedule';
const scheduleReceipts=async page=>(await owned(page)).journal.filter(scheduleKind);
const pendingSchedule=page=>page.evaluate(()=>JSON.parse(localStorage.getItem(TaskPointsCore.ISOLATED_TASK_SCHEDULE_PENDING_KEY)));
const checkSchedule=page=>page.getByRole('button',{name:'Check pending schedule'});
const bulkPostpone=page=>page.getByRole('button',{name:'Postpone all',exact:true});
const individualPostpone=(page,id='t1')=>taskCard(page,id).locator('[data-task-action="postpone"]:visible').first();
const sheetAction=(page,action)=>page.locator(`#taskActionSheet [data-task-sheet-action="${action}"]`);
const calendar=page=>page.locator('#taskRescheduleCalendar');

async function showScheduleCard(page,id='t1'){
  const card=taskCard(page,id);
  const header=card.locator('xpath=ancestor::section[contains(@class,"task-date-group")][1]').locator('.task-date-group-header');
  if(await header.getAttribute('aria-expanded')==='false') await header.click();
  return card;
}

async function showTaskSheet(page,id='t1'){
  const card=await showScheduleCard(page,id);
  const body=card.locator(`[data-task-card-body="${id}"]`);
  if(await body.getAttribute('aria-expanded')==='false')await body.press('Enter');
  await card.getByRole('button',{name:'Task actions'}).click();
  await page.locator('#taskActionSheet').waitFor();
}

async function swipeSchedule(page,id){
  const card=await showScheduleCard(page,id);
  await card.locator('.task-title').evaluate(node=>{
    for(const [type,clientX] of [['pointerdown',50],['pointermove',150],['pointerup',175]]) {
      node.dispatchEvent(new PointerEvent(type,{pointerType:'touch',isPrimary:true,bubbles:true,pointerId:17,clientX,clientY:40}));
    }
  });
  await calendar(page).waitFor();
}

async function scheduleOutcome(page,click){
  await page.evaluate(()=>{window.ownerScheduleOutcome=null;});
  await click();
  await page.waitForFunction(()=>window.ownerScheduleOutcome!==null);
  return page.evaluate(()=>window.ownerScheduleOutcome);
}

async function setSchedulingDue(page,date){
  await openRepeatEditor(page);
  await dueField(page).fill(date);
  const result=await submitTaskEdit(page);
  assert.equal(result.ok,true,JSON.stringify(result));
}

async function mixedScheduling(t,context){
  const f=await seedTrash(t,context,{create:true});
  const {page}=f;
  await page.setViewportSize({width:390,height:844});
  await setSchedulingDue(page,schedulePast);
  await putCreateForm(page,{title:'Synthetic scheduling owned peer',due:'2026-11-15',repeat:'weekly',points:'7.25'});
  const id=await saveCreateForm(page);
  await page.evaluate(day=>{
    TaskPointsCore.journalTaskUpdates(['t2'],row=>{row.dueDateISO=day;return true;});
    if(!TaskPointsCore.flushPendingTaskMutations())throw Error('Expected V1 setup compaction');
  },schedulePast);
  await page.reload();
  await waitHome(page);
  await bulkPostpone(page).waitFor();
  return {...f,id};
}

test('V2 Home scheduling uses real Postpone, both snoozes, prompt and swipe, preserving recurrences, counters and Today data',async t=>{
  const {page,context}=await seedTrash(t,undefined,{create:true,recurrence:{mode:'weekly'}});
  await page.setViewportSize({width:390,height:844});
  await setSchedulingDue(page,schedulePast);
  const original=await trashedTask(page,'t1');
  const before=await partOfState(page);
  const history=await verifiedRewards(page);
  const lists=JSON.stringify(cleanedTodayList);
  await writeTodayFixture(page,lists);
  const today=await openScoringPage(context,'today.html');
  await today.setViewportSize({width:390,height:844});
  await today.reload();
  const week=await openScoringPage(context,'week.html');
  const overdueWeekSlot=week.locator(`#weekGrid [data-day-key="${schedulePast}"] [data-task-id="t1"]`);
  await overdueWeekSlot.waitFor();

  await showScheduleCard(page);
  const delayed=await scheduleOutcome(page,()=>individualPostpone(page).click());
  assert.equal(delayed.ok,true,JSON.stringify(delayed));
  assert.equal(delayed.receipts[0].after.dueDateISO,quietDate);
  assert.deepEqual([delayed.receipts[0].after.originalDueDateISO,delayed.receipts[0].after.postponedDays],
    [original.originalDueDateISO,original.postponedDays+2]);
  await overdueWeekSlot.waitFor({state:'detached'});
  await week.locator(`#weekGrid [data-day-key="${quietDate}"] [data-task-id="t1"]`).waitFor();
  await todayTask(today,'t1').waitFor();

  for(const [action,date] of [['bump','2026-11-19'],['bump7','2026-11-26']]){
    await showTaskSheet(page);
    const result=await scheduleOutcome(page,()=>sheetAction(page,action).click());
    assert.equal(result.ok,true,JSON.stringify(result));
    assert.equal(result.receipts[0].after.dueDateISO,date);
  }
  await showTaskSheet(page);
  page.removeAllListeners('dialog');
  page.on('dialog',dialog=>dialog.type()==='prompt' ? dialog.accept('2026-11-31') : dialog.dismiss());
  const invalid=page.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='alert'});
  await sheetAction(page,'pick-date').click();
  assert.match((await invalid).message(),/valid date/);
  assert.equal((await scheduleReceipts(page)).length,3);

  await showTaskSheet(page);
  page.removeAllListeners('dialog');
  page.on('dialog',async dialog=>{
    assert.equal(dialog.defaultValue(),'2026-11-26');
    await dialog.accept('2026-11-15');
  });
  const picked=await scheduleOutcome(page,()=>sheetAction(page,'pick-date').click());
  assert.equal(picked.ok,true,JSON.stringify(picked));
  assert.equal(picked.receipts[0].after.postponedDays,original.postponedDays+10);
  page.removeAllListeners('dialog');
  page.on('dialog',dialog=>dialog.dismiss());

  // A V2-created row has no V1 Task for the gesture handler to consult.
  await putCreateForm(page,{title:'Synthetic swipe target',due:quietDate,repeat:'daily',importance:'Critical',points:'2.5'});
  const newId=await saveCreateForm(page);
  const critical=today.locator('#criticalTasksIsland[data-active="1"]');
  await critical.waitFor({state:'attached'});
  await swipeSchedule(page,newId);
  const same=await scheduleOutcome(page,()=>calendar(page).locator('[data-task-reschedule-action="today"]').click());
  assert.equal(same.unchanged,true);
  await calendar(page).waitFor({state:'hidden'});
  await swipeSchedule(page,newId);
  const swipe=await scheduleOutcome(page,()=>calendar(page).locator('[data-task-reschedule-action="tomorrow"]').click());
  assert.equal(swipe.ok,true,JSON.stringify(swipe));
  assert.equal(swipe.receipts[0].after.dueDateISO,'2026-11-19');
  assert.equal(swipe.receipts[0].after.postponedDays,1);
  await page.waitForFunction(()=>document.getElementById('taskRescheduleFeedback').textContent==='✓ Rescheduled!');
  await critical.waitFor({state:'detached'});
  await week.locator(`#weekGrid [data-day-key="2026-11-19"] [data-task-id="${newId}"]`).waitFor();
  assert.equal(await today.evaluate(()=>localStorage.getItem(TaskPointsCore.ISOLATED_TODAY_LIST_KEY)),lists);
  assert.deepEqual(await verifiedRewards(page),history);
  assert.deepEqual(await partOfState(page),before);
  assert.deepEqual((await trashedTask(page,'t1')).recurrence,original.recurrence);
  assert.deepEqual((await scheduleReceipts(page)).map(row=>row.intent.choice.kind),
    ['postpone','snooze-one','snooze-week','pick-date','swipe-date']);
});

test('V2 Home scheduling preserves the different original-date rules for undated Tasks',async t=>{
  const {page}=await seedTrash(t,undefined,{create:true});
  await putCreateForm(page,{title:'Synthetic undated snooze',points:'-1.25'});
  const id=await saveCreateForm(page);
  await showTaskSheet(page,id);
  const skipped=await scheduleOutcome(page,()=>sheetAction(page,'bump').click());
  assert.equal(skipped.unchanged,true);
  assert.equal((await trashedTask(page,id)).dueDateISO,null);
  assert.equal((await scheduleReceipts(page)).length,0);
  assert.equal(await pendingSchedule(page),null);
  await showTaskSheet(page,id);
  const result=await scheduleOutcome(page,()=>sheetAction(page,'bump7').click());
  assert.equal(result.ok,true,JSON.stringify(result));
  const row=await trashedTask(page,id);
  assert.deepEqual([row.dueDateISO,row.originalDueDateISO,row.postponedDays],['2026-11-25','2026-11-25',7]);
});

test('V2 Home scheduling bulk Postpone commits all owned Tasks and journals only the unrelated V1 subset',async t=>{
  const {page,id}=await mixedScheduling(t);
  const baselines=await Promise.all(['t1',id].map(task=>trashedTask(page,task)));
  const legacyTask=await backingTask(page);
  const history=await verifiedRewards(page);
  const result=await scheduleOutcome(page,()=>bulkPostpone(page).click());
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.receipts.length,2);
  assert.equal(new Set(result.receipts.map(row=>row.intent.actionId.split(':')[0])).size,1);
  for(const receipt of result.receipts) {
    const before=baselines.find(row=>row.id===receipt.taskId);
    assert.equal(receipt.after.dueDateISO,quietDate);
    assert.equal(receipt.after.originalDueDateISO,before.originalDueDateISO);
    assert.equal(receipt.after.postponedDays,before.postponedDays+Number(quietDate.slice(-2))-Number(before.dueDateISO.slice(-2)));
  }
  const legacy=await page.evaluate(()=>{
    const core=TaskPointsCore;
    const state=core.applyPendingTaskMutations(core.readTaskPointsStoredState());
    return state.tasks.map(task=>[task.id,task.dueDateISO,task.postponedDays]);
  });
  assert.equal(legacy.find(row=>row[0]==='t2')?.[1],quietDate);
  assert.deepEqual(await backingTask(page),legacyTask);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.tasks.some(row=>row.id==='t1')),false);
  await assertCreationOutsideV1(page,[id]);
  assert.deepEqual(await verifiedRewards(page),history);
  assert.equal(await pendingSchedule(page),null);
});

test('V2 Home scheduling bulk aborts both V2 rows on the second receipt failure and reuses the exact envelope after quota',async t=>{
  const {page,id}=await mixedScheduling(t);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row,...args){
      if(row?.intent?.operation==='home-task-schedule' && window.failSchedule && ++window.scheduleAdds===2)
        throw new DOMException('Synthetic schedule quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    window.failSchedule=true;
    window.scheduleAdds=0;
  });
  const result=await scheduleOutcome(page,()=>bulkPostpone(page).click());
  assert.match(result.error,/Synthetic schedule quota/);
  const pending=await pendingSchedule(page);
  assert.deepEqual(await scheduleReceipts(page),[]);
  assert.equal((await trashedTask(page,'t1')).dueDateISO,schedulePast);
  assert.equal((await trashedTask(page,id)).dueDateISO,'2026-11-15');
  assert.equal((await partOfState(page)).task.dueDateISO,schedulePast);
  await page.evaluate(()=>{window.failSchedule=false;});
  const retry=await scheduleOutcome(page,()=>bulkPostpone(page).click());
  assert.equal(retry.ok,true,JSON.stringify(retry));
  assert.ok(retry.receipts.every(row=>row.intent.actionId.startsWith(pending.intent.actionId+':')));
  await page.getByRole('status').filter({hasText:'Review the remaining overdue V1 Tasks'}).waitFor();
  assert.equal((await partOfState(page)).task.dueDateISO,schedulePast);
  assert.equal((await pendingSchedule(page)).intent.actionId,pending.intent.actionId);
  const confirmed=await scheduleOutcome(page,()=>checkSchedule(page).click());
  assert.deepEqual(confirmed.receipts,retry.receipts);
  await bulkPostpone(page).click();
  await page.waitForFunction(day=>{
    const core=TaskPointsCore;
    return core.applyPendingTaskMutations(core.readTaskPointsStoredState()).tasks.find(row=>row.id==='t2').dueDateISO===day;
  },quietDate);
  assert.equal((await scheduleReceipts(page)).length,2);
});

for(const phase of ['before commit','after commit']) test(
  `V2 Home scheduling recovers interrupted mixed bulk ${phase} after Chromium restart without replaying V1`,async t=>{
    const profile=await completionProfile(t);
    const {page,id}=await mixedScheduling(t,profile.context);
    await interruptOwnedWrite(page,phase);
    await bulkPostpone(page).click();
    await page.waitForFunction(()=>window.ownedInterruptionReached===true);
    assert.notEqual(await page.evaluate(()=>window.ownerScheduleOutcome?.ok),true);
    const saved=await pendingSchedule(page);
    assert.deepEqual(saved.legacyIds,['t2']);
    const reopened=await profile.restart();
    const home=await openScoringPage(reopened,'index.html');
    await home.setViewportSize({width:390,height:844});
    await checkSchedule(home).waitFor();
    const finished=phase==='after commit';
    const rows=await scheduleReceipts(home);
    assert.equal(rows.length,finished?2:0);
    if(finished) assert.ok(rows.every(row=>row.intent.actionId.startsWith(saved.intent.actionId+':')));
    assert.equal((await trashedTask(home,id)).dueDateISO,finished?quietDate:'2026-11-15');
    assert.equal((await partOfState(home)).task.dueDateISO,schedulePast);
    await assert.rejects(home.evaluate(rev=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(rev), (await owned(home)).meta.revision),
      /rollback_pending_task_schedule_requires_review/);
    const recovery=await scheduleOutcome(home,()=>checkSchedule(home).click());
    assert.equal(recovery.ok,finished,JSON.stringify(recovery));
    await home.getByRole('status').filter({hasText:finished?'Review the remaining overdue V1 Tasks':'did not commit'}).waitFor();
    assert.equal(await pendingSchedule(home),null);
    assert.deepEqual(await scheduleReceipts(home),rows);
    assert.equal((await partOfState(home)).task.dueDateISO,schedulePast);
    await bulkPostpone(home).click();
    await home.waitForFunction(day=>{
      const core=TaskPointsCore;
      return core.applyPendingTaskMutations(core.readTaskPointsStoredState()).tasks.find(row=>row.id==='t2').dueDateISO===day;
    },quietDate);
    assert.equal((await scheduleReceipts(home)).length,2);
  });

test('V2 Home scheduling verifies lost responses and refuses a stale sheet, stale editor and competing Done',async t=>{
  const {page,context}=await seedTrash(t,undefined,{recurrence:{mode:'daily'}});
  const peer=await openScoringPage(context,'index.html');
  const editor=await openScoringPage(context,'index.html');
  await openRepeatEditor(editor);
  await titleField(editor).fill('Synthetic competing editor');
  await showTaskSheet(peer);
  await showTaskSheet(page);
  await page.evaluate(()=>{
    const api=TaskPointsStateRuntimeV2, commit=api.commitIsolatedTaskScheduling;
    api.commitIsolatedTaskScheduling=async (...args)=>{
      const result=await commit(...args);
      if(args[1]?.replayOnly===false && !window.lostSchedule) {
        window.lostSchedule=result.receipts;
        throw Error('Synthetic lost scheduling response');
      }
      return result;
    };
  });
  const saved=await scheduleOutcome(page,()=>sheetAction(page,'bump7').click());
  assert.equal(saved.ok,true,JSON.stringify(saved));
  assert.equal(saved.replayed,true);
  assert.deepEqual(saved.receipts,await page.evaluate(()=>window.lostSchedule));
  assert.equal(saved.receipts[0].after.dueDateISO,'2026-11-25');
  assert.equal(await pendingSchedule(page),null);
  const staleSheet=await scheduleOutcome(peer,()=>sheetAction(peer,'bump').click());
  assert.match(staleSheet.error,/owned_task_stale_edit/);
  const staleEditor=await submitTaskEdit(editor);
  assert.match(staleEditor.error,/owned_task_stale_edit/);
  await scheduleOutcome(peer,()=>checkSchedule(peer).click());
  assert.deepEqual(await scheduleReceipts(page),saved.receipts);

  await setSchedulingDue(page,quietDate);
  const today=await openScoringPage(context,'today.html');
  await todayTask(today,'t1').waitFor();
  const intent=await prepareCompletion(today,'today');
  await showTaskSheet(page);
  // Submit both requests with the same verified Task revision. Only one
  // mutation can own that revision, and Done still earns at most one award.
  const [schedule,done]=await Promise.all([
    scheduleOutcome(page,()=>sheetAction(page,'bump').click()),
    commitCompletion(today,intent).then(result=>({ok:true,result}),error=>({ok:false,error:error.message}))
  ]);
  assert.equal(Number(schedule.ok)+Number(done.ok),1,JSON.stringify({schedule,done}));
  assert.match((schedule.ok?done:schedule).error,/stale|not_applicable/);
  assert.equal((await completionReceipts(page)).length,Number(done.ok));
  assert.equal((await scheduleReceipts(page)).length,1+Number(schedule.ok));
});

test('V2 Home scheduling refuses deleted IDs and restores scheduled metadata and rewards in fresh V1',async t=>{
  const {page,context,legacyRewards}=await seedTrash(t,undefined,{create:true,recurrence:{mode:'daily'}});
  await showTaskSheet(page);
  const scheduled=await scheduleOutcome(page,()=>sheetAction(page,'bump7').click());
  assert.equal(scheduled.ok,true,JSON.stringify(scheduled));
  await putCreateForm(page,{title:'Synthetic tombstoned scheduling target',due:quietDate,repeat:'daily',points:'-2.75'});
  const id=await saveCreateForm(page);
  await taskCard(page,id).locator('[data-task-action="complete"]').click();
  await page.waitForFunction(async id=>(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks()).journal.some(row=>row.taskId===id&&row.completion),id);
  await taskCard(page,id).locator('button[aria-label="Done today"]').waitFor({state:'attached'});
  await showTaskSheet(page,id);
  const scheduledCreated=await scheduleOutcome(page,()=>sheetAction(page,'bump').click());
  assert.equal(scheduledCreated.ok,true,JSON.stringify(scheduledCreated));
  const stale=await page.evaluate(id=>({
    actionId:crypto.randomUUID(),bases:[TaskPointsOwnedTaskExperiment.currentScheduleBasis(id)],
    choice:{kind:'pick-date',day:TaskPointsCore.todayKey(),zone:Intl.DateTimeFormat().resolvedOptions().timeZone,date:'2026-11-23'}
  }),id);
  stale.generation=stale.bases[0].generation;
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,id));
  const trash=await openScoringPage(context,'trash.html');
  await trashCommit(trash,foreverIntent(deletion));
  await trash.close();
  await assert.rejects(page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskScheduling(intent),stale),/owned_task_permanently_deleted/);

  const history=await verifiedRewards(page);
  const before=await partOfState(page);
  const revision=(await owned(page)).meta.revision;
  const detached=await page.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  assert.deepEqual(detached.permanentIds,[id]);
  assert.deepEqual(detached.completions,history);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());
  await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,detached),{verified:true,checksum:detached.checksum});
  const v1=await openScoringPage(fresh,'index.html');
  await taskCard(v1,'t1').waitFor();
  const restored=await backingTask(v1);
  assert.deepEqual(restored,scheduled.receipts[0].after);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...history]);
  assert.equal(await taskCard(v1,id).count(),0);
  await saveOrdinaryHome(v1);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...history]);
  assert.deepEqual(await partOfState(v1),{...before,unknownTask:restored.unknownTask});
});

test('V2 Home scheduling reports a separate V1 journal failure and leaves its subset safe to retry',async t=>{
  const {page}=await mixedScheduling(t);
  await page.evaluate(()=>{
    const core=TaskPointsCore, write=core.journalTaskUpdates;
    core.journalTaskUpdates=(...args)=>{
      core.journalTaskUpdates=write;
      throw new DOMException('Synthetic V1 bulk journal quota','QuotaExceededError');
    };
  });
  const result=await scheduleOutcome(page,()=>bulkPostpone(page).click());
  assert.equal(result.confirmedDurable,true);
  assert.equal(result.legacyReviewRequired,true);
  assert.equal((await scheduleReceipts(page)).length,2);
  assert.equal((await partOfState(page)).task.dueDateISO,schedulePast);
  await page.getByRole('status').filter({hasText:'Review the remaining overdue V1 Tasks'}).waitFor();
  await page.reload();
  await waitHome(page);
  const review=await scheduleOutcome(page,()=>checkSchedule(page).click());
  assert.deepEqual(review.receipts,result.receipts);
  await bulkPostpone(page).click();
  await page.waitForFunction(day=>{
    const core=TaskPointsCore;
    return core.applyPendingTaskMutations(core.readTaskPointsStoredState()).tasks.find(row=>row.id==='t2').dueDateISO===day;
  },quietDate);
  assert.deepEqual(await scheduleReceipts(page),result.receipts);
});

test('V2 Home scheduling counts calendar days through DST and refuses an uncommitted request from the prior local day',async t=>{
  const {page}=await seedTrash(t,undefined,{recurrence:{mode:'weekly'}});
  await setSchedulingDue(page,'2026-03-06');
  await page.clock.setFixedTime(new Date('2026-03-08T16:00:00.000Z'));
  await page.reload();
  await waitHome(page);
  await showScheduleCard(page);
  const result=await scheduleOutcome(page,()=>individualPostpone(page).click());
  assert.equal(result.ok,true,JSON.stringify(result));
  const [receipt]=result.receipts;
  assert.equal(receipt.after.dueDateISO,'2026-03-08');
  assert.equal(receipt.after.postponedDays,receipt.before.postponedDays+2);
  assert.deepEqual(receipt.after.recurrence,receipt.before.recurrence);
  const stale=await page.evaluate(()=>{
    const basis=TaskPointsOwnedTaskExperiment.currentScheduleBasis('t1');
    return {actionId:crypto.randomUUID(),generation:basis.generation,bases:[basis],
      choice:{kind:'snooze-one',day:'2026-03-07',zone:Intl.DateTimeFormat().resolvedOptions().timeZone}};
  });
  await assert.rejects(page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskScheduling(intent),stale),
    /owned_schedule_day_or_zone_changed/);
  assert.deepEqual(await scheduleReceipts(page),[receipt]);
});

const statusReceipts = async page=>(await owned(page)).journal.filter(row=>row.type==='isolated-task-status');
const archiveTask=(page,id='t1')=>page.locator(`#archiveList [data-task-id="${id}"]`);
const archiveControl=(page,id,name)=>archiveTask(page,id).getByRole('button',{name,exact:true});
async function statusOutcome(page,click){
  await page.evaluate(()=>{window.ownerOutcome=null;});
  await click();
  await page.waitForFunction(()=>window.ownerOutcome!==null);
  return page.evaluate(()=>window.ownerOutcome);
}

async function homeStatus(page,id,action,{sheet=false}={}){
  if(sheet){
    await showTaskSheet(page,id);
    return statusOutcome(page,()=>sheetAction(page,action).click());
  }
  const card=await showScheduleCard(page,id);
  const body=card.locator('[data-task-card-body]');
  if(await body.getAttribute('aria-expanded')==='false')await body.press('Enter');
  return statusOutcome(page,()=>card.locator(`[data-task-action="${action}"]`).click());
}

const waitStatusCount=(page,count)=>page.evaluate(async count=>{
  const until=performance.now()+10000;
  do {
    const {journal}=await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks();
    if(journal.filter(row=>row.type==='isolated-task-status').length===count)return;
    await new Promise(resolve=>setTimeout(resolve,30));
  } while(performance.now()<until);
  throw Error('Expected '+count+' verified status receipts');
},count);
async function archiveReady(page,id='t1'){
  const control=archiveControl(page,id,'Un-Archive');
  await control.waitFor();
  await page.waitForFunction(id=>document.querySelector(`#archiveList [data-task-id="${id}"] button`)?.disabled===false,id);
}
async function approveDeclines(page){
  page.removeAllListeners('dialog');
  page.on('dialog',async dialog=>{
    if(dialog.type()==='confirm'){
      assert.equal(dialog.message(),'Won’t do this task? It will be removed.');
      await dialog.accept();
    } else await dialog.dismiss();
  });
}

test('V2 status real Hide and Un-Archive refresh all views, and Home one-off decline stays out of Trash',async t=>{
  const {page,context}=await seedTrash(t,undefined,{recurrence:{mode:'none'}});
  await openTaskEdit(page);
  await editCard(page).locator('[data-field="importance"]').selectOption('Critical');
  assert.equal((await submitTaskEdit(page)).ok,true);
  const archive=await openScoringPage(context,'archive.html');
  const today=await openScoringPage(context,'today.html');
  await today.setViewportSize({width:390,height:844});
  await today.reload();
  const week=await openScoringPage(context,'week.html');
  const trash=await openScoringPage(context,'trash.html');
  const critical=today.locator('#criticalTasksIsland[data-active="1"]');
  await critical.waitFor({state:'attached'});
  await todayTask(today).waitFor();
  await weekTask(week).waitFor();

  const before=await trashedTask(page,'t1');
  const legacy=await backingTask(page);
  const earned=await verifiedRewards(page);
  const original=structuredClone(cleanedTodayList);
  original.tasksByDay[quietDate].push('t1');
  original.orderByDay[quietDate].splice(2,0,'task:t1');
  await writeTodayFixture(page,JSON.stringify(original));

  const hidden=await homeStatus(page,'t1','hide',{sheet:true});
  assert.equal(hidden.ok,true,JSON.stringify(hidden));
  assert.deepEqual(hidden.receipt.after,{...before,hidden:true,status:'hidden',updatedAtISO:hidden.receipt.committedAtISO});
  await archiveReady(archive);
  await taskCard(page,'t1').waitFor({state:'detached'});
  await todayTask(today).waitFor({state:'detached'});
  await critical.waitFor({state:'detached'});
  await weekTask(week).waitFor(); // V1 Week still shows hidden scheduled Tasks.
  assert.equal(await trashListing(trash,before.title).count(),0);
  await waitTodayBytes(today,JSON.stringify(cleanedTodayList));

  await archiveControl(archive,'t1','Un-Archive').click();
  await waitStatusCount(page,2);
  await archiveTask(archive).waitFor({state:'detached'});
  await taskCard(page,'t1').waitFor();
  await todayTask(today).waitFor();
  await critical.waitFor({state:'attached'});
  const restored=await trashedTask(page,'t1');
  assert.deepEqual(restored,{...before,hidden:false,status:'active',updatedAtISO:restored.updatedAtISO});
  assert.deepEqual(await verifiedRewards(page),earned);

  await showTaskSheet(page);
  const refused=page.waitForEvent('dialog');
  await sheetAction(page,'wont-do').click();
  assert.equal((await refused).message(),'Won’t do this task? It will be removed.');
  assert.equal((await statusReceipts(page)).length,2);
  await approveDeclines(page);
  const declined=await homeStatus(page,'t1','wont-do');
  assert.equal(declined.ok,true,JSON.stringify(declined));
  assert.deepEqual(declined.receipt.after,{...restored,status:'wontdo',deletedAtISO:null,deletedAt:null,prevStatus:null,
    updatedAtISO:declined.receipt.committedAtISO});
  await taskCard(page,'t1').waitFor({state:'detached'});
  await todayTask(today).waitFor({state:'detached'});
  await weekTask(week).waitFor({state:'detached'});
  await critical.waitFor({state:'detached'});
  assert.equal(await archiveTask(archive).count(),0);
  assert.equal(await trashListing(trash,before.title).count(),0);
  assert.deepEqual(await verifiedRewards(page),earned);
  assert.deepEqual(await backingTask(page),legacy);
});

test('V2 status Archive one-off decline keeps its real Trash and Restore behavior without creating an Undo or a reward',async t=>{
  const {page,context}=await seedTrash(t,undefined,{create:true});
  await putCreateForm(page,{title:'Synthetic archived decline',due:quietDate,points:'11'});
  const id=await saveCreateForm(page);
  const archive=await openScoringPage(context,'archive.html');
  const trash=await openScoringPage(context,'trash.html');
  const earned=await verifiedRewards(page);
  const hidden=await homeStatus(page,id,'hide');
  assert.equal(hidden.ok,true,JSON.stringify(hidden));
  await archiveReady(archive,id);
  await approveDeclines(archive);
  await archiveControl(archive,id,'Won’t do').click();
  await waitStatusCount(page,2);
  const [,declined]=await statusReceipts(page);
  assert.deepEqual(declined.after,{...hidden.receipt.after,deletedAtISO:declined.committedAtISO,
    updatedAtISO:declined.committedAtISO});
  await archiveTask(archive,id).waitFor({state:'detached'});
  await trashRestore(trash,id).waitFor();
  assert.equal(await trashUndo(page,id).count(),0);
  await assert.rejects(trashCommit(page,undoIntent(declined)),/owned_task_undo_expired/);
  await restoreViaTrash(trash,id);
  await archiveReady(archive,id);
  const restored=await trashedTask(page,id);
  assert.deepEqual([restored.hidden,restored.status,restored.deletedAtISO],[true,'active',null]);
  await archiveControl(archive,id,'Un-Archive').click();
  await waitStatusCount(page,3);
  assert.deepEqual([ (await trashedTask(page,id)).hidden,(await trashedTask(page,id)).status ],[false,'active']);
  assert.deepEqual(await verifiedRewards(page),earned);
  await assertCreationOutsideV1(page,[id]);
});

test('V2 status recurring skips keep source-specific dates, recurrence, counters and earned history',async t=>{
  const {page,context}=await seedTrash(t,undefined,{recurrence:{mode:'everyWeekday'}});
  await setSchedulingDue(page,'2026-11-13'); // Friday before the selected Wednesday.
  const archived=await openScoringPage(context,'archive.html');
  const history=await verifiedRewards(page);
  const before=await trashedTask(page,'t1');
  await setTrashClock(page,6000);
  const skipped=await homeStatus(page,'t1','wont-do');
  assert.equal(skipped.ok,true,JSON.stringify(skipped));
  assert.deepEqual(skipped.receipt.after,{...before,dueDateISO:'2026-11-16',skipDates:['2026-11-13']});
  assert.equal(skipped.receipt.completion,undefined);
  const hidden=await homeStatus(page,'t1','hide');
  assert.equal(hidden.ok,true,JSON.stringify(hidden));
  await archiveReady(archived);
  await setTrashClock(archived,10000);
  await archiveControl(archived,'t1','Won’t do').click();
  await waitStatusCount(page,3);
  const [, , archiveSkip]=await statusReceipts(page);
  assert.deepEqual(archiveSkip.after,{...hidden.receipt.after,dueDateISO:'2026-11-17',
    skipDates:['2026-11-13',quietDate],updatedAtISO:archiveSkip.committedAtISO});
  assert.deepEqual(await verifiedRewards(page),history);
  assert.equal((await completionReceipts(page)).length,0);
  assert.equal((await trashReceipts(page)).length,0);
});

test('V2 status Archive Done awards the latest verified points once, preserves Archive rules and rolls back to fresh V1',async t=>{
  const {page,context,legacyRewards}=await seedTrash(t,undefined,{create:true,recurrence:{mode:'custom',customCount:1,customUnit:'month'}});
  await openTaskEdit(page);
  await dueField(page).fill('2026-10-31');
  await pointsField(page).fill('12.75');
  const edit=await submitTaskEdit(page);
  assert.equal(edit.ok,true,JSON.stringify(edit));
  const recurring=await homeStatus(page,'t1','hide');
  assert.equal(recurring.ok,true,JSON.stringify(recurring));
  await putCreateForm(page,{title:'Synthetic Archive one-off Done',due:quietDate,points:'-2.75'});
  const oneOff=await saveCreateForm(page);
  assert.equal((await homeStatus(page,oneOff,'hide')).ok,true);
  await putCreateForm(page,{title:'Synthetic permanently retired Archive task',due:quietDate,points:'1'});
  const retired=await saveCreateForm(page);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,retired));
  const trash=await openScoringPage(context,'trash.html');
  await trashCommit(trash,foreverIntent(deletion));
  await trash.close();

  const archive=await openScoringPage(context,'archive.html');
  await archiveReady(archive);
  await archiveReady(archive,oneOff);
  const today=await openScoringPage(context,'today.html');
  const historical=await verifiedRewards(page);
  await archiveControl(archive,'t1','Done').click();
  await archiveControl(archive,'t1','Done').waitFor({state:'attached'});
  await archive.waitForFunction(()=>document.querySelector('#archiveList [data-task-id="t1"] .btn-check')?.disabled);
  await archive.evaluate(()=>{document.querySelector('#archiveList [data-task-id="t1"] .btn-check').click();});
  await archiveControl(archive,oneOff,'Done').click();
  await archiveTask(archive,oneOff).waitFor({state:'detached'});
  await todayTask(today,'t1').and(today.locator('.is-done')).waitFor();
  await todayTask(today,oneOff).and(today.locator('.is-done')).waitFor();

  const [rDone,oneDone]=await completionReceipts(page);
  assert.deepEqual([rDone.intent.source,rDone.completion.source,rDone.completion.points],['archive','task',12.75]);
  assert.deepEqual(rDone.after,{...rDone.before,dueDateISO:'2026-12-01',postponedDays:0,completedAtISO:null,
    updatedAtISO:rDone.committedAtISO});
  assert.deepEqual([oneDone.intent.source,oneDone.completion.points],['archive',-2.75]);
  assert.deepEqual(oneDone.after,{...oneDone.before,completedAtISO:oneDone.committedAtISO,updatedAtISO:oneDone.committedAtISO});
  const totals=(await scoresFromCore(today)).totals;
  assert.equal(totals[quietDate],13);
  assert.deepEqual(await verifiedRewards(page),[...historical,rDone.completion,oneDone.completion]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  await assert.rejects(trashCommit(archive,{operation:'archive-unarchive',taskId:retired,expectedRevision:deletion.revision,
    generation:deletion.generation,day:quietDate}),/owned_task_permanently_deleted/);
  await assert.rejects(archive.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('archive',id),retired),
    /owned_task_permanently_deleted/);

  await archive.close();await today.close();
  const revision=(await owned(page)).meta.revision;
  const checkpoint=await page.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  assert.deepEqual(checkpoint.permanentIds,[retired]);
  assert.deepEqual(checkpoint.snapshot.tasks.find(row=>row.id==='t1'),rDone.after);
  assert.deepEqual(checkpoint.snapshot.tasks.find(row=>row.id===oneOff),oneDone.after);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());
  await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const freshArchive=await openScoringPage(fresh,'archive.html');
  await freshArchive.locator('#archiveList .task-title').filter({hasText:rDone.after.title}).waitFor();
  assert.equal(await freshArchive.locator('#archiveList .task-title').filter({hasText:oneDone.after.title}).count(),0);
  const freshHome=await openScoringPage(fresh,'index.html');
  await taskCard(freshHome,'t2').waitFor();
  assert.equal(await taskCard(freshHome,retired).count(),0);
  assert.deepEqual((await scoresFromCore(freshHome)).totals,totals);
  assert.deepEqual(await canonicalCompletions(freshHome),[...legacyRewards,...checkpoint.completions]);
});

test('V2 status refuses a stale Home action sheet and serializes Archive Un-Archive against Archive Done',async t=>{
  const {page,context}=await seedTrash(t);
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  await showTaskSheet(peer);
  const hidden=await homeStatus(page,'t1','hide');
  assert.equal(hidden.ok,true);
  const refused=await statusOutcome(peer,()=>sheetAction(peer,'wont-do').click());
  assert.match(refused.error,/owned_task_stale_edit/);

  const archive=await openScoringPage(context,'archive.html');
  const other=await openScoringPage(context,'archive.html');
  await archiveReady(archive);
  await archiveReady(other);
  await archive.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedOwnedTaskTrash;
    runtime.commitIsolatedOwnedTaskTrash=intent=>new Promise(resolve=>{
      window.releaseArchiveStatus=()=>resolve(commit(intent));
    }).then(value=>{window.archiveStatusResult=value;return value;});
  });
  await other.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedTaskCompletion;
    runtime.commitIsolatedTaskCompletion=intent=>new Promise(resolve=>{
      window.releaseArchiveDone=()=>resolve(commit(intent));
    }).then(value=>{window.archiveDoneResult=value;return value;});
  });
  await Promise.all([archiveControl(archive,'t1','Un-Archive').click(),archiveControl(other,'t1','Done').click()]);
  await Promise.all([archive.waitForFunction(()=>window.releaseArchiveStatus),other.waitForFunction(()=>window.releaseArchiveDone)]);
  await Promise.all([archive.evaluate(()=>{releaseArchiveStatus();}),other.evaluate(()=>{releaseArchiveDone();})]);
  await Promise.all([archive,other].map(tab=>tab.waitForFunction(()=>!document.querySelector('#archiveList [aria-busy="true"]'))));
  const statuses=await statusReceipts(page), completions=await completionReceipts(page);
  assert.equal(statuses.length+completions.length,2);
  assert.equal((await trashedTask(page,'t1')).hidden,completions.length===1);
});

test('V2 status Archive skip recovers a lost response, refuses quota and does not duplicate an exact request',async t=>{
  const {page,context}=await seedTrash(t,undefined,{recurrence:{mode:'weekly'}});
  const hidden=await homeStatus(page,'t1','hide');
  assert.equal(hidden.ok,true);
  const archive=await openScoringPage(context,'archive.html');
  await archiveReady(archive);
  await archive.evaluate(()=>{
    const api=TaskPointsStateRuntimeV2,commit=api.commitIsolatedOwnedTaskTrash;
    const add=IDBObjectStore.prototype.add;
    window.failStatusQuota=true;
    IDBObjectStore.prototype.add=function(row,...args){
      if(window.failStatusQuota && row?.type==='isolated-task-status')
        throw new DOMException('Synthetic status quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
    api.commitIsolatedOwnedTaskTrash=async intent=>{
      window.lastStatusIntent=intent;
      const result=await commit(intent);
      if(!window.lostStatusReceipt) {
        window.lostStatusReceipt=result.receipt;
        throw Error('Synthetic lost status response');
      }
      return result;
    };
  });
  const quota=archive.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='alert'});
  await archiveControl(archive,'t1','Won’t do').click();
  assert.match((await quota).message(),/Synthetic status quota/);
  assert.deepEqual(await statusReceipts(page),[hidden.receipt]);
  await archive.evaluate(()=>{window.failStatusQuota=false;});
  await archiveReady(archive);
  await archiveControl(archive,'t1','Won’t do').click();
  await waitStatusCount(page,2);
  const [,skip]=await statusReceipts(page);
  assert.deepEqual(skip,await archive.evaluate(()=>lostStatusReceipt));
  assert.equal(skip.after.dueDateISO,'2026-11-25');
  const input=await archive.evaluate(()=>lastStatusIntent);
  await archive.reload();
  assert.deepEqual(await trashCommit(archive,input),{confirmedDurable:true,replayed:true,receipt:skip});
  assert.equal((await statusReceipts(page)).length,2);
});

for(const phase of ['before commit','after commit'])test(
  `V2 status Hide interrupted ${phase} reopens safely and reconciles Today after Chromium restart`,async t=>{
    const profile=await completionProfile(t);
    const {page}=await seedTrash(t,profile.context);
    const original=structuredClone(cleanedTodayList);
    original.tasksByDay[quietDate].push('t1');
    original.orderByDay[quietDate].push('task:t1');
    await writeTodayFixture(page,JSON.stringify(original));
    await showTaskSheet(page);
    await interruptOwnedWrite(page,phase);
    await sheetAction(page,'hide').click();
    await page.waitForFunction(()=>window.ownedInterruptionReached===true);
    assert.notEqual(await page.evaluate(()=>window.ownerOutcome?.ok),true);
    const restarted=await profile.restart();
    const home=await openScoringPage(restarted,'index.html');
    const archive=await openScoringPage(restarted,'archive.html');
    const after=phase==='after commit';
    assert.equal((await statusReceipts(home)).length,Number(after));
    if(after){
      await archiveReady(archive);
      await waitTodayBytes(home,JSON.stringify(cleanedTodayList));
      assert.equal(await taskCard(home,'t1').count(),0);
    } else{
      await taskCard(home,'t1').waitFor();
      assert.equal(await archiveTask(archive).count(),0);
      assert.deepEqual(JSON.parse(await todayBytes(home)),original);
    }
  });

test('V2 status preserves ordinary V1 Archive controls with experimental ownership disabled',async t=>{
  const {page}=await prepareCompletionBoundary(t);
  await page.evaluate(()=>{
    const core=TaskPointsCore;
    const source=core.readTaskPointsStoredState();
    const task=source.tasks.find(row=>row.id==='t1');
    Object.assign(task,{recurrence:{mode:'weekly'},postponedDays:4});
    core.writeTaskPointsStoredState(source);
  });
  await page.reload();
  await waitHome(page);
  assert.equal(await page.evaluate(()=>TaskPointsCore.usesIsolatedTaskScoring()),false);
  const card=await showScheduleCard(page);
  await card.locator('[data-task-card-body]').press('Enter');
  await card.getByRole('button',{name:'Hide',exact:true}).click();
  await card.waitFor({state:'detached'});
  await page.evaluate(()=>{
    TaskPointsCore.flushPendingSaves();
    TaskPointsCore.flushPendingTaskMutations();
  });
  const history=await canonicalCompletions(page);
  const archive=page;
  await archive.goto(origin+prefix+'archive.html');
  const listed=archive.locator('#archiveList .glass').filter({hasText:'Synthetic V2 target'});
  await listed.getByRole('button',{name:'Un-Archive',exact:true}).waitFor();
  const original=await backingTask(archive);
  assert.deepEqual(original.recurrence,{mode:'weekly'});
  assert.deepEqual(await archive.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.tasks),[]);
  const actionTime=Math.max(Date.parse(trashClock),Date.parse(original.updatedAtISO)||0,Date.parse(original.createdAtISO)||0)+1000;
  await archive.clock.setFixedTime(new Date(actionTime));
  await archive.evaluate(()=>{
    const core=TaskPointsCore,save=core.saveStateSnapshot;
    window.archiveVerifiedWrites=[];
    core.saveStateSnapshot=(...args)=>{
      const result=save(...args);
      const persisted=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
      archiveVerifiedWrites.push(persisted.tasks.find(row=>row.id==='t1'));
      return result;
    };
  });
  await listed.getByRole('button',{name:'Done',exact:true}).click();
  const [fresh]= (await canonicalCompletions(archive)).filter(row=>!history.some(old=>old.id===row.id));
  assert.deepEqual([fresh.taskId,fresh.points,fresh.source],['t1',5,'task']);
  const written=await archive.evaluate(at=>archiveVerifiedWrites.find(row=>row.updatedAtISO===at),new Date(actionTime).toISOString());
  assert.ok(written,'The V1 Done write was verified before returning');
  assert.deepEqual([written.hidden,written.dueDateISO,written.postponedDays],[true,'2026-11-25',0]);
  const completed=await backingTask(archive);
  await t.test('V1 Archive Done keeps its saved advance after the full worker bundle runs',
    {todo:'The V1 Task row reverts in this fixture on e4cab9e0 and this branch'},()=>{
      assert.deepEqual([completed.hidden,completed.dueDateISO,completed.postponedDays],[true,'2026-11-25',0]);
    });
  await archive.clock.setFixedTime(new Date(actionTime+1000));
  await listed.getByRole('button',{name:'Un-Archive',exact:true}).click();
  const writtenUnarchive=await archive.evaluate(at=>archiveVerifiedWrites.find(row=>row.updatedAtISO===at),
    new Date(actionTime+1000).toISOString());
  assert.equal(writtenUnarchive?.hidden,false);
  const unarchived=await backingTask(archive);
  await t.test('Ordinary V1 Un-Archive remains visible after the full worker bundle runs',
    {todo:'The V1 Task row reverts in this fixture on e4cab9e0 and this branch'},()=>{
      assert.equal(unarchived.hidden,false);
    });
  assert.equal(await archive.evaluate(()=>TaskPointsCore.usesIsolatedTaskScoring()),false);
});

test('V2 status refuses unsupported recurrence evidence and preserves malformed Today bytes while Hide is durable',async t=>{
  const {page,context}=await seedTrash(t,undefined,{recurrence:{mode:'custom',customCount:2,customUnit:'unknown'}});
  const baseline=await trashedTask(page,'t1');
  const malformed='{"tasksByDay":{"2026-11-18":';
  await writeTodayFixture(page,malformed);
  const refused=await homeStatus(page,'t1','wont-do');
  assert.match(refused.error,/owned_task_skip_recurrence_unreadable/);
  assert.deepEqual(await trashedTask(page,'t1'),baseline);
  assert.deepEqual(await statusReceipts(page),[]);
  const hidden=await homeStatus(page,'t1','hide');
  assert.equal(hidden.ok,true);
  const archive=await openScoringPage(context,'archive.html');
  await archiveReady(archive);
  await assert.rejects(commitCompletion(archive,await prepareCompletion(archive,'archive')), /owned_archive_recurrence_unreadable/);
  assert.deepEqual(await completionReceipts(page),[]);
  await assert.rejects(archive.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()));
  assert.equal(await todayBytes(archive),malformed);
  assert.equal((await trashedTask(page,'t1')).hidden,true);
});

test('V2 status simultaneous real Archive Done clicks share one receipt and block a same-day Home reward',async t=>{
  const {page,context}=await seedTrash(t);
  const hidden=await homeStatus(page,'t1','hide');
  assert.equal(hidden.ok,true);
  const left=await openScoringPage(context,'archive.html');
  const right=await openScoringPage(context,'archive.html');
  for(const tab of [left,right]) {
    await archiveReady(tab);
    await tab.evaluate(()=>{
      const api=TaskPointsStateRuntimeV2, commit=api.commitIsolatedTaskCompletion;
      api.commitIsolatedTaskCompletion=intent=>new Promise(resolve=>{
        window.releaseArchiveAward=()=>resolve(commit(intent));
      }).then(result=>{window.archiveAward=result;return result;});
    });
  }
  await Promise.all([left,right].map(tab=>archiveControl(tab,'t1','Done').click()));
  await Promise.all([left,right].map(tab=>tab.waitForFunction(()=>window.releaseArchiveAward)));
  await Promise.all([left,right].map(tab=>tab.evaluate(()=>{releaseArchiveAward();})));
  for(const tab of [left,right]) await tab.waitForFunction(()=>window.archiveAward?.confirmedDurable);
  const awards=await Promise.all([left,right].map(tab=>tab.evaluate(()=>archiveAward)));
  assert.deepEqual(awards[0].receipt,awards[1].receipt);
  assert.equal(awards.filter(row=>row.replayed).length,1);
  assert.deepEqual(await completionReceipts(page),[awards[0].receipt]);
  await archiveReady(left);
  await archiveControl(left,'t1','Un-Archive').click();
  await waitStatusCount(page,2);
  await assert.rejects(commitCompletion(page,await prepareCompletion(page,'home')),/owned_completion_already_awarded/);
  assert.deepEqual(await completionReceipts(page),[awards[0].receipt]);
});

const weekSlot = (page,day) => page.locator(`#weekGrid [data-day-key="${day}"]`);
const weekCard = (page,day,id='t1') => weekSlot(page,day).locator(`[data-task-id="${id}"]`);
const weekAction = (page,day,action,id='t1') => weekCard(page,day,id).locator(`[data-week-task-action="${action}"]`);
const weekNav = (page,action) => page.locator(`#weekTasksSection [data-week-nav="${action}"]`).click();
const withWeekActions = (t,context,options) => seedTrash(t,context,{create:true,week:true,...options});
const weekReceipt = async (page,kind,taskId='t1') => {
  const until=Date.now()+12000;
  do {
    const {journal}=await owned(page);
    const receipt=journal.find(row=>row.taskId===taskId && (row.intent.choice?.kind===kind
      || row.intent.operation===kind || row.intent.source===kind));
    if(receipt)return receipt;
    await new Promise(resolve=>setTimeout(resolve,30));
  } while(Date.now()<until);
  assert.fail('Expected a verified '+kind+' receipt for '+taskId);
};
const weekDialogs = page => {
  const messages=[];
  page.removeAllListeners('dialog');
  page.on('dialog',async dialog=>{messages.push(dialog.message());await dialog.accept();});
  return messages;
};
const weekTodayStore = (seed, days, taskId='t1') => {
  const store=structuredClone(seed);
  for (const day of days) {
    store.tasksByDay[day]=[...(store.tasksByDay[day] || []),taskId];
    store.orderByDay[day]=[...(store.orderByDay[day] || []),'task:'+taskId];
  }
  return store;
};

test('V2 Week +1 Day and Postpone use the visible due date and preserve history and unrelated Today ordering',async t=>{
  const start='2026-11-14', bumped='2026-11-15';
  const {page,context}=await withWeekActions(t,undefined,{dueDateISO:start});
  const initial=await trashedTask(page,'t1'), rewards=await verifiedRewards(page);
  const legacy=await backingTask(page);
  const expected=structuredClone(cleanedTodayList);
  const list=weekTodayStore(expected,[start,bumped,quietDate]);
  const week=await openScoringPage(context,'week.html');
  await weekNav(week,'prev');
  const today=await openScoringPage(context,'today.html');
  await writeTodayFixture(page,JSON.stringify(list));
  await weekAction(week,start,'bump').click();
  const bumpedReceipt=await weekReceipt(week,'week-plus-one-day');
  assert.equal(bumpedReceipt.after.dueDateISO,bumped);
  assert.equal(bumpedReceipt.after.postponedDays,initial.postponedDays+1);
  await weekCard(week,bumped).waitFor();
  expected.tasksByDay[start]=[];
  expected.orderByDay[start]=[];
  expected.tasksByDay[bumped]=list.tasksByDay[bumped];
  expected.orderByDay[bumped]=list.orderByDay[bumped];
  expected.tasksByDay[quietDate]=list.tasksByDay[quietDate];
  expected.orderByDay[quietDate]=list.orderByDay[quietDate];
  await page.waitForFunction(({day,expected})=>{
    const raw=JSON.parse(localStorage.getItem('taskpoints_today_view_v1'));
    return JSON.stringify([raw.tasksByDay[day],raw.orderByDay[day]])===JSON.stringify([expected.tasksByDay[day],expected.orderByDay[day]]);
  },{day:start,expected});
  await weekAction(week,bumped,'postpone').click();
  const postponed=await weekReceipt(week,'week-postpone');
  assert.deepEqual([postponed.before.dueDateISO,postponed.after.dueDateISO,postponed.after.postponedDays],
    [bumped,quietDate,initial.postponedDays+4]);
  assert.equal(postponed.after.originalDueDateISO,initial.originalDueDateISO);
  assert.deepEqual(postponed.after.recurrence,initial.recurrence);
  assert.deepEqual(postponed.after.unknownTask,initial.unknownTask);
  await weekNav(week,'this');
  await weekCard(week,quietDate).waitFor();
  await waitDueView(page,quietDate);
  await todayTask(today).waitFor();
  assert.equal(await weekAction(week,quietDate,'postpone').count(),0);
  expected.tasksByDay[bumped]=list.tasksByDay[bumped].filter(id=>id!=='t1');
  expected.orderByDay[bumped]=list.orderByDay[bumped].filter(id=>id!=='task:t1');
  await page.waitForFunction(expected=>{
    const current=JSON.parse(localStorage.getItem('taskpoints_today_view_v1'));
    return Object.keys(expected).every(key=>JSON.stringify(current[key])===JSON.stringify(expected[key]));
  },expected);
  assert.equal(await week.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList()),false);
  assert.deepEqual(await backingTask(page),legacy);
  assert.deepEqual(await verifiedRewards(page),rewards);
});

test('V2 Week Add Task preserves explicit and blank dates, resumes a lost response and allows separate same-name drafts',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await withWeekActions(t,profile.context);
  const week=await openScoringPage(context,'week.html');
  await weekNav(week,'next');
  const future='2026-11-24';
  await weekSlot(week,future).waitFor();
  await putCreateForm(week,{title:'   '});
  const alerts=weekDialogs(week);
  await addButton(week).click();
  assert.equal(alerts.at(-1),'Enter a task name');
  assert.deepEqual(await createReceipts(page),[]);
  assert.equal(await week.locator('#dueDateInput').inputValue(),'');
  await week.locator('#titleInput').fill('Synthetic Week Task');
  await week.locator('#dueDateInput').fill(future);
  await week.locator('#pointsInput').fill('12.75');
  await week.locator('#importanceInput').selectOption('Critical');
  await week.locator('#repeatInput').selectOption('custom');
  await week.locator('#repeatCustomCount').fill('2.9');
  await week.locator('#repeatCustomUnit').selectOption('week');
  await week.locator('#tagsInput').fill('one, ,two');
  await week.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2, commit=runtime.commitIsolatedOwnedTaskCreation;
    runtime.commitIsolatedOwnedTaskCreation=async(...args)=>{
      const result=await commit(...args);
      if(!window.lostWeekAdd){window.lostWeekAdd=true;throw Error('Synthetic lost Week Add reply');}
      return result;
    };
    document.getElementById('addBtn').click();
    document.getElementById('addBtn').click();
  });
  await week.getByRole('button',{name:'Retry Add Task'}).waitFor();
  await week.waitForFunction(()=>!document.getElementById('addBtn').disabled);
  const [first]=await createReceipts(page);
  assert.ok(first.taskId.startsWith('v2-task-'));
  assert.deepEqual(first.intent.fields,createDraft('Synthetic Week Task',{dueDateISO:future,points:12.75,importance:'Critical',
    recurrence:{mode:'custom',customCount:2,customUnit:'week'},tags:['one','two']}));
  assert.equal((await pendingCreates(week))[0][1].intent.taskId,first.taskId);
  const reopened=await profile.restart();
  const restoredWeek=await openScoringPage(reopened,'week.html');
  await weekNav(restoredWeek,'next');
  await weekCard(restoredWeek,future,first.taskId).waitFor();
  await restoredWeek.locator('#openAddTaskBtn').click();
  assert.equal(await restoredWeek.locator('#titleInput').inputValue(),first.after.title);
  assert.equal(await restoredWeek.locator('#dueDateInput').inputValue(),future);
  assert.equal(await restoredWeek.locator('#titleInput').isDisabled(),true);
  assert.equal(await saveCreateForm(restoredWeek),first.taskId);
  assert.deepEqual(await createReceipts(restoredWeek),[first]);
  assert.deepEqual(await pendingCreates(restoredWeek),[]);
  await putCreateForm(restoredWeek,{title:'Synthetic Week Task'});
  assert.equal(await restoredWeek.locator('#dueDateInput').inputValue(),'');
  const undated=await saveCreateForm(restoredWeek);
  assert.notEqual(undated,first.taskId);
  assert.equal((await createReceipts(restoredWeek))[1].after.dueDateISO,null);
  await putCreateForm(restoredWeek,{title:'Synthetic Week Today Button',repeat:'weekdays',quickDue:'.addTaskTodayBtn'});
  const todayId=await saveCreateForm(restoredWeek);
  assert.deepEqual((await createReceipts(restoredWeek))[2].after.recurrence,{mode:'everyWeekday'});
  await weekNav(restoredWeek,'this');
  await weekCard(restoredWeek,quietDate,todayId).waitFor();
  const today=await openScoringPage(reopened,'today.html');
  await todayTask(today,todayId).waitFor();
  const home=await openScoringPage(reopened,'index.html');
  for (const id of [first.taskId,undated,todayId]) await taskCard(home,id).waitFor();
  await assertCreationOutsideV1(home,[first.taskId,undated,todayId]);
});

test('V2 Week Done on a future column earns the latest points today, advances from the column and survives fresh V1 rollback',async t=>{
  const profile=await completionProfile(t);
  const due='2026-11-24', advanced='2026-12-08';
  const {page,context,legacyRewards}=await withWeekActions(t,profile.context,{
    dueDateISO:due,recurrence:{mode:'custom',customCount:2,customUnit:'week'}
  });
  const original=await partOfState(page), history=await verifiedRewards(page);
  const week=await openScoringPage(context,'week.html');
  await weekNav(week,'next');
  await weekCard(week,due).waitFor();
  await openRepeatEditor(page);
  await pointsField(page).fill('12.75');
  assert.equal((await submitTaskEdit(page)).points,12.75);
  await weekCard(week,due).getByText('12.75 pts').waitFor();
  const today=await openScoringPage(context,'today.html');
  const list=weekTodayStore(cleanedTodayList,[quietDate,due]);
  await writeTodayFixture(page,JSON.stringify(list));
  await week.evaluate(()=>{
    const api=TaskPointsStateRuntimeV2, commit=api.commitIsolatedTaskCompletion;
    api.commitIsolatedTaskCompletion=async(intent)=>{
      const result=await commit(intent);
      window.lostWeekDone=result.receipt;
      throw Error('Synthetic lost Week Done reply');
    };
    const button=document.querySelector('#weekGrid [data-task-id="t1"] [data-week-task-action="done"]');
    button.click(); button.click();
  });
  const done=await weekReceipt(week,'week');
  assert.deepEqual(done,await week.evaluate(()=>window.lostWeekDone));
  assert.deepEqual([done.intent.day,done.completion.dateKey,done.completion.completedAtISO,done.completion.points],
    [quietDate,quietDate,trashClock,12.75]);
  assert.deepEqual([done.before.dueDateISO,done.after.dueDateISO,done.after.postponedDays],
    [due,advanced,0]);
  assert.deepEqual(done.after.recurrence,done.before.recurrence);
  assert.deepEqual(await verifiedRewards(page),[...history,done.completion]);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  await assertCheckedOwnedTask(today);
  await page.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='15.8');
  await waitDueView(page,advanced);
  await page.waitForFunction(due=>{
    const store=JSON.parse(localStorage.getItem('taskpoints_today_view_v1'));
    return store.tasksByDay[due].length===0 && store.orderByDay[due].length===0;
  },due);
  assert.equal(await weekCard(week,due).count(),0);
  const reopened=await profile.restart();
  const weekAgain=await openScoringPage(reopened,'week.html');
  for(let i=0;i<3;i++)await weekNav(weekAgain,'next');
  await weekCard(weekAgain,advanced).waitFor();
  const duplicate=await prepareCompletion(weekAgain,'week');
  assert.deepEqual(await commitCompletion(weekAgain,duplicate),{confirmedDurable:true,replayed:true,receipt:done});
  const game=await openScoringPage(reopened,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(async()=>{
    if(!await TaskPointsCore.refreshIsolatedTaskScoring(true))throw Error('Game completion proof unavailable');
    return computeTodayPoints();
  }),15.8);
  const matchups=await openScoringPage(reopened,'matchups.html');
  const generate=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=generate.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await generate.click();
  await matchups.waitForFunction(()=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    return core.parseTaskPointsStorageJson(raw).matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===15.75;
  });
  await matchups.reload();
  assert.equal(await matchups.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().matchups
    .find(row=>row.id==='synthetic-owned-matchup')?.scoreA),15.75);
  await matchups.close();await game.close();await weekAgain.close();
  const home=await openScoringPage(reopened,'index.html');
  await waitHome(home);await settleRollbackSourceMirror(home);
  const revision=(await owned(home)).meta.revision;
  const checkpoint=await home.evaluate(rev=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(rev),revision);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const v1=await openScoringPage(fresh,'index.html');await waitHome(v1);
  assert.deepEqual(await backingTask(v1),done.after);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...history,done.completion]);
  assert.equal((await scoresFromCore(v1)).totals[quietDate],15.75);
  const after=await partOfState(v1);
  for(const key of ['task','habit','inbox','flex','projects','notes','quarantine','image','unknownRaw','unknownTask'])
    assert.deepEqual(after[key],original[key],key);
});

test('V2 Week Won’t Do uses the selected day for recurring Tasks and declines a one-off without a reward or Trash row',async t=>{
  const future='2026-11-24';
  const {page,context}=await withWeekActions(t,undefined,{dueDateISO:future,recurrence:{mode:'weekly'}});
  const history=await verifiedRewards(page);
  const week=await openScoringPage(context,'week.html');
  const dialogs=weekDialogs(week);
  await weekNav(week,'next');
  await writeTodayFixture(page,JSON.stringify(weekTodayStore(cleanedTodayList,[future])));
  await weekAction(week,future,'decline').click();
  const skip=await weekReceipt(week,'week-decline');
  assert.equal(skip.intent.selectedDay,future);
  assert.equal(skip.intent.day,quietDate);
  assert.deepEqual(skip.after.skipDates,[future]);
  assert.equal(skip.after.dueDateISO,quietDate);
  assert.equal(skip.after.originalDueDateISO,skip.before.originalDueDateISO);
  assert.equal(skip.after.postponedDays,skip.before.postponedDays);
  assert.deepEqual(skip.after.recurrence,skip.before.recurrence);
  assert.deepEqual(dialogs,[]);
  await page.waitForFunction(day=>JSON.parse(localStorage.getItem('taskpoints_today_view_v1')).tasksByDay[day].length===0,future);
  await weekNav(week,'this');
  await weekCard(week,quietDate).waitFor();
  await putCreateForm(week,{title:'Synthetic Week Decline',due:quietDate});
  const id=await saveCreateForm(week);
  await weekAction(week,quietDate,'decline',id).click();
  const declined=await weekReceipt(week,'week-decline',id);
  assert.equal(dialogs.at(-1),'Won’t do this task? It will be removed.');
  assert.deepEqual([declined.after.status,declined.after.deletedAtISO,declined.after.completedAtISO],['wontdo',null,null]);
  await weekCard(week,quietDate,id).waitFor({state:'detached'});
  const trash=await openScoringPage(context,'trash.html');
  assert.equal(await trashListing(trash,'Synthetic Week Decline').count(),0);
  assert.deepEqual(await verifiedRewards(page),history);
  assert.deepEqual(await completionReceipts(page),[]);
  await assertCreationOutsideV1(page,[id]);
});

test('V2 Week Delete keeps Week provenance, supports Trash Restore and preserves an earned one-off through permanent deletion and rollback',async t=>{
  const {page,context,legacyRewards}=await withWeekActions(t);
  const initialHistory=await verifiedRewards(page);
  const week=await openScoringPage(context,'week.html');
  const dialogs=weekDialogs(week);
  await weekAction(week,quietDate,'delete').click();
  const originalDelete=await weekReceipt(week,'week-move-to-trash');
  assert.equal(dialogs.at(-1),'Move this task to Trash?');
  assert.equal(originalDelete.after.deletedFrom,'WeekScreen');
  assert.equal(originalDelete.after.prevStatus,'active');
  await weekCard(week,quietDate).waitFor({state:'detached'});
  const trash=await openScoringPage(context,'trash.html');
  await trashListing(trash,'Synthetic V2 target').getByRole('button',{name:'Restore',exact:true}).click();
  await weekReceipt(week,'trash-restore');
  await weekCard(week,quietDate).waitFor();
  assert.equal(await page.getByRole('button',{name:'Undo',exact:true}).count(),0);

  // The Week V1 card leaves an existing status unchanged on one-off Done.
  await putCreateForm(week,{title:'Synthetic Week One-off',due:'2026-11-17',points:'-2.5'});
  const oneOff=await saveCreateForm(week);
  await weekAction(week,'2026-11-17','done',oneOff).click();
  const complete=await weekReceipt(week,'week',oneOff);
  assert.equal(complete.completion.points,-2.5);
  assert.equal(complete.after.status,complete.before.status);
  assert.equal(complete.after.completedAtISO,trashClock);
  assert.equal(complete.after.dueDateISO,'2026-11-17');
  await weekCard(week,'2026-11-17',oneOff).waitFor({state:'detached'});
  const recurringTitle='Synthetic Week Permanent Target';
  await putCreateForm(week,{title:recurringTitle,due:quietDate,repeat:'daily',points:'4.5'});
  const retired=await saveCreateForm(week);
  await weekAction(week,quietDate,'done',retired).click();
  const earned=await weekReceipt(week,'week',retired);
  assert.equal(earned.completion.points,4.5);
  const next='2026-11-19';
  await weekCard(week,next,retired).waitFor();
  const stale=await week.evaluate(id=>{
    const {task,basis}=TaskPointsCore.isolatedTaskDoneView(id);
    return {actionId:crypto.randomUUID(),generation:basis.generation,bases:[{...basis,expectedTask:task}],
      choice:{kind:'week-plus-one-day',day:TaskPointsCore.todayKey(),zone:Intl.DateTimeFormat().resolvedOptions().timeZone}};
  },retired);
  await weekAction(week,next,'delete',retired).click();
  const retiredDelete=await weekReceipt(week,'week-move-to-trash',retired);
  await trashListing(trash,recurringTitle).waitFor();
  await trashCommit(trash,foreverIntent(retiredDelete));
  await assert.rejects(week.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskScheduling(intent),stale),/owned_task_permanently_deleted/);
  await trash.close();await week.close();
  const revision=(await owned(page)).meta.revision;
  await settleRollbackSourceMirror(page);
  const detached=await page.evaluate(rev=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(rev),revision);
  assert.deepEqual(detached.permanentIds,[retired]);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,detached),{verified:true,checksum:detached.checksum});
  const v1=await openScoringPage(fresh,'index.html');
  await editCard(v1).waitFor();
  await v1.waitForFunction(()=>!homeMorningSimulationScheduled);
  const tasks=await v1.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().tasks);
  assert.equal(tasks.some(row=>row.id===retired),false);
  assert.deepEqual(tasks.filter(row=>row.id===oneOff),[complete.after]);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...initialHistory,complete.completion,earned.completion]);
});

test('V2 Week, Home and Today Done clicks compete for the same single reward and refresh all three pages',async t=>{
  const {page,context,legacyRewards}=await withWeekActions(t);
  const week=await openScoringPage(context,'week.html');
  const today=await openScoringPage(context,'today.html');
  const list=weekTodayStore(cleanedTodayList,[quietDate]);
  await writeTodayFixture(page,JSON.stringify(list));
  await todayTask(today).waitFor();
  for(const tab of [page,week,today])await tab.evaluate(()=>{
    const api=TaskPointsStateRuntimeV2,commit=api.commitIsolatedTaskCompletion;
    api.commitIsolatedTaskCompletion=intent=>new Promise(resolve=>{
      window.releaseWeekRace=()=>resolve(commit(intent));
    }).then(result=>{
      window.weekRaceResult={ok:true,result};return result;
    },error=>{
      window.weekRaceResult={ok:false,error:error.message};throw error;
    });
  });
  await Promise.all([
    editCard(page).locator('[data-task-action="complete"]').click(),
    weekAction(week,quietDate,'done').click(),
    todayTask(today).locator('.today-check').click()
  ]);
  await Promise.all([page,week,today].map(tab=>tab.waitForFunction(()=>window.releaseWeekRace)));
  await Promise.all([page,week,today].map(tab=>tab.evaluate(()=>{window.releaseWeekRace();})));
  const results=await Promise.all([page,week,today].map(tab=>tab.waitForFunction(()=>window.weekRaceResult).then(h=>h.jsonValue())));
  const winners=results.filter(result=>result.ok);
  assert.equal(winners.length,1,JSON.stringify(results));
  assert.ok(results.filter(result=>!result.ok).every(result=>result.error==='owned_completion_already_awarded'));
  const [receipt]=await completionReceipts(page);
  assert.deepEqual(receipt,winners[0].result.receipt);
  assert.equal(receipt.completion.points,5);
  await weekCard(week,'2026-11-19').waitFor();
  await todayTask(today).and(today.locator('.is-done')).waitFor();
  await page.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='8.0');
  await waitTodayBytes(page,JSON.stringify(cleanedTodayList));
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

test('V2 Week scheduling refuses a newer Home edit and retries the same scheduling envelope after quota',async t=>{
  const {page,context}=await withWeekActions(t);
  const week=await openScoringPage(context,'week.html');
  const dialogs=weekDialogs(week);
  await weekAction(week,quietDate,'bump').waitFor();
  await week.evaluate(()=>{
    const api=TaskPointsStateRuntimeV2,commit=api.commitIsolatedTaskScheduling;
    api.commitIsolatedTaskScheduling=async(intent,options)=>{
      if(!options.replayOnly && !window.weekScheduleReleased){
        await new Promise(resolve=>{window.releaseWeekSchedule=resolve;});
        window.weekScheduleReleased=true;
      }
      return commit(intent,options);
    };
  });
  await weekAction(week,quietDate,'bump').click();
  await week.waitForFunction(()=>window.releaseWeekSchedule);
  await openTaskEdit(page);
  await titleField(page).fill('Synthetic newer Home title');
  assert.equal((await submitTaskEdit(page)).ok,true);
  await week.evaluate(()=>window.releaseWeekSchedule());
  await week.waitForFunction(()=>window.ownerScheduleOutcome?.ok===false);
  assert.match((await week.evaluate(()=>window.ownerScheduleOutcome)).error,/owned_task_stale_edit/);
  assert.deepEqual(await scheduleReceipts(page),[]);
  assert.equal((await trashedTask(page,'t1')).title,'Synthetic newer Home title');
  await week.locator('#weekCheckSchedule').click();
  await week.locator('#weekCheckSchedule').waitFor({state:'hidden'});
  await weekCard(week,quietDate).getByText('Synthetic newer Home title').waitFor();
  await week.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    window.weekQuota=true;
    IDBObjectStore.prototype.add=function(row,...args){
      if(window.weekQuota && row?.intent?.choice?.kind==='week-plus-one-day')throw new DOMException('Synthetic Week quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
  });
  await weekAction(week,quietDate,'bump').click();
  await week.waitForFunction(()=>window.ownerScheduleOutcome?.error?.includes('Synthetic Week quota'));
  const pending=await pendingSchedule(week);
  assert.deepEqual(await scheduleReceipts(page),[]);
  assert.equal((await trashedTask(page,'t1')).dueDateISO,quietDate);
  await week.evaluate(()=>{window.weekQuota=false;});
  await weekAction(week,quietDate,'bump').click();
  const saved=await weekReceipt(week,'week-plus-one-day');
  await weekCard(week,'2026-11-19').waitFor();
  assert.equal(saved.intent.actionId,pending.intent.actionId+':t1');
  assert.equal(saved.after.postponedDays,saved.before.postponedDays+1);
  assert.deepEqual(await scheduleReceipts(page),[saved]);
  assert.equal(await pendingSchedule(week),null);
  assert.ok(dialogs.some(message=>message.includes('owned_task_stale_edit')));
});

for(const phase of ['before commit','after commit'])test(`V2 Week scheduling interruption ${phase} can be checked after Chromium restart`,async t=>{
  const profile=await completionProfile(t);
  const {context}=await withWeekActions(t,profile.context);
  const week=await openScoringPage(context,'week.html');
  await interruptOwnedWrite(week,phase);
  await weekAction(week,quietDate,'bump').click();
  await week.waitForFunction(()=>window.ownedInterruptionReached===true);
  assert.notEqual(await week.evaluate(()=>window.ownerScheduleOutcome?.ok),true);
  const saved=await pendingSchedule(week);
  const reopened=await profile.restart();
  const next=await openScoringPage(reopened,'week.html');
  const dialogs=weekDialogs(next);
  const committed=phase==='after commit';
  await next.locator('#weekCheckSchedule').click();
  await next.locator('#weekCheckSchedule').waitFor({state:'hidden'});
  await weekCard(next,committed?'2026-11-19':quietDate).waitFor();
  assert.ok(dialogs.some(message=>message.includes(committed?'verified':'did not commit')));
  assert.equal(await pendingSchedule(next),null);
  const evidence=await scheduleReceipts(next);
  assert.equal(evidence.length,committed?1:0);
  if(committed)assert.equal(evidence[0].intent.actionId,saved.intent.actionId+':t1');
  else{
    await weekAction(next,quietDate,'bump').click();
    const receipt=await weekReceipt(next,'week-plus-one-day');
    assert.notEqual(receipt.intent.actionId,saved.intent.actionId+':t1');
    assert.equal(receipt.after.dueDateISO,'2026-11-19');
  }
  assert.equal((await scheduleReceipts(next)).length,1);
});

test('Week keeps the ordinary V1 controls and storage path when the experiment is disabled',async t=>{
  const {context}=await fixture(t);
  const week=await openScoringPage(context,'week.html');
  const title='Synthetic ordinary Week Task';
  await putCreateForm(week,{title,due:'2026-11-17',repeat:'weekly',points:'3.5'});
  await addButton(week).click();
  await week.locator('#addTaskModal').waitFor({state:'hidden'});
  const initial=await week.evaluate(title=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    return core.parseTaskPointsStorageJson(raw).tasks.find(row=>row.title===title);
  },title);
  assert.ok(initial && !initial.id.startsWith('v2-task-'));
  assert.equal(await weekAction(week,'2026-11-17','decline',initial.id).count(),0);
  const id=initial.id;
  await weekCard(week,'2026-11-17',id).getByRole('button',{name:'Postpone',exact:true}).click();
  await weekCard(week,quietDate,id).waitFor();
  await weekCard(week,quietDate,id).getByRole('button',{name:'+1 day',exact:true}).click();
  await weekCard(week,'2026-11-19',id).waitFor();
  await weekCard(week,'2026-11-19',id).getByTitle('Done').click();
  await week.waitForFunction(id=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    return core.parseTaskPointsStorageJson(raw).completions.some(row=>row.taskId===id);
  },id);
  const [completed]=(await canonicalCompletions(week)).filter(row=>row.taskId===id);
  assert.deepEqual([completed.points,completed.dateKey,completed.completedAtISO],[3.5,quietDate,trashClock]);
  await weekNav(week,'next');
  await weekCard(week,'2026-11-26',id).waitFor();
  const alerts=weekDialogs(week);
  await weekCard(week,'2026-11-26',id).getByRole('button',{name:'Delete task',exact:true}).click();
  assert.equal(alerts.at(-1),'Move this task to Trash?');
  const deleted=await week.evaluate(id=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    return core.parseTaskPointsStorageJson(raw).tasks.find(row=>row.id===id);
  },id);
  assert.deepEqual([deleted.status,deleted.deletedFrom],['trashed','WeekScreen']);
  assert.deepEqual(await pendingCreates(week),[]);
});

test('V2 Week weekday Done advances a Friday occurrence to Monday and preserves a zero reward',async t=>{
  const {page,context}=await withWeekActions(t);
  const week=await openScoringPage(context,'week.html');
  await weekNav(week,'prev');
  const friday='2026-11-13';
  await putCreateForm(week,{title:'Synthetic Weekday recurrence',due:friday,repeat:'weekdays',points:'0'});
  const id=await saveCreateForm(week);
  await weekAction(week,friday,'done',id).click();
  const receipt=await weekReceipt(week,'week',id);
  assert.deepEqual([receipt.completion.points,receipt.completion.dateKey,receipt.after.dueDateISO],
    [0,quietDate,'2026-11-16']);
  assert.deepEqual(receipt.after.recurrence,{mode:'everyWeekday'});
  await weekNav(week,'this');
  await weekCard(week,'2026-11-16',id).waitFor();
  await assertCreationOutsideV1(page,[id]);
});

for(const fault of ['metric reward','time zone'])test(`V2 Week Done refuses ${fault} without changing the Task or awarding points`,async t=>{
  const {page,context,legacyRewards}=await withWeekActions(t);
  if(fault==='metric reward'){
    await openTaskEdit(page);await titleField(page).fill('Mood Score (50)');
    assert.equal((await submitTaskEdit(page)).ok,true);
  }
  const week=await openScoringPage(context,'week.html');
  const alerts=weekDialogs(week);
  await weekAction(week,quietDate,'done').waitFor();
  const before=await owned(page);
  if(fault==='time zone')await week.evaluate(()=>{
    const DateTimeFormat=Intl.DateTimeFormat;
    Intl.DateTimeFormat=(...args)=>{
      const formatter=DateTimeFormat(...args),options=formatter.resolvedOptions();
      formatter.resolvedOptions=()=>({...options,timeZone:'America/Chicago'});
      return formatter;
    };
    document.querySelector('#weekGrid [data-task-id="t1"] [data-week-task-action="done"]').click();
  });
  else await weekAction(week,quietDate,'done').click();
  await week.waitForFunction(()=>!weekTaskWrites.has('t1'));
  assert.match(alerts.at(-1),fault==='metric reward'?/separate scoring rule/:/time zone/);
  assert.deepEqual(await owned(page),before);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

const forLogHistory = (t,context,options) => seedScoringReads(t,context,{write:true,controls:true,create:true,log:true,...options});
const logDateControl = (page,id) => page.locator(`#logList [data-edit-date-id="${id}"]`);
const logDeleteControl = (page,id) => page.locator(`#logList [data-del-id="${id}"]`);
const historyReceipts = async page => (await owned(page)).journal.filter(row=>row.type==='isolated-task-history');
const canonicalSnapshot = page => page.evaluate(()=>{
  const core=TaskPointsCore;
  return core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
});

async function answerLogDialog(page,control,type,answer) {
  page.removeAllListeners('dialog');
  const popup=page.waitForEvent('dialog');
  const click=control.click();
  const dialog=await popup;
  try {
    assert.equal(dialog.type(),type);
    if(answer===null)await dialog.dismiss();else await dialog.accept(answer);
  } catch(error) {await dialog.dismiss().catch(()=>{});throw error;}
  await click;
  return dialog.message();
}
const editLogDate = (page,id,day) => answerLogDialog(page,logDateControl(page,id),'prompt',day);
const deleteLogEntry = (page,id) => answerLogDialog(page,logDeleteControl(page,id),'confirm');
async function waitHistory(page,count) {
  const until=Date.now()+12000;
  do {
    const rows=await historyReceipts(page);
    if(rows.length===count)return rows;
    await new Promise(resolve=>setTimeout(resolve,30));
  } while(Date.now()<until);
  assert.fail('Expected '+count+' verified Log history receipts');
}
async function restoreHistoryCheckpoint(t,home) {
  await settleRollbackSourceMirror(home);
  const revision=(await owned(home)).meta.revision;
  const checkpoint=await home.evaluate(revision=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(revision),revision);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>fresh.close());await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  return {checkpoint,fresh,loader};
}

test('Log V1 date edit retains two rewards on the same day and recurring deletion keeps the due date',async t=>{
  const {page,context}=await fixture(t);
  const first={...ownedRewards[1],points:-2.25,unknown:{fixture:true},dateKey:'2026-11-17'};
  const second={...ownedRewards[0],points:12.75};
  await page.evaluate(({first,second})=>{
    const core=TaskPointsCore,snapshot=core.readTaskPointsStoredState();
    snapshot.completions=[first,second];
    Object.assign(snapshot.tasks.find(t=>t.id==='t1'),{recurrence:{mode:'weekly'},dueDateISO:'2026-11-25',counts:2});
    core.writeTaskPointsStoredState(snapshot);
  },{first,second});
  await page.close();
  const log=await openScoringPage(context,'log.html');
  assert.match(await editLogDate(log,first.id,quietDate),/Edit completion date/);
  const moved={...first,completedAtISO:'2026-11-18T17:00:00.000Z'};
  const stored=await canonicalSnapshot(log);
  assert.deepEqual(stored.completions,[moved,second]);
  assert.equal(await log.evaluate(()=>TaskPointsCore.aggregateCompletionsByDate(state.completions,state).dailyTotals[TaskPointsCore.todayKey()]),10.5);
  assert.equal(stored.tasks.find(t=>t.id==='t1').dueDateISO,'2026-11-25');
  assert.match(await deleteLogEntry(log,first.id),/send its task to Trash/);
  assert.equal(await log.evaluate(()=>TaskPointsCore.flushPendingTaskMutations()),true);
  const after=await canonicalSnapshot(log),task=after.tasks.find(t=>t.id==='t1');
  assert.deepEqual(after.completions,[second]);
  assert.deepEqual([task.status,task.dueDateISO,task.counts,task.completedAtISO,task.hidden],['trashed','2026-11-25',1,null,false]);
});

test('V2 Log keeps colliding earned IDs, corrects their scoring across months and restores exact dates into fresh V1',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await forLogHistory(t,profile.context);
  const log=await openScoringPage(context,'log.html');
  const today=await openScoringPage(context,'today.html');
  await homeDoneButton(page).click();
  const award=await weekReceipt(page,'home');
  const historical=ownedRewards[1];
  await logDateControl(log,award.completion.id).waitFor();
  await editLogDate(log,historical.id,quietDate);
  const [collision]=await waitHistory(page,1);
  assert.deepEqual(collision.completionAfter,{...historical,completedAtISO:trashClock});
  assert.deepEqual(collision.after,collision.before,'recurring dates stay intact');
  await todayTask(today).locator('.today-sub').getByText('2.75 pts',{exact:true}).waitFor();
  await page.waitForFunction(()=>document.getElementById('todayScoreIslandValue')?.textContent==='5.8');
  assert.equal(await logDateControl(log,award.completion.id).count(),1);
  assert.equal(await logDateControl(log,historical.id).count(),1);

  // Keep Game history and the Gold ledger as recorded. Matchups use the
  // ordinary verified score sync when their existing writer runs.
  const before=await canonicalSnapshot(page);
  const correctedDay='2026-10-30';
  await editLogDate(log,award.completion.id,correctedDay);
  const [,moved]=await waitHistory(page,2);
  const edited={...award.completion,completedAtISO:correctedDay+'T16:00:00.000Z'};
  assert.deepEqual(moved.completionAfter,edited);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
  const after=await canonicalSnapshot(page);
  for(const key of ['goldLedger','goldEconomy','gameHistory','unknownRoot'])
    assert.deepEqual(after[key],before[key],key);
  const expected={current:.75,corrected:5};
  const scores=await log.evaluate(async ({correctedDay})=>{
    const core=TaskPointsCore;
    return core.runWithVerifiedTaskScoring(()=>{
      const raw=core.readTaskPointsStoredState();
      const completions=core.readScoringCompletions(raw.completions);
      const totals=core.aggregateCompletionsByDate(completions,raw);
      const season = {monthKey:'2026-10'};
      return {current:totals.dailyTotals[core.todayKey()],corrected:totals.dailyTotals[correctedDay],
        originInSeason:core.isSeasonDate(core.todayKey(),season),destinationRound:core.getSeasonRoundForDate(correctedDay,season)?.id,
        october:totals.monthlyTotals['2026-10'],weeks:Object.values(totals.weeklyTotals).sort()};
    });
  },{correctedDay});
  assert.deepEqual(scores,{...expected,october:5,weeks:[.75,5],originInSeason:false,destinationRound:'finals'});
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(async()=>{
    if(!await TaskPointsCore.refreshIsolatedTaskScoring(true))throw Error('Game completion proof unavailable');
    return computeTodayPoints();
  }),0.8);
  const matchups=await openScoringPage(context,'matchups.html');
  const generate=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=generate.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await generate.click();
  await matchups.waitForFunction(()=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    return core.parseTaskPointsStorageJson(raw).matchups.find(row=>row.id==='synthetic-owned-matchup')?.scoreA===.75;
  });
  const reopened=await profile.restart();
  const logAgain=await openScoringPage(reopened,'log.html');
  await logDateControl(logAgain,edited.id).waitFor();
  const canonical=await verifiedRewards(logAgain);
  assert.deepEqual(canonical,[collision.completionAfter,ownedRewards[2],edited]);
  await logAgain.close();
  const home=await openScoringPage(reopened,'index.html');await waitHome(home);
  const {fresh}=await restoreHistoryCheckpoint(t,home);
  const v1=await openScoringPage(fresh,'index.html');await waitHome(v1);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...canonical]);
  assert.equal(await v1.evaluate(()=>save('log-history-v1-rollback',{immediateWrite:true,userInitiated:true})),true);
  assert.deepEqual(await canonicalCompletions(v1),[...legacyRewards,...canonical]);
  assert.equal((await scoresFromCore(v1)).totals[correctedDay],5);
});

test('V2 Log edits a sealed V1 historical reward, then moves its Task to Trash and tombstones the exact reward',async t=>{
  const {page,context,reward}=await ordinaryLegacyTrash(t);
  const raw=await canonicalCompletions(page);
  await settleRollbackSourceMirror(page);
  await adoptLegacyTrash(page,true);
  await page.reload();
  const log=await openScoringPage(context,'log.html');
  await editLogDate(log,reward.id,'2026-09-10');
  const [edited]=await waitHistory(page,1);
  assert.deepEqual(edited.completionAfter,{...reward,completedAtISO:'2026-09-10T16:00:00.000Z'});
  assert.equal((await trashedTask(page,'t1')).status,'trashed');
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,10000);
  await restoreViaTrash(trash,'t1');
  await page.waitForFunction(()=>TaskPointsOwnedTaskExperiment.taskView(TaskPointsHomeLiveState.getState()).tasks.find(row=>row.id==='t1')?.status==='active');
  await log.waitForFunction(id=>TaskPointsCore.isolatedLogCompletionBasis(id)?.expectedRevision===2,reward.id);
  assert.match(await deleteLogEntry(log,reward.id),/send its task to Trash/);
  const rows=await waitHistory(page,2);
  const receipt=rows[1];
  assert.equal(receipt.intent.operation,'log-delete-completion');
  assert.deepEqual(receipt.completionBefore,edited.completionAfter);
  assert.equal(receipt.completionAfter,null);
  assert.deepEqual([receipt.after.status,receipt.after.completedAtISO,receipt.after.hidden,receipt.after.dueDateISO],
    ['trashed',null,false,receipt.before.dueDateISO]);
  await logDateControl(log,reward.id).waitFor({state:'detached'});
  await trashListing(trash,'Synthetic V2 target').waitFor();
  assert.deepEqual(await verifiedRewards(page),[]);
  assert.deepEqual(await canonicalCompletions(page),raw);
  await log.close();await trash.close();
  const {checkpoint,fresh}=await restoreHistoryCheckpoint(t,page);
  assert.deepEqual(checkpoint.deletedCompletionIds,[reward.id]);
  const v1=await openScoringPage(fresh,'index.html');
  await v1.waitForFunction(()=>TaskPointsHomeLiveState.getState().tasks.find(row=>row.id==='t1')?.status==='trashed');
  assert.equal((await canonicalCompletions(v1)).some(row=>row.id===reward.id),false);
  assert.equal(await v1.evaluate(()=>save('log-deletion-after-V1-rollback',{immediateWrite:true,userInitiated:true})),true);
  await assert.rejects(v1.evaluate(row=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState();
    core.writeTaskPointsStoredState({...state,completions:[...state.completions,row]});
  },reward),/Detached rollback forbids/);
  await assert.rejects(v1.evaluate(row=>TaskPointsCore.journalTaskMutation({completionUpsert:row}),reward));
  assert.equal((await canonicalCompletions(v1)).some(row=>row.id===reward.id),false);
});

const pauseLogAction = (page,method) => page.evaluate(method=>{
  const runtime=TaskPointsStateRuntimeV2,commit=runtime[method];
  runtime[method]=(...args)=>new Promise(resolve=>{
    window.releaseHistoryAction=()=>resolve(commit(...args));
  }).then(result=>{window.historyActionOutcome={ok:true,result};return result;},
    error=>{window.historyActionOutcome={ok:false,error:error.message};throw error;});
},method);
const readHistoryOutcome = page => page.waitForFunction(()=>window.historyActionOutcome).then(handle=>handle.jsonValue());

test('V2 Log competing date clicks use their rendered revision and only one correction commits',async t=>{
  const {page,context}=await forLogHistory(t);
  const peers=await Promise.all([1,2].map(()=>openScoringPage(context,'log.html')));
  const id=ownedRewards[1].id;
  await Promise.all(peers.map(tab=>pauseLogAction(tab,'commitIsolatedTaskHistory')));
  await Promise.all(peers.map((tab,index)=>editLogDate(tab,id,index===0?'2026-10-30':'2026-09-15')));
  await Promise.all(peers.map(tab=>tab.waitForFunction(()=>window.releaseHistoryAction)));
  await Promise.all(peers.map(tab=>tab.evaluate(()=>{window.releaseHistoryAction();})));
  const outcomes=await Promise.all(peers.map(readHistoryOutcome));
  assert.equal(outcomes.filter(result=>result.ok).length,1);
  assert.match(outcomes.find(result=>!result.ok).error,/owned_task_stale_edit/);
  const [receipt]=await waitHistory(page,1);
  assert.deepEqual(outcomes.find(result=>result.ok).result.receipt,receipt);
  assert.equal(receipt.completionAfter.points,ownedRewards[1].points);
  for(const tab of peers){
    await tab.waitForFunction(({id,at})=>{
      const button=document.querySelector(`[data-edit-date-id="${id}"]`);
      return button?.closest('.row')?.firstElementChild.textContent===new Date(at).toLocaleString();
    },{id,at:receipt.completionAfter.completedAtISO});
  }
});

test('V2 Log deletion races real Home Done and cannot partially delete or award a reward',async t=>{
  const {page,context,legacyRewards}=await forLogHistory(t);
  const log=await openScoringPage(context,'log.html');
  const id=ownedRewards[1].id;
  await pauseLogAction(log,'commitIsolatedTaskHistory');
  await pauseLogAction(page,'commitIsolatedTaskCompletion');
  await Promise.all([deleteLogEntry(log,id),homeDoneButton(page).click()]);
  await Promise.all([log,page].map(tab=>tab.waitForFunction(()=>window.releaseHistoryAction)));
  await Promise.all([log,page].map(tab=>tab.evaluate(()=>{window.releaseHistoryAction();})));
  const [deletion,award]=await Promise.all([readHistoryOutcome(log),readHistoryOutcome(page)]);
  assert.equal(Number(deletion.ok)+Number(award.ok),1);
  assert.match((deletion.ok?award:deletion).error,/owned_task_stale_edit/);
  const rewards=await verifiedRewards(page);
  assert.equal(rewards.some(row=>row.id===id),award.ok);
  assert.equal(rewards.some(row=>row.taskId==='t1' && row.completedAtISO===trashClock),award.ok);
  assert.equal((await trashedTask(page,'t1')).status==='trashed',deletion.ok);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

test('V2 Log quota leaves the Task and reward intact and a retry recovers the same durable deletion after a lost reply',async t=>{
  const {page,context}=await forLogHistory(t);
  const log=await openScoringPage(context,'log.html');
  const id=ownedRewards[1].id;
  const prior=await owned(page);
  await log.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedTaskHistory;
    window.historyAttempts=[];
    runtime.commitIsolatedTaskHistory=async intent=>{
      historyAttempts.push(intent);
      const result=await commit(intent);
      window.lostHistoryReceipt=result.receipt;
      throw Error('Synthetic lost Log response');
    };
    const add=IDBObjectStore.prototype.add;
    window.failLogQuota=true;
    IDBObjectStore.prototype.add=function(row,...args){
      if(window.failLogQuota && row?.type==='isolated-task-history')throw new DOMException('Synthetic Log quota','QuotaExceededError');
      return add.call(this,row,...args);
    };
  });
  await deleteLogEntry(log,id);
  await log.waitForFunction(id=>pendingOwnedHistory.get(id)?.writing===false,id);
  assert.deepEqual(await owned(page),prior);
  assert.equal((await verifiedRewards(page)).some(row=>row.id===id),true);
  await log.evaluate(()=>{window.failLogQuota=false;});
  await deleteLogEntry(log,id);
  const [receipt]=await waitHistory(page,1);
  await logDeleteControl(log,id).waitFor({state:'detached'});
  const attempts=await log.evaluate(()=>historyAttempts);
  assert.equal(attempts.length,2);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.deepEqual(await log.evaluate(()=>lostHistoryReceipt),receipt);
  await log.evaluate(()=>{delete window.lostHistoryReceipt;});
  const replay=await log.evaluate(intent=>TaskPointsStateRuntimeV2.readIsolatedTaskScoring(proof=>proof.findHistoryReceipt(intent)),attempts[0]);
  assert.deepEqual(replay,receipt);
  assert.equal((await verifiedRewards(page)).some(row=>row.id===id),false);
});

for(const phase of ['before commit','after commit'])test(`V2 Log date edit interruption ${phase} recovers after Chromium restart`,async t=>{
  const profile=await completionProfile(t);
  const {context}=await forLogHistory(t,profile.context);
  const log=await openScoringPage(context,'log.html');
  const id=ownedRewards[1].id, day='2026-10-30';
  await interruptOwnedWrite(log,phase);
  await editLogDate(log,id,day);
  await log.waitForFunction(()=>window.ownedInterruptionReached===true);
  const restarted=await profile.restart();
  const next=await openScoringPage(restarted,'log.html');
  await logDateControl(next,id).waitFor();
  const home=await openScoringPage(restarted,'index.html');await waitHome(home);
  const previous=await historyReceipts(home);
  const committed=phase==='after commit';
  assert.equal(previous.length,committed?1:0);
  const expected={...ownedRewards[1],completedAtISO:day+'T16:00:00.000Z'};
  assert.deepEqual((await verifiedRewards(next)).find(row=>row.id===id),committed?expected:ownedRewards[1]);
  await editLogDate(next,id,day);
  await next.waitForFunction(id=>!pendingOwnedHistory.has(id),id);
  const [receipt]=await waitHistory(home,1);
  assert.deepEqual(receipt.completionAfter,expected);
  if(committed)assert.deepEqual(receipt,previous[0]);
  assert.equal((await verifiedRewards(next)).filter(row=>row.id===id).length,1);
});

test('V2 Log frees an original Done day after correction and preserves permanently deleted Task identity',async t=>{
  const {page,context}=await forLogHistory(t);
  const log=await openScoringPage(context,'log.html');
  await homeDoneButton(page).click();
  const original=await weekReceipt(page,'home');
  await editLogDate(log,original.completion.id,'2026-10-30');
  const [correction]=await waitHistory(page,1);
  assert.equal(correction.completionAfter.id,original.completion.id);
  await homeDoneButton(page).waitFor();
  const next=await prepareCompletion(page,'home');
  assert.notEqual(next.actionId,original.intent.actionId);
  const {receipt:again}=await commitCompletion(page,next);
  assert.equal(again.completion.points,original.completion.points);
  assert.notEqual(again.completion.id,original.completion.id);
  await assert.rejects(commitCompletion(page,{...next,actionId:'independent-repeat'}),/owned_completion_already_awarded/);
  const {receipt:deletion}=await trashCommit(page,await deleteIntent(page,'t1'));
  const trash=await openScoringPage(context,'trash.html');
  await setTrashClock(trash,10000);
  await trashCommit(trash,foreverIntent(deletion));
  await log.waitForFunction(id=>TaskPointsCore.isolatedLogCompletionBasis(id)?.expectedRevision===5,again.completion.id);
  await deleteLogEntry(log,again.completion.id);
  const [,removed]=await waitHistory(page,2);
  assert.equal(removed.before,null);
  assert.equal(removed.after,null);
  assert.deepEqual((await owned(page)).permanentIds,['t1']);
  assert.equal((await verifiedRewards(log)).some(row=>row.id===original.completion.id),true);
  assert.equal((await verifiedRewards(log)).some(row=>row.id===again.completion.id),false);
});

test('V2 Log keeps historical scoring held after a time-zone change and withholds stale owned rows',async t=>{
  const {page,context}=await forLogHistory(t);
  const log=await openScoringPage(context,'log.html');
  const id=ownedRewards[1].id;
  await logDateControl(log,id).waitFor();
  const before=await owned(page);
  const intent=await log.evaluate(id=>({
    ...TaskPointsCore.isolatedLogCompletionBasis(id),actionId:crypto.randomUUID(),
    operation:'log-edit-completion-date',completionId:id,day:'2026-10-30'
  }),id);
  await log.evaluate(()=>{
    const Format=Intl.DateTimeFormat;
    Intl.DateTimeFormat=(...args)=>{
      const format=Format(...args),options=format.resolvedOptions();
      format.resolvedOptions=()=>({...options,timeZone:'America/Chicago'});
      return format;
    };
  });
  await assert.rejects(log.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory(intent),intent),
    /isolated_completion_time_zone_or_selection_changed/);
  await logDateControl(log,id).waitFor({state:'detached'});
  assert.deepEqual(await owned(page),before);
});

test('V2 Log refuses a corrupted deletion receipt and leaves its raw legacy evidence intact',async t=>{
  const {page,context}=await forLogHistory(t);
  const log=await openScoringPage(context,'log.html');
  const id=ownedRewards[1].id;
  await deleteLogEntry(log,id);
  const [receipt]=await waitHistory(page,1);
  const pending=await completionWriteEvidence(page);
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mutations','readwrite');
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};
      tx.objectStore('mutations').put({...receipt,completionBefore:{...receipt.completionBefore,points:999}});
    };
  }),receipt);
  await assert.rejects(verifiedRewards(log),/owned_completion_history_receipt_conflict/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(1)),/owned_completion_history_receipt_conflict/);
  await logDateControl(log,ownedRewards[2].id).waitFor({state:'detached'});
  assert.deepEqual(await completionWriteEvidence(page),pending);
});

const forCompletionEvidence = (t,context,options) => forLogHistory(t,context,{completionEvidence:true,week:true,...options});
async function addMetricTask(page,title,due=quietDate) {
  await putCreateForm(page,{title,due,points:'57.25',repeat:'daily'});
  return saveCreateForm(page);
}
async function changeScoringSettings(page,formula,changes) {
  await page.evaluate(({formula,changes})=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState();
    state.scoringSettings={...state.scoringSettings,[formula]:{...state.scoringSettings[formula],...changes}};
    const saved=core.saveAppState(state,{allowScoringSettingsOverwrite:true,immediateWrite:true});
    if (!saved?.state) throw Error('Fixture scoring settings could not be saved');
  },{formula,changes});
}
async function scoresForMetricEvidence(page) {
  return page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>{
    const core=TaskPointsCore,source=core.isolatedLiveScoringState(core.readTaskPointsStoredState());
    const rows=core.readScoringCompletions(source.completions);
    return {totals:core.aggregateCompletionsByDate(rows,source).dailyTotals,
      live:rows.map(row=>[row.id,core.pointsForCompletion(row,source)])};
  }));
}

test('V2 completion evidence uses the real Home, Today, Week and Archive controls and Log supports metric corrections and deletion',async t=>{
  const {page,context,legacyRewards}=await forCompletionEvidence(t);
  const sleep=await addMetricTask(page,'Sleep Score (85) — Rest 2');
  const mood=await addMetricTask(page,'Mood Score (50)');
  const calories=await addMetricTask(page,'Calories (2200)');
  const work=await addMetricTask(page,'Work Score (80) — Hours 6');
  assert.equal((await homeStatus(page,work,'hide')).ok,true);
  const [today,week,archive]=await Promise.all(['today.html','week.html','archive.html'].map(file=>openScoringPage(context,file)));
  await writeTodayFixture(page,JSON.stringify(weekTodayStore(cleanedTodayList,[quietDate],mood)));
  await (await expandCreated(page,sleep)).locator('[data-task-action="complete"]').click();
  const homeReceipt=await weekReceipt(page,'home',sleep);
  await todayTask(today,mood).locator('.today-check').click();
  const todayReceipt=await weekReceipt(page,'today',mood);
  await weekAction(week,quietDate,'done',calories).click();
  const weekDoneReceipt=await weekReceipt(page,'week',calories);
  await archiveReady(archive,work);
  await archiveControl(archive,work,'Done').click();
  const archiveReceipt=await weekReceipt(page,'archive',work);
  const receipts=[homeReceipt,todayReceipt,weekDoneReceipt,archiveReceipt];
  assert.deepEqual(receipts.map(row=>row.intent.metric.formula),['sleep','mood','calories','work']);
  for (const row of receipts) {
    const v1=await page.evaluate(entry=>TaskPointsCore.deriveCompletionPoints(entry,TaskPointsCore.readTaskPointsStoredState()),row.completion);
    assert.deepEqual(row.intent.metric.inputs,v1.inputs);
    assert.equal(row.completion.points,v1.points);
    assert.equal(row.intent.metric.points,v1.points);
    assert.equal(row.calendar.day,quietDate);
    assert.equal(row.after.dueDateISO,'2026-11-19');
    assert.equal(row.after.postponedDays,0);
  }
  assert.equal(weekDoneReceipt.completion.dateKey,quietDate);
  assert.equal(archiveReceipt.completion.source,'task');
  assert.deepEqual(weekDoneReceipt.intent.metric.bonus,{before:0,after:2});
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);

  await Promise.all([week,archive].map(tab=>tab.close()));
  await todayTask(today,mood).getByText('50 pts',{exact:true}).waitFor();
  await changeScoringSettings(page,'mood',{multiplier:2});
  await todayTask(today,mood).getByText('100 pts',{exact:true}).waitFor();
  assert.equal((await verifiedRewards(page)).find(row=>row.id===todayReceipt.completion.id).points,50);
  await today.close();
  await changeScoringSettings(page,'sleep',{baseMultiplier:2});
  assert.equal((await canonicalSnapshot(page)).scoringSettings.sleep.baseMultiplier,2);
  const live=await scoresForMetricEvidence(page);
  const sleepId=homeReceipt.completion.id;
  assert.notEqual(live.live.find(([id])=>id===sleepId)[1],homeReceipt.completion.points,JSON.stringify(live));
  assert.deepEqual((await verifiedRewards(page)).find(row=>row.id===sleepId),homeReceipt.completion);
  const log=await openScoringPage(context,'log.html');
  const sleepEdit=log.locator(`#logList [data-edit-sleep-id="${sleepId}"]`);
  log.removeAllListeners('dialog');
  const answers=['75.5','-1.25'], prompts=[];
  log.on('dialog',async dialog=>{
    prompts.push(dialog.message());
    if (dialog.type()==='prompt' && answers.length) await dialog.accept(answers.shift());
    else await dialog.dismiss();
  });
  await sleepEdit.click();
  const [correction]=await waitHistory(page,1);
  assert.match(prompts[0],/Edit sleep score/);
  assert.match(prompts[1],/Edit how rested/);
  assert.equal(correction.intent.operation,'log-edit-sleep-score');
  assert.deepEqual(correction.intent.metric.inputs,{score:75.5,rested:-1.25});
  assert.deepEqual(correction.completionBefore,homeReceipt.completion);
  assert.equal(correction.completionAfter.completedAtISO,homeReceipt.completion.completedAtISO);
  assert.equal(correction.completionAfter.id,sleepId);
  assert.deepEqual(correction.targetCalendar,homeReceipt.calendar);
  const rawSleep=await page.evaluate(()=>TaskPointsCore.sleepPoints(75.5,-1.25,TaskPointsCore.readTaskPointsStoredState()));
  assert.equal(correction.completionAfter.points,rawSleep);
  assert.deepEqual((await completionReceipts(page)).find(row=>row.id===homeReceipt.id),homeReceipt);

  const calorieId=weekDoneReceipt.completion.id;
  assert.match(await editLogDate(log,calorieId,'2026-10-31'),/Edit completion date/);
  const [,move]=await waitHistory(page,2);
  assert.equal(move.completionAfter.points,weekDoneReceipt.completion.points);
  assert.equal(move.targetCalendar.day,'2026-10-31');
  const {totals}=await scoresForMetricEvidence(page);
  assert.equal(totals['2026-10-31'],weekDoneReceipt.completion.points+2);
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>computeTodayPoints())),
    Number(totals[quietDate].toFixed(1)));
  const matchups=await openScoringPage(context,'matchups.html');
  const scoringErrors=[];
  matchups.on('pageerror',error=>scoringErrors.push(error.message));
  matchups.on('console',message=>{if (message.type()==='warning' || message.type()==='error') scoringErrors.push(message.text());});
  const generate=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=generate.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if(await header.getAttribute('aria-expanded')==='false')await header.click();
  await generate.click();
  await matchups.waitForFunction(score=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY)).matchups
    .find(row=>row.id==='synthetic-owned-matchup')?.scoreA===score,totals[quietDate]).catch(async error=>{
      const stored=(await canonicalSnapshot(matchups)).matchups.find(row=>row.id==='synthetic-owned-matchup');
      throw new Error(JSON.stringify({expected:totals[quietDate],stored,scoringErrors}),{cause:error});
    });
  const beforeDelete=totals[quietDate];
  assert.match(await deleteLogEntry(log,calorieId),/send its task to Trash/);
  const [,,deletion]=await waitHistory(page,3);
  assert.equal(deletion.after.status,'trashed');
  assert.equal(deletion.completionAfter,null);
  const after=await scoresForMetricEvidence(page);
  assert.equal(after.totals['2026-10-31'],undefined);
  assert.equal(after.totals[quietDate],beforeDelete);
  assert.equal((await verifiedRewards(page)).filter(row=>row.id===calorieId).length,0);
  assert.deepEqual(await canonicalCompletions(page),legacyRewards);
});

test('V2 completion evidence refuses changed metric settings and competing sources, records the calorie bonus once and rejects ambiguous inputs',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  await openTaskEdit(page);await titleField(page).fill('Calories (2200)');
  assert.equal((await submitTaskEdit(page)).ok,true);
  const prepared=await prepareCompletion(page,'home');
  await changeScoringSettings(page,'calories',{pointsPer100:2,logBonus:3});
  await assert.rejects(commitCompletion(page,prepared),/owned_metric_source_changed/);
  assert.equal((await completionReceipts(page)).length,0);
  const next=await prepareCompletion(page,'home');
  const dependency={id:'unrelated-calorie-input',taskId:'t2',title:'Calories (2350)',points:1,completedAtISO:quietDate+'T12:00:00.000Z'};
  await page.evaluate(entry=>{
    const core=TaskPointsCore,s=core.readTaskPointsStoredState();
    s.completions.push(entry);
    core.writeTaskPointsStoredState(s);
  },dependency);
  await assert.rejects(commitCompletion(page,next),/owned_metric_source_changed/);
  const peer=await openScoringPage(context,'today.html');
  const intents=await Promise.all([prepareCompletion(page,'home'),prepareCompletion(peer,'today')]);
  const committed=await Promise.allSettled([commitCompletion(page,intents[0]),commitCompletion(peer,intents[1])]);
  const [award]=await completionReceipts(page);
  assert.equal(committed.filter(result=>result.status==='fulfilled').length,1);
  assert.match(committed.find(result=>result.status==='rejected').reason.message,/owned_completion_already_awarded/);
  assert.deepEqual(award.intent.metric.bonus,{before:3,after:3});
  assert.deepEqual(award.intent.metric.dependencies,[{
    id:dependency.id,title:dependency.title,completedAtISO:dependency.completedAtISO
  }]);
  assert.equal(award.completion.points,4);
  assert.equal((await scoresForMetricEvidence(page)).totals[quietDate],11);
  const replay=await commitCompletion(award.intent.source==='home'?page:peer,award.intent);
  assert.deepEqual(replay,{confirmedDurable:true,replayed:true,receipt:award});

  const ambiguous=await addMetricTask(page,'Calories');
  await assert.rejects(page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),ambiguous),
    /owned_completion_requires_metric_scoring/);
  assert.deepEqual(await completionReceipts(page),[award]);
});

async function openZonedPage(context,file,zone,iso) {
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('dialog',dialog=>dialog.dismiss());
  await page.clock.setFixedTime(new Date(iso));
  await page.goto(origin+prefix+file);
  assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),zone);
  return page;
}

test('V2 completion evidence survives travel, lost responses and Chromium restart, and V1 rollback preserves timestamps and rewards',async t=>{
  const profile=await completionProfile(t);
  const {page}=await forCompletionEvidence(t,profile.context,{dueDateISO:quietDate});
  await openTaskEdit(page);await titleField(page).fill('Mood Score (12.75)');
  assert.equal((await submitTaskEdit(page)).ok,true);
  const authorISO='2026-11-18T05:30:00.000Z';
  await page.clock.setFixedTime(new Date(authorISO));
  const draft=await prepareCompletion(page,'home');
  const award=(await commitCompletion(page,draft)).receipt;
  assert.deepEqual(award.calendar,{zone:'America/New_York',day:'2026-11-18',at:authorISO,
    offsetMinutes:-300,wall:'2026-11-18T00:30:00'});
  assert.equal(award.after.dueDateISO,'2026-11-19');
  assert.equal(award.completion.points,12.75);
  const reopened=await profile.restart('America/Los_Angeles');
  const travel=await openZonedPage(reopened,'index.html','America/Los_Angeles',authorISO);
  await waitHome(travel);
  assert.deepEqual(await commitCompletion(travel,draft),{confirmedDurable:true,replayed:true,receipt:award});
  const display=await travel.evaluate(entry=>({
    day:TaskPointsCore.dateKey(entry.completedAtISO),today:TaskPointsCore.todayKey()
  }),award.completion);
  assert.deepEqual(display,{day:'2026-11-17',today:'2026-11-17'});
  const overlap=await prepareCompletion(travel,'home');
  assert.notEqual(overlap.actionId,draft.actionId);
  await assert.rejects(commitCompletion(travel,overlap),/owned_completion_already_awarded/);
  // The travel date has since caught up. The original reward now displays
  // under yesterday but still occupies the authoring day's reservation.
  await travel.clock.setFixedTime(new Date('2026-11-18T19:00:00.000Z'));
  const overlappingAuthorDay=await prepareCompletion(travel,'home');
  assert.equal(overlappingAuthorDay.day,'2026-11-18');
  await assert.rejects(commitCompletion(travel,overlappingAuthorDay),/owned_completion_already_awarded/);
  await travel.clock.setFixedTime(new Date(authorISO));

  // An interrupted cleanup uses the author day after travel. A new selection
  // under the travel date belongs to a different persisted list.
  const listed=weekTodayStore(cleanedTodayList,['2026-11-17','2026-11-18']);
  await writeTodayFixture(travel,JSON.stringify(listed));
  await travel.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList());
  const reconciled=await travel.evaluate(()=>JSON.parse(localStorage.getItem(TaskPointsCore.ISOLATED_TODAY_LIST_KEY)));
  assert.ok(!reconciled.tasksByDay['2026-11-18'].includes('t1'));
  // This fixture already includes a separate, seeded November 17 reward.
  assert.ok(!reconciled.tasksByDay['2026-11-17'].includes('t1'));
  assert.deepEqual(reconciled.notesByDay,listed.notesByDay);
  assert.deepEqual(await completionReceipts(travel),[award]);

  await settleRollbackSourceMirror(travel);
  const checkpoint=await travel.evaluate(rev=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(rev),award.revision);
  assert.equal(checkpoint.completionEvidenceVersion,1);
  const fresh=await browser.newContext({serviceWorkers:'block',timezoneId:'Pacific/Honolulu'});
  t.after(()=>fresh.close());
  await configureContext(fresh);
  const loader=await rollbackLoader(fresh);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const stored=await canonicalSnapshot(loader);
  assert.deepEqual(stored.completions.filter(row=>row.id===award.completion.id),[award.completion]);
  assert.deepEqual(stored.tasks.find(row=>row.id==='t1'),award.after);
  const game=await openScoringPage(fresh,'game.html');
  await game.clock.setFixedTime(new Date(authorISO));
  await game.locator('#playersList .playerCard').first().waitFor();
  const restored=await game.evaluate(id=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState(),row=state.completions.find(row=>row.id===id);
    return {day:core.dateKey(row.completedAtISO),points:core.pointsForCompletion(row,state)};
  },award.completion.id);
  assert.deepEqual(restored,{day:'2026-11-17',points:award.completion.points});
  assert.equal(await game.evaluate(()=>computeTodayPoints()),10.5);
});

test('V2 completion evidence verifies spring-forward and fall-back author offsets, midnight refusal and recurring dates',async t=>{
  const {page}=await forCompletionEvidence(t,undefined,{dueDateISO:'2026-03-08'});
  const samples=[
    ['2026-03-08T06:59:59.000Z','2026-03-08T01:59:59',-300,'2026-03-08','2026-03-09'],
    ['2026-03-08T07:00:00.000Z','2026-03-08T03:00:00',-240,'2026-03-08','2026-03-09'],
    ['2026-11-01T05:30:00.000Z','2026-11-01T01:30:00',-240,'2026-11-01','2026-11-02'],
    ['2026-11-01T06:30:00.000Z','2026-11-01T01:30:00',-300,'2026-11-01','2026-11-02']
  ];
  const ids=[];
  for (let i=0;i<samples.length;i++) ids.push(await addMetricTask(page,'Synthetic DST task '+i,samples[i][3]));
  const receipts=[];
  for (const [i,[at,wall,offsetMinutes,day,next]] of samples.entries()) {
    await page.clock.setFixedTime(new Date(at));
    const intent=await page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),ids[i]);
    const {receipt}=await commitCompletion(page,intent);
    assert.deepEqual(receipt.calendar,{zone:'America/New_York',day,at,offsetMinutes,wall});
    assert.equal(receipt.after.dueDateISO,next);
    receipts.push(receipt);
  }
  await page.clock.setFixedTime(new Date('2026-11-19T04:59:59.000Z'));
  const uncommitted=await prepareCompletion(page,'home');
  await page.clock.setFixedTime(new Date('2026-11-19T05:00:00.000Z'));
  await assert.rejects(commitCompletion(page,uncommitted),/owned_completion_day_changed/);
  assert.deepEqual(await completionReceipts(page),receipts);
});

test('V2 completion evidence allows intentional Log collisions, then refuses new awards and corrupt historical proof',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  const award=(await commitCompletion(page,await prepareCompletion(page,'home'))).receipt;
  const log=await openScoringPage(context,'log.html');
  const historical=ownedRewards[1];
  assert.match(await editLogDate(log,historical.id,quietDate),/Edit completion date/);
  const [correction]=await waitHistory(page,1);
  assert.equal(correction.completionAfter.id,historical.id);
  assert.equal(correction.completionAfter.points,historical.points);
  assert.equal(correction.targetCalendar.day,award.calendar.day);
  const both=(await verifiedRewards(page)).filter(row=>[historical.id,award.completion.id].includes(row.id));
  assert.equal(both.length,2);
  const score=(await scoresForMetricEvidence(page)).totals[quietDate];
  assert.equal(score,3+award.completion.points+historical.points);
  const today=await openScoringPage(context,'today.html');
  await assert.rejects(commitCompletion(today,await prepareCompletion(today,'today')),/owned_completion_already_awarded/);

  // Wait for the acknowledged Log edit to reach the asynchronous Home score
  // cache before checking that corrupt evidence causes no new writes.
  await page.waitForFunction(expected=>localStorage.getItem('tpTodayScore')===expected,(Math.round(score*10)/10).toFixed(1));
  const original=await completionWriteEvidence(page);
  await page.evaluate(receipt=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mutations','readwrite');
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};
      tx.objectStore('mutations').put({...receipt,calendar:{...receipt.calendar,offsetMinutes:0}});
    };
  }),award);
  await assert.rejects(verifiedRewards(page),/isolated_completion_calendar_unverified/);
  await assert.rejects(commitCompletion(page,award.intent),/isolated_completion_calendar_unverified/);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskRollback(2)),/isolated_completion_calendar_unverified/);
  assert.deepEqual(await completionWriteEvidence(page),original);
});

test('V2 completion evidence refuses ambiguous and pending calorie inputs before any award',async t=>{
  const {page}=await forCompletionEvidence(t);
  const ambiguous=await addMetricTask(page,'Work Score (80) — Calories (2200)');
  await assert.rejects(page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),ambiguous),
    /owned_completion_requires_metric_scoring/);
  await openTaskEdit(page);await titleField(page).fill('Calories (2200)');
  assert.equal((await submitTaskEdit(page)).ok,true);
  await page.evaluate(day=>{
    TaskPointsCore.journalTaskMutation({completionUpsert:{id:'pending-calorie-input',taskId:'t2',
      title:'Calories (2350)',points:0.5,completedAtISO:day+'T12:00:00.000Z'}});
  },quietDate);
  try {
    await assert.rejects(prepareCompletion(page,'home'),/owned_metric_dependencies_unverified/);
  } finally {
    assert.equal(await page.evaluate(()=>TaskPointsCore.flushPendingTaskMutations()),true);
  }
  const receipt=(await commitCompletion(page,await prepareCompletion(page,'home'))).receipt;
  assert.deepEqual(receipt.intent.metric.bonus,{before:2,after:2});
  assert.equal(receipt.intent.metric.dependencies[0].id,'pending-calorie-input');
});

test('V2 standalone Home Calories edits the existing Task reward without a duplicate',async t=>{
  const {page,context,legacyRewards}=await forCompletionEvidence(t);
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  const task=await addMetricTask(page,'Calories (2200)');
  await (await expandCreated(page,task)).locator('[data-task-action="complete"]').click();
  const award=await weekReceipt(page,'home',task);
  await peer.locator('[data-scorev2="calories"]').dispatchEvent('click');
  await peer.locator('#caloriesEditInput').fill('2100');
  await peer.locator('#caloriesEditSaveBtn').click();
  await peer.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const legacy=await peer.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions);
  assert.deepEqual(legacy,legacyRewards);
  const corrected=(await verifiedRewards(page)).filter(row=>row.taskId===task);
  assert.deepEqual(corrected.map(({id,title,points})=>({id,title,points})),[
    {id:award.completion.id,title:'Calories (2100)',points:3}
  ]);
});

const standaloneInputs={
  sleep:['#sleepEditScoreInput','#sleepEditRestedInput'],
  work:['#workEditScoreInput','#workEditHoursInput'],
  mood:['#moodEditScoreInput','#moodEditNotesInput'],
  calories:['#caloriesEditInput']
};
async function openStandaloneEditor(page,formula,day) {
  const control=day ? page.locator(`#scoreV2RecentGrid [data-cat="${formula}"][data-datekey="${day}"]`)
    : page.locator(`[data-scorev2="${formula}"]`);
  await control.waitFor({state:'attached'});
  await control.dispatchEvent('click');
  await page.locator(standaloneInputs[formula][0]).waitFor();
}
async function standaloneValues(page,formula,values) {
  for (const [i,value] of values.entries()) await page.locator(standaloneInputs[formula][i]).fill(value);
}
const standaloneSave=(page,formula)=>page.locator(`#${formula}EditSaveBtn`).click();

test('V2 standalone Sleep, Work and Mood correct Task rewards through the real mobile editors and survive fresh V1 rollback',async t=>{
  const {page,context,legacyRewards}=await forCompletionEvidence(t);
  const samples=[
    ['sleep','Sleep Score (80)',['93.5','2.25'],'Sleep Score (93.5) — Rest 2.25',11.6],
    ['work','Work Score (70) — Hours 5',['81.5','6.25'],'Work Score (81.5) — Hours 6.25',144],
    ['mood','Mood Score (5)',['8.25','Synthetic note'],'Mood Score (8.25)',8.25]
  ];
  const awards=[];
  for (const [formula,title] of samples) {
    const id=await addMetricTask(page,title);
    await (await expandCreated(page,id)).locator('[data-task-action="complete"]').click();
    awards.push(await weekReceipt(page,'home',id));
  }
  const mobile=await openScoringPage(context,'index.html');
  await mobile.setViewportSize({width:390,height:844});
  await waitHome(mobile);
  await mobile.waitForFunction(()=>TaskPointsWorkEntryFastPath?.getStatus().wrapped.includes('submitWorkEditModal'));
  await mobile.addScriptTag({url:origin+'/scwm_interaction_fast_path.js'});
  await mobile.waitForFunction(()=>TaskPointsScwmInteractionFastPath?.getStatus().installed);
  for (const [index,[formula,,values,title,points]] of samples.entries()) {
    const award=awards[index];
    await openStandaloneEditor(mobile,formula);
    // The mobile fast path schedules opener focus after paint. Enter the
    // values after that handoff so it cannot steal focus from the second field.
    if (formula==='sleep' || formula==='work') await mobile.locator(`${standaloneInputs[formula][0]}:focus`).waitFor();
    await standaloneValues(mobile,formula,values);
    assert.deepEqual(await Promise.all(standaloneInputs[formula].map(input=>mobile.locator(input).inputValue())),values);
    await standaloneSave(mobile,formula);
    await mobile.locator(standaloneInputs[formula][0]).waitFor({state:'hidden'});
    const history=await waitHistory(page,index+1),receipt=history.at(-1);
    assert.equal(receipt.intent.operation,'home-edit-metric-reward');
    assert.equal(receipt.intent.request.formula,formula);
    assert.equal(receipt.completionAfter.title,title);
    assert.equal(receipt.completionAfter.id,award.completion.id);
    assert.equal(receipt.completionAfter.points,points);
    assert.equal(receipt.completionAfter.completedAtISO,award.completion.completedAtISO);
    assert.deepEqual(receipt.after,receipt.before);
  }
  assert.equal((await waitHistory(page,3)).at(-1).completionAfter.moodNotes,'Synthetic note');
  assert.deepEqual(await page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions),legacyRewards);
  await mobile.close();
  const {fresh,loader}=await restoreHistoryCheckpoint(t,page);
  const actual=await canonicalSnapshot(loader);
  for (const [formula,title,fields,expectedTitle,points] of samples) {
    const [row,...duplicates]=actual.completions.filter(row=>row.title===expectedTitle);
    assert.equal(duplicates.length,0,formula);
    assert.equal(row.points,points,formula);
  }
  const game=await openScoringPage(fresh,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(()=>computeTodayPoints()),166.8);
});

test('V2 standalone Settings Missing Scores reuses the correction and leaves unrelated records independent',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  const mood=await addMetricTask(page,'Mood Score (6)');
  await (await expandCreated(page,mood)).locator('[data-task-action="complete"]').click();
  const award=await weekReceipt(page,'home',mood);
  const settings=await openScoringPage(context,'settings.html');
  await settings.locator('#missingScoreDate').evaluate((node,day)=>{node.value=day;},quietDate);
  await settings.locator('#missingScoreType').selectOption('mood',{force:true});
  await settings.locator('#missingMoodScore').evaluate(node=>{node.value='8.5';});
  await settings.locator('#missingScoreSaveBtn').dispatchEvent('click');
  await settings.locator('#missingScoreStatus').getByText(/saved for/).waitFor({state:'attached'});
  const [receipt]=await waitHistory(page,1);
  assert.equal(receipt.completionAfter.id,award.completion.id);
  assert.equal(receipt.completionAfter.points,8.5);
  await settings.locator('#missingScoreType').selectOption('calories',{force:true});
  await settings.locator('#missingCaloriesValue').evaluate(node=>{node.value='2300';});
  await settings.locator('#missingScoreSaveBtn').dispatchEvent('click');
  await settings.waitForFunction(()=>document.querySelector('#missingScoreStatus')?.textContent.includes('Calories saved'));
  const independent=(await canonicalSnapshot(settings)).completions.find(row=>row.title==='Calories (2300)');
  assert.ok(independent);
  assert.equal(independent.taskId,undefined);
  assert.equal((await historyReceipts(page)).length,1);

  const task=await addMetricTask(page,'Calories (2200)');
  await (await expandCreated(page,task)).locator('[data-task-action="complete"]').click();
  const calories=await weekReceipt(page,'home',task);
  await page.reload();await waitHome(page);
  await openStandaloneEditor(page,'calories');
  await standaloneValues(page,'calories',['2100']);
  await standaloneSave(page,'calories');
  await page.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const effective=await page.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions);
  assert.equal(effective.find(row=>row.id===independent.id).title,'Calories (2100)');
  assert.deepEqual((await verifiedRewards(page)).find(row=>row.id===calories.completion.id),calories.completion);
  assert.equal((await scoresForMetricEvidence(page)).totals[quietDate],18.5);
});

test('V2 standalone competing editors refuse stale selections before writing and preserve deletion and restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context,legacyRewards}=await forCompletionEvidence(t,profile.context);
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  // This form was opened when there was no calorie entry.
  await openStandaloneEditor(peer,'calories');
  await standaloneValues(peer,'calories',['1900']);
  const task=await addMetricTask(page,'Calories (2200)');
  await (await expandCreated(page,task)).locator('[data-task-action="complete"]').click();
  const award=await weekReceipt(page,'home',task);
  const staleAlert=await answerLogDialog(peer,peer.locator('#caloriesEditSaveBtn'),'alert',null);
  assert.match(staleAlert,/changed while the editor was open/i);
  assert.deepEqual(await peer.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions),legacyRewards);
  await peer.locator('#caloriesEditCancelBtn').click();

  await Promise.all([page,peer].map(tab=>openStandaloneEditor(tab,'calories')));
  await standaloneValues(page,'calories',['2050']);
  await standaloneValues(peer,'calories',['2100']);
  await standaloneSave(page,'calories');
  await page.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const [saved]=await waitHistory(page,1);
  assert.deepEqual(saved.intent.metric.bonus,{before:2,after:2});
  const conflict=await answerLogDialog(peer,peer.locator('#caloriesEditSaveBtn'),'alert',null);
  assert.match(conflict,/changed while the editor was open|Task or reward changed/i);
  assert.equal(await peer.locator('#caloriesEditInput').inputValue(),'2100');
  await peer.locator('#caloriesEditCancelBtn').click();

  await openStandaloneEditor(peer,'calories');
  await standaloneValues(peer,'calories',['1900']);
  const log=await openScoringPage(context,'log.html');
  assert.match(await deleteLogEntry(log,award.completion.id),/send its task to Trash/);
  const history=await waitHistory(page,2);
  assert.equal(history.at(-1).completionAfter,null);
  await assert.rejects(peer.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory(intent),
    {...saved.intent,actionId:'0bf9f124-3b58-4a95-9819-848a18d1263e'}),/owned_task_stale_edit/);
  assert.match(await answerLogDialog(peer,peer.locator('#caloriesEditSaveBtn'),'alert',null),/changed|verified/i);
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');
  assert.equal((await verifiedRewards(home)).filter(row=>row.id===award.completion.id).length,0);
  assert.deepEqual(await historyReceipts(home),history);
});

test('V2 standalone calorie correction refuses changed settings and quota, then recovers the exact lost receipt',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  const task=await addMetricTask(page,'Calories (2200)');
  await (await expandCreated(page,task)).locator('[data-task-action="complete"]').click();
  const award=await weekReceipt(page,'home',task);
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  const stale=await peer.evaluate(async()=>{
    const api=TaskPointsStateRuntimeV2;
    const selected=await api.inspectIsolatedStandaloneMetric({formula:'calories',day:'2026-11-18',
      zone:'America/New_York',time:'noon'});
    return api.prepareIsolatedStandaloneCorrection(selected,{calories:2050,notTracked:false,bonus:false},crypto.randomUUID());
  });
  await changeScoringSettings(page,'calories',{logBonus:3,pointsPer100:2});
  await assert.rejects(peer.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory(intent),stale),
    /owned_metric_source_changed/);
  assert.deepEqual(await historyReceipts(page),[]);

  await openStandaloneEditor(peer,'calories');
  await standaloneValues(peer,'calories',['2100']);
  await peer.locator('#caloriesEditBonusToggle').uncheck();
  await peer.evaluate(()=>{
    window.refuseMetricQuota=true;
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if(window.refuseMetricQuota && row?.intent?.operation==='home-edit-metric-reward')
        throw new DOMException('Synthetic metric quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  assert.match(await answerLogDialog(peer,peer.locator('#caloriesEditSaveBtn'),'alert',null),/could not be verified/);
  assert.equal(await peer.locator('#caloriesEditInput').inputValue(),'2100');
  assert.deepEqual(await historyReceipts(page),[]);
  assert.deepEqual((await verifiedRewards(peer)).find(row=>row.id===award.completion.id),award.completion);

  await peer.evaluate(()=>{
    window.refuseMetricQuota=false;
    const api=TaskPointsStateRuntimeV2,commit=api.commitIsolatedTaskHistory;
    api.commitIsolatedTaskHistory=async intent=>{
      window.lastMetricResult=await commit(intent);
      throw Error('Synthetic lost standalone metric response');
    };
  });
  await standaloneSave(peer,'calories');
  await peer.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const [receipt]=await waitHistory(page,1);
  assert.deepEqual(receipt,await peer.evaluate(()=>lastMetricResult.receipt));
  assert.equal(receipt.completionAfter.points,6);
  assert.deepEqual(receipt.intent.metric.bonus,{before:3,after:0});
  const exact=await page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory(intent),receipt.intent);
  assert.deepEqual(exact,{confirmedDurable:true,replayed:true,receipt});
  assert.equal((await scoresForMetricEvidence(page)).totals[quietDate],9);
  assert.equal((await verifiedRewards(page)).filter(row=>row.id===award.completion.id).length,1);
});

test('V2 standalone historical editors preserve explicit duplicates and refuse an ambiguous date-only selection',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  const tasks=[];
  for (const title of ['Mood Score (4)','Mood Score (5)']) {
    const task=await addMetricTask(page,title);
    await (await expandCreated(page,task)).locator('[data-task-action="complete"]').click();
    tasks.push(await weekReceipt(page,'home',task));
  }
  const log=await openScoringPage(context,'log.html');
  const day='2026-11-17';
  for (const [index,award] of tasks.entries()) {
    assert.match(await editLogDate(log,award.completion.id,day),/Edit completion date/);
    await waitHistory(page,index+1);
  }
  const before=await verifiedRewards(page);
  const cell=page.locator(`#scoreV2RecentGrid [data-cat="mood"][data-datekey="${day}"]`);
  page.removeAllListeners('dialog');
  const dialog=page.waitForEvent('dialog');
  const click=cell.dispatchEvent('click');
  const alert=await dialog;
  assert.match(alert.message(),/More than one Task reward/);
  await alert.dismiss();
  await click;
  assert.deepEqual(await verifiedRewards(page),before);

  const result=await page.evaluate(async({id,day})=>{
    const api=TaskPointsStateRuntimeV2;
    const selection=await api.inspectIsolatedStandaloneMetric({id,formula:'mood',day,zone:'America/New_York',time:'keep'});
    const intent=await api.prepareIsolatedStandaloneCorrection(selection,{score:9,notes:'Selected one'},crypto.randomUUID());
    return api.commitIsolatedTaskHistory(intent);
  },{id:tasks[0].completion.id,day});
  assert.equal(result.receipt.completionAfter.id,tasks[0].completion.id);
  assert.equal(result.receipt.completionAfter.points,9);
  const after=await verifiedRewards(page);
  assert.deepEqual(after.find(row=>row.id===tasks[1].completion.id),before.find(row=>row.id===tasks[1].completion.id));
});

test('V2 standalone cross-zone noon correction preserves the original award reservation and exact V1 rollback',async t=>{
  const profile=await completionProfile(t);
  const {page}=await forCompletionEvidence(t,profile.context);
  const id=await addMetricTask(page,'Calories (2200)');
  const at='2026-11-18T05:30:00.000Z';
  await page.clock.setFixedTime(new Date(at));
  const intent=await page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),id);
  const award=(await commitCompletion(page,intent)).receipt;
  const reopened=await profile.restart('America/Los_Angeles');
  const travel=await openZonedPage(reopened,'index.html','America/Los_Angeles',at);
  await waitHome(travel);
  await openStandaloneEditor(travel,'calories');
  await standaloneValues(travel,'calories',['2100']);
  await standaloneSave(travel,'calories');
  await travel.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const [correction]=await waitHistory(travel,1);
  assert.equal(correction.calendar.zone,'America/Los_Angeles');
  assert.equal(correction.sourceDay,'2026-11-18');
  assert.equal(correction.targetCalendar.day,'2026-11-17');
  assert.equal(correction.completionAfter.completedAtISO,'2026-11-17T20:00:00.000Z');
  assert.equal(correction.completionAfter.id,award.completion.id);
  const list=weekTodayStore(cleanedTodayList,['2026-11-17','2026-11-18'],id);
  await writeTodayFixture(travel,JSON.stringify(list));
  await travel.evaluate(()=>TaskPointsCore.reconcileIsolatedTodayList());
  const reconciled=await travel.evaluate(()=>JSON.parse(localStorage.getItem(TaskPointsCore.ISOLATED_TODAY_LIST_KEY)));
  for (const day of ['2026-11-17','2026-11-18']) {
    assert.ok(!reconciled.tasksByDay[day].includes(id));
    assert.ok(!reconciled.orderByDay[day].includes('task:'+id));
  }
  assert.deepEqual(reconciled.notesByDay,list.notesByDay);
  await travel.clock.setFixedTime(new Date('2026-11-18T19:00:00Z'));
  const next=await travel.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),id);
  await assert.rejects(commitCompletion(travel,next),/owned_completion_already_awarded/);
  assert.deepEqual(await travel.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory(intent),correction.intent),
    {confirmedDurable:true,replayed:true,receipt:correction});

  const {loader}=await restoreHistoryCheckpoint(t,travel);
  const stored=(await canonicalSnapshot(loader)).completions.filter(row=>row.id===award.completion.id);
  assert.deepEqual(stored,[correction.completionAfter]);
});

test('V2 standalone corrections admit observed explicit legacy calories and hold bare points-only entries',async t=>{
  const observed=[
    {id:'explicit-v1-calories',taskId:'t1',title:'Calories',calories:2150,points:4.25,
      source:'metric',completedAtISO:'2026-11-14T15:00:00Z',unknown:{annotation:'original'}},
    {id:'ambiguous-v1-calories',taskId:'t1',title:'Calories',points:2200,
      completedAtISO:'2026-11-15T15:00:00Z'}
  ];
  const {page}=await forCompletionEvidence(t,undefined,{observedHistory:observed});
  await openStandaloneEditor(page,'calories','2026-11-14');
  assert.equal(await page.locator('#caloriesEditInput').inputValue(),'2150');
  await standaloneValues(page,'calories',['2050']);
  await standaloneSave(page,'calories');
  await page.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const [correction]=await waitHistory(page,1);
  assert.deepEqual(correction.completionBefore,observed[0]);
  assert.deepEqual(correction.completionAfter.unknown,observed[0].unknown);
  assert.equal(correction.completionAfter.id,observed[0].id);
  assert.equal(correction.completionAfter.points,3.5);
  assert.equal(correction.sourceDay,'2026-11-14');
  await openStandaloneEditor(page,'calories','2026-11-15');
  await standaloneValues(page,'calories',['2000']);
  assert.match(await answerLogDialog(page,page.locator('#caloriesEditSaveBtn'),'alert',null),/could not be verified/i);
  assert.equal(await page.locator('#caloriesEditInput').inputValue(),'2000');
  assert.deepEqual((await verifiedRewards(page)).find(row=>row.id===observed[1].id),observed[1]);
  assert.deepEqual(await historyReceipts(page),[correction]);
});

test('V2 standalone signed Work corrections preserve V1 points and remain editable',async t=>{
  const {page}=await forCompletionEvidence(t);
  const id=await addMetricTask(page,'Work Score (70) — Hours 5');
  await (await expandCreated(page,id)).locator('[data-task-action="complete"]').click();
  const award=await weekReceipt(page,'home',id);
  for (const [step,[score,points]] of [['-4.25',-4.25],['12',12]].entries()) {
    await openStandaloneEditor(page,'work');
    if (step) assert.equal(await page.locator('#workEditScoreInput').inputValue(),'-4.25');
    await standaloneValues(page,'work',[score,'0']);
    await standaloneSave(page,'work');
    await page.locator('#workEditModal').waitFor({state:'hidden'});
    const history=await waitHistory(page,step+1);
    const receipt=history.at(-1);
    assert.equal(receipt.completionAfter.id,award.completion.id);
    assert.equal(receipt.completionAfter.points,points);
    assert.equal(receipt.intent.metric.inputs.score,points);
    assert.equal((await scoresForMetricEvidence(page)).live.find(([key])=>key===award.completion.id)[1],points);
  }
});

test('V2 standalone concurrent legacy admissions keep one independent calorie entry',async t=>{
  const {page,context}=await forCompletionEvidence(t);
  const peer=await openScoringPage(context,'index.html');
  await waitHome(peer);
  const tabs=[page,peer], alerts=[];
  for (const [index,tab] of tabs.entries()) {
    tab.removeAllListeners('dialog');
    tab.on('dialog',async dialog=>{alerts.push(dialog.message());await dialog.dismiss();});
    await openStandaloneEditor(tab,'calories');
    await standaloneValues(tab,'calories',[String(2100+index*100)]);
  }
  await Promise.all(tabs.map(tab=>standaloneSave(tab,'calories')));
  await page.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().completions.some(row=>row.title.startsWith('Calories (')));
  await Promise.race(tabs.map(tab=>tab.locator('#caloriesEditModal').waitFor({state:'hidden'})));
  const readEntries=tab=>tab.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions
    .filter(row=>row.title.startsWith('Calories (')));
  // The refused editor stays open. Its proof read completes without a V1 write.
  const deadline=Date.now()+12000;
  while(!alerts.length && Date.now()<deadline) await new Promise(resolve=>setTimeout(resolve,30));
  assert.equal(alerts.length,1);
  assert.match(alerts[0],/changed while the editor was open/i);
  const [entries,otherEntries]=await Promise.all(tabs.map(readEntries));
  assert.deepEqual(entries,otherEntries);
  assert.equal(entries.length,1);
  assert.equal(entries[0].taskId,undefined);
  assert.deepEqual(await historyReceipts(page),[]);
});

const collectionFixtureKey='taskpoints_isolated_task_fixture_v1';
const collectionJournalKey='taskpoints_pending_task_mutations_v1';
async function stageTaskCollection(t,context,{large=false,withMatchups=false,resettable=false,automaticNativeBackups=false,todaySeed,projectsSeed,notesSeed,gamePreferences,settlementSeed,gamePhotos=false,gameRoster=false,gameSeasonWriters=false,goldCollection=false,habitOrder,paySettings}={}) {
  const result=await fixture(t,context);
  const seed=await result.page.evaluate(({quietDate,large,withMatchups,resettable,automaticNativeBackups,marker,journalKey,todaySeed,projectsSeed,notesSeed,gamePreferences,settlementSeed,gamePhotos,gameRoster,gameSeasonWriters,goldCollection,habitOrder,paySettings})=>{
    const core=TaskPointsCore,snapshot=core.readTaskPointsStoredState();
    const reward=(id,taskId,title,points,completedAtISO='2026-11-16T17:00:00.000Z')=>
      ({id,taskId,title,points,completedAtISO,unknownReward:{keep:id}});
    const task=(id,title,more={})=>({id,title,points:5,status:'active',importance:'High',dueDateISO:quietDate,
      originalDueDateISO:quietDate,recurrence:{mode:'none'},tags:[],skills:[],skipDates:[],hidden:false,
      postponedDays:0,completedAtISO:null,unknownTask:{keep:id},...more});
    const trashTime='2026-11-15T17:00:00.000Z';
    snapshot.tasks=[
      task('alpha','Synthetic Alpha'),
      task('bravo','Synthetic Bravo',{recurrence:{mode:'daily'}}),
      task('charlie','Synthetic Charlie',{recurrence:{mode:'weekly'}}),
      task('hidden-row','Synthetic Hidden',{status:'hidden',hidden:true}),
      task('declined-row','Synthetic Declined',{status:'wontdo'}),
      task('done-row','Synthetic Completed',{status:'done',completedAtISO:trashTime}),
      task('old-trash','Synthetic Old Trash',{status:'trashed',prevStatus:'active',deletedFrom:'TasksScreen',
        updatedAtISO:trashTime,deletedAtISO:trashTime,deletedAt:trashTime}),
      task('opaque-trash','Synthetic Unproven Trash',{status:'trashed',deletedAtISO:trashTime}),
      task('opaque-metric','Synthetic Opaque Metric'),
      task('calorie-row','Calories (2200)',{recurrence:{mode:'daily'}})
    ];
    snapshot.completions=[
      reward('old-trash-reward','old-trash','Synthetic legacy reward',-2.25),
      reward('history-a','done-row','Synthetic retained reward',2.5),
      reward('history-b','done-row','Synthetic intentional historical duplicate',1.75),
      reward('unproof-reward','opaque-metric','Calories',2200),
      reward('orphan-reward','unknown-legacy-id','Synthetic dangling reward',2),
      reward('legacy-delete','bravo','Synthetic pending legacy deletion',12),
      {...reward('independent','habit:synthetic:2026-11-16','Synthetic unrelated Habit',3),source:'habit',habitId:'synthetic',
        dayKey:'2026-11-16'}
    ];
    if (large) for (let i=0;i<30;i++) {
      const id='historical-'+i;
      snapshot.tasks.push(task(id,'Synthetic archived '+i,{status:'done',completedAtISO:trashTime}));
      for (let j=0;j<15;j++) snapshot.completions.push(reward('large-'+i+'-'+j,id,'Historical points',(j-3)/4,
        new Date(Date.UTC(2026,8,j+1,17)).toISOString()));
    }
    snapshot.scoringSettings={...snapshot.scoringSettings,inertia:{multiplier:0}};
    if (withMatchups) {
      snapshot.players.push({id:'SYN2',name:'Synthetic second player',baseline:50},{id:'SYN3',name:'Synthetic third player',baseline:50});
      snapshot.matchups.push({id:'synthetic-owned-matchup',date:quietDate,dateKey:quietDate,playerAId:'YOU',playerBId:'SYN',
        scoreA:8,scoreB:46,matchupType:'exhibition'});
    }
    if (resettable) {
      snapshot.tasks=snapshot.tasks.slice(0,2);
      snapshot.completions=[];
      for (const key of ['gameHistory','matchups','goldLedger','players','schedule','opponentDripSchedules']) snapshot[key]=[];
      snapshot.goldEconomy=null;
    }
    if (projectsSeed) snapshot.tasks[0].projectId='project-a';
    if (settlementSeed) Object.assign(snapshot,settlementSeed);
    if (gamePhotos) snapshot.youImageId='synthetic-image';
    if (habitOrder) snapshot.habits=habitOrder.habits;
    if (paySettings) Object.assign(snapshot,paySettings);
    if (notesSeed) snapshot.notes=notesSeed.snapshot;
    if (notesSeed?.moodNote) snapshot.completions.push({id:'owned-mood-notes',taskId:'alpha',title:'Mood Score (6)',points:6,
      completedAtISO:quietDate+'T17:00:00.000Z',moodNotes:notesSeed.moodNote});
    core.writeTaskPointsStoredState(snapshot,notesSeed ? {allowDestructiveOverwrite:true} : undefined);
    const bravo=snapshot.tasks.find(row=>row.id==='bravo');
    const journal={schemaVersion:1,tasks:[{...bravo,title:'Synthetic Bravo from pending journal',points:7.25}],
      completionUpserts:[reward('pending-reward','bravo','Synthetic pending reward',1.25,'2026-11-17T17:00:00.000Z')],
      completionDeletes:['legacy-delete'],updatedAtISO:quietDate+'T17:00:00.000Z'};
    localStorage.setItem(journalKey,JSON.stringify(journal));
    const fixture={id:crypto.randomUUID(),syntheticOnly:true,taskCollection:true,phase:'prepared',
      completionRead:true,completionWrite:true,completionControls:true,completionEvidence:true,taskCreate:true,weekControls:true,logControls:true};
    if (automaticNativeBackups) fixture.automaticNativeBackups=true;
    if (settlementSeed) fixture.matchupSettlementCorrection=true;
    if (gamePhotos) fixture.gamePhotoChanges=true;
    if (gameSeasonWriters) fixture.gameSeasonWriters=true;
    if (goldCollection) fixture.goldCollection=true;
    if (gameRoster) {
      fixture.gameRosterCollection=true;
      localStorage.setItem('taskpoints_pending_player_edits_v1',JSON.stringify({version:1,edits:[
        {playerId:snapshot.players[0].id,patch:{notes:'Synthetic pending profile note'}}
      ]}));
    }
    if (todaySeed!==undefined) {
      fixture.todayCollection=true;
      if (todaySeed!==null) localStorage.setItem('taskpoints_today_view_v1',JSON.stringify(todaySeed));
    }
    if (projectsSeed!==undefined) {
      fixture.projectsCollection=true;
      if (projectsSeed===null) localStorage.removeItem('tp_projects_v1');
      else localStorage.setItem('tp_projects_v1',JSON.stringify(projectsSeed));
    }
    if (notesSeed) {
      fixture.notesCollection=true;
      for (const [key,value] of [['taskpoints_notes_v1',notesSeed.cache],['taskpoints_notes_dirty_v1',notesSeed.dirty],
        ['taskpoints_notes_authoritative_v1',notesSeed.authority]]) {
        if (value===null) localStorage.removeItem(key);
        else localStorage.setItem(key,value);
      }
    }
    if (gamePreferences) {
      fixture.gamePreferencesCollection=true;
      for (const [key,value] of Object.entries(gamePreferences)) localStorage.setItem(key,value);
    }
    if (habitOrder) {
      fixture.habitOrderCollection=true;
      for (const [key,value] of Object.entries(habitOrder.keys)) localStorage.setItem(key,value);
    }
    if (paySettings) fixture.paySettingsCollection=true;
    localStorage.setItem('taskpoints_isolated_task_scoring_read_v1',fixture.id);
    localStorage.setItem(marker,JSON.stringify(fixture));
    return {fixture,journal};
  },{quietDate,large,withMatchups,resettable,automaticNativeBackups,marker:collectionFixtureKey,journalKey:collectionJournalKey,todaySeed,projectsSeed,notesSeed,gamePreferences,settlementSeed,gamePhotos,gameRoster,gameSeasonWriters,goldCollection,habitOrder,paySettings});
  return {...result,...seed};
}
const admitCollection=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.initializeIsolatedTaskCollection());

const m08Overlay='taskpoints_habit_order_overlay_v1';
const m08Group='taskpoints_tag_group_order';
const habitOrderProof=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedHabitOrder());
const paySettingsProof=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedPaySettings());
const habitNameOrder=page=>page.locator('#habitsList [data-act="habit-edit"]').evaluateAll(rows=>rows.map(row=>row.dataset.id));
const habitOrderStatus=page=>page.locator('#habitOrderSaveStatus');
async function expectHabitOrderStatus(page,message) {
  await page.waitForFunction(text=>document.getElementById('habitOrderSaveStatus').textContent.includes(text),message)
    .catch(async error=>{throw Error(JSON.stringify({status:await habitOrderStatus(page).textContent(),
      trace:await page.evaluate(()=>window.habitOrderTestError),order:await habitNameOrder(page)}),{cause:error});});
}
function habitOrderFixture() {
  const habit=(id,name,order,tag='',category='habit')=>({id,name,order,tag,category,pointsPerDay:3,doneKeys:[],failedKeys:[],
    timeOfDay:tag==='AM' ? 'Morning' : tag==='PM' ? 'Evening' : '',
    createdAtISO:'2026-11-01T17:00:00.000Z',unknownHabit:{keep:id}});
  return {habits:[habit('m08-a','Synthetic Habit A',3,'AM'),habit('m08-b','Synthetic Habit B',9,'AM'),
    habit('m08-c','Synthetic Habit C',1,'PM'),habit('m08-d','Synthetic Habit D',5,'PM'),
    habit('m08-v1','Synthetic Vice A',1,'','vice'),habit('m08-v2','Synthetic Vice B',2,'','vice')],keys:{
    [m08Overlay]:JSON.stringify({version:1,orders:{'m08-a':1,'m08-c':3},unknownOverlay:{keep:true}}),
    [m08Group]:JSON.stringify(['PM','AM']),taskpoints_habits_sort:'custom'}};
}

async function openHabitOrderHome(context,stamp) {
  const page=stamp ? await openSeasonDay(context,'index.html',stamp) : await openScoringPage(context,'index.html');
  await waitCollectionHome(page);
  await habitOrderStatus(page).waitFor({state:'hidden'});
  await page.evaluate(()=>{
    const commit=TaskPointsStateRuntimeV2.commitIsolatedHabitOrder;
    TaskPointsStateRuntimeV2.commitIsolatedHabitOrder=async(...args)=>{
      try {return await commit(...args);}
      catch (error) {window.habitOrderTestError=String(error);throw error;}
    };
  });
  return page;
}

test('M08 real Habit controls preserve pending rewards, custom positions and group moves across restart',async t=>{
  const profile=await completionProfile(t), seed=habitOrderFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{habitOrder:seed});
  await page.evaluate(()=>TaskPointsCore.writePendingHabitDelta({habitId:'m08-a',dayKey:'2026-11-15',source:'habit',
    done:true,status:'full',completionPoints:3,completedAtISO:'2026-11-15T17:00:00.000Z',updatedAtISO:'2026-11-15T17:00:00.000Z'}));
  await admitCollection(page);
  await page.close();
  const home=await openHabitOrderHome(context);
  assert.deepEqual(await habitNameOrder(home),['m08-a','m08-b','m08-c','m08-d']);
  assert.deepEqual(JSON.parse((await habitOrderProof(home)).payload[m08Overlay]).orders,
    {'m08-a':1,'m08-b':9,'m08-c':3,'m08-d':5,'m08-v1':1,'m08-v2':2});
  await home.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-a"]').click();
  await expectHabitOrderStatus(home,'Habit order saved.');
  assert.deepEqual(await habitNameOrder(home),['m08-b','m08-a','m08-c','m08-d']);
  await home.locator('#habitsList [data-act="habit-group-down"][data-tag="AM"]').click();
  await expectHabitOrderStatus(home,'Habit order saved.');
  assert.deepEqual(await habitNameOrder(home),['m08-c','m08-d','m08-b','m08-a']);
  await home.locator('#vicesList [data-act="habit-up"][data-id="m08-v2"]').click();
  await home.waitForFunction(async key=>JSON.parse((await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload[key]).orders['m08-v2']===1,m08Overlay);
  const verified=await habitOrderProof(home);
  assert.deepEqual(JSON.parse(verified.payload[m08Overlay]).unknownOverlay,{keep:true});
  assert.equal(await home.evaluate(key=>localStorage.getItem(key),m08Overlay),seed.keys[m08Overlay]);
  assert.equal(await home.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions
    .filter(row=>row.habitId==='m08-a' && row.dayKey==='2026-11-15').length),1);
  await home.locator(`#habitsList .habitDay[data-habit="m08-c"][data-day="${quietDate}"]`).click();
  await home.waitForFunction(day=>TaskPointsCore.readTaskPointsStoredState().completions
    .filter(row=>row.habitId==='m08-c' && row.dayKey===day).length===1,quietDate);

  await home.locator('#habitsList [data-act="habit-edit"][data-id="m08-d"]').click();
  await home.locator('#habitsList input[data-field="name"]').fill('Synthetic Habit renamed');
  await home.locator('#habitsList [data-act="habit-save"]').click();
  assert.equal((await canonicalSnapshot(home)).habits.find(row=>row.id==='m08-d').name,'Synthetic Habit renamed');
  const errors=[];
  home.on('console',message=>{if (message.type()==='error') errors.push(message.text().split('\n')[0]);});
  home.on('pageerror',error=>errors.push(error.message));
  await home.locator('#addHabitBtn').click();
  await home.locator('#habitName').fill('Synthetic Habit added');
  await home.locator('#habitName').press('Enter');
  await home.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().habits.some(row=>row.name==='Synthetic Habit Added'))
    .catch(async error=>{throw Error(JSON.stringify({errors,shown:await habitNameOrder(home),saved:(await canonicalSnapshot(home)).habits.map(row=>row.name)}),{cause:error});});
  const created=(await canonicalSnapshot(home)).habits.find(row=>row.name==='Synthetic Habit Added');
  assert.ok(created);
  allowRecoveryDialogs(home);
  await home.locator(`#habitsList [data-act="habit-edit"][data-id="${created.id}"]`).click();
  await home.locator('#habitsList [data-act="habit-delete"]').click();
  await home.waitForFunction(id=>!TaskPointsCore.readTaskPointsStoredState().habits.some(row=>row.id===id),created.id);
  assert.equal((await canonicalSnapshot(home)).habits.some(row=>row.id===created.id),false);
  await home.locator('#habitsList [data-act="habit-edit"][data-id="m08-d"]').click();
  await home.locator('#habitsList [data-act="habit-retire"]').click();
  await home.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().habits.find(row=>row.id==='m08-d')?.retired===true);
  assert.equal((await canonicalSnapshot(home)).habits.find(row=>row.id==='m08-d').retired,true);
  assert.deepEqual((await habitOrderProof(home)).payload,verified.payload);
  assert.deepEqual(await habitNameOrder(home),['m08-c','m08-b','m08-a']);
  await home.goto(origin+prefix+'notes.html');
  await home.goto(origin+prefix+'index.html');
  await habitOrderStatus(home).waitFor({state:'hidden'});
  assert.deepEqual(await habitNameOrder(home),['m08-c','m08-b','m08-a']);
  const fresh=await openHabitOrderHome(await profile.restart());
  assert.deepEqual(await habitNameOrder(fresh),['m08-c','m08-b','m08-a']);
  assert.deepEqual((await habitOrderProof(fresh)).payload,verified.payload);
});

test('M08 Habit ordering holds malformed evidence and recovers a lost response after a quota refusal',async t=>{
  const malformed=habitOrderFixture();
  malformed.keys[m08Overlay]='{"orders":';
  const broken=await stageTaskCollection(t,undefined,{habitOrder:malformed});
  await assert.rejects(admitCollection(broken.page),/owned_habit_order_source_unverified/);
  assert.equal(await broken.page.evaluate(key=>localStorage.getItem(key),m08Overlay),malformed.keys[m08Overlay]);
  const profile=await completionProfile(t),seed=habitOrderFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{habitOrder:seed});
  await admitCollection(page);
  await page.close();
  const home=await openHabitOrderHome(context), before=await habitOrderProof(home);
  await home.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.type==='isolated-habitOrder-change' && window.failHabitOrder)
        throw new DOMException('Synthetic Habit order quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.failHabitOrder=true;
  });
  const move=home.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-a"]');
  await move.click();
  await expectHabitOrderStatus(home,'could not be confirmed');
  assert.deepEqual(await habitOrderProof(home),before);
  assert.deepEqual(await habitNameOrder(home),['m08-a','m08-b','m08-c','m08-d']);
  await home.evaluate(()=>{
    window.failHabitOrder=false;
    const original=TaskPointsStateRuntimeV2.commitIsolatedHabitOrder;
    TaskPointsStateRuntimeV2.commitIsolatedHabitOrder=async(...args)=>{
      const result=await original(...args);
      window.lostHabitOrder={args,receipt:result.receipt};
      throw Error('Synthetic lost Habit order response');
    };
  });
  await move.click();
  await home.waitForFunction(async revision=>(await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).basis.revision===revision+1,before.basis.revision);
  await expectHabitOrderStatus(home,'could not be confirmed');
  const lost=await home.evaluate(()=>window.lostHabitOrder);
  assert.ok(lost.receipt);
  const restarted=await openHabitOrderHome(await profile.restart());
  assert.deepEqual(await habitNameOrder(restarted),['m08-b','m08-a','m08-c','m08-d']);
  assert.equal((await habitOrderProof(restarted)).basis.revision,before.basis.revision+1);
  const replay=await restarted.evaluate(args=>TaskPointsStateRuntimeV2.commitIsolatedHabitOrder(...args),lost.args);
  assert.deepEqual(replay.receipt,lost.receipt);
  assert.equal((await habitOrderProof(restarted)).basis.revision,before.basis.revision+1);
  await assert.rejects(restarted.evaluate(key=>localStorage.removeItem(key),m08Overlay),/verified detached rollback/);
  await restarted.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('meta','readwrite');
      tx.objectStore('meta').delete('isolated-habitOrder-owner-v1');
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onerror=()=>{db.close();reject(tx.error);};
    };
  }));
  await restarted.reload();
  await expectHabitOrderStatus(restarted,'Habit ordering is paused');
  await assert.rejects(habitOrderProof(restarted),/owned_habitOrder_authority_unverified/);
  assert.equal(await restarted.evaluate(key=>localStorage.getItem(key),m08Overlay),seed.keys[m08Overlay]);
});

test('M08 real Habit sorting and group preferences fence a competing Habit move and preserve Notes',async t=>{
  const profile=await completionProfile(t), seed=habitOrderFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{habitOrder:seed,
    notesSeed:{snapshot:'Synthetic before Habit change',cache:null,dirty:null,authority:null}});
  await admitCollection(page);
  await page.close();
  const home=await openHabitOrderHome(context), peer=await openHabitOrderHome(context);
  await peer.evaluate(()=>{
    const original=TaskPointsStateRuntimeV2.commitIsolatedHabitOrder;
    TaskPointsStateRuntimeV2.commitIsolatedHabitOrder=async(...args)=>{
      await new Promise(resolve=>{window.releaseHabitMove=resolve;});
      return original(...args);
    };
  });
  await peer.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-a"]').click();
  await peer.waitForFunction(()=>typeof window.releaseHabitMove==='function');
  await home.locator('#habitsSortSelect').selectOption('tag');
  await home.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload.taskpoints_habits_sort==='tag');
  await expectHabitOrderStatus(home,'Habit order saved.');
  assert.deepEqual(await habitNameOrder(home),['m08-c','m08-d','m08-a','m08-b']);
  const sorted=await habitOrderProof(home);
  await peer.evaluate(()=>window.releaseHabitMove());
  await expectHabitOrderStatus(peer,'Habit order changed');
  assert.deepEqual(await habitOrderProof(home),sorted);
  await home.locator('#habitsList [data-act="habit-group-down"][data-tag="PM"]').click();
  await home.waitForFunction(async key=>JSON.parse((await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload[key]).join(',')==='AM,PM',m08Group);
  await expectHabitOrderStatus(home,'Habit order saved.');
  await home.locator('#habitsSortSelect').selectOption('timeOfDay');
  await home.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload.taskpoints_habits_sort==='timeOfDay');
  await home.locator('#habitsList [data-act="habit-group-down"][data-tag="Evening"]').click();
  await home.waitForFunction(async()=>JSON.parse((await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload.taskpoints_time_of_day_group_order || '[]').join(',')==='Morning,Evening');
  await home.locator('#habitsSortSelect').selectOption('tag');
  await home.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload.taskpoints_habits_sort==='tag');
  await home.locator('#vicesSortSelect').selectOption('timeOfDay');
  await home.waitForFunction(async()=> (await TaskPointsStateRuntimeV2.readIsolatedHabitOrder()).payload.taskpoints_vices_sort==='timeOfDay');
  const settled=await habitOrderProof(home);
  await peer.close();
  const notes=await openOwnedNotes(context);
  await editNotes(notes,'Synthetic Notes while Habit order is owned');
  await notes.close();
  const reopened=await openHabitOrderHome(await profile.restart());
  assert.deepEqual((await habitOrderProof(reopened)).payload,settled.payload);
  assert.equal(await reopened.locator('#habitsSortSelect').inputValue(),'tag');
  assert.equal(await reopened.locator('#vicesSortSelect').inputValue(),'timeOfDay');
  assert.deepEqual(await habitNameOrder(reopened),['m08-a','m08-b','m08-c','m08-d']);
  assert.equal((await notesProof(reopened)).text,'Synthetic Notes while Habit order is owned');
});

test('M08 native recovery and signed detached readmission carry verified Habit ordering',async t=>{
  const profile=await completionProfile(t),seed=habitOrderFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{habitOrder:seed,paySettings:{hourlyWage:'22.40',takeHomeTaxPercent:0}});
  await admitCollection(page);
  await page.close();
  const home=await openHabitOrderHome(context);
  await home.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-a"]').click();
  await expectHabitOrderStatus(home,'Habit order saved.');
  const verified=await habitOrderProof(home);
  await settleRollbackSourceMirror(home);
  await home.close();
  const payEditor=await openScoringPage(context,'settings.html');
  await payEditor.locator('#hourlyWageSettingsSection summary').click();
  await payEditor.locator('#hourlyWageInput').fill('29.75');
  await payEditor.locator('#hourlyWageSaveBtn').click();
  await payEditor.locator('#hourlyWageStatus').getByText(/Hourly wage saved/).waitFor();
  await settleRollbackSourceMirror(payEditor);
  await payEditor.close();

  const native=await rollbackLoader(context);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'Synthetic Habit order',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  const sealed=await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))
    .catch(async error=>{throw Error(JSON.stringify(await native.evaluate(()=>{
      const raw=localStorage.getItem(TaskPointsCore.STORAGE_KEY), slot=JSON.parse(localStorage.getItem('taskpoints_backup_latest'));
      const live=TaskPointsCore.parseTaskPointsStorageJson(raw);
      return {changedKeys:Object.keys(live).filter(key=>JSON.stringify(live[key])!==JSON.stringify(slot?.state?.[key])),
        slot:slot?.reason,summary:slot?.summary};
    })),{cause:error});});
  assert.equal(sealed.verified,true);
  const id=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,backup=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',backup.checksum);
  });
  assert.equal((await fullProfileResume(native,id)).confirmedDurable,true);
  await native.close();
  const source=await openHabitOrderHome(context);
  assert.deepEqual((await habitOrderProof(source)).payload,verified.payload);
  await source.close();
  const settings=await openScoringPage(context,'settings.html');
  await settleRollbackSourceMirror(settings);
  const frozen=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  assert.equal(frozen.snapshot.habits.find(row=>row.id==='m08-a').order,9);
  assert.deepEqual([frozen.snapshot.hourlyWage,frozen.snapshot.takeHomeTaxPercent],[29.75,0]);
  const target=await completionProfile(t);
  await configureContext(target.context);
  const loader=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(loader,frozen)).verified,true);
  assert.equal((await canonicalSnapshot(loader)).habits.find(row=>row.id==='m08-a').order,9);
  assert.equal((await canonicalSnapshot(loader)).hourlyWage,29.75);
  const detached=await openScoringPage(target.context,'index.html');
  await detached.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-b"]').click();
  await detached.waitForFunction(key=>JSON.parse(localStorage.getItem(key))?.orders['m08-a']===1,m08Overlay);
  await detached.close();
  const destination=await loader.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),frozen);
  const authorization=await settings.evaluate(value=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(value),destination);
  assert.equal((await loader.evaluate(([data,grant])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(data,grant),[frozen,authorization])).confirmedDurable,true);
  const readmitted=await openHabitOrderHome(await target.restart());
  assert.deepEqual(await habitNameOrder(readmitted),['m08-a','m08-b','m08-c','m08-d']);
  assert.equal(JSON.parse((await habitOrderProof(readmitted)).payload[m08Overlay]).orders['m08-a'],1);
  assert.deepEqual((await paySettingsProof(readmitted)).payload,{hourlyWage:29.75,takeHomeTaxPercent:0});
});

test('M08 real Work Hours pay settings reject stale and quota-interrupted saves and preserve explicit clearing',async t=>{
  const profile=await completionProfile(t);
  const {context,page}=await stageTaskCollection(t,profile.context,{paySettings:{hourlyWage:0,takeHomeTaxPercent:0}});
  await admitCollection(page);
  await page.close();
  const left=await openScoringPage(context,'settings.html'),right=await openScoringPage(context,'settings.html');
  for (const tab of [left,right]) {
    await tab.locator('#hourlyWageSettingsSection summary').click();
    await tab.waitForFunction(()=>document.getElementById('hourlyWageInput').value==='0.00');
    assert.equal(await tab.locator('#takeHomeTaxPercentInput').inputValue(),'0.00');
  }
  await left.locator('#takeHomeTaxPercentInput').fill('17.25');
  await left.locator('#takeHomeTaxPercentSaveBtn').click();
  await left.locator('#takeHomeTaxPercentStatus').getByText(/saved: 17.25%/).waitFor();
  await right.locator('#takeHomeTaxPercentInput').fill('26');
  await right.locator('#takeHomeTaxPercentSaveBtn').click();
  await right.locator('#takeHomeTaxPercentStatus').getByText(/Could not verify/).waitFor();
  const baseline=await paySettingsProof(left);
  await right.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.type==='isolated-paySettings-change')
        throw new DOMException('Synthetic pay settings quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await right.locator('#hourlyWageInput').fill('45');
  await right.locator('#hourlyWageSaveBtn').click();
  await right.locator('#hourlyWageStatus').getByText(/Could not verify/).waitFor();
  assert.deepEqual(await paySettingsProof(left),baseline);
  await left.locator('#takeHomeTaxPercentInput').fill('');
  await left.locator('#takeHomeTaxPercentSaveBtn').click();
  await left.locator('#takeHomeTaxPercentStatus').getByText(/withholding cleared/).waitFor();
  const contextAfter=await profile.restart();
  const opened=await openScoringPage(contextAfter,'settings.html');
  assert.deepEqual((await paySettingsProof(opened)).payload,{hourlyWage:0,takeHomeTaxPercent:null});
  assert.equal((await canonicalSnapshot(opened)).takeHomeTaxPercent,0);
});

test('M09 interleaved Home, Today, Notes, Projects, Game, Gold and Settings preserve verified writes after restart',async t=>{
  const profile=await completionProfile(t),habitOrder=habitOrderFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{habitOrder,todaySeed:m03TodaySeed(),projectsSeed,
    notesSeed:{snapshot:'Synthetic prior Notes',cache:null,authority:null,dirty:null},gamePreferences:gamePreferenceSeed,
    settlementSeed:settlementFixture(),goldCollection:true,paySettings:{hourlyWage:21,takeHomeTaxPercent:null}});
  await page.evaluate(()=>TaskPointsCore.writePendingHabitDelta({habitId:'m08-a',dayKey:'2026-11-15',source:'habit',
    done:true,status:'full',completionPoints:3,completedAtISO:'2026-11-15T17:00:00.000Z',updatedAtISO:'2026-11-15T17:00:00.000Z'}));
  await admitCollection(page);
  await page.close();

  // Open Home before its morning settlement. The deliberate Gold write below
  // then tests one controlled generation transition across all the sidecars.
  const home=await openHabitOrderHome(context,quietDate+'T09:55:00Z');
  const today=await openScoringPage(context,'today.html');
  const settings=await openScoringPage(context,'settings.html');
  await home.locator('#habitsList [data-act="habit-group-item-down"][data-id="m08-a"]').click();
  await expectHabitOrderStatus(home,'Habit order saved.');
  const edit=await openCreatedEditor(home,'alpha');
  await edit.locator('[data-field="title"]').fill('Synthetic shared Task edit');
  await edit.locator('[data-task-action="task-save"]').click();
  await home.waitForFunction(async()=>(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks()).tasks
    .some(row=>row.id==='alpha' && row.title==='Synthetic shared Task edit'));
  await addTodayNote(today,'Synthetic shared Today note');
  const notes=await openOwnedNotes(context);
  await editNotes(notes,'Synthetic shared Notes edit');
  await notes.close();
  const projects=await openScoringPage(context,'projects.html');
  await addProject(projects,'Synthetic shared Project');
  await projects.close();
  const game=await openScoringPage(context,'game.html');
  await gamePreferenceRevision(game,0);
  await game.locator('#playerSort').selectOption('name-desc');
  await gamePreferenceRevision(game,1);
  await game.close();
  // The Settings form was opened before the other pages changed their state.
  await settings.locator('#hourlyWageSettingsSection summary').click();
  await settings.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.type==='isolated-paySettings-change') {
        IDBObjectStore.prototype.add=add;
        throw new DOMException('Synthetic interleaved pay save quota','QuotaExceededError');
      }
      return add.apply(this,arguments);
    };
  });
  await settings.locator('#hourlyWageInput').fill('41.25');
  await settings.locator('#hourlyWageSaveBtn').click();
  await settings.locator('#hourlyWageStatus').getByText(/Could not verify/).waitFor();
  assert.deepEqual((await paySettingsProof(settings)).payload,{hourlyWage:21,takeHomeTaxPercent:null});
  await settings.locator('#hourlyWageSaveBtn').click();
  await settings.locator('#hourlyWageStatus').getByText(/Hourly wage saved/).waitFor();
  await settings.locator('#takeHomeTaxPercentInput').fill('20');
  await settings.locator('#takeHomeTaxPercentSaveBtn').click();
  await settings.locator('#takeHomeTaxPercentStatus').getByText(/Tax withholding saved/).waitFor();
  const estimate=await home.evaluate(()=>{
    const remaining=calculateHomeWeeklyWorkHours(getDerived().workEntries,new Date()).remaining;
    return calculateHomeMissedTakeHome(remaining,41.25,20).toLocaleString('en-US',{style:'currency',currency:'USD'});
  });
  assert.notEqual(estimate,'$0.00');
  await home.locator('#homeWorkMissedTakeHome').getByText(estimate,{exact:true}).waitFor();
  await Promise.all([home.close(),today.close(),settings.close()]);

  const ledger=await openScoringPage(context,'gold_ledger.html');
  const previous=(await goldProof(ledger)).payload.goldLedger;
  await useGoldAdjustment(ledger,'add','1.2','Synthetic shared Gold adjustment');
  const current=(await goldProof(ledger)).payload.goldLedger;
  assert.deepEqual(current.slice(0,-1),previous);
  assert.equal(current.at(-1).amount,1.2);

  const reopened=await openHabitOrderHome(await profile.restart());
  assert.deepEqual(await habitNameOrder(reopened),['m08-b','m08-a','m08-c','m08-d']);
  assert.equal(collectionTask(await owned(reopened),'alpha').title,'Synthetic shared Task edit');
  assert.ok((await readToday(reopened)).payload.notesByDay[quietDate].some(row=>row.text==='Synthetic shared Today note'));
  assert.equal((await notesProof(reopened)).text,'Synthetic shared Notes edit');
  assert.ok((await readProjects(reopened)).payload.some(row=>row.name==='Synthetic shared Project'));
  assert.equal((await gamePreferenceProof(reopened)).payload[gameSort],'name-desc');
  assert.deepEqual((await goldProof(reopened)).payload.goldLedger,current);
  const snapshot=await canonicalSnapshot(reopened);
  assert.deepEqual([snapshot.hourlyWage,snapshot.takeHomeTaxPercent],[21,null]);
  assert.deepEqual((await paySettingsProof(reopened)).payload,{hourlyWage:41.25,takeHomeTaxPercent:20});
  assert.equal(await reopened.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions
    .filter(row=>row.habitId==='m08-a' && row.dayKey==='2026-11-15').length),1);
});

test('V2 collection seals a large real-format legacy collection and replays pending journal evidence',async t=>{
  const {page,journal}=await stageTaskCollection(t,undefined,{large:true});
  const admission=await admitCollection(page);
  assert.equal(admission.authority,'v2-isolated-task-collection');
  assert.equal(admission.revision,0);
  assert.equal(admission.ownedIds.length,38);
  assert.ok(!admission.ownedIds.includes('t1'));
  assert.deepEqual(admission.heldTasks,[
    {id:'opaque-trash',reason:'unproven_trash_lineage'},{id:'opaque-metric',reason:'ambiguous_completion_evidence'}
  ]);
  assert.deepEqual(admission.heldCompletions,[
    {id:'orphan-reward',reason:'missing_task_lineage'},{id:'unproof-reward',reason:'ambiguous_completion_evidence'}
  ]);
  assert.deepEqual(await admitCollection(page),admission);
  const read=await owned(page);
  assert.deepEqual(read.tasks.find(row=>row.id==='bravo'),journal.tasks[0]);
  assert.equal(read.deletions.find(row=>row.taskId==='old-trash').type,'sealed-v1-trash');
  const rewards=await verifiedRewards(page);
  assert.equal(rewards.length,454);
  assert.deepEqual(rewards.find(row=>row.id==='pending-reward'),journal.completionUpserts[0]);
  assert.deepEqual(rewards.filter(row=>row.taskId==='done-row').map(row=>row.id),['history-a','history-b']);
  assert.ok(!rewards.some(row=>['unproof-reward','independent','legacy-delete'].includes(row.id)));
  assert.equal(await page.evaluate(()=>TaskPointsCore.usesIsolatedTaskDone('opaque-metric')),false);
  const later=await page.evaluate(()=>({compacted:TaskPointsCore.flushPendingTaskMutations(),
    pending:TaskPointsCore.readPendingTaskMutations().record.tasks.length}));
  assert.deepEqual(later,{compacted:true,pending:0});
  assert.equal((await owned(page)).sourceDrift,false);
  assert.deepEqual((await owned(page)).meta.collection.legacyDeletes,['legacy-delete']);
});

test('V2 collection admission aborts quota and recovers a durable but unacknowledged seal after restart',async t=>{
  const profile=await completionProfile(t);
  const {page,fixture,journal}=await stageTaskCollection(t,profile.context);
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    window.blockCollectionQuota=true;
    IDBObjectStore.prototype.add=function(row){
      if (window.blockCollectionQuota && row?.value?.id==='charlie') throw new DOMException('Synthetic collection quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(admitCollection(page),/QuotaExceededError/);
  const marker=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),collectionFixtureKey);
  assert.deepEqual(marker,fixture);
  await assert.rejects(verifiedRewards(page),/isolated_task_fixture_not_ready/);
  assert.deepEqual(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record),journal);
  await page.evaluate(()=>{
    window.blockCollectionQuota=false;
    window.blockCollectionAcknowledgement=true;
  });
  await assert.rejects(admitCollection(page),/Synthetic interrupted acknowledgement/);
  assert.deepEqual(await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),collectionFixtureKey),fixture);
  const context=await profile.restart();
  const reopened=await openScoringPage(context,'index.html');
  const admission=await admitCollection(reopened);
  assert.equal(admission.ownedIds.length,8);
  assert.deepEqual(await admitCollection(reopened),admission);
  assert.equal((await owned(reopened)).sourceDrift,false);
});

async function waitCollectionHome(page) {
  await page.waitForFunction(()=>window.TaskPointsCore?.usesIsolatedTaskDone('alpha')
    && document.querySelector('#taskList [data-task-id="alpha"]'));
}

test('V2 collection real Home, Today, Week, Archive, Trash, Log and metric edits share authority through detached rollback',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{withMatchups:true});
  await page.evaluate(async()=>{
    localStorage.setItem('taskpoints_backup_prev3',localStorage.getItem(TaskPointsCore.STORAGE_KEY));
    await TaskPointsCore.saveImageBlob('synthetic-collection-image',new Blob([new Uint8Array([21,0,255])],{type:'image/webp'}));
  });
  const marker=await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const title='Synthetic Alpha from V2';
  const editor=await openCreatedEditor(page,'alpha');
  await editor.locator('[data-field="title"]').fill(title);
  await editor.locator('[data-task-action="task-save"]').click();
  await taskCard(page,'alpha').locator('.task-title').filter({hasText:title}).waitFor();
  const initial=(await owned(page)).rows;
  assert.equal(initial.find(row=>row.id==='alpha').ownerRevision,1);
  assert.equal(initial.find(row=>row.id==='bravo').ownerRevision,0);

  const today=await openScoringPage(context,'today.html');
  const week=await openScoringPage(context,'week.html');
  const archive=await openScoringPage(context,'archive.html');
  const trash=await openScoringPage(context,'trash.html');
  const log=await openScoringPage(context,'log.html');
  const list=weekTodayStore(cleanedTodayList,[quietDate],'bravo');
  await writeTodayFixture(page,JSON.stringify(list));
  await todayTask(today,'bravo').locator('.today-check').click();
  const todayReward=await weekReceipt(page,'today','bravo');
  assert.equal(todayReward.completion.points,7.25);
  assert.equal(todayReward.after.dueDateISO,'2026-11-19');
  assert.equal((await owned(page)).rows.find(row=>row.id==='alpha').ownerRevision,1);

  await weekAction(week,quietDate,'done','charlie').click();
  const weekReward=await weekReceipt(page,'week','charlie');
  assert.equal(weekReward.after.dueDateISO,'2026-11-25');
  await archiveReady(archive,'hidden-row');
  await archiveControl(archive,'hidden-row','Done').click();
  const archiveReward=await weekReceipt(page,'archive','hidden-row');
  assert.equal(archiveReward.completion.points,5);

  await (await expandCreated(page,'calorie-row')).locator('[data-task-action="complete"]').click();
  const calorie=await weekReceipt(page,'home','calorie-row');
  await openStandaloneEditor(page,'calories');
  await standaloneValues(page,'calories',['2100']);
  await standaloneSave(page,'calories');
  await page.locator('#caloriesEditModal').waitFor({state:'hidden'});
  const [metric]=await waitHistory(page,1);
  assert.equal(metric.completionAfter.id,calorie.completion.id);
  assert.equal(metric.completionAfter.points,3);
  assert.deepEqual(metric.intent.metric.bonus,{before:2,after:2});
  const score=await scoresForMetricEvidence(page);
  assert.equal(score.totals[quietDate],22.25);
  assert.match(await editLogDate(log,weekReward.completion.id,'2026-11-17'),/Edit completion date/);
  const afterLog=await waitHistory(page,2);
  assert.equal(afterLog.at(-1).completionAfter.id,weekReward.completion.id);

  await restoreViaTrash(trash,'old-trash');
  await weekReceipt(page,'trash-restore','old-trash');
  weekDialogs(week);
  await weekAction(week,quietDate,'delete','old-trash').click();
  await weekReceipt(page,'week-move-to-trash','old-trash');
  trash.removeAllListeners('dialog');
  await clickDeleteForever(trash,'old-trash');
  await weekReceipt(page,'trash-delete-forever','old-trash');
  assert.ok((await owned(page)).permanentIds.includes('old-trash'));
  await trashRestore(trash,'opaque-trash').waitFor();
  assert.equal(await trashRestore(trash,'opaque-trash').isDisabled(),true);
  await putCreateForm(page,{title:'Synthetic collection Add',due:quietDate,points:'9'});
  const created=await saveCreateForm(page);
  assert.ok((await owned(page)).ownedIds.includes(created));
  assert.notEqual(created,'alpha');
  assert.equal((await owned(page)).meta.generation,marker.generation);

  const rawAfter=await canonicalSnapshot(page);
  assert.equal(rawAfter.tasks.find(row=>row.id==='alpha').title,'Synthetic Alpha');
  assert.ok(!rawAfter.tasks.some(row=>row.id===created));
  assert.ok(!rawAfter.completions.some(row=>row.id===calorie.completion.id));
  const rewardState=await verifiedRewards(page);
  const {totals:expectedTotals}=await scoresForMetricEvidence(page);
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList .playerCard').first().waitFor();
  assert.equal(await game.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>computeTodayPoints())),
    Number(expectedTotals[quietDate].toFixed(1)));
  const matchups=await openScoringPage(context,'matchups.html');
  const matchupErrors=[];
  matchups.on('pageerror',error=>matchupErrors.push(error.message));
  matchups.on('console',message=>{if (['warning','error'].includes(message.type())) matchupErrors.push(message.text());});
  const generate=matchups.locator('#matchupsChronological').getByRole('button',{name:'Generate retro matchups'}).first();
  const header=generate.locator('xpath=ancestor::section[1]').locator('.matchup-collapsible-header').first();
  if (await header.getAttribute('aria-expanded')==='false') await header.click();
  await generate.click();
  await matchups.waitForFunction(score=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem(TaskPointsCore.STORAGE_KEY)).matchups
    .find(row=>row.id==='synthetic-owned-matchup')?.scoreA===score,expectedTotals[quietDate]).catch(async error=>{
      const actual=await canonicalSnapshot(matchups);
      throw new Error(JSON.stringify({expected:expectedTotals[quietDate],matchups:actual.matchups,matchupErrors}),{cause:error});
    });
  await Promise.all([today,week,archive,trash,log,game,matchups].map(tab=>tab.close()));
  await page.reload();
  await waitCollectionHome(page);
  assert.equal(await page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(
    ()=>save('collection-verified-score-settle',{userInitiated:true}))),true);
  const warnings=[];
  page.on('console',message=>{if (['warning','error'].includes(message.type())) warnings.push(message.text());});
  assert.equal(await page.evaluate(()=>save('whole-collection-ordinary-save',{immediateWrite:true,userInitiated:true})),true,warnings.join('\n'));
  const backup=await page.evaluate(()=>localStorage.getItem('taskpoints_backup_prev3'));
  const source=await canonicalSnapshot(page);
  const {loader,fresh}=await restoreHistoryCheckpoint(t,page);
  const restored=await canonicalSnapshot(loader);
  assert.equal(restored.tasks.find(row=>row.id==='alpha').title,title);
  assert.equal(restored.tasks.find(row=>row.id==='bravo').title,'Synthetic Bravo from pending journal');
  assert.ok(!restored.tasks.some(row=>row.id==='old-trash'));
  assert.equal(restored.completions.find(row=>row.id==='old-trash-reward').points,-2.25);
  assert.equal(restored.tasks.find(row=>row.id==='opaque-trash').deletedAtISO,'2026-11-15T17:00:00.000Z');
  assert.equal(restored.completions.find(row=>row.id==='unproof-reward').points,2200);
  assert.ok(!restored.completions.some(row=>row.id==='legacy-delete'));
  for (const row of rewardState) assert.deepEqual(restored.completions.filter(entry=>entry.id===row.id),[row]);
  const evidence=await loader.evaluate(()=>JSON.parse(localStorage.getItem('taskpoints_isolated_collection_prior_journal_v1')));
  assert.equal(JSON.parse(evidence.sourceJournal).tasks[0].id,'bravo');
  assert.ok(source.inboxMessages.some(row=>row.id===inboxEventId));
  for (const key of ['habits','flexActions','players','gameHistory','matchups','goldLedger','inboxMessages','projects','notes','unknownRoot'])
    assert.deepEqual(restored[key],source[key],key);
  assert.ok(backup);
  assert.equal(await loader.evaluate(()=>localStorage.getItem('taskpoints_backup_prev3')),backup);
  assert.deepEqual(await loader.evaluate(async()=>{
    const blob=await TaskPointsCore.getImageBlob('synthetic-collection-image');
    return [blob.type,[...new Uint8Array(await blob.arrayBuffer())]];
  }),['image/webp',[21,0,255]]);
  await assert.rejects(loader.evaluate(task=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState();
    core.writeTaskPointsStoredState({...state,tasks:[...state.tasks,task]});
  },rawAfter.tasks.find(row=>row.id==='old-trash')),/Detached rollback forbids/);
  const freshHome=await openScoringPage(fresh,'index.html');
  await freshHome.waitForFunction(()=>TaskPointsHomeLiveState?.getState()?.tasks?.some(row=>row.id==='alpha'));
  assert.equal(await freshHome.evaluate(()=>TaskPointsCore.usesIsolatedTaskScoring()),false);
  const freshGame=await openScoringPage(fresh,'game.html');
  await freshGame.locator('#playersList .playerCard').first().waitFor();
  for (const view of [freshHome,freshGame]) assert.equal((await scoresFromCore(view)).totals[quietDate],expectedTotals[quietDate]);
  assert.equal(await freshHome.evaluate(()=>save('restored-collection-v1-save',{immediateWrite:true,userInitiated:true})),true);
  const resaved=await canonicalSnapshot(freshHome);
  assert.ok(!resaved.tasks.some(row=>row.id==='old-trash'));
  const normalize=rows=>freshHome.evaluate(rows=>TaskPointsCore.normalizeState({completions:rows}).completions,rows);
  const ids=new Set([...rewardState.map(row=>row.id),'unproof-reward','orphan-reward']);
  assert.deepEqual(await normalize(resaved.completions.filter(row=>ids.has(row.id))),
    await normalize(restored.completions.filter(row=>ids.has(row.id))));
  assert.equal(resaved.completions.find(row=>row.id==='unproof-reward').points,2200);
});

test('V2 collection serializes independent edits and same-Task awards, and retries quota and restart safely',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context);
  await admitCollection(page);
  const peer=await openScoringPage(context,'index.html');
  const today=await openScoringPage(context,'today.html');
  const prepareAt=(tab,source,id)=>tab.evaluate(([source,id])=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion(source,id),[source,id]);
  const [alpha,bravo,bravoToday]=await Promise.all([
    prepareAt(page,'home','alpha'),prepareAt(peer,'home','bravo'),prepareAt(today,'today','bravo')
  ]);
  const [left,right,other]=await Promise.allSettled([
    commitCompletion(page,alpha),commitCompletion(peer,bravo),commitCompletion(today,bravoToday)
  ]);
  assert.equal(left.status,'fulfilled');
  assert.deepEqual([right.status,other.status].sort(),['fulfilled','rejected']);
  assert.match((right.status==='rejected'?right:other).reason.message,/owned_completion_already_awarded/);
  const won=(right.status==='fulfilled'?right:other).value.receipt;
  assert.equal(won.completion.points,7.25);
  assert.equal((await verifiedRewards(page)).filter(row=>row.taskId==='bravo' && row.completedAtISO.startsWith(quietDate)).length,1);
  for (const id of ['calorie-row','hidden-row','charlie']) assert.equal((await owned(page)).rows.find(row=>row.id===id).ownerRevision,0);

  const charlie=await prepareAt(page,'home','charlie');
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-task-completion' && row.taskId==='charlie') throw new DOMException('Synthetic collection award quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(commitCompletion(page,charlie),/QuotaExceededError/);
  assert.equal((await owned(page)).rows.find(row=>row.id==='charlie').ownerRevision,0);
  const reopened=await profile.restart();
  const home=await openScoringPage(reopened,'index.html');
  const result=await commitCompletion(home,charlie);
  assert.equal(result.confirmedDurable,true);
  assert.equal(result.receipt.completion.points,5);
  assert.deepEqual(await commitCompletion(home,charlie),{...result,replayed:true});
  assert.equal((await verifiedRewards(home)).filter(row=>row.taskId==='charlie').length,1);
});

test('V2 collection holds malformed or conflicting source evidence before admission and rejects legacy journal and snapshot writers',async t=>{
  const {page,context,journal}=await stageTaskCollection(t);
  await page.evaluate(key=>localStorage.setItem(key,'{malformed'),collectionJournalKey);
  await assert.rejects(admitCollection(page),/owned_collection_source_unreadable/);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),collectionJournalKey),'{malformed');
  await page.evaluate(({key,journal})=>localStorage.setItem(key,JSON.stringify({...journal,tasks:[...journal.tasks,...journal.tasks]})),
    {key:collectionJournalKey,journal});
  await assert.rejects(admitCollection(page),/owned_collection_identity_conflict/);
  await page.evaluate(({key,journal})=>localStorage.setItem(key,JSON.stringify(journal)),{key:collectionJournalKey,journal});
  await admitCollection(page);
  const before=await canonicalSnapshot(page);
  const initial=await owned(page);
  assert.equal(initial.journal.length,0);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.inspectIsolatedStandaloneMetric({
    formula:'calories',day:'2026-11-16',zone:Intl.DateTimeFormat().resolvedOptions().timeZone,time:'keep',id:'unproof-reward'
  },()=>{throw Error('unexpected legacy writer');})),/owned_metric_source_held/);
  const attempts=await page.evaluate(()=>{
    const core=TaskPointsCore;
    core.clearStateHotCache?.();
    const source=core.readTaskPointsStoredState();
    const task=source.tasks.find(row=>row.id==='alpha');
    const reward=source.completions.find(row=>row.id==='history-a');
    const unsafe=[
      ()=>core.journalTaskMutation({task:{...task,title:'V1 replacement'}}),
      ()=>core.journalTaskMutation({task:{...task,id:'legacy-created'}}),
      ()=>core.journalTaskUpdates(['alpha'],row=>{row.points=123;return true;}),
      ()=>core.journalTaskCompletionBatch([{...reward,points:123}]),
      ()=>core.journalTaskMutation({completionDeleteId:reward.id}),
      ()=>core.journalTaskMutation({completionUpsert:{...reward,taskId:null,id:'legacy-delete'}}),
      ()=>core.clearPendingTaskMutations(),
      ()=>core.writeTaskPointsStoredState({...source,tasks:source.tasks.filter(row=>row.id!=='alpha')}),
      ()=>core.writeTaskPointsStoredState({...source,completions:[...source.completions,{...reward,taskId:null,id:'isolated-done:stale'}]})
    ];
    return unsafe.map(write=>{try {write();return 'unexpected write';} catch(error) {return error.message;}});
  });
  assert.ok(attempts.every(value=>/collection/.test(value)),attempts.join('\n'));
  await assert.rejects(page.evaluate(()=>applyImportedState({})),/verified detached rollback/);
  const settings=await openScoringPage(context,'settings.html');
  await assert.rejects(settings.evaluate(()=>applyImportedState({})),/verified detached rollback/);
  await assert.rejects(settings.evaluate(()=>importBackupZip(null)),/verified detached rollback/);
  for (const [view,func] of [[page,'resetAll'],[settings,'handleSettingsReset'],[settings,'handleMergeBackupFile']]) {
    const reports=await view.evaluate(async func=>{
      const messages=[];
      const {alert,confirm}=window;
      try { window.alert=message=>messages.push(message);window.confirm=()=>true;await window[func]({target:{}}); }
      finally {Object.assign(window,{alert,confirm});}
      return messages;
    },func);
    assert.match(reports[0],/verified detached rollback/);
  }
  assert.deepEqual(await canonicalSnapshot(page),before);
  assert.equal((await owned(page)).sourceDrift,false);
  assert.deepEqual((await owned(page)).journal,[]);
});

const collectionRecoveryReceipt='taskpoints_isolated_collection_restore_receipt_v1';
const collectionRecoveryHold='taskpoints_recovery_write_lock_v1';

async function readCollectionDownload(page,control) {
  const [download]=await Promise.all([page.waitForEvent('download'),control.click()]);
  assert.equal(await download.failure(),null);
  return JSON.parse(fs.readFileSync(await download.path(),'utf8'));
}

function allowRecoveryDialogs(page,reports=[]) {
  page.removeAllListeners('dialog');
  page.on('dialog',async dialog=>{reports.push(dialog.message());await dialog.accept();});
}

async function selectCollectionPackage(page,checkpoint) {
  await page.locator('#collectionPackage').setInputFiles({name:'synthetic-collection.json',
    mimeType:'application/json',buffer:Buffer.from(JSON.stringify(checkpoint))});
}

test('Package 5B real export keeps the live owner, and a frozen download recovers after quota, lost response and restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context);
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const editor=await openCreatedEditor(page,'alpha');
  const title='Synthetic Alpha portable checkpoint';
  await editor.locator('[data-field="title"]').fill(title);
  await editor.locator('[data-task-action="task-save"]').click();
  await taskCard(page,'alpha').locator('.task-title').filter({hasText:title}).waitFor();
  await settleRollbackSourceMirror(page);
  const copy=await readCollectionDownload(page,page.locator('[data-export-button]:visible').first());
  assert.equal(copy.snapshot.tasks.find(row=>row.id==='alpha').title,title);
  assert.equal(copy.v2Frozen,false);
  assert.equal((await owned(page)).meta.mode,'owned');

  const settings=await openScoringPage(context,'settings.html');
  const reports=[];
  allowRecoveryDialogs(settings,reports);
  const freeze=settings.locator('[data-collection-recovery-export]');
  await freeze.locator('xpath=ancestor::details[1]/summary').click();
  await settings.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (window.failFreeze && row?.id==='isolated-task-collection-recovery-checkpoint')
        throw new DOMException('Synthetic recovery quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.failFreeze=true;
  });
  await freeze.click();
  await settings.waitForFunction(()=>window.failFreeze===true);
  for (let i=0;i<60&&!reports.some(value=>value.includes('Synthetic recovery quota'));i++) await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(reports.some(value=>value.includes('Synthetic recovery quota')),reports.join('\n'));
  assert.equal((await owned(page)).meta.mode,'owned');
  await settings.evaluate(()=>{
    window.failFreeze=false;
    HTMLAnchorElement.prototype.click=function(){throw Error('Synthetic lost checkpoint download');};
  });
  await freeze.click();
  for (let i=0;i<60&&!reports.some(value=>value.includes('Synthetic lost checkpoint download'));i++) await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(reports.some(value=>value.includes('Synthetic lost checkpoint download')),reports.join('\n'));
  const frozen=(await owned(page)).meta;
  assert.equal(frozen.mode,'rollback-frozen');
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedTaskScoring()),/source_conflict/);
  const reopened=await profile.restart();
  const freshSettings=await openScoringPage(reopened,'settings.html');
  allowRecoveryDialogs(freshSettings);
  const retry=freshSettings.locator('[data-collection-recovery-export]');
  await retry.locator('xpath=ancestor::details[1]/summary').click();
  const recovered=await readCollectionDownload(freshSettings,retry);
  assert.deepEqual([recovered.checksum,recovered.revision,recovered.generation],
    [frozen.rollbackChecksum,frozen.revision,frozen.generation]);
  assert.equal(recovered.snapshot.tasks.find(row=>row.id==='alpha').title,title);
});

test('Package 5B real detached restore refuses a malformed package, resumes a held copy and refuses stale replays',async t=>{
  const {page}=await stageTaskCollection(t);
  await page.evaluate(()=>TaskPointsCore.saveImageBlob('synthetic-recovery-image',new Blob([new Uint8Array([7,0,9])],{type:'image/png'})));
  await admitCollection(page);
  await settleRollbackSourceMirror(page);
  const copy=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage());
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const profile=await completionProfile(t);
  let loader=await rollbackLoader(profile.context);
  allowRecoveryDialogs(loader);
  const status=()=>loader.locator('#collectionRecoveryStatus');
  await selectCollectionPackage(loader,{...checkpoint,checksum:'corrupt'});
  await status().getByText(/Package refused/).waitFor();
  assert.equal(await loader.evaluate(()=>localStorage.length),0);
  await selectCollectionPackage(loader,copy);
  await status().getByText(/read-only backup/).waitFor();
  assert.equal(await loader.locator('#restoreCollection').isDisabled(),true);
  await selectCollectionPackage(loader,checkpoint);
  await status().getByText(/Ready to restore/).waitFor();
  await loader.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(value,key){
      if (key==='synthetic-recovery-image') throw new DOMException('Synthetic destination quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await loader.locator('#restoreCollection').click();
  await status().getByText(/Synthetic destination quota/).waitFor();
  assert.equal(await loader.evaluate(key=>JSON.parse(localStorage.getItem(key)).retainUntilManualRecovery,collectionRecoveryHold),true);
  assert.equal(await loader.evaluate(()=>localStorage.getItem('taskpoints_v1')),null);
  const competingLegacyRestore=await openScoringPage(profile.context,'verified_secondary_restore.html');
  await competingLegacyRestore.locator('#message').getByText(/legacy copy cannot replace/).waitFor();
  assert.equal(await competingLegacyRestore.locator('#restoreBtn').isDisabled(),true);
  const retryContext=await profile.restart();
  loader=await rollbackLoader(retryContext);
  allowRecoveryDialogs(loader);
  // Simulate interruption after all data and the receipt were written but
  // before the hold was removed. The same file can finish the release.
  await loader.evaluate(key=>{
    const remove=Storage.prototype.removeItem;
    Storage.prototype.removeItem=function(name){
      if (name===key) throw Error('Synthetic interruption before release');
      return remove.call(this,name);
    };
  },collectionRecoveryHold);
  await selectCollectionPackage(loader,checkpoint);
  await status().getByText(/Ready to restore/).waitFor();
  await loader.locator('#restoreCollection').click();
  await status().getByText(/Synthetic interruption before release/).waitFor();
  assert.equal(await loader.evaluate(key=>JSON.parse(localStorage.getItem(key)).checksum,collectionRecoveryReceipt),checkpoint.checksum);
  loader=await rollbackLoader(await profile.restart());
  allowRecoveryDialogs(loader);
  await selectCollectionPackage(loader,checkpoint);
  await status().getByText(/Ready to restore/).waitFor();
  await loader.locator('#restoreCollection').click();
  await status().getByText(/Restore verified/).waitFor();
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),collectionRecoveryHold),null);
  assert.deepEqual(await loader.evaluate(async()=>{
    const image=await TaskPointsCore.getImageBlob('synthetic-recovery-image');
    return [...new Uint8Array(await image.arrayBuffer())];
  }),[7,0,9]);
  const peer=await rollbackLoader(loader.context());
  assert.deepEqual(await Promise.all([loader,peer].map(view=>restoreCompletionCheckpoint(view,checkpoint))),
    [{verified:true,checksum:checkpoint.checksum},{verified:true,checksum:checkpoint.checksum}]);
  await loader.evaluate(()=>localStorage.setItem('synthetic-newer-edit','original must remain'));
  await assert.rejects(restoreCompletionCheckpoint(loader,checkpoint),/destination_evidence_conflict/);
  assert.equal(await loader.evaluate(()=>localStorage.getItem('synthetic-newer-edit')),'original must remain');
});

test('Package 5B Settings Merge Backup writes independent history and refuses obsolete completion history',async t=>{
  const {page,context}=await stageTaskCollection(t);
  await admitCollection(page);
  await settleRollbackSourceMirror(page);
  const settings=await openScoringPage(context,'settings.html');
  const reports=[];
  allowRecoveryDialogs(settings,reports);
  const input=settings.locator('#settingsMergeBackupInput');
  const merge=async (data,diagnostic)=>{
    reports.length=0;
    await input.setInputFiles({name:'synthetic-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    for (let i=0;i<70&&!reports.some(text=>diagnostic.test(text));i++) await new Promise(resolve=>setTimeout(resolve,100));
    assert.ok(reports.some(text=>diagnostic.test(text)),reports.join('\n'));
  };
  const backup={tasks:[],completions:[],weightHistory:[{dateKey:'2026-10-22',weight:182,unknown:{keep:7}}],
    vo2MaxHistory:[{dateKey:'2026-10-22',value:42}],reminders:[{id:'synthetic-reminder-merge',text:'Synthetic recovery reminder'}]};
  const authority=(await owned(page)).meta;
  await merge(backup,/Merge verified\. 3 records added/);
  const merged=await canonicalSnapshot(page);
  assert.deepEqual(merged.weightHistory.find(row=>row.weight===182).unknown,{keep:7});
  assert.equal(merged.vo2MaxHistory.find(row=>row.value===42).value,42);
  assert.equal(merged.reminders.find(row=>row.id==='synthetic-reminder-merge').text,'Synthetic recovery reminder');
  assert.deepEqual((await owned(page)).meta,authority);
  await merge(backup,/Merge verified\. 0 records added/);
  const stale={...backup,completions:[{id:'legacy-delete',taskId:'bravo',points:12,completedAtISO:quietDate+'T15:00:00Z'}],
    weightHistory:[{dateKey:'2026-10-23',weight:183}]};
  await merge(stale,/reviewed history or notes import/);
  await merge({...backup,weightHistory:[null]},/weightHistory is unreadable/);
  assert.deepEqual(await canonicalSnapshot(page),merged);
  assert.deepEqual((await owned(page)).meta,authority);
});

test('Package 5B legacy recovery pages and raw aliases preserve the owned source',async t=>{
  const {page,context}=await stageTaskCollection(t);
  await admitCollection(page);
  const before=await canonicalSnapshot(page);
  await page.evaluate(state=>localStorage.setItem('taskpoints_backup_prev3',JSON.stringify({state})),before);
  const reports=await page.evaluate(()=>{
    const core=TaskPointsCore;
    const replace=()=>localStorage.setItem(core.STORAGE_KEY,JSON.stringify({tasks:[],completions:[]}));
    return [replace,()=>localStorage.removeItem(core.STORAGE_KEY),()=>localStorage.clear(),
      ()=>core.saveValidatedSnapshot({tasks:[],completions:[]},{allowDestructiveOverwrite:true,source:'manual-restore'})]
      .map(write=>{try {write();return 'unexpected write';} catch(error) {return error.message;}});
  });
  assert.ok(reports.every(text=>/verified detached rollback/.test(text)),reports.join('\n'));
  await assert.rejects(page.evaluate(()=>importBackupZip({arrayBuffer(){throw Error('unexpected ZIP side effects');}})),/verified detached rollback/);
  await assert.rejects(page.evaluate(()=>importBackupZipFallback({arrayBuffer(){throw Error('unexpected ZIP side effects');}})),/verified detached rollback/);
  const [secondary,emergency]=await Promise.all(['verified_secondary_restore.html','emergency_recovery.html']
    .map(file=>openScoringPage(context,file)));
  await secondary.locator('#message').getByText(/legacy copy cannot replace/).waitFor();
  assert.equal(await secondary.locator('#restoreBtn').isDisabled(),true);
  await emergency.locator('[data-restore="backup-3"]').click();
  await emergency.getByText(/legacy copy cannot replace/).waitFor();
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),collectionRecoveryHold),null);
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_emergency_recovery_hold_v1')),null);
  assert.deepEqual(await canonicalSnapshot(page),before);
  assert.equal((await owned(page)).sourceDrift,false);
});

test('Package 5B ordinary V1 retains the existing backup format and legacy merge verification with ownership disabled',async t=>{
  const {page,context}=await fixture(t);
  const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-export-button]:visible').first().click()]);
  assert.match(download.suggestedFilename(),/\.zip$/);
  assert.equal((await download.failure()),null);
  const settings=await openScoringPage(context,'settings.html');
  const reports=[];
  allowRecoveryDialogs(settings,reports);
  const legacy={tasks:[],completions:[{id:'unowned-recovered-reward',taskId:'t2',title:'Synthetic legacy reward',points:2.75,
    completedAtISO:'2026-10-22T17:00:00.000Z'}]};
  await settings.locator('#settingsMergeBackupInput').setInputFiles({name:'synthetic-v1-backup.json',
    mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))});
  for (let i=0;i<70&&!reports.some(text=>text.startsWith('Merge failed verification'));i++) await new Promise(resolve=>setTimeout(resolve,100));
  // This fixture has the existing V1 history-summary mismatch on the pinned
  // starting commit. Advancing the collection must neither bypass it nor
  // report success for the ordinary V1 route.
  assert.ok(reports.some(text=>text.startsWith('Merge failed verification')),reports.join('\n'));
  assert.ok(!reports.some(text=>text.startsWith('Merge verified') || text.startsWith('Merge complete')),reports.join('\n'));
});

const collectionBackup=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage());
const recoveryPrepare=(page,operation,checkpoint)=>page.evaluate(([operation,checkpoint])=>
  TaskPointsStateRuntimeV2.prepareIsolatedCollectionRecovery(operation,checkpoint),[operation,checkpoint]);
const recoveryCommit=(page,intent)=>page.evaluate(intent=>TaskPointsStateRuntimeV2.commitIsolatedCollectionRecovery(intent),intent);
const collectionTask=(proof,id)=>proof.tasks.find(row=>row.id===id);

async function chooseRecoveryFile(page,selector,buffer,name) {
  const reports=[];
  allowRecoveryDialogs(page,reports);
  await page.locator(selector).setInputFiles({name,mimeType:name.endsWith('.zip') ? 'application/zip' : 'application/json',buffer});
  for (let i=0;i<75&&!reports.some(message=>message.startsWith('Collection recovery saved') || message.startsWith('Collection recovery stopped'));i++)
    await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(reports.includes('Collection recovery saved and verified.'),reports.join('\n'));
  await page.waitForLoadState();
}

test('Authoritative recovery Home JSON and Settings ZIP apply a verified ancestor without replacing newer data',async t=>{
  const {page,context}=await stageTaskCollection(t);
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  await settleRollbackSourceMirror(page);
  const backup=await collectionBackup(page), generation=(await owned(page)).meta.generation;
  const edit=async (title,due)=>{
    const editor=await openCreatedEditor(page,'alpha');
    await editor.locator('[data-field="title"]').fill(title);
    await editor.locator('[data-field="due"]').fill(due);
    await editor.locator('[data-task-action="task-save"]').click();
    await taskCard(page,'alpha').locator('.task-title').filter({hasText:title}).waitFor();
  };
  await edit('Synthetic newer title','2026-11-19');
  const awards=await verifiedRewards(page);
  const laterNote='Synthetic V1 Notes written after the checkpoint';
  await page.evaluate(note=>localStorage.setItem('taskpoints_notes_v1',note),laterNote);
  const forged=await page.evaluate(async checkpoint=>{
    const {checksum,...payload}=checkpoint;
    payload.snapshot.tasks.find(row=>row.id==='alpha').title='Synthetic forged recovery value';
    payload.raw=TaskPointsCore.serializeTaskPointsStoredState(payload.snapshot);
    const bytes=new TextEncoder().encode(JSON.stringify(payload));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return {...payload,checksum:`sha256:${Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')}:${bytes.length}`};
  },backup);
  assert.equal(await page.evaluate(value=>TaskPointsStateRuntimeV2.verifyIsolatedCollectionPackage(value).then(proof=>proof.verified),forged),true);
  await assert.rejects(recoveryPrepare(page,'restore-task-fields',forged),/lineage_conflict/);
  const displaced=await recoveryPrepare(page,'restore-task-fields',backup);
  const competing=await recoveryPrepare(page,'reset-task-collection');
  assert.notEqual(displaced.actionId,competing.actionId);
  await assert.rejects(recoveryCommit(page,displaced),/recovery_not_admitted/);
  assert.equal(collectionTask(await owned(page),'alpha').title,'Synthetic newer title');
  const prepared=await recoveryPrepare(page,'restore-task-fields',backup);
  await chooseRecoveryFile(page,'#importInput',Buffer.from(JSON.stringify(backup)),'checkpoint.json');
  await waitCollectionHome(page);
  let read=await owned(page);
  assert.notEqual(read.meta.generation,generation);
  assert.deepEqual(read.journal.at(-1).intent,prepared);
  assert.equal(collectionTask(read,'alpha').title,'Synthetic Alpha');
  assert.equal(collectionTask(read,'alpha').dueDateISO,'2026-11-19');
  assert.deepEqual(await verifiedRewards(page),awards);
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_notes_v1')),laterNote);
  assert.equal((await recoveryCommit(page,prepared)).replayed,true);

  await edit('Synthetic second new title','2026-11-20');
  const settings=await openScoringPage(context,'settings.html');
  const zip=await page.evaluate(async backup=>Array.from(new Uint8Array(await (await TaskPointsResponsiveExport.buildZipBlob([
    {path:'checkpoint.json',data:new TextEncoder().encode(JSON.stringify(backup))}
  ])).arrayBuffer())),backup);
  await chooseRecoveryFile(settings,'#settingsImportInput',Buffer.from(zip),'checkpoint.zip');
  read=await owned(page);
  assert.equal(collectionTask(read,'alpha').title,'Synthetic Alpha');
  assert.equal(collectionTask(read,'alpha').dueDateISO,'2026-11-20');
  assert.equal(read.journal.filter(row=>row.type==='isolated-collection-recovery').length,2);
  assert.deepEqual(await verifiedRewards(page),awards);
  assert.equal(await page.evaluate(()=>localStorage.getItem('taskpoints_notes_v1')),laterNote);
  await page.reload();
  await waitCollectionHome(page);
  await edit('Synthetic ordinary save after recovery','2026-11-21');
  assert.equal(collectionTask(await owned(page),'alpha').title,'Synthetic ordinary save after recovery');
});

test('Authoritative recovery scopes reset, fences a stale editor and survives quota, competing commits and restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const original=await owned(page);
  await settleRollbackSourceMirror(page);
  const earlier=await collectionBackup(page);
  const stale=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  const rewards=await verifiedRewards(page);
  const intent=await recoveryPrepare(page,'reset-task-collection');
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-collection-recovery') throw new DOMException('Synthetic transition quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(recoveryCommit(page,intent),/Synthetic transition quota/);
  assert.deepEqual(await owned(page),original);
  assert.deepEqual(await verifiedRewards(page),rewards);
  const reopened=await profile.restart();
  let home=await openScoringPage(reopened,'index.html');
  await waitCollectionHome(home);
  let settings=await openScoringPage(reopened,'settings.html');
  assert.deepEqual(await recoveryPrepare(settings,'reset-task-collection'),intent);
  const raw=await canonicalSnapshot(home);
  const outcomes=await Promise.all([recoveryCommit(home,intent),recoveryCommit(settings,intent)]);
  assert.deepEqual(outcomes.map(result=>result.replayed).sort(),[false,true]);
  assert.deepEqual(outcomes[0].receipt,outcomes[1].receipt);
  const read=await owned(home);
  assert.deepEqual(read.tasks,[]);
  assert.deepEqual(read.permanentIds.sort(),['alpha','bravo']);
  assert.deepEqual(await verifiedRewards(home),[]);
  assert.deepEqual(outcomes[0].receipt.removedRewards,rewards);
  assert.equal(read.meta.generation,outcomes[0].receipt.nextGeneration);
  assert.equal((await canonicalSnapshot(home)).notes,raw.notes);
  await assert.rejects(commitCompletion(home,stale),/generation_conflict/);
  assert.deepEqual((await owned(home)).journal,[outcomes[0].receipt]);
  const afterCommit=await profile.restart();
  home=await openScoringPage(afterCommit,'index.html');
  settings=await openScoringPage(afterCommit,'settings.html');
  assert.deepEqual((await owned(home)).tasks,[]);
  const reports=[];
  allowRecoveryDialogs(settings,reports);
  const reset=settings.locator('[data-collection-task-reset]');
  await reset.locator('xpath=ancestor::details[1]/summary').click();
  await reset.click();
  for (let i=0;i<45&&!reports.includes('The previous recovery receipt was verified.');i++)
    await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(reports.includes('The previous recovery receipt was verified.'),reports.join('\n'));
  const obsolete=await recoveryPrepare(home,'restore-task-fields',earlier);
  assert.deepEqual(await recoveryCommit(home,obsolete),{unchanged:true});
  assert.deepEqual((await owned(home)).permanentIds.sort(),['alpha','bravo']);
  await home.reload();
  await home.waitForFunction(()=>TaskPointsCore.usesIsolatedTaskDone());
  assert.deepEqual((await owned(home)).tasks,[]);
  await settleRollbackSourceMirror(home);
  const rollback=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>target.close());
  await configureContext(target);
  const loader=await rollbackLoader(target);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,rollback),{verified:true,checksum:rollback.checksum});
  assert.deepEqual((await canonicalSnapshot(loader)).tasks,[]);
  assert.deepEqual((await canonicalSnapshot(loader)).completions,[]);
  await assert.rejects(loader.evaluate(task=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState();
    core.writeTaskPointsStoredState({...state,tasks:[task]});
  },collectionTask(original,'alpha')),/Detached rollback forbids/);
});

test('Authoritative recovery Settings Merge explicitly restores one verified deleted reward without reviving the Task',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const add=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  const {receipt:earned}=await commitCompletion(page,add);
  await settleRollbackSourceMirror(page);
  const checkpoint=await collectionBackup(page);
  const log=await openScoringPage(context,'log.html');
  await deleteLogEntry(log,earned.completion.id);
  const [deletion]=await waitHistory(page,1);
  assert.equal(deletion.completionBefore.id,earned.completion.id);
  assert.equal(deletion.completionAfter,null);
  const trashed=collectionTask(await owned(page),'alpha');
  assert.equal(trashed.status,'trashed');
  const settings=await openScoringPage(context,'settings.html');
  await chooseRecoveryFile(settings,'#settingsMergeBackupInput',Buffer.from(JSON.stringify(checkpoint)),'checkpoint.json');
  const read=await owned(page);
  const recovery=read.journal.at(-1);
  assert.equal(recovery.intent.operation,'restore-task-reward');
  assert.deepEqual(recovery.restoredReward,{value:earned.completion,calendar:earned.calendar});
  assert.deepEqual(collectionTask(read,'alpha'),trashed);
  assert.deepEqual((await verifiedRewards(page)).filter(row=>row.id===earned.completion.id),[earned.completion]);
  assert.equal((await recoveryCommit(page,recovery.intent)).replayed,true);
  await assert.rejects(commitCompletion(page,add),/generation_conflict/);
});

test('Authoritative recovery merges several verified deleted rewards atomically and replays after restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const earned=[];
  await putCreateForm(page,{title:'Mood Score (8)',due:quietDate});
  const mood=await saveCreateForm(page);
  await putCreateForm(page,{title:'Sleep Score (86) — Rest 2',due:quietDate});
  const sleep=await saveCreateForm(page);
  await putCreateForm(page,{title:'Work Score (8) — Hours 4',due:quietDate});
  const work=await saveCreateForm(page);
  await putCreateForm(page,{title:'Calories (2200)',due:quietDate});
  const calories=await saveCreateForm(page);
  await putCreateForm(page,{title:'Calories (2350)',due:quietDate});
  const secondCalories=await saveCreateForm(page);
  for (const id of ['alpha','bravo',mood,sleep,work,calories,secondCalories]) {
    const request=await page.evaluate(id=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home',id),id);
    earned.push((await commitCompletion(page,request)).receipt);
  }
  // The completion receipts are durable before Home publishes its score cache.
  // Wait for that normal write before starting the byte-for-byte checkpoint.
  const homeScore=await page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>computeTodayPoints()));
  assert.ok(Number.isFinite(homeScore));
  await page.waitForFunction(expected=>localStorage.getItem('tpTodayScore')===expected,homeScore.toFixed(1));
  await settleRollbackSourceMirror(page);
  const checkpoint=await collectionBackup(page);
  const log=await openScoringPage(context,'log.html');
  for (const [index,{completion}] of earned.entries()) {
    if (index<4) await deleteLogEntry(log,completion.id);
    else await log.evaluate(id=>TaskPointsStateRuntimeV2.readIsolatedTaskScoring(proof=>proof.historyBasis(id))
      .then(basis=>TaskPointsStateRuntimeV2.commitIsolatedTaskHistory({...basis,actionId:crypto.randomUUID(),
        operation:'log-delete-completion',completionId:id,zone:Intl.DateTimeFormat().resolvedOptions().timeZone})),completion.id);
    await waitHistory(page,index+1);
  }
  const before=await owned(page);
  const rewards=await verifiedRewards(page);
  const intent=await recoveryPrepare(page,'restore-task-reward',checkpoint);
  assert.deepEqual(intent.rewardIds,earned.map(row=>row.completion.id).sort());
  const downstreamKeys=['gameHistory','matchups','seasonHistory','goldLedger','goldEconomy'];
  const beforeHistory=await canonicalSnapshot(page);
  const persistedHistory={gameHistory:[{id:'synthetic-settled-game',dateKey:quietDate,playerId:'YOU',score:12.75}],
    matchups:[{id:'synthetic-settled-matchup',dateKey:quietDate,playerAId:'YOU',playerBId:'SYN',scoreA:12.75,scoreB:9}],
    seasonHistory:[{id:'synthetic-closed-season'}],goldLedger:[{id:'synthetic-settled-gold',dateKey:quietDate,amount:3}],
    goldEconomy:{balances:{YOU:3}}};
  const writeHistory=history=>page.evaluate(history=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    return core.runWithVerifiedTaskScoring(()=>core.writeTaskPointsStoredState({...state,...history}));
  },history);
  await writeHistory(persistedHistory);
  const beforeRefusal=await canonicalSnapshot(page);
  await assert.rejects(recoveryCommit(page,intent),/independent recovery of held records or downstream scores/);
  assert.deepEqual(await verifiedRewards(page),rewards);
  assert.deepEqual(await canonicalSnapshot(page),beforeRefusal);
  await writeHistory(Object.fromEntries(downstreamKeys.map(key=>[key,beforeHistory[key]])));
  const extraCalorie=enabled=>page.evaluate(enabled=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    state.completions=state.completions.filter(row=>row.id!=='competing-calorie');
    if (enabled) state.completions.push({id:'competing-calorie',title:'Calories (1950)',points:2.5,
      completedAtISO:'2026-11-18T17:00:00.000Z',source:'metric'});
    core.writeTaskPointsStoredState(state);
  },enabled);
  await extraCalorie(true);
  await assert.rejects(recoveryCommit(page,intent),/owned_metric_dependencies_unverified/);
  assert.deepEqual(await verifiedRewards(page),rewards);
  await extraCalorie(false);
  await page.evaluate(id=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.value?.id===id) throw new DOMException('Synthetic second reward quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  },intent.rewardIds[1]);
  await assert.rejects(recoveryCommit(page,intent),/Synthetic second reward quota/);
  assert.deepEqual(await verifiedRewards(page),rewards);
  assert.deepEqual((await owned(page)).journal,before.journal);
  const reopened=await profile.restart();
  const settings=await openScoringPage(reopened,'settings.html');
  await chooseRecoveryFile(settings,'#settingsMergeBackupInput',Buffer.from(JSON.stringify(checkpoint)),'checkpoint.json');
  const home=await openScoringPage(reopened,'index.html');
  await home.waitForFunction(()=>TaskPointsCore.usesIsolatedTaskDone('alpha'));
  const restored=(await owned(home)).journal.at(-1);
  assert.deepEqual(restored.intent,intent);
  assert.deepEqual((await recoveryCommit(home,intent)).receipt,restored);
  const byId=rows=>[...rows].sort((a,b)=>a.id.localeCompare(b.id));
  assert.deepEqual(byId(await verifiedRewards(home)),byId(checkpoint.completions));
  assert.deepEqual((await owned(home)).tasks,before.tasks);
  const bonus=await home.evaluate(rows=>TaskPointsCore.computeCalLogBonusPoints(rows,TaskPointsCore.readTaskPointsStoredState()),
    (await verifiedRewards(home)).filter(row=>[calories,secondCalories].includes(row.taskId)));
  assert.ok(bonus>0);
  assert.equal(bonus,earned.at(-1).intent.metric.bonus.after);
});

const fullProfileWrite=(page,operation,checkpoint)=>page.evaluate(([operation,checkpoint])=>
  TaskPointsStateRuntimeV2.startIsolatedFullProfileRecovery(operation,checkpoint),[operation,checkpoint]);
const fullProfileResume=(page,action)=>page.evaluate(action=>TaskPointsStateRuntimeV2.resumeIsolatedFullProfileRecovery(action),action);
const profileImage=page=>page.evaluate(async()=>{
  const image=await TaskPointsCore.getImageBlob('synthetic-image');
  return image && Array.from(new Uint8Array(await image.arrayBuffer()));
});
const fullProfileStatus=page=>page.locator('#collectionRecoveryStatus');

test('Authoritative recovery reattaches a reward already reflected in the registered settled history',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const prepared=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  const {receipt:earned}=await commitCompletion(page,prepared);
  const write=history=>page.evaluate(history=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    return core.runWithVerifiedTaskScoring(()=>core.writeTaskPointsStoredState({...state,...history}));
  },history);
  const history={gameHistory:[{id:'settled-game',dateKey:quietDate,playerId:'YOU',score:earned.completion.points}],
    matchups:[{id:'settled-matchup',dateKey:quietDate,playerAId:'YOU',playerBId:'SYN',scoreA:earned.completion.points,scoreB:3,
      goldOutcome:{settled:true,winnerId:'YOU',adjustmentRevision:0}}],
    seasonHistory:[{id:'settled-season'}],goldLedger:[{id:'settled-opening',type:'opening_balance',dateKey:quietDate,playerId:'YOU',amount:3,balanceAfter:3}],
    goldEconomy:{version:1,launchDateKey:quietDate,balances:{YOU:3}}};
  await write(history);
  await settleRollbackSourceMirror(page);
  const archive=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const log=await openScoringPage(context,'log.html');
  await deleteLogEntry(log,earned.completion.id);
  await waitHistory(page,1);
  await log.close();
  await write(history);
  const snapshot=await canonicalSnapshot(page);
  const intent=await recoveryPrepare(page,'restore-task-reward',archive);
  const result=await recoveryCommit(page,intent);
  assert.equal(result.confirmedDurable,true);
  assert.deepEqual((await verifiedRewards(page)).filter(row=>row.id===earned.completion.id),[earned.completion]);
  for (const key of Object.keys(history)) assert.deepEqual((await canonicalSnapshot(page))[key],snapshot[key],key);
  assert.deepEqual((await recoveryCommit(page,intent)).receipt,result.receipt);
});

test('Native recovery automatically seals the verified-secondary writer without blocking its own acknowledgement',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,automaticNativeBackups:true});
  await admitCollection(page);
  const loader=await rollbackLoader(context);
  const archive=async caption=>{
    const until=Date.now()+12000;
    do {
      try {
        const checkpoint=await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('secondary:latest'));
        if (checkpoint.snapshot.syntheticNativeCaption===caption) return checkpoint;
      } catch (_) { /* The native writer may still be promoting its copy. */ }
      await new Promise(resolve=>setTimeout(resolve,30));
    } while (Date.now()<until);
    assert.fail('Expected a verified automatic companion for '+caption);
  };
  // A native writer has to publish a new copy after ownership is sealed.
  await page.evaluate(async()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    core.writeTaskPointsStoredState({...state,syntheticNativeCaption:'automatic seal'});
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
  });
  const first=await archive('automatic seal');
  // Rotation keeps the current native companion and releases only the old
  // automatic registration after the replacement has been verified.
  await page.evaluate(async()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    core.writeTaskPointsStoredState({...state,syntheticNativeCaption:'rotated seal'});
    core.queuePhase5CVerifiedSecondaryWrite();
    await core.flushPhase5CVerifiedSecondaryWrites();
  });
  assert.notEqual(first.checksum,(await archive('rotated seal')).checksum);
  await assert.rejects(fullProfileWrite(page,'restore-full-profile',first),/backup_lineage_unverified/);
  assert.equal((await owned(page)).meta.mode,'owned');
});

test('Native recovery automatically seals the actual safety vault writer',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{large:true,automaticNativeBackups:true});
  await admitCollection(page);
  const settings=await openScoringPage(context,'settings.html');
  await settings.evaluate(()=>TaskPointsCore.flushTaskPointsSafetyVault());
  const loader=await rollbackLoader(context);
  const until=Date.now()+12000;
  let archived;
  do {
    try {archived=await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('vault:latest'));}
    catch (_) {await new Promise(resolve=>setTimeout(resolve,50));}
  } while (!archived && Date.now()<until);
  assert.equal(archived?.nativeSource.kind,'vault',JSON.stringify(await settings.evaluate(()=>TaskPointsCore.getTaskPointsDataLossGuardStatus())));
  assert.equal(archived.completions.length,454);
  assert.equal((await owned(page)).meta.mode,'owned');
});

test('Authoritative recovery restores a registered ancestor across generations and retains newer sidecar schemas',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const updateSidecar=(page,version)=>page.evaluate(version=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('synthetic-versioned-profile-sidecar',version);
    request.onupgradeneeded=()=>request.result.createObjectStore(version===1 ? 'original' : 'added');
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction(Array.from(db.objectStoreNames),'readwrite');
      tx.objectStore('original').put({bytes:version},'old');
      if (version===2) tx.objectStore('added').put({unknown:'preserve'},'new');
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }),version);
  await updateSidecar(page,1);
  await settleRollbackSourceMirror(page);
  const archive=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const loader=await rollbackLoader(context);
  await fullProfileResume(loader,await fullProfileWrite(page,'restore-full-profile',archive));
  const newer=await openScoringPage(context,'index.html');
  await waitCollectionHome(newer);
  await updateSidecar(newer,2);
  await settleRollbackSourceMirror(newer);
  await assert.rejects(fullProfileWrite(newer,'restore-full-profile',archive),/backup_lineage_unverified/);
  const action=await fullProfileWrite(newer,'restore-historical-profile',archive);
  const blocked=await newer.evaluate(()=>new Promise(resolve=>{
    const request=indexedDB.open('synthetic-versioned-profile-sidecar',3);
    request.onsuccess=()=>{request.result.close();resolve('unexpected upgrade');};
    request.onerror=()=>resolve(request.error.name);
  }));
  assert.equal(blocked,'AbortError');
  const finished=await fullProfileResume(loader,action);
  assert.equal(finished.receipt.intent.source.generation,archive.generation);
  const reopened=await openScoringPage(context,'index.html');
  const latest=await owned(reopened);
  assert.equal(latest.sourceDrift,false);
  assert.notEqual(latest.meta.generation,archive.generation);
  const after=await reopened.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const db=after.databases.find(row=>row.name==='synthetic-versioned-profile-sidecar');
  assert.equal(db.version,2);
  assert.deepEqual(Object.fromEntries(db.stores.map(store=>[store.name,store.rows[0].value])),
    {original:{bytes:1},added:{unknown:'preserve'}});
  // Storage's browser-native named-property setter bypasses setItem hooks.
  // The authority must detect the resulting shadow conflict before a write.
  const changed=await newer.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    state.tasks.find(row=>row.id==='alpha').title='Synthetic obsolete named-property write';
    localStorage[core.STORAGE_KEY]=core.serializeTaskPointsStoredState(state);
    return localStorage.getItem(core.STORAGE_KEY);
  });
  await assert.rejects(fullProfileWrite(reopened,'reset-full-profile'),/source_unverified/);
  const blockedOwner=await owned(reopened);
  assert.equal(blockedOwner.sourceDrift,true);
  assert.deepEqual(blockedOwner.rows,latest.rows);
  assert.equal(await reopened.evaluate(()=>localStorage.getItem(TaskPointsCore.STORAGE_KEY)),changed);
});

test('Native recovery seals the real verified secondary and restores through its recovery page',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  await page.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    core.writeTaskPointsStoredState({...state,youImageId:'synthetic-image'});
    localStorage.setItem('native-profile-sidecar','sealed value');
  });
  await settleRollbackSourceMirror(page);
  const secondary=await openScoringPage(context,'verified_secondary_restore.html');
  await secondary.locator('#reviewSealedSecondary').click();
  await fullProfileStatus(secondary).getByText(/native_archive_unverified/).waitFor();
  assert.equal(await secondary.locator('#applyNativeRecovery').isDisabled(),true);
  const settings=await openScoringPage(context,'settings.html');
  await settings.locator('#dataManagementSection > summary').click();
  await settings.locator('[data-native-profile-backup]').click();
  await settings.locator('#applyNativeRecovery').click();
  await fullProfileStatus(settings).getByText('Native copy and full-profile checkpoint verified.').waitFor();
  const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('secondary:latest'));
  const legacy={exportType:'taskpoints_full_backup',version:2,exportedAtISO:'2026-11-18T17:00:00.000Z',state:checkpoint.snapshot};
  assert.equal((await page.evaluate(legacy=>TaskPointsStateRuntimeV2.resolveIsolatedLegacyProfileBackup(legacy),legacy)).checksum,
    checkpoint.checksum);
  await assert.rejects(page.evaluate(legacy=>TaskPointsStateRuntimeV2.resolveIsolatedLegacyProfileBackup({
    ...legacy,state:{...legacy.state,notes:'synthetic lookalike'}}),legacy),/legacy_archive_unverified/);
  await page.evaluate(async()=>{
    localStorage.setItem('native-profile-sidecar','newer evidence');
    await TaskPointsCore.saveImageBlob('synthetic-image',new Blob([new Uint8Array([7])],{type:'image/png'}));
  });
  await assert.rejects(settings.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('secondary:latest')),
    /native_archive_already_sealed/);
  await assert.rejects(settings.evaluate(()=>TaskPointsStateRuntimeV2.startIsolatedNativeProfileRecovery('secondary:latest','wrong')),
    /native_source_changed/);
  const editor=await openCreatedEditor(page,'alpha');
  await editor.locator('[data-field="title"]').fill('Synthetic title newer than the native archive');
  await editor.locator('[data-task-action="task-save"]').click();
  await taskCard(page,'alpha').locator('.task-title').getByText('Synthetic title newer than the native archive').waitFor();
  const recovery=await openScoringPage(context,'verified_secondary_restore.html');
  recovery.removeAllListeners('dialog');
  recovery.on('dialog',dialog=>dialog.accept(dialog.type()==='prompt' ? 'RESTORE' : undefined));
  await recovery.locator('#reviewSealedSecondary').click();
  await recovery.locator('#applyNativeRecovery:enabled').click();
  await recovery.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(recovery).getByText('Full profile verified.').waitFor();
  assert.equal(await recovery.evaluate(()=>localStorage.getItem('native-profile-sidecar')),'sealed value');
  assert.deepEqual(await profileImage(recovery),[0,17,254,255]);
  await assert.rejects(page.evaluate(()=>indexedDB.deleteDatabase('taskpoints')),/verified detached rollback/);
  const read=await recovery.evaluate(async()=>{
    const db=await new Promise((resolve,reject)=>{const open=indexedDB.open('taskpoints_state_v2');
      open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);});
    try {
      return await new Promise((resolve,reject)=>{
        const read=db.transaction('meta').objectStore('meta').getAll();
        read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error);
      });
    } finally {db.close();}
  });
  const plan=read.find(row=>row.intent?.profile?.planDigest && row.evidence?.backup===checkpoint.checksum);
  assert.equal(new Map(plan.evidence.before.entries).get('native-profile-sidecar'),'newer evidence');
  const restarted=await profile.restart();
  const home=await openScoringPage(restarted,'index.html');
  await waitCollectionHome(home);
  assert.equal((await owned(home)).sourceDrift,false);
  const verified=await owned(home);
  assert.equal(verified.meta.revision,checkpoint.revision+2);
  assert.equal(collectionTask(verified,'alpha').title,'Synthetic title newer than the native archive');
  await assert.rejects(home.evaluate(legacy=>TaskPointsStateRuntimeV2.resolveIsolatedLegacyProfileBackup(legacy,
    [{id:'synthetic-image',type:'image/png',bytes:[0,1]}]),legacy),/legacy_archive_unverified/);
  const zip=await home.evaluate(async legacy=>Array.from(new Uint8Array(await (await buildZipBlobFallback([
    {path:'manifest.json',blob:new Blob([JSON.stringify(legacy)])},
    {path:'images/synthetic-image.png',blob:new Blob([new Uint8Array([0,17,254,255])],{type:'image/png'})}
  ])).arrayBuffer())),legacy);
  await assert.rejects(home.evaluate(bytes=>readZipEntriesFallback(Uint8Array.from(bytes.slice(0,-22)).buffer,true),zip),
    /Zip directory is incomplete/);
  await settleRollbackSourceMirror(home);
  allowRecoveryDialogs(home);
  await home.locator('#importInput').setInputFiles({name:'sealed-legacy.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await home.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(home).getByText('Full profile verified.').waitFor();
  assert.deepEqual(await profileImage(home),[0,17,254,255]);
});

test('Native recovery seals rolling and vault formats and recreates a missing supported image database',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{large:true});
  await admitCollection(page);
  const loader=await rollbackLoader(context);
  await loader.evaluate(async()=>{
    const core=TaskPointsCore,raw=localStorage.getItem(core.STORAGE_KEY);
    const state=core.parseTaskPointsStorageJson(raw);
    const time=new Date().toISOString();
    const summary={tasks:state.tasks.length,completions:state.completions.length};
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:time,reason:'synthetic rolling fixture',
      storageKey:core.STORAGE_KEY,summary,state}));
    let hash=2166136261;
    for (let index=0;index<raw.length;index++) hash=Math.imul(hash ^ raw.charCodeAt(index),16777619);
    const rawHash=`${(hash>>>0).toString(16).padStart(8,'0')}:${raw.length}`;
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('taskpoints_safety_vault_v1',1);
      request.onupgradeneeded=()=>request.result.createObjectStore('snapshots',{keyPath:'id'});
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    try {
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('snapshots','readwrite');
        tx.objectStore('snapshots').put({id:'latest',schemaVersion:1,createdAtISO:time,reason:'synthetic vault fixture',raw,rawHash,counts:summary});
        tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
      });
    } finally {db.close();}
  });
  for (const source of ['vault:latest','rolling:latest']) {
    const backup=await loader.evaluate(source=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup(source),source);
    assert.equal(backup.verified,true);
    const checkpoint=await loader.evaluate(source=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup(source),source);
    assert.equal(checkpoint.nativeSource.kind,source.split(':')[0]);
    assert.ok(checkpoint.databases.some(db=>db.stores.some(store=>store.rows.some(row=>row.key==='synthetic-image'))));
  }
  // Simulate storage loss from a synthetic document with no app scripts.
  const fault=await context.newPage();
  await fault.goto(origin+prefix+'seed.html');
  await fault.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase('taskpoints');
    request.onsuccess=resolve;request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('image store still open'));
  }));
  await fault.close();
  assert.equal(await loader.evaluate(async()=> (await indexedDB.databases()).some(db=>db.name==='taskpoints')),false);
  const emergency=await openScoringPage(context,'emergency_recovery.html');
  emergency.removeAllListeners('dialog');
  emergency.on('dialog',dialog=>dialog.accept(dialog.type()==='prompt' ? 'RESTORE' : undefined));
  await context.addInitScript(()=>{
    if (!location.search.startsWith('?profile=')) return;
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(value,key){
      if (key==='synthetic-image') throw new DOMException('Synthetic restored image quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await emergency.locator('a[href="rollback.html?native=vault%3Alatest"]').click();
  await emergency.locator('#applyNativeRecovery:enabled').click();
  await fullProfileStatus(emergency).getByText(/Synthetic restored image quota/).waitFor();
  assert.equal(await profileImage(emergency),null);
  assert.ok(await emergency.evaluate(key=>localStorage.getItem(key),collectionRecoveryHold));
  const action=new URL(emergency.url()).searchParams.get('profile');
  await emergency.close();
  const recoveredContext=await profile.restart();
  const reopened=await rollbackLoader(recoveredContext);
  assert.equal(await reopened.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery()),action);
  await reopened.locator('#resumeProfileRecovery').click();
  await fullProfileStatus(reopened).getByText('Full profile verified.').waitFor();
  assert.deepEqual(await profileImage(reopened),[0,17,254,255]);
  const restored=await openScoringPage(recoveredContext,'index.html');
  assert.equal((await owned(restored)).sourceDrift,false);
  assert.equal((await verifiedRewards(restored)).length,454);
});

test('Off-origin recovery binds one archive to one origin and restores a readmitted profile',async t=>{
  const source=await stageTaskCollection(t,undefined,{resettable:true});
  const {page,context}=source;
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  await page.evaluate(()=>localStorage.setItem('handoff-sidecar','source evidence'));
  await settleRollbackSourceMirror(page);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  const otherOrigin=origin.replace('127.0.0.1','localhost');
  await configureContext(destination.context,otherOrigin);
  let loader=await rollbackLoader(destination.context,otherOrigin);
  await restoreCompletionCheckpoint(loader,checkpoint);
  const code=await loader.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),checkpoint);
  assert.equal(code.split('|')[0],otherOrigin);
  const rivalContext=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>rivalContext.close());
  await configureContext(rivalContext,origin);
  const rival=await rollbackLoader(rivalContext);
  await restoreCompletionCheckpoint(rival,checkpoint);
  await rival.evaluate(id=>localStorage.setItem('taskpoints_isolated_collection_readmission_destination_v1',id),code.split('|')[1]);
  const authorize=code=>page.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  await page.evaluate(()=>{window.blockSourceSeal=true;});
  await assert.rejects(authorize(code),/Synthetic handoff quota/);
  assert.equal((await owned(page)).meta.mode,'rollback-frozen');
  await page.evaluate(()=>{window.blockSourceSeal=false;});
  const grant=await authorize(code);
  assert.equal(await authorize(code),grant);
  await assert.rejects(authorize(`${origin}|${code.split('|')[1]}`),/destination_already_authorized/);
  await assert.rejects(page.evaluate(()=>localStorage.setItem('handoff-sidecar','unsafe')),/verified detached rollback/);
  const readmit=loader=>loader.evaluate(([checkpoint,grant])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[checkpoint,grant]);
  await assert.rejects(readmit(rival),/source_unverified/);
  const detachedHome=await openScoringPage(destination.context,'index.html',otherOrigin);
  const dialogs=[];
  allowRecoveryDialogs(detachedHome,dialogs);
  const transient='Synthetic Task Created And Retired Without An Award';
  await putCreateForm(detachedHome,{title:transient,due:quietDate});
  await detachedHome.evaluate(()=>{window.failDetachedEvidence=true;});
  await addButton(detachedHome).click();
  await detachedHome.waitForFunction(()=>!detachedHomeAddWriting);
  assert.ok(dialogs.some(message=>message.includes('Synthetic detached quota')),dialogs.join('\n'));
  assert.equal((await canonicalSnapshot(detachedHome)).tasks.some(task=>task.title===transient),false);
  await detachedHome.evaluate(()=>{window.failDetachedEvidence=false;});
  await addButton(detachedHome).click();
  await detachedHome.locator('#addTaskModal').waitFor({state:'hidden'});
  const task=await detachedHome.evaluate(title=>{
    const core=TaskPointsCore;
    return core.applyPendingTaskMutations(core.readTaskPointsStoredState()).tasks.find(task=>task.title===title);
  },transient);
  assert.ok(task,JSON.stringify({dialogs,storage:await detachedHome.evaluate(()=>({
    tasks:TaskPointsCore.readPendingTaskMutations().record.tasks.map(row=>row.title),
    events:TaskPointsCore.readPendingTaskMutations().record.detachedEvidence?.events,
    input:document.getElementById('titleInput').value,
    active:TaskPointsStateRuntimeV2.usesIsolatedDetachedTaskEvidence() }))}));
  await detachedHome.evaluate(id=>deleteTask(id),task.id);
  const trash=await openScoringPage(destination.context,'trash.html',otherOrigin);
  allowRecoveryDialogs(trash);
  await foreverButton(trash,task.id).click();
  await trash.waitForFunction(id=>TaskPointsCore.readPendingTaskMutations().record.detachedEvidence?.events
    .some(event=>event.taskId===id && event.operation==='delete-forever'),task.id);
  const events=await trash.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.detachedEvidence.events);
  assert.deepEqual(events.map(event=>[event.operation,event.taskId]),[['create',task.id],['delete-forever',task.id]]);
  assert.equal(events[0].created.title,transient);
  const success=await readmit(loader);
  assert.notEqual(success.receipt.nextGeneration,checkpoint.generation);
  assert.equal(success.receipt.intent.handoff.destinationOrigin,otherOrigin);
  await Promise.all([detachedHome.close(),trash.close()]);
  const restarted=await destination.restart();
  await configureContext(restarted,otherOrigin);
  loader=await rollbackLoader(restarted,otherOrigin);
  assert.deepEqual(await readmit(loader),success);
  const home=await openScoringPage(restarted,'index.html',otherOrigin);
  await waitCollectionHome(home);
  const successor=await owned(home);
  assert.deepEqual(successor.tasks,checkpoint.snapshot.tasks);
  assert.ok(successor.permanentIds.includes(task.id));
  assert.deepEqual(await verifiedRewards(home),checkpoint.completions);
  await settleRollbackSourceMirror(home);
  const backup=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const handoffBefore=await home.evaluate(()=>[localStorage.getItem('taskpoints_isolated_collection_restore_receipt_v1'),
    localStorage.getItem(TaskPointsCore.ISOLATED_ROLLBACK_TOMBSTONES_KEY)]);
  await home.evaluate(()=>localStorage.setItem('handoff-sidecar','new destination evidence'));
  const action=await fullProfileWrite(home,'restore-full-profile',backup);
  assert.equal((await fullProfileResume(loader,action)).confirmedDurable,true);
  assert.deepEqual(await loader.evaluate(()=>[localStorage.getItem('taskpoints_isolated_collection_restore_receipt_v1'),
    localStorage.getItem(TaskPointsCore.ISOLATED_ROLLBACK_TOMBSTONES_KEY)]),handoffBefore);
  assert.equal(await loader.evaluate(()=>localStorage.getItem('handoff-sidecar')),'source evidence');
  const recovered=await openScoringPage(restarted,'index.html',otherOrigin);
  await waitCollectionHome(recovered);
  assert.equal((await owned(recovered)).sourceDrift,false);
  const resetAction=await fullProfileWrite(recovered,'reset-full-profile');
  const reset=await fullProfileResume(loader,resetAction);
  assert.equal(reset.receipt.intent.profile.retiredHandoff,true);
  const afterReset=await openScoringPage(restarted,'index.html',otherOrigin);
  const retired=await owned(afterReset);
  assert.deepEqual(retired.tasks,[]);
  assert.deepEqual(await verifiedRewards(afterReset),[]);
  assert.ok(retired.permanentIds.includes(task.id));
  assert.equal(retired.sourceDrift,false);
  assert.equal((await owned(page)).meta.mode,'rollback-frozen');
  const archived=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  assert.equal(archived.checksum,checkpoint.checksum);
  assert.equal(context===destination.context,false);
});

test('Authoritative recovery full-profile JSON and ZIP restore raw storage, images and journals after an interrupted write',async t=>{
  const profile=await completionProfile(t);
  const {page,context,journal}=await stageTaskCollection(t,profile.context,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  await page.evaluate(([key,journal])=>{
    localStorage.setItem(key,JSON.stringify(journal));
    localStorage.setItem('synthetic_profile_sidecar','original profile evidence');
    localStorage.setItem('taskpoints_backup_prev3','opaque synthetic backup');
  },[collectionJournalKey,journal]);
  const settings=await openScoringPage(context,'settings.html');
  const exportReports=[];
  allowRecoveryDialogs(settings,exportReports);
  await settings.locator('#dataManagementSection > summary').click();
  const backup=await readCollectionDownload(settings,settings.locator('[data-full-profile-export]'))
    .catch(error=>assert.fail(`${error.message}\n${exportReports.join('\n')}`));
  assert.equal(backup.profileRecoveryVersion,1);
  assert.equal(new Map(backup.currentLegacySource).get(collectionJournalKey),JSON.stringify(journal));
  const forged=await settings.evaluate(async backup=>{
    const {checksum,...payload}=backup;
    payload.currentLegacySource.find(([key])=>key==='synthetic_profile_sidecar')[1]='tampered synthetic profile';
    const bytes=new TextEncoder().encode(JSON.stringify(payload));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return {...payload,checksum:`sha256:${Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('')}:${bytes.length}`};
  },backup);
  await assert.rejects(fullProfileWrite(settings,'restore-full-profile',forged),/backup_lineage_unverified/);
  const mutate=tab=>tab.evaluate(async()=>{
    localStorage.setItem('synthetic_profile_sidecar','newer independent edit');
    localStorage.setItem('synthetic_post_export_key','recoverable in pre-import checkpoint');
    localStorage.setItem('taskpoints_backup_prev3','newer backup');
    await TaskPointsCore.saveImageBlob('synthetic-image',new Blob([new Uint8Array([1,8,3])],{type:'image/png'}));
  });
  await mutate(settings);
  assert.deepEqual(await profileImage(settings),[1,8,3]);
  await context.addInitScript(()=>{
    if (!location.pathname.endsWith('/rollback.html')) return;
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if (key==='synthetic_profile_sidecar') throw new DOMException('Synthetic profile quota','QuotaExceededError');
      return set.call(this,key,value);
    };
  });
  allowRecoveryDialogs(page);
  await page.locator('#importInput').setInputFiles({name:'full-profile.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(page).getByText(/Synthetic profile quota/).waitFor();
  const action=new URL(page.url()).searchParams.get('profile');
  assert.deepEqual(await profileImage(page),[0,17,254,255]);
  assert.equal(await page.evaluate(()=>localStorage.getItem('synthetic_profile_sidecar')),'newer independent edit');
  await assert.rejects(settings.evaluate(()=>localStorage.setItem('stale_sidecar','unsafe')),/verified detached rollback/);
  await assert.rejects(settings.evaluate(()=>TaskPointsCore.saveImageBlob('synthetic-image',new Blob(['stale']))),/verified detached rollback/);
  await assert.rejects(fullProfileWrite(settings,'restore-full-profile',backup),/recovery/);
  assert.equal(await page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery()),action);
  // Chromium can restore the previous query URL on launch. Close it to test
  // discovery and manual resumption from a newly opened recovery page.
  await page.close();
  const fresh=await profile.restart();
  const loader=await rollbackLoader(fresh);
  assert.equal(await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery()),action);
  await loader.locator('#resumeProfileRecovery').click();
  await fullProfileStatus(loader).getByText('Full profile verified.').waitFor();
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),collectionRecoveryHold),null);
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),collectionJournalKey),JSON.stringify(journal));
  const restored=await openScoringPage(fresh,'index.html');
  await waitCollectionHome(restored);
  const read=await owned(restored);
  assert.equal(read.journal.at(-1).intent.operation,'restore-full-profile');
  assert.equal(read.journal.at(-1).intent.actionId,action);
  assert.deepEqual(await verifiedRewards(restored),backup.completions);
  assert.deepEqual(await profileImage(restored),[0,17,254,255]);
  assert.equal(await restored.evaluate(()=>localStorage.getItem('taskpoints_backup_prev3')),'opaque synthetic backup');
  assert.equal(await restored.evaluate(()=>localStorage.getItem('synthetic_post_export_key')),null);
  const before=await restored.evaluate(action=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('taskpoints_state_v2');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const read=db.transaction('meta').objectStore('meta').get('isolated-full-profile-recovery:'+action);
      read.onsuccess=()=>{db.close();resolve(read.result.evidence.before);};
      read.onerror=()=>{db.close();reject(read.error);};
    };
  }),action);
  assert.equal(new Map(before.entries).get('synthetic_post_export_key'),'recoverable in pre-import checkpoint');
  const peer=await rollbackLoader(fresh);
  assert.equal((await fullProfileResume(peer,action)).replayed,true);
  await assert.rejects(fullProfileWrite(restored,'restore-full-profile',backup),/backup_lineage_unverified/);

  const freshSettings=await openScoringPage(fresh,'settings.html');
  await freshSettings.locator('#dataManagementSection > summary').click();
  const zipped=await readCollectionDownload(freshSettings,freshSettings.locator('[data-full-profile-export]'));
  const zip=await freshSettings.evaluate(async backup=>Array.from(new Uint8Array(await (await TaskPointsResponsiveExport.buildZipBlob([
    {path:'checkpoint.json',data:new TextEncoder().encode(JSON.stringify(backup))}
  ])).arrayBuffer())),zipped);
  await mutate(freshSettings);
  allowRecoveryDialogs(freshSettings);
  await freshSettings.locator('#settingsImportInput').setInputFiles({name:'full-profile.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await freshSettings.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(freshSettings).getByText('Full profile verified.').waitFor();
  assert.deepEqual(await profileImage(freshSettings),[0,17,254,255]);
  await assert.rejects(fullProfileResume(peer,action),/profile_recovery_request_stale/);
  await assert.rejects(restored.evaluate(()=>localStorage.setItem('synthetic_profile_sidecar','stale')),/verified detached rollback/);
  const finalHome=await openScoringPage(fresh,'index.html');
  await waitCollectionHome(finalHome);
  await finalHome.evaluate(()=>localStorage.setItem('synthetic_profile_sidecar','new ordinary save'));
  const saveReports=[];
  finalHome.on('console',msg=>{if (['error','warning'].includes(msg.type())) saveReports.push(msg.text());});
  assert.equal(await finalHome.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(
    ()=>save('profile-recovery-score-settle',{userInitiated:true}))),true,saveReports.join('\n'));
  assert.equal(await finalHome.evaluate(()=>save('profile-recovery-ordinary-save',{immediateWrite:true,userInitiated:true})),true,saveReports.join('\n'));
  assert.equal((await owned(finalHome)).sourceDrift,false);
  assert.equal(await finalHome.evaluate(()=>localStorage.getItem('synthetic_profile_sidecar')),'new ordinary save');
});

test('Authoritative recovery Reset All retires the collection, empties the supported stores and fences stale tabs',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  await settleRollbackSourceMirror(page);
  await page.evaluate(()=>localStorage.setItem('synthetic_full_reset_sidecar','retain in the pre-reset checkpoint'));
  const stale=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  await context.addInitScript(key=>{
    if (!location.pathname.endsWith('/rollback.html')) return;
    const remove=Storage.prototype.removeItem;
    Storage.prototype.removeItem=function(name){
      if (name===key) throw Error('Synthetic reset interruption before release');
      return remove.call(this,name);
    };
  },collectionRecoveryHold);
  const settings=await openScoringPage(context,'settings.html');
  allowRecoveryDialogs(settings);
  await settings.locator('#settingsResetBtn').dispatchEvent('click');
  await settings.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(settings).getByText(/Synthetic reset interruption before release/).waitFor();
  const action=new URL(settings.url()).searchParams.get('profile');
  assert.equal(await settings.evaluate(()=>localStorage.getItem('synthetic_full_reset_sidecar')),null);
  assert.equal(await profileImage(settings),null);
  assert.equal(await settings.evaluate(key=>JSON.parse(localStorage.getItem(key)).token,collectionRecoveryHold),action);
  await assert.rejects(page.evaluate(()=>localStorage.setItem('synthetic_full_reset_sidecar','stale')),/verified detached rollback/);
  const fresh=await profile.restart();
  const recoveries=await Promise.all([rollbackLoader(fresh),rollbackLoader(fresh)]);
  const [first,second]=await Promise.all(recoveries.map(loader=>fullProfileResume(loader,action)));
  assert.deepEqual(first,second);
  assert.equal(first.replayed,true);
  const restarted=await openScoringPage(fresh,'index.html');
  const proof=await owned(restarted);
  assert.deepEqual(proof.tasks,[]);
  assert.deepEqual(await verifiedRewards(restarted),[]);
  assert.ok(proof.permanentIds.includes('alpha'));
  assert.equal(proof.journal.at(-1).intent.actionId,action);
  await assert.rejects(commitCompletion(restarted,stale),/generation_conflict/);
  assert.equal((await fullProfileResume(recoveries[0],action)).replayed,true);
  await putCreateForm(restarted,{title:'Synthetic Task in the new profile generation',due:quietDate});
  const added=await saveCreateForm(restarted);
  assert.notEqual(added,'alpha');
  assert.deepEqual((await owned(restarted)).tasks.map(row=>row.id),[added]);
  const checkpoint=await restarted.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>destination.close());
  await configureContext(destination);
  const detached=await rollbackLoader(destination);
  assert.deepEqual(await restoreCompletionCheckpoint(detached,checkpoint),{verified:true,checksum:checkpoint.checksum});
  assert.deepEqual((await canonicalSnapshot(detached)).tasks.map(row=>row.id),[added]);
  assert.ok(await detached.evaluate(()=>JSON.parse(localStorage.getItem(TaskPointsCore.ISOLATED_ROLLBACK_TOMBSTONES_KEY)).ids.includes('alpha')));
});

test('Detached V1 re-admission verifies the frozen source, retains newer Notes and resumes a committed handoff',async t=>{
  const {page,context}=await stageTaskCollection(t);
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const additionalMetrics=Object.entries({sleep:['Sleep Score (86) — Rest 1',['91','2']],
    work:['Work Score (6) — Hours 1',['8','3']],mood:['Mood Score (7)',['9','Synthetic detached mood note']]});
  const detachedMetricTasks=new Map();
  for (const [formula,[title]] of additionalMetrics) {
    await putCreateForm(page,{title,due:quietDate});
    detachedMetricTasks.set(formula,await saveCreateForm(page));
  }
  const stale=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  await settleRollbackSourceMirror(page);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  assert.equal(Object.hasOwn(checkpoint.authority.publicKey,'d'),false);
  const profile=await completionProfile(t);
  await configureContext(profile.context);
  let loader=await rollbackLoader(profile.context);
  assert.deepEqual(await restoreCompletionCheckpoint(loader,checkpoint),{verified:true,checksum:checkpoint.checksum});
  await selectCollectionPackage(loader,checkpoint);
  await loader.locator('#showDestinationCode').click();
  await loader.waitForFunction(()=>document.getElementById('destinationCode').textContent.length>0);
  const destination=await loader.locator('#destinationCode').textContent();
  const sourceSettings=await openScoringPage(context,'settings.html');
  sourceSettings.removeAllListeners('dialog');
  let key;
  sourceSettings.on('dialog',async dialog=>{
    if (dialog.message().startsWith('Paste the code')) await dialog.accept(destination);
    else { key=dialog.defaultValue(); await dialog.accept(); }
  });
  const grantButton=sourceSettings.locator('[data-collection-forward-key]');
  await grantButton.locator('xpath=ancestor::details[1]/summary').click();
  await grantButton.click();
  for (let i=0;i<45&&!key;i++) await new Promise(resolve=>setTimeout(resolve,100));
  assert.match(key,/^[a-f0-9]{128}$/);
  assert.equal(await page.evaluate(destination=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(destination),destination),key);
  const readmit=(target,source=checkpoint,token=key)=>target.evaluate(([source,token])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(source,token),[source,token]);
  const extra=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>extra.close());
  await configureContext(extra);
  const otherLoader=await rollbackLoader(extra);
  await restoreCompletionCheckpoint(otherLoader,checkpoint);
  const otherDestination=await otherLoader.evaluate(pkg=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(pkg),checkpoint);
  assert.notEqual(destination,otherDestination);
  await assert.rejects(page.evaluate(id=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(id),otherDestination),/destination_already_authorized/);
  await assert.rejects(readmit(otherLoader),/collection_handoff_source_unverified/);
  const initial=await loader.evaluate(()=>Object.entries(localStorage).sort());
  const wrongKey=(key.startsWith('0') ? '1' : '0')+key.slice(1);
  await assert.rejects(readmit(loader,checkpoint,wrongKey),/collection_handoff_source_unverified/);
  const rehashed=await loader.evaluate(async checkpoint=>{
    const {checksum,...payload}=checkpoint;
    payload.expected.notes='Synthetic alteration with recomputed checksum';
    const bytes=new TextEncoder().encode(JSON.stringify(payload));
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return {...payload,checksum:`sha256:${Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')}:${bytes.length}`};
  },checkpoint);
  assert.equal(await loader.evaluate(pkg=>TaskPointsStateRuntimeV2.verifyIsolatedCollectionPackage(pkg).then(proof=>proof.verified),rehashed),true);
  await assert.rejects(readmit(loader,rehashed),/collection_handoff_source_unverified/);
  assert.deepEqual(await loader.evaluate(()=>Object.entries(localStorage).sort()),initial);
  // A different V1 edit survives an unsuccessful handoff. Return the Task to
  // its original value independently before exercising the verified path.
  await loader.evaluate(()=>{
    const core=TaskPointsCore,state=core.readTaskPointsStoredState();
    const alpha=state.tasks.find(row=>row.id==='alpha');
    alpha.dueDateISO='2026-11-25';
    alpha.updatedAtISO=new Date().toISOString();
    alpha.unknownTask={unexpected:'Synthetic conflicting field'};
    core.writeTaskPointsStoredState(state);
    localStorage.setItem('taskpoints_notes_v1','Synthetic Notes saved by V1 after rollback');
  });
  const stalePeer=await profile.context.newPage();
  await stalePeer.goto(origin+prefix+'seed.html');
  await stalePeer.addScriptTag({url:'/scoring_core.js'});
  await stalePeer.addScriptTag({url:'/task_mutation_journal.js'});
  await assert.rejects(readmit(loader),/collection_handoff_task_edit_unverified/);
  assert.equal((await canonicalSnapshot(loader)).tasks.find(row=>row.id==='alpha').dueDateISO,'2026-11-25');
  assert.equal(await loader.evaluate(k=>localStorage.getItem(k),collectionFixtureKey),null);
  await loader.evaluate(raw=>localStorage.setItem('taskpoints_v1',raw),checkpoint.raw);
  await loader.evaluate(key=>localStorage.setItem(key,'{synthetic malformed journal'),collectionJournalKey);
  await assert.rejects(readmit(loader),/owned_collection_source_unreadable/);
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),collectionJournalKey),'{synthetic malformed journal');
  await loader.evaluate(key=>localStorage.removeItem(key),collectionJournalKey);
  await loader.evaluate(()=>{
    const state=TaskPointsCore.readTaskPointsStoredState();
    state.completions.find(row=>row.id==='history-a').completedAtISO='2026-10-30T16:00:00.000Z';
    TaskPointsCore.writeTaskPointsStoredState(state);
  });
  const corrected=(await canonicalSnapshot(loader)).completions.find(row=>row.id==='history-a');
  assert.deepEqual(corrected,{...checkpoint.completions.find(row=>row.id==='history-a'),completedAtISO:'2026-10-30T16:00:00.000Z'});
  await assert.rejects(readmit(loader),/collection_handoff_destination_changed/);
  assert.deepEqual((await canonicalSnapshot(loader)).completions.find(row=>row.id==='history-a'),corrected);
  await loader.evaluate(raw=>localStorage.setItem('taskpoints_v1',raw),checkpoint.raw);
  await loader.evaluate(()=>{
    const state=TaskPointsCore.readTaskPointsStoredState();
    state.tasks=state.tasks.filter(row=>row.id!=='old-trash');
    TaskPointsCore.writeTaskPointsStoredState(state);
  });
  assert.equal((await canonicalSnapshot(loader)).tasks.some(row=>row.id==='old-trash'),false);
  await assert.rejects(readmit(loader),/collection_handoff_task_lineage_conflict/);
  assert.equal((await canonicalSnapshot(loader)).tasks.some(row=>row.id==='old-trash'),false);
  await loader.evaluate(raw=>localStorage.setItem('taskpoints_v1',raw),checkpoint.raw);
  const checkHeld=async stage=>{
    const raw=await canonicalSnapshot(loader);
    for (const id of ['opaque-trash','opaque-metric']) assert.deepEqual(raw.tasks.find(row=>row.id===id),
      checkpoint.snapshot.tasks.find(row=>row.id===id),`${stage} Task ${id}`);
    for (const id of ['unproof-reward','orphan-reward']) assert.deepEqual(raw.completions.find(row=>row.id===id),
      checkpoint.snapshot.completions.find(row=>row.id===id),`${stage} reward ${id}`);
  };
  const legacyHome=await openScoringPage(profile.context,'index.html');
  const legacyEdit=await openCreatedEditor(legacyHome,'alpha');
  await legacyEdit.locator('[data-field="due"]').fill('2026-11-25');
  await legacyEdit.locator('[data-field="repeat"]').selectOption('custom');
  await legacyEdit.locator('[data-field="repeatCustomCount"]').fill('2');
  await legacyEdit.locator('[data-field="repeatCustomUnit"]').selectOption('week');
  await legacyEdit.locator('[data-task-action="task-save"]').click();
  await checkHeld('V1 edit');
  await legacyHome.evaluate(()=>hideTask('bravo'));
  await checkHeld('V1 hide');
  await legacyHome.evaluate(()=>wontDoMain('charlie'));
  await checkHeld('V1 skip');
  allowRecoveryDialogs(legacyHome);
  await legacyHome.evaluate(()=>deleteTask('declined-row'));
  await checkHeld('V1 delete');
  const legacyTrash=await openScoringPage(profile.context,'trash.html');
  await trashRestore(legacyTrash,'old-trash').click();
  await checkHeld('V1 restore');
  const legacyWeek=await openScoringPage(profile.context,'week.html');
  const legacyErrors=[];
  legacyWeek.on('console',msg=>{if(msg.type()==='error' && !msg.text().includes('net::'))legacyErrors.push(msg.text());});
  await putCreateForm(legacyWeek,{title:'Synthetic Task added by V1 after rollback',due:quietDate,points:'3.75'});
  await addButton(legacyWeek).click();
  await legacyWeek.locator('#addTaskModal').waitFor({state:'hidden'});
  await checkHeld('V1 add');
  const created=(await canonicalSnapshot(legacyWeek)).tasks.find(row=>row.title==='Synthetic Task added by V1 after rollback');
  assert.ok(created,`The ordinary V1 Add Task record is durable before handoff. ${legacyErrors.join('\n')}`);
  await loader.evaluate(async()=>{
    const core=TaskPointsCore;
    const task=core.applyPendingTaskMutations(core.readTaskPointsStoredState(),core.readPendingTaskMutations().record)
      .tasks.find(row=>row.id==='alpha');
    core.journalTaskMutation({task:{...task,title:'Synthetic title saved by V1 after rollback',points:9,
      importance:'Low',tags:['synthetic-handoff']}});
    localStorage.setItem('synthetic_detached_sidecar','opaque V1 bytes');
    await core.saveImageBlob('synthetic-detached-image',new Blob([new Uint8Array([0,33,255])],{type:'image/png'}));
  });
  const checkIndependent = tab => tab.evaluate(async()=>{
    const blob=await TaskPointsCore.getImageBlob('synthetic-detached-image');
    return [localStorage.getItem('taskpoints_notes_v1'),localStorage.getItem('synthetic_detached_sidecar'),
      blob?.type,blob && Array.from(new Uint8Array(await blob.arrayBuffer()))];
  });
  const independent=['Synthetic Notes saved by V1 after rollback','opaque V1 bytes','image/png',[0,33,255]];
  assert.deepEqual(await checkIndependent(loader),independent);
  const reloadHome=await openScoringPage(profile.context,'index.html');
  const staleCaloriesHome=await openScoringPage(profile.context,'index.html');
  const staleCaloriesReports=[];
  allowRecoveryDialogs(staleCaloriesHome,staleCaloriesReports);
  await openStandaloneEditor(staleCaloriesHome,'calories');
  await standaloneValues(staleCaloriesHome,'calories',['2350']);
  const readEvidence=tab=>tab.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.detachedEvidence?.events || []);
  const [creation]=await readEvidence(loader);
  assert.deepEqual([creation.operation,creation.source,creation.taskId],['create','week',created.id]);
  const awaitEvidence=async count=>{
    await loader.waitForFunction(n=>TaskPointsCore.readPendingTaskMutations().record.detachedEvidence?.events
      .filter(row=>row.operation!=='create').length===n,count);
    return (await readEvidence(loader)).filter(row=>row.operation!=='create').at(-1);
  };
  const beforeQuota=await loader.evaluate(key=>localStorage.getItem(key),collectionJournalKey);
  const mode=await reloadHome.evaluate(()=>[TaskPointsStateRuntimeV2.usesIsolatedDetachedTaskEvidence(),
    TaskPointsCore.allowsIsolatedDetachedEvidence(),localStorage.getItem('taskpoints_isolated_collection_restore_receipt_v1'),
    location.pathname,localStorage.getItem('taskpoints_isolated_task_fixture_v1')]);
  assert.equal(mode[0],true,JSON.stringify(mode));
  await reloadHome.evaluate(()=>{window.failDetachedEvidence=true;});
  await assert.rejects(reloadHome.evaluate(()=>TaskPointsStateRuntimeV2.runIsolatedDetachedTaskOperation(
    {operation:'done',source:'home',taskId:'calorie-row'})),/Synthetic detached quota/);
  assert.equal(await loader.evaluate(key=>localStorage.getItem(key),collectionJournalKey),beforeQuota);
  await assert.rejects(readmit(loader),/collection_handoff_pending_operation_needs_review/);
  await reloadHome.evaluate(()=>{window.failDetachedEvidence=false;});
  await taskCard(reloadHome,'calorie-row').locator('[data-task-action="complete"]').click();
  const calorie=await awaitEvidence(1);
  assert.equal(calorie.metric.formula,'calories');
  assert.equal(calorie.metric.inputs.calories,2200);
  await standaloneSave(staleCaloriesHome,'calories');
  for (let i=0;i<100&&!staleCaloriesReports.length;i++) await new Promise(resolve=>setTimeout(resolve,20));
  assert.match(staleCaloriesReports[0] ?? '',/changed while the editor was open/i);
  assert.deepEqual(await readEvidence(loader),[creation,calorie]);
  assert.deepEqual(await loader.evaluate(()=>TaskPointsCore.readTaskPointsStoredState().completions
    .filter(row=>String(row.title).startsWith('Calories (')).map(row=>row.id)),[calorie.actionId]);
  const reached=[];
  allowRecoveryDialogs(reloadHome,reached);
  await openStandaloneEditor(reloadHome,'calories');
  await standaloneValues(reloadHome,'calories',['2050']);
  await standaloneSave(reloadHome,'calories');
  const metric=await awaitEvidence(2).catch(error=>assert.fail(`${error.message}\n${reached.join('\n')}`));
  assert.equal(metric.prior.id,calorie.actionId);
  assert.equal(metric.metric.inputs.calories,2050);
  assert.deepEqual(reached,[]);
  const actualLog=await openScoringPage(profile.context,'log.html');
  await editLogDate(actualLog,'history-a','2026-10-30');
  assert.equal((await awaitEvidence(3)).operation,'date');
  await deleteLogEntry(actualLog,'history-b');
  assert.equal((await awaitEvidence(4)).operation,'delete-completion');
  const actualTrash=await openScoringPage(profile.context,'trash.html');
  allowRecoveryDialogs(actualTrash);
  await foreverButton(actualTrash,'done-row').click();
  assert.equal((await awaitEvidence(5)).operation,'delete-forever');
  const actualArchive=await openScoringPage(profile.context,'archive.html');
  await actualArchive.locator('#archiveList .glass').filter({hasText:'Synthetic Hidden'}).getByRole('button',{name:'Done',exact:true}).click();
  const archiveAward=await awaitEvidence(6);
  assert.equal(archiveAward.source,'archive');
  const actualWeek=await openScoringPage(profile.context,'week.html');
  const weekReports=[];
  allowRecoveryDialogs(actualWeek,weekReports);
  await actualWeek.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    window.failDetachedAcknowledgment=true;
    IDBObjectStore.prototype.put=function(row){
      if (window.failDetachedAcknowledgment && row?.id==='isolated-detached-mutation-cursor' && row.committed)
        throw Error('Synthetic lost V1 acknowledgment');
      return put.apply(this,arguments);
    };
  });
  await weekNav(actualWeek,'next');
  await weekAction(actualWeek,'2026-11-25','done','charlie').click();
  const weekAward=await awaitEvidence(7);
  assert.equal(weekAward.source,'week');
  for (let i=0;i<100&&!weekReports.length;i++) await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(weekReports.length,1,'The Week control reported the interrupted acknowledgment');
  await actualWeek.evaluate(()=>{window.failDetachedAcknowledgment=false;});
  await weekAction(actualWeek,'2026-11-25','done','charlie').click();
  await weekAction(actualWeek,'2026-11-25','done','charlie').waitFor({state:'detached'});
  assert.deepEqual((await readEvidence(loader)).filter(row=>row.taskId==='charlie'),[weekAward]);
  await writeTodayFixture(loader,JSON.stringify(weekTodayStore(cleanedTodayList,[quietDate],created.id)));
  const [actualToday,peerToday]=await Promise.all([todayCompletionPage(profile.context),todayCompletionPage(profile.context)]);
  await Promise.all([actualToday,peerToday].map(({page})=>todayDone(page,created.id)));
  const todayAward=await awaitEvidence(8);
  assert.equal(todayAward.source,'today');
  assert.deepEqual((await readEvidence(loader)).filter(row=>row.taskId===created.id),[creation,todayAward]);
  const otherMetricAwards=[];
  const metricHome=await openScoringPage(profile.context,'index.html');
  for (const [index,[formula,[,values]]] of additionalMetrics.entries()) {
    const id=detachedMetricTasks.get(formula);
    await taskCard(metricHome,id).locator('[data-task-action="complete"]').click();
    const award=await awaitEvidence(9+index*2);
    assert.equal(award.metric.formula,formula);
    await openStandaloneEditor(metricHome,formula);
    await standaloneValues(metricHome,formula,values);
    await standaloneSave(metricHome,formula);
    const correction=await awaitEvidence(10+index*2);
    assert.equal(correction.operation,'metric');
    assert.equal(correction.prior.id,award.actionId);
    otherMetricAwards.push({formula,id:award.actionId,points:correction.metric.points});
  }
  const sleepEntry=otherMetricAwards.find(row=>row.formula==='sleep');
  const metricLog=await openScoringPage(profile.context,'log.html');
  metricLog.removeAllListeners('dialog');
  const prompts=['75.5','-1.25'];
  const metricLogReports=[];
  metricLog.on('dialog',async dialog=>{
    if (dialog.type()==='prompt' && prompts.length) await dialog.accept(prompts.shift());
    else {metricLogReports.push(dialog.message());await dialog.dismiss();}
  });
  await metricLog.locator(`#logList [data-edit-sleep-id="${sleepEntry.id}"]`).click();
  const logSleep=await awaitEvidence(15).catch(error=>assert.fail(`${error.message}\n${metricLogReports.join('\n')}`));
  assert.equal(logSleep.prior.id,sleepEntry.id);
  assert.deepEqual(logSleep.metric.inputs,{score:75.5,rested:-1.25});
  sleepEntry.points=await metricLog.evaluate(()=>TaskPointsCore.sleepPoints(75.5,-1.25,TaskPointsCore.readTaskPointsStoredState()));
  const metricSettings=await openScoringPage(profile.context,'settings.html');
  await metricSettings.locator('#missingScoreDate').evaluate((node,day)=>{node.value=day;},quietDate);
  await metricSettings.locator('#missingScoreType').selectOption('mood',{force:true});
  await metricSettings.locator('#missingMoodScore').evaluate(node=>{node.value='8.5';});
  await metricSettings.locator('#missingScoreSaveBtn').dispatchEvent('click');
  await metricSettings.locator('#missingScoreStatus').getByText(/saved for/).waitFor({state:'attached'});
  const settingsMood=await awaitEvidence(16);
  const moodEntry=otherMetricAwards.find(row=>row.formula==='mood');
  assert.equal(settingsMood.prior.id,moodEntry.id);
  moodEntry.points=settingsMood.metric.points;
  const transientWeek=await openScoringPage(profile.context,'week.html');
  const transientTitle='Synthetic detached Task retired before readmission';
  await putCreateForm(transientWeek,{title:transientTitle,due:quietDate});
  await addButton(transientWeek).click();
  await transientWeek.locator('#addTaskModal').waitFor({state:'hidden'});
  const transient=(await canonicalSnapshot(transientWeek)).tasks.find(row=>row.title===transientTitle);
  assert.ok(transient);
  assert.deepEqual((await readEvidence(loader)).filter(row=>row.operation==='create').map(row=>row.taskId),[created.id,transient.id]);
  await weekAction(transientWeek,quietDate,'done',transient.id).click();
  const transientAward=await awaitEvidence(17);
  assert.equal(transientAward.taskId,transient.id);
  const transientLog=await openScoringPage(profile.context,'log.html');
  const transientReports=[];
  allowRecoveryDialogs(transientLog,transientReports);
  await logDeleteControl(transientLog,transientAward.actionId).click();
  const transientDeletion=await awaitEvidence(18).catch(error=>assert.fail(`${error.message}\n${transientReports.join('\n')}`));
  assert.equal(transientDeletion.operation,'delete-completion');
  assert.equal(transientDeletion.taskId,transient.id);
  const transientTrash=await openScoringPage(profile.context,'trash.html');
  const trashProof=await transientTrash.evaluate(id=>({pending:TaskPointsCore.readPendingTaskMutations?.().record.tasks.find(row=>row.id===id),
    saved:TaskPointsCore.readTaskPointsStoredState()?.tasks.find(row=>row.id===id),visible:document.getElementById('trashList').textContent}),transient.id);
  assert.match(trashProof.visible,/Synthetic detached Task retired before readmission/,JSON.stringify(trashProof));
  allowRecoveryDialogs(transientTrash);
  await foreverButton(transientTrash,transient.id).click();
  assert.equal((await awaitEvidence(19)).operation,'delete-forever');
  const downstream=({gameHistory,matchups,seasonHistory,goldLedger,goldEconomy})=>
    ({gameHistory,matchups,seasonHistory,goldLedger,goldEconomy});
  const downstreamBefore=downstream(await canonicalSnapshot(loader));
  // Interrupt before commit, then after commit but before writer release.
  await loader.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (window.failHandoff && row?.intent?.operation==='readmit-detached-collection')
        throw new DOMException('Synthetic handoff quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.failHandoff=true;
  });
  await assert.rejects(readmit(loader),/Synthetic handoff quota/);
  assert.ok(await loader.evaluate(k=>localStorage.getItem(k)!==null,collectionRecoveryHold));
  await assert.rejects(stalePeer.evaluate(()=>TaskPointsCore.journalTaskMutation({task:{id:'alpha',title:'Synthetic stale peer'}})),
    /Finish verified collection recovery/);
  await loader.evaluate(key=>{
    window.failHandoff=false;
    const remove=Storage.prototype.removeItem;
    Storage.prototype.removeItem=function(name){
      if (name===key) throw Error('Synthetic handoff interrupted before release');
      return remove.call(this,name);
    };
  },collectionRecoveryHold);
  await assert.rejects(readmit(loader),/Synthetic handoff interrupted before release/);
  const fresh=await profile.restart('America/Los_Angeles');
  loader=await rollbackLoader(fresh);
  allowRecoveryDialogs(loader);
  await selectCollectionPackage(loader,checkpoint);
  await loader.locator('#forwardCollectionKey').fill(key);
  await loader.locator('#readmitCollection').click();
  await loader.locator('#collectionRecoveryStatus').getByText(/V2 ownership verified/).waitFor();
  assert.equal(await loader.evaluate(k=>localStorage.getItem(k),collectionRecoveryHold),null);
  assert.deepEqual(downstream(await canonicalSnapshot(loader)),downstreamBefore);
  const [first,repeat]=await Promise.all([readmit(loader),readmit(await rollbackLoader(fresh))]);
  assert.deepEqual(first,repeat);
  assert.notEqual(first.receipt.nextGeneration,checkpoint.generation);
  const home=await openScoringPage(fresh,'index.html');
  await waitCollectionHome(home);
  const expectedRewards=checkpoint.completions.filter(row=>row.id!=='history-b').map(row=>row.id==='history-a' ? corrected : row);
  const actualRewards=await verifiedRewards(home);
  const earnedIds=[...([calorie,archiveAward,weekAward,todayAward].map(row=>row.actionId)),...otherMetricAwards.map(row=>row.id)];
  assert.deepEqual(actualRewards.filter(row=>!earnedIds.includes(row.id)),expectedRewards);
  assert.equal(actualRewards.find(row=>row.id===calorie.actionId).points,metric.metric.points);
  assert.deepEqual([archiveAward,weekAward,todayAward].map(({actionId})=>actualRewards.find(row=>row.id===actionId).points),[5,5,3.75]);
  for (const {id,points} of otherMetricAwards) assert.equal(actualRewards.find(row=>row.id===id).points,points);
  const recovered=await owned(home);
  const recoveredTask=collectionTask(recovered,'alpha');
  assert.deepEqual([recoveredTask.title,recoveredTask.points,recoveredTask.importance,recoveredTask.tags],
    ['Synthetic title saved by V1 after rollback',9,'Low',['synthetic-handoff']]);
  assert.deepEqual([recoveredTask.dueDateISO,recoveredTask.postponedDays,recoveredTask.recurrence],
    ['2026-11-25',7,{mode:'custom',customCount:2,customUnit:'week'}]);
  assert.deepEqual(collectionTask(recovered,'alpha').unknownTask,{keep:'alpha'});
  assert.deepEqual([collectionTask(recovered,'bravo').status,collectionTask(recovered,'bravo').hidden],['hidden',true]);
  assert.deepEqual([collectionTask(recovered,'charlie').dueDateISO,collectionTask(recovered,'charlie').skipDates],
    ['2026-12-02',['2026-11-18']]);
  assert.equal(collectionTask(recovered,'old-trash').status,'active');
  assert.equal(collectionTask(recovered,'declined-row').status,'trashed');
  assert.equal(recovered.deletions.find(row=>row.taskId==='declined-row').type,'sealed-v1-trash');
  assert.equal(recovered.deletions.some(row=>row.taskId==='old-trash'),false);
  assert.ok(recovered.permanentIds.includes('done-row'));
  assert.ok(recovered.permanentIds.includes(transient.id));
  assert.ok(recovered.ownedIds.includes(transient.id));
  assert.equal(collectionTask(recovered,'done-row'),undefined);
  assert.equal(collectionTask(recovered,transient.id),undefined);
  assert.equal(actualRewards.some(row=>row.id===transientAward.actionId),false);
  assert.ok(recovered.ownedIds.includes(created.id));
  assert.equal(collectionTask(recovered,created.id).points,3.75);
  assert.deepEqual(await checkIndependent(home),independent);
  await assert.rejects(commitCompletion(home,stale),/generation_conflict/);
  const v2Trash=await openScoringPage(fresh,'trash.html');
  await trashRestore(v2Trash,'declined-row').click();
  await home.waitForFunction(async()=>(await TaskPointsStateRuntimeV2.readIsolatedOwnedTasks()).tasks
    .some(row=>row.id==='declined-row' && row.status==='wontdo'));
  const editor=await openCreatedEditor(home,'alpha');
  await editor.locator('[data-field="title"]').fill('Synthetic edit after handoff');
  await editor.locator('[data-task-action="task-save"]').click();
  await taskCard(home,'alpha').locator('.task-title').filter({hasText:'Synthetic edit after handoff'}).waitFor();
  assert.equal(collectionTask(await owned(home),'alpha').title,'Synthetic edit after handoff');
  await settleRollbackSourceMirror(home);
  const second=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const blank=await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'});
  t.after(()=>blank.close());
  await configureContext(blank);
  const again=await rollbackLoader(blank);
  assert.deepEqual(await restoreCompletionCheckpoint(again,second),{verified:true,checksum:second.checksum});
  assert.equal((await canonicalSnapshot(again)).tasks.find(row=>row.id==='alpha').title,'Synthetic edit after handoff');
  assert.equal((await canonicalSnapshot(again)).tasks.filter(row=>row.id===created.id).length,1);
  assert.equal((await canonicalSnapshot(again)).tasks.some(row=>row.id==='done-row'),false);
  assert.equal((await canonicalSnapshot(again)).tasks.some(row=>row.id===transient.id),false);
  assert.equal((await canonicalSnapshot(again)).completions.some(row=>row.id===transientAward.actionId),false);
  assert.equal((await canonicalSnapshot(again)).completions.some(row=>row.id==='history-b'),false);
  assert.deepEqual((await canonicalSnapshot(again)).completions.find(row=>row.id==='history-a'),corrected);
  assert.deepEqual(await checkIndependent(again),independent);
});

const todayOwnerKey='taskpoints_today_view_v1';
const readToday=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection());
const todayRow=(page,key)=>page.locator('#todayList .today-item[data-key="'+key+'"]');
async function addTodayNote(page,text){
  await page.locator('#noteInput').fill(text);
  await page.locator('#addNoteBtn').click();
  await page.locator('#todayList .today-title').getByText(text,{exact:true}).waitFor();
  assert.equal(await page.locator('#noteInput').inputValue(),'');
}
function m03TodaySeed(){
  return {version:1,unknownRoot:{keep:[false,null]},notesByDay:{
    [oldDate]:[],[quietDate]:[{id:'keep-today',text:'Synthetic original write-in',done:false,unknown:{keep:1}}],
    '2026-12-02':[{id:'future-note',text:'Synthetic future write-in',unknown:'keep'}]},
    tasksByDay:{[quietDate]:['alpha','bravo'],'2026-12-02':['unknown-task']},
    selectedHabitIdsByDay:{[quietDate]:['h1','unknown-habit']},
    orderByDay:{[quietDate]:['task:alpha','foreign:invisible','task:bravo','habit:h1','note:keep-today'],'2026-12-02':['note:future-note']},
    dayKey:oldDate,taskIds:['archived-legacy-id'],order:['task:archived-legacy-id']};
}

test('M03 real Today controls persist sparse day rows, preserve unknown entries and reconcile verified Tasks after restart',async t=>{
  const profile=await completionProfile(t),seed=m03TodaySeed();
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:seed});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  assert.deepEqual((await readToday(page)).payload,seed);
  const today=await openScoringPage(context,'today.html');
  const peer=await openScoringPage(context,'today.html');
  const original=todayRow(today,'note:keep-today');
  await original.waitFor();
  await todayRow(peer,'note:keep-today').waitFor();
  await (await expandCreated(page,'alpha')).locator('[data-task-action="bump"]').click();
  await todayRow(today,'task:alpha').waitFor({state:'detached'});
  await today.waitForFunction(day=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection()
    .then(read=>!read.payload.tasksByDay[day].includes('alpha')&&!read.payload.orderByDay[day].includes('task:alpha')),quietDate);
  const editor=await openCreatedEditor(page,'alpha');
  await editor.locator('[data-field="due"]').fill(quietDate);
  await editor.locator('[data-task-action="task-save"]').click();
  await todayRow(today,'task:alpha').waitFor();
  await addTodayNote(today,'Synthetic V2 write-in');
  await peer.locator('#todayList .today-title').getByText('Synthetic V2 write-in',{exact:true}).waitFor();
  const id=(await readToday(today)).payload.notesByDay[quietDate].find(row=>row.text==='Synthetic V2 write-in').id;
  const added=todayRow(today,'note:'+id);
  await added.locator('.today-title').click();
  await added.and(today.locator('.is-done')).waitFor();
  await today.locator('#clearDoneBtn').click();
  await added.waitFor({state:'detached'});
  await addTodayNote(today,'Synthetic removable write-in');
  const removable=today.locator('#todayList .today-item').filter({hasText:'Synthetic removable write-in'});
  await removable.locator('button[data-remove]').click();
  await removable.waitFor({state:'detached'});
  await today.locator('#toggleHabitPickerBtn').click();
  const habit=today.locator('[data-habit-pick="h1"]');
  await habit.click();
  await todayRow(today,'habit:h1').waitFor({state:'detached'});
  assert.equal(await habit.isChecked(),false);
  await habit.click();
  await todayRow(today,'habit:h1').waitFor();
  assert.equal(await habit.isChecked(),true);
  await todayRow(today,'task:alpha').locator('button[data-remove]').click();
  await todayRow(today,'task:alpha').waitFor({state:'detached'});
  await today.reload();
  await original.waitFor();
  assert.equal(await todayRow(today,'task:alpha').count(),0);
  const before=await readToday(today);
  const positions=await today.waitForFunction(()=>{
    const box=key=>document.querySelector('#todayList [data-key="'+key+'"]')?.getBoundingClientRect();
    const first=box('task:bravo'),last=box('note:keep-today');
    return first?.height && last?.height ? {first:first.toJSON(),last:last.toJSON()} : false;
  });
  const {first,last}=await positions.jsonValue();
  await today.mouse.move(last.x+25,last.y+last.height/2);
  await today.mouse.down();
  await today.mouse.move(first.x+25,first.y-2,{steps:5});
  await today.locator('.today-item.is-dragging').waitFor();
  await today.mouse.up();
  await today.waitForFunction(({revision,day})=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection()
    .then(read=>read.basis.revision>revision && read.payload.orderByDay[day][0]==='note:keep-today'),
  {revision:before.basis.revision,day:quietDate});
  await todayRow(today,'task:bravo').locator('.today-check').click();
  await todayRow(today,'task:bravo').and(today.locator('.is-done')).waitFor();
  await todayRow(peer,'task:bravo').and(peer.locator('.is-done')).waitFor();
  const {completion}= (await owned(page)).journal.find(row=>row.completion?.taskId==='bravo');
  assert.equal(completion.points,7.25);
  await today.waitForFunction(day=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection()
    .then(read=>!read.payload.tasksByDay[day].includes('bravo')&&!read.payload.orderByDay[day].includes('task:bravo')),quietDate);
  const saved=(await readToday(today)).payload;
  assert.deepEqual(saved.notesByDay[quietDate],seed.notesByDay[quietDate]);
  assert.deepEqual(saved.notesByDay[oldDate],[]);
  assert.equal(Object.hasOwn(saved.notesByDay,'2026-11-17'),false);
  assert.deepEqual(saved.notesByDay['2026-12-02'],seed.notesByDay['2026-12-02']);
  assert.deepEqual(saved.tasksByDay['2026-12-02'],seed.tasksByDay['2026-12-02']);
  assert.deepEqual(saved.unknownRoot,seed.unknownRoot);
  assert.ok(saved.orderByDay[quietDate].includes('foreign:invisible'));
  assert.deepEqual(saved.selectedHabitIdsByDay[quietDate],['unknown-habit','h1']);
  assert.equal(await today.evaluate(key=>localStorage.getItem(key),todayOwnerKey),JSON.stringify(seed));
  await assert.rejects(today.evaluate(key=>localStorage.setItem(key,'{}'),todayOwnerKey),/storage|collection|Today/i);
  const reopened=await openScoringPage(await profile.restart(),'today.html');
  await todayRow(reopened,'note:keep-today').waitFor();
  await todayRow(reopened,'task:bravo').and(reopened.locator('.is-done')).waitFor();
  assert.deepEqual((await readToday(reopened)).payload,saved);
  assert.equal((await verifiedRewards(reopened)).filter(row=>row.id===completion.id).length,1);
  const nextLocalDay='2026-11-19';
  await reopened.clock.setFixedTime(new Date(nextLocalDay+'T05:01:00Z'));
  await reopened.locator('#todayRefreshBtn').click();
  await todayRow(reopened,'note:keep-today').waitFor({state:'detached'});
  await addTodayNote(reopened,'Synthetic after local midnight');
  const next=(await readToday(reopened)).payload;
  assert.deepEqual(next.notesByDay[quietDate],saved.notesByDay[quietDate]);
  assert.equal(next.notesByDay[nextLocalDay][0].text,'Synthetic after local midnight');
});

const submitTodayMutation=(page,basis,request)=>page.evaluate(([basis,request])=>
  TaskPointsStateRuntimeV2.commitIsolatedTodayCollection(list=>{
    const [day,note]=request.action;
    list.notesByDay[day].push(note);
  },basis,request),[basis,request]);
function newTodayMutation(page,id){
  return page.evaluate(([day,id])=>({id:crypto.randomUUID(),action:[day,{id,text:id,done:false}]}),[quietDate,id]);
}

test('M03 Today serializes competing editors, aborts quota failures and verifies lost-response retry after restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed()});
  await admitCollection(page);
  const today=await openScoringPage(context,'today.html');
  const peer=await openScoringPage(context,'today.html');
  await todayRow(today,'note:keep-today').waitFor();
  await todayRow(peer,'note:keep-today').waitFor();
  const there=await readToday(today);
  const first=await newTodayMutation(today,'first'),second=await newTodayMutation(peer,'second');
  const results=await Promise.allSettled([submitTodayMutation(today,there.basis,first),submitTodayMutation(peer,there.basis,second)]);
  assert.equal(results.filter(row=>row.status==='fulfilled').length,1);
  assert.match(results.find(row=>row.status==='rejected').reason.message,/owned_today_revision_conflict/);
  const winner=results[0].status==='fulfilled' ? first : second;
  const quota=await newTodayMutation(today,'quota');
  const before=await readToday(today);
  await today.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-today-change') throw new DOMException('Synthetic Today quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.restoreTodayAdd=()=>{IDBObjectStore.prototype.add=add;};
  });
  await assert.rejects(submitTodayMutation(today,before.basis,quota),/Synthetic Today quota/);
  assert.deepEqual(await readToday(today),before);
  await today.evaluate(()=>restoreTodayAdd());
  const lost=await newTodayMutation(today,'lost response');
  await today.evaluate(([basis,request])=>{window.todayResponse=TaskPointsStateRuntimeV2.commitIsolatedTodayCollection(list=>{
    const [day,note]=request.action;list.notesByDay[day].push(note);
  },basis,request);},[before.basis,lost]);
  await peer.waitForFunction(({day,id})=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection()
    .then(read=>read.payload.notesByDay[day].some(row=>row.id===id)),{day:quietDate,id:lost.action[1].id});
  const reopened=await openScoringPage(await profile.restart(),'today.html');
  await todayRow(reopened,'note:keep-today').waitFor();
  assert.equal(await submitTodayMutation(reopened,before.basis,lost),false);
  const recovered=(await readToday(reopened)).payload.notesByDay[quietDate];
  assert.deepEqual(recovered.map(row=>row.id),['keep-today',winner.action[1].id,'lost response']);
  await assert.rejects(submitTodayMutation(reopened,there.basis,{...winner,action:[quietDate,{id:'altered'}]}),/owned_today_action_conflict/);
});

test('M03 full-profile restore and reset carry Today rows and fence stale editors',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed()});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const today=await openScoringPage(context,'today.html');
  await todayRow(today,'note:keep-today').waitFor();
  await settleRollbackSourceMirror(page);
  const saved=await readToday(today);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  assert.ok(checkpoint.todayAuthority);
  await addTodayNote(today,'Synthetic post-backup write-in');
  const later=await readToday(today);
  const restore=await page.evaluate(checkpoint=>TaskPointsStateRuntimeV2.startIsolatedFullProfileRecovery('restore-full-profile',checkpoint),checkpoint);
  await assert.rejects(readToday(today),/recover|authority|hold/i);
  const loader=await rollbackLoader(await profile.restart());
  const resume=id=>loader.evaluate(id=>TaskPointsStateRuntimeV2.resumeIsolatedFullProfileRecovery(id),id);
  assert.equal((await resume(restore)).confirmedDurable,true);
  assert.equal((await resume(restore)).replayed,true);
  const revived=await openScoringPage(loader.context(),'today.html');
  await todayRow(revived,'note:keep-today').waitFor();
  assert.deepEqual((await readToday(revived)).payload,saved.payload);
  await assert.rejects(submitTodayMutation(revived,later.basis,await newTodayMutation(revived,'stale')),/owned_today_revision_conflict/);
  assert.deepEqual(await profileImage(loader),[0,17,254,255]);
  const settings=await openScoringPage(loader.context(),'settings.html');
  const prompts=[];
  allowRecoveryDialogs(settings,prompts);
  await settings.locator('#storageHealthSection summary').click();
  await settings.locator('#clearTodayViewCacheBtn').click();
  await settings.waitForFunction(()=>TaskPointsStateRuntimeV2.readIsolatedTodayCollection().then(read=>!read.present));
  assert.ok(prompts.some(message=>message.includes('all Today lists and write-ins')));
  await addTodayNote(revived,'Synthetic note before Reset All');
  const reset=await settings.evaluate(()=>TaskPointsStateRuntimeV2.startIsolatedFullProfileRecovery('reset-full-profile'));
  assert.equal((await resume(reset)).confirmedDurable,true);
  const empty=await readToday(revived);
  assert.deepEqual(empty.payload,{});
  assert.equal(empty.present,false);
  assert.notEqual(empty.basis.generation,saved.basis.generation);
});

test('M03 detached V1 recovery opens verified Today rows and readmits later Today edits',async t=>{
  const {page}=await stageTaskCollection(t,undefined,{resettable:true,todaySeed:m03TodaySeed()});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const active=await openScoringPage(page.context(),'today.html');
  await todayRow(active,'note:keep-today').waitFor();
  await addTodayNote(active,'Synthetic V2 checkpoint note');
  await settleRollbackSourceMirror(page);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const loader=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(loader,checkpoint);
  const day=await openScoringPage(destination.context,'today.html');
  await day.locator('#todayList .today-title').getByText('Synthetic V2 checkpoint note',{exact:true}).waitFor();
  await addTodayNote(day,'Synthetic detached V1 note');
  const expected=await day.evaluate(key=>JSON.parse(localStorage.getItem(key)),todayOwnerKey);
  const code=await loader.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),checkpoint);
  const grant=await page.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  assert.equal(await loader.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant)
    .then(result=>result.confirmedDurable),[checkpoint,grant]),true);
  const reopened=await openScoringPage(await destination.restart(),'today.html');
  await reopened.locator('#todayList .today-title').getByText('Synthetic detached V1 note',{exact:true}).waitFor();
  assert.deepEqual((await readToday(reopened)).payload,expected);
  assert.deepEqual(await profileImage(reopened),[0,17,254,255]);
});

test('M03 refuses incomplete day-row evidence without replacing the legacy source',async t=>{
  const seed={notesByDay:{[quietDate]:{bad:'Synthetic malformed day'}}};
  const malformed=await stageTaskCollection(t,undefined,{todaySeed:seed});
  await assert.rejects(admitCollection(malformed.page),/Today list day map/);
  assert.equal(await malformed.page.evaluate(key=>localStorage.getItem(key),todayOwnerKey),JSON.stringify(seed));
  const {page}=await stageTaskCollection(t,undefined,{todaySeed:m03TodaySeed()});
  await admitCollection(page);
  const before=await page.evaluate(key=>localStorage.getItem(key),todayOwnerKey);
  const oldTab=await page.context().newPage();
  await oldTab.goto(origin+prefix+'seed.html');
  await oldTab.evaluate(key=>{localStorage[key]='{"olderTab":true}';},todayOwnerKey);
  await assert.rejects(readToday(page),/owned_today_authority_unverified/);
  assert.equal(await oldTab.evaluate(key=>localStorage.getItem(key),todayOwnerKey),'{"olderTab":true}');
  await oldTab.evaluate(([key,raw])=>{localStorage[key]=raw;},[todayOwnerKey,before]);
  await page.evaluate(async()=>{
    const name=(await indexedDB.databases()).find(db=>db.name.includes('state_v2')).name;
    const db=await new Promise((resolve,reject)=>{
      const open=indexedDB.open(name);
      open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('todayDays','readwrite');
      tx.objectStore('todayDays').delete('root');
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    db.close();
  });
  await assert.rejects(readToday(page),/owned_today_rows_unverified/);
  assert.equal(await page.evaluate(key=>localStorage.getItem(key),todayOwnerKey),before);
});

const projectsSeed=[
  {id:'project-b',name:'Synthetic Beta',category:'Synthetic',done:65,notes:'Beta notes',createdAt:120,updatedAt:250,
    subtasks:[],unknown:{preserve:[1,null]}},
  {id:'project-a',name:'Synthetic Alpha Project',category:'Synthetic Related',done:10,notes:'Alpha notes',
    createdAt:100,updatedAt:200,taskIds:['alpha'],unknown:{preserve:true},subtasks:[
      {id:'sub-a',text:'Keep me',done:true,metadata:{ref:'alpha'}},{id:'sub-b',text:'Move me',done:false}]}
];
const readProjects=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedProjectsCollection());
const projectControl=(page,action,id)=>page.locator('[data-action="'+action+'"][data-id="'+id+'"]');
async function editProject(page,id){
  await projectControl(page,'edit',id).click();
  await page.locator('#modal.show').waitFor();
}
async function saveProjectModal(page){
  await page.locator('#saveBtn').click();
  await page.locator('#modal').waitFor({state:'hidden'});
}
async function addProject(page,name){
  await page.locator('#addProjectBtn').click();
  await page.locator('#projName').fill(name);
  await saveProjectModal(page);
}
const projectOf=(proof,id)=>proof.payload.find(project=>project.id===id);

test('M04 real Projects controls own the collection and preserve order, Project links, Today and Task state through restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed(),projectsSeed});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const projects=await openScoringPage(context,'projects.html'),peer=await openScoringPage(context,'projects.html');
  await projectControl(projects,'edit','project-a').waitFor();
  await projectControl(peer,'edit','project-a').waitFor();
  assert.deepEqual((await readProjects(projects)).payload,projectsSeed);
  const todayBefore=await readToday(page);
  const tasksBefore=(await owned(page)).tasks;
  await editProject(projects,'project-a');
  await projects.locator('#projName').fill('Synthetic Renamed Project');
  await projects.locator('#projCategory').fill('Changed Category');
  await projects.locator('#projSubtasks').fill('Move me\nKeep me\nNew modal line');
  await saveProjectModal(projects);
  await peer.getByText('Synthetic Renamed Project',{exact:true}).waitFor();
  const edited=projectOf(await readProjects(projects),'project-a');
  assert.equal(edited.createdAt,100);
  assert.deepEqual(edited.taskIds,['alpha']);
  assert.deepEqual(edited.unknown,{preserve:true});
  assert.deepEqual(edited.subtasks.slice(0,2),[projectsSeed[1].subtasks[1],projectsSeed[1].subtasks[0]]);
  assert.equal(edited.subtasks[2].text,'New modal line');
  await projectControl(projects,'bump','project-a').filter({hasText:'+10'}).click();
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.done===20);
  const input=projectControl(projects,'setInput','project-a');
  await input.fill('46');
  await input.press('Tab');
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.done===46);
  await projectControl(projects,'toggle','project-a').click();
  const note=projectControl(projects,'notes','project-a');
  await note.fill('Synthetic Project note on blur');
  await note.press('Tab');
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.notes==='Synthetic Project note on blur');
  const sub=projectControl(projects,'editSubText','project-a').and(projects.locator('[data-subid="sub-b"]'));
  await sub.fill('First proven edit');
  await sub.fill('Final proven edit');
  await sub.press('Tab');
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.subtasks.find(s=>s.id==='sub-b')?.text==='Final proven edit');
  const checkbox=projectControl(projects,'toggleSub','project-a').and(projects.locator('[data-subid="sub-b"]'));
  await checkbox.click();
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.subtasks.find(s=>s.id==='sub-b')?.done);
  await projectControl(projects,'newSubText','project-a').fill('Added inline');
  await projectControl(projects,'addSub','project-a').click();
  await projects.waitForFunction(()=>state.projects.find(p=>p.id==='project-a')?.subtasks.some(s=>s.text==='Added inline'));
  const added=projectOf(await readProjects(projects),'project-a').subtasks.find(s=>s.text==='Added inline');
  await projectControl(projects,'delSub','project-a').and(projects.locator('[data-subid="'+added.id+'"]')).click();
  await projects.waitForFunction(id=>!state.projects.find(p=>p.id==='project-a')?.subtasks.some(s=>s.id===id),added.id);
  await addProject(projects,'Synthetic Duplicate Name');
  await addProject(projects,'Synthetic Duplicate Name');
  const preDelete=await readProjects(projects);
  const duplicates=preDelete.payload.filter(p=>p.name==='Synthetic Duplicate Name');
  assert.equal(new Set(duplicates.map(p=>p.id)).size,2);
  await editProject(projects,duplicates[0].id);
  allowRecoveryDialogs(projects);
  await projects.locator('#deleteBtn').click();
  await projects.locator('#modal').waitFor({state:'hidden'});
  const saved=await readProjects(projects);
  assert.deepEqual(saved.payload.map(p=>p.id),[duplicates[1].id,'project-b','project-a']);
  await projects.locator('#sortSelect').selectOption('name_asc');
  assert.deepEqual(await readProjects(projects),saved,'view sort leaves stored order alone');
  await assert.rejects(projects.evaluate(()=>localStorage.setItem('tp_projects_v1','[]')),/verified detached rollback/);
  assert.equal(await projects.evaluate(()=>localStorage.getItem('tp_projects_v1')),JSON.stringify(projectsSeed));
  assert.deepEqual(await readToday(page),todayBefore);
  assert.deepEqual((await owned(page)).tasks,tasksBefore);
  const afterRestart=await openScoringPage(await profile.restart(),'projects.html');
  await afterRestart.getByText('Synthetic Renamed Project',{exact:true}).waitFor();
  assert.deepEqual(await readProjects(afterRestart),saved);
  allowRecoveryDialogs(afterRestart);
  await projectControl(afterRestart,'toggle','project-a').click();
  await projectControl(afterRestart,'delete','project-a').click();
  await projectControl(afterRestart,'edit','project-a').waitFor({state:'detached'});
  assert.equal(projectOf(await readProjects(afterRestart),'project-a'),undefined);
  const restartedHome=await openScoringPage(afterRestart.context(),'index.html');
  assert.deepEqual((await owned(restartedHome)).tasks,tasksBefore,'deleting a Project preserves its linked Task and metadata');
  await afterRestart.goto(origin+prefix+'today.html');
  assert.deepEqual((await readToday(afterRestart)).payload,todayBefore.payload);
});

function appendProject(page,basis,request,row){
  return page.evaluate(([basis,request,row])=>TaskPointsStateRuntimeV2.commitIsolatedProjectsCollection(
    projects=>projects.unshift(row),basis,request),[basis,request,row]);
}
const projectRequest=(page,row)=>page.evaluate(row=>({id:crypto.randomUUID(),action:['create',row]}),row);

test('M04 competing Projects tabs refuse stale modal edits, abort quota writes and verify exact retries after restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,projectsSeed});
  await admitCollection(page);
  const left=await openScoringPage(context,'projects.html'),right=await openScoringPage(context,'projects.html');
  await editProject(left,'project-a');
  await editProject(right,'project-a');
  await left.locator('#projName').fill('Synthetic winner');
  await saveProjectModal(left);
  const alerts=[];
  allowRecoveryDialogs(right,alerts);
  await right.locator('#projNotes').fill('Synthetic uncommitted stale draft');
  await right.locator('#saveBtn').click();
  await right.waitForFunction(()=>document.querySelector('#saveBtn').disabled===false);
  assert.ok(alerts.some(value=>value.includes('could not be verified')),alerts.join('\n'));
  assert.equal(await right.locator('#projNotes').inputValue(),'Synthetic uncommitted stale draft');
  assert.equal(projectOf(await readProjects(left),'project-a').notes,'Alpha notes');
  const basis=(await readProjects(left)).basis;
  const row={id:'new-proof',name:'Synthetic lost response'};
  const request=await projectRequest(left,row);
  await left.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-projects-change') throw new DOMException('Synthetic Projects quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.restoreProjectsAdd=()=>{IDBObjectStore.prototype.add=add;};
  });
  await assert.rejects(appendProject(left,basis,request,row),/Synthetic Projects quota/);
  assert.deepEqual((await readProjects(left)).basis,basis);
  assert.equal(projectOf(await readProjects(left),row.id),undefined);
  await left.evaluate(()=>restoreProjectsAdd());
  await left.evaluate(([basis,request,row])=>{window.lostProjectsResponse=TaskPointsStateRuntimeV2.commitIsolatedProjectsCollection(
    projects=>projects.unshift(row),basis,request);},[basis,request,row]);
  await right.waitForFunction(id=>state.projects.some(row=>row.id===id),row.id);
  const restarted=await openScoringPage(await profile.restart(),'projects.html');
  const result=await appendProject(restarted,basis,request,row);
  assert.equal(result.receipt.actionId,request.id);
  assert.equal(result.payload.filter(p=>p.id===row.id).length,1);
  await assert.rejects(appendProject(restarted,basis,{...request,action:['different']},row),/owned_projects_action_conflict/);
  const latest=(await readProjects(restarted)).basis;
  await restarted.evaluate(([basis,id])=>TaskPointsStateRuntimeV2.commitIsolatedProjectsCollection(
    projects=>projects.splice(projects.findIndex(p=>p.id===id),1),basis,{id:crypto.randomUUID(),action:['delete',id]}),[latest,row.id]);
  await assert.rejects(appendProject(restarted,(await readProjects(restarted)).basis,await projectRequest(restarted,row),row),/owned_projects_retired_id/);
});

test('M04 full-profile JSON and ZIP, native backup and Reset All carry Projects with Today and recover after interruption',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed(),projectsSeed});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const projects=await openScoringPage(context,'projects.html');
  await projects.setViewportSize({width:390,height:844});
  await projectControl(projects,'edit','project-a').waitFor();
  await addProject(projects,'Synthetic archived Project');
  const saved=await readProjects(projects);
  const today=await readToday(page);
  await settleRollbackSourceMirror(page);
  const exportReports=[];
  allowRecoveryDialogs(projects,exportReports);
  const exportControl=projects.locator('[data-export-button]');
  await exportControl.waitFor();
  const fromProjects=await readCollectionDownload(projects,exportControl)
    .catch(error=>assert.fail([error.message,...exportReports].join('\n')));
  assert.deepEqual(fromProjects.snapshot.projects,saved.payload);
  assert.ok(fromProjects.projectsAuthority);
  const loader=await rollbackLoader(context);
  await loader.evaluate(()=>{
    const core=TaskPointsCore;
    const state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'M04 synthetic rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await loader.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const backup=await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('rolling:latest'));
  assert.equal(backup.nativeSource.kind,'rolling');
  assert.deepEqual(backup.snapshot.projects,saved.payload);
  assert.equal(backup.projectsAuthority.rows.length,3);
  assert.ok(backup.todayAuthority);
  await addProject(projects,'Synthetic Project after archive');
  const stale=(await readProjects(projects)).basis;
  const action=await loader.evaluate(checksum=>TaskPointsStateRuntimeV2.startIsolatedNativeProfileRecovery('rolling:latest',checksum),backup.checksum);
  await loader.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-projects-change') throw new DOMException('Interrupted Projects transition','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(fullProfileResume(loader,action),/Interrupted Projects transition/);
  await assert.rejects(readProjects(projects),/recover/);
  const resumedContext=await profile.restart();
  const reopened=await rollbackLoader(resumedContext);
  assert.equal((await fullProfileResume(reopened,action)).confirmedDurable,true);
  assert.equal((await fullProfileResume(reopened,action)).replayed,true);
  const restored=await openScoringPage(resumedContext,'projects.html');
  await restored.getByText('Synthetic archived Project',{exact:true}).waitFor();
  assert.deepEqual((await readProjects(restored)).payload,saved.payload);
  assert.notEqual((await readProjects(restored)).basis.generation,stale.generation);
  assert.deepEqual(await profileImage(reopened),[0,17,254,255]);
  const freshHome=await openScoringPage(resumedContext,'index.html');
  assert.deepEqual((await readToday(freshHome)).payload,today.payload);
  await settleRollbackSourceMirror(freshHome);
  const json=await freshHome.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  assert.deepEqual(json.expected.projects,saved.payload);
  const zip=await freshHome.evaluate(async backup=>Array.from(new Uint8Array(await (await buildZipBlobFallback([
    {path:'checkpoint.json',blob:new Blob([JSON.stringify(backup)])}
  ])).arrayBuffer())),json);
  await addProject(restored,'Synthetic ZIP import removes this');
  const settings=await openScoringPage(resumedContext,'settings.html');
  allowRecoveryDialogs(settings);
  await settings.locator('#settingsImportInput').setInputFiles({name:'checkpoint.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await settings.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
  await restored.getByText('Synthetic ZIP import removes this',{exact:true}).waitFor({state:'hidden'});
  assert.deepEqual((await readProjects(restored)).payload,saved.payload);
  const jsonHome=await openScoringPage(resumedContext,'index.html');
  await settleRollbackSourceMirror(jsonHome);
  const secondJson=await jsonHome.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  await assert.rejects(fullProfileWrite(restored,'restore-full-profile',secondJson),/profile_recovery_request_stale/);
  const jsonProjects=await openScoringPage(resumedContext,'projects.html');
  await jsonProjects.setViewportSize({width:390,height:844});
  await addProject(jsonProjects,'Synthetic JSON import removes this');
  const importReports=[];
  allowRecoveryDialogs(jsonProjects,importReports);
  await jsonProjects.locator('[data-import-input]').setInputFiles({name:'checkpoint.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(secondJson))});
  await jsonProjects.waitForURL(/rollback\.html\?profile=/)
    .catch(error=>assert.fail([error.message,...importReports].join('\n')));
  await fullProfileStatus(jsonProjects).getByText('Full profile verified.').waitFor()
    .catch(async error=>{throw Error(await fullProfileStatus(jsonProjects).innerText(),{cause:error});});
  const afterJson=await openScoringPage(resumedContext,'projects.html');
  assert.deepEqual((await readProjects(afterJson)).payload,saved.payload);
  const finalHome=await openScoringPage(resumedContext,'index.html');
  const reset=await fullProfileWrite(finalHome,'reset-full-profile');
  assert.equal((await fullProfileResume(settings,reset)).confirmedDurable,true);
  assert.deepEqual((await readProjects(afterJson)).payload,[]);
  assert.equal((await readProjects(afterJson)).present,false);
  assert.equal((await readToday(finalHome)).present,false);
});

test('M04 frozen detached V1 Projects changes survive authorized readmission and preserve deletion lineage',async t=>{
  const third={id:'project-c',name:'Synthetic deletable during V1'};
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,projectsSeed:[...projectsSeed,third]});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const projects=await openScoringPage(context,'projects.html');
  await projectControl(projects,'edit','project-a').waitFor();
  await editProject(projects,'project-b');
  allowRecoveryDialogs(projects);
  await projects.locator('#deleteBtn').click();
  await projects.locator('#modal').waitFor({state:'hidden'});
  await settleRollbackSourceMirror(page);
  const checkpoint=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const loader=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(loader,checkpoint);
  const legacy=await openScoringPage(destination.context,'projects.html');
  await editProject(legacy,'project-a');
  await legacy.locator('#projNotes').fill('Synthetic detached V1 changes');
  await legacy.locator('#projSubtasks').fill('Move me\nKeep me');
  await saveProjectModal(legacy);
  await addProject(legacy,'Synthetic detached V1 creation');
  allowRecoveryDialogs(legacy);
  await editProject(legacy,third.id);
  await legacy.locator('#deleteBtn').click();
  await legacy.locator('#modal').waitFor({state:'hidden'});
  const expected=await legacy.evaluate(()=>JSON.parse(localStorage.getItem('tp_projects_v1')));
  const code=await loader.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),checkpoint);
  const grant=await page.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  const readmit=loader=>loader.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[checkpoint,grant]);
  assert.equal((await readmit(loader)).confirmedDurable,true);
  assert.equal((await readmit(loader)).confirmedDurable,true);
  const revived=await openScoringPage(await destination.restart(),'projects.html');
  await revived.getByText('Synthetic detached V1 creation',{exact:true}).waitFor();
  const read=await readProjects(revived);
  assert.deepEqual(read.payload,expected);
  assert.deepEqual(projectOf(read,'project-a').subtasks,projectsSeed[1].subtasks.slice().reverse());
  assert.deepEqual(await profileImage(revived),[0,17,254,255]);
  await assert.rejects(appendProject(revived,read.basis,await projectRequest(revived,projectsSeed[0]),projectsSeed[0]),/owned_projects_retired_id/);
  await assert.rejects(appendProject(revived,read.basis,await projectRequest(revived,third),third),/owned_projects_retired_id/);
});

test('M04 preserves malformed source and the ordinary V1 Projects controls retain their storage path',async t=>{
  const malformed=[{id:'x',name:'Synthetic bad first'},{id:'x',name:'Synthetic duplicate ID'}];
  const held=await stageTaskCollection(t,undefined,{resettable:true,projectsSeed:malformed});
  await assert.rejects(admitCollection(held.page),/owned_projects_record_unverified/);
  assert.equal(await held.page.evaluate(()=>localStorage.getItem('tp_projects_v1')),JSON.stringify(malformed));
  const control=await fixture(t);
  const projects=await openScoringPage(control.context,'projects.html');
  await addProject(projects,'Synthetic ordinary V1 Project');
  await projects.reload();
  await projects.getByText('Synthetic ordinary V1 Project',{exact:true}).waitFor();
  const raw=await projects.evaluate(()=>JSON.parse(localStorage.getItem('tp_projects_v1')));
  assert.equal(raw[0].name,'Synthetic ordinary V1 Project');
  assert.equal(raw[1].unknown,'keep');
  assert.equal(await projects.evaluate(()=>document.querySelector('#projectStorageStatus').hidden),true);
});

const notesSeed={snapshot:'Synthetic longer stale snapshot that must not win',cache:'  # Synthetic dirty note\n\n- café 📝  \n',
  dirty:'1',authority:'1'};
const notesProof=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNotesCollection());
const notesDrafts=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.listIsolatedNotesDrafts());
const notesEditor=page=>page.locator('#notesInput');
function waitNotes(page,text){
  return page.waitForFunction(text=>document.querySelector('#notesStatus').textContent===text,text);
}
async function editNotes(page,text){
  await notesEditor(page).fill(text);
  await notesEditor(page).press('Tab');
  await waitNotes(page,'Saved');
  assert.equal((await notesProof(page)).text,text);
}
async function openOwnedNotes(context){
  const page=await openScoringPage(context,'notes.html');
  await page.locator('#notesInput:enabled').waitFor();
  return page;
}

test('M05 Notes selects a dirty V1 cache, commits real rapid typing and clearing, and preserves other writers across restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed(),projectsSeed,notesSeed});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const homeState=(await owned(page)).tasks;
  const todayBefore=(await readToday(page)).payload, projectsBefore=(await readProjects(page)).payload;
  const left=await openOwnedNotes(context),right=await openOwnedNotes(context);
  assert.equal(await notesEditor(left).inputValue(),notesSeed.cache);
  const initial=await notesProof(left);
  assert.equal(initial.payload.dirtyRaw,'1');
  assert.equal(initial.payload.stateNotes,notesSeed.snapshot);
  await notesEditor(left).fill('New synthetic ');
  await notesEditor(left).pressSequentially('V2 note');
  const expected='New synthetic V2 note';
  await waitNotes(left,'Saved');
  assert.equal((await notesProof(left)).text,expected);
  await right.waitForFunction(text=>document.querySelector('#notesInput').value===text,expected);
  assert.equal((await notesDrafts(left)).length,0);
  await right.locator('#moodNotesTab').click();
  await right.getByText('No mood notes yet.').waitFor();
  await right.locator('#generalNotesTab').click();
  const beforeNavigation='Synthetic change immediately before leaving Notes';
  await notesEditor(left).fill(beforeNavigation);
  await left.goto(origin+prefix+'index.html');
  await left.goto(origin+prefix+'notes.html');
  await left.waitForFunction(text=>document.querySelector('#notesInput').value===text
    && document.querySelector('#notesStatus').textContent==='Saved',beforeNavigation);
  assert.equal((await notesProof(left)).text,beforeNavigation);
  await editNotes(left,'');
  await page.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>TaskPointsCore.saveStateSnapshot({
    ...TaskPointsCore.readTaskPointsStoredState(),notes:'obsolete Home notes',syntheticNotesUnrelated:'keep'
  },{immediateWrite:true})));
  const settings=await openScoringPage(context,'settings.html');
  await settings.evaluate(()=>TaskPointsCore.runWithVerifiedTaskScoring(()=>TaskPointsCore.saveStateSnapshot({
    ...TaskPointsCore.readTaskPointsStoredState(),notes:'obsolete Settings notes',syntheticSettingsUnrelated:'keep'
  },{immediateWrite:true})));
  assert.equal((await notesProof(right)).text,'');
  assert.deepEqual((await owned(page)).tasks,homeState);
  assert.deepEqual((await readToday(page)).payload,todayBefore);
  assert.deepEqual((await readProjects(page)).payload,projectsBefore);
  assert.equal(await left.evaluate(()=>localStorage.getItem('taskpoints_notes_v1')),notesSeed.cache);
  assert.equal(await left.evaluate(()=>localStorage.getItem('taskpoints_notes_dirty_v1')),'1');
  await assert.rejects(left.evaluate(()=>localStorage.setItem('taskpoints_notes_v1','raw stale alias')),/verified detached rollback/);
  const reopened=await openOwnedNotes(await profile.restart());
  assert.equal(await notesEditor(reopened).inputValue(),'');
  assert.equal((await notesProof(reopened)).text,'');
});

test('M05 failed or interrupted Notes commits keep the latest draft recoverable without claiming success',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,notesSeed});
  await admitCollection(page);
  const notes=await openOwnedNotes(context);
  const original=await notesProof(notes);
  await notes.evaluate(()=>{window.failNotesDraft=true;});
  await notesEditor(notes).fill('Unstaged synthetic text');
  await waitNotes(notes,'Latest edit is only on this page. Copy it or retry before closing.');
  assert.deepEqual(await notesDrafts(notes),[]);
  assert.deepEqual(await notesProof(notes),original);
  await notes.evaluate(()=>{window.failNotesDraft=false;});
  await notes.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-notes-change') throw new DOMException('Synthetic Notes receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await notesEditor(notes).fill('Synthetic draft survives quota and immediate page closure.\n');
  await notesEditor(notes).press('Tab');
  await waitNotes(notes,'Draft stored. Save could not be verified.');
  const [draft]=await notesDrafts(notes);
  assert.ok(draft);
  assert.deepEqual(await notesProof(notes),original);
  await assert.rejects(page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true)),/owned_notes_pending_drafts_require_review/);
  await notes.close();
  const reopened=await openOwnedNotes(await profile.restart());
  await waitNotes(reopened,'Saved');
  assert.equal((await notesProof(reopened)).text,draft.text);
  assert.equal((await notesDrafts(reopened)).length,0);
  const replay=await reopened.evaluate(draft=>TaskPointsStateRuntimeV2.commitIsolatedNotesDraft(draft),draft);
  assert.equal(replay.receipt.actionId,draft.id);
  assert.equal(replay.basis.revision,original.basis.revision+1);
  await assert.rejects(reopened.evaluate(draft=>TaskPointsStateRuntimeV2.commitIsolatedNotesDraft({...draft,text:'changed retry'}),draft),/owned_notes_action_conflict/);
});

test('M05 competing Notes tabs preserve the stale draft until explicit review and reject ordinary storage aliases',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,notesSeed});
  await admitCollection(page);
  const left=await openOwnedNotes(context),right=await openOwnedNotes(context);
  const rightInput=notesEditor(right);
  await right.clock.install({time:new Date(quietDate+'T17:00:00Z')});
  await right.clock.pauseAt(new Date(quietDate+'T17:00:01Z'));
  await rightInput.fill('Synthetic losing draft');
  await editNotes(left,'Synthetic winning edit');
  await rightInput.press('Tab');
  await waitNotes(right,'Another tab changed Notes. Your draft is preserved for review.');
  assert.equal((await notesProof(left)).text,'Synthetic winning edit');
  assert.equal(await rightInput.inputValue(),'Synthetic losing draft');
  assert.equal((await notesDrafts(right))[0].text,'Synthetic losing draft');
  allowRecoveryDialogs(right);
  await right.getByRole('button',{name:'Apply draft to latest notes'}).click();
  await waitNotes(right,'Saved');
  assert.equal((await notesProof(left)).text,'Synthetic losing draft');
  assert.deepEqual(await notesDrafts(right),[]);
});

test('M05 verified Notes survives full-profile JSON/ZIP, interrupted native recovery, Reset All and authorized detached V1 readmission',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,todaySeed:m03TodaySeed(),projectsSeed,notesSeed});
  await admitCollection(page);
  const notes=await openOwnedNotes(context);
  await notes.setViewportSize({width:390,height:844});
  await editNotes(notes,'Synthetic saved for full-profile recovery\n  preserve spacing');
  await settleRollbackSourceMirror(page);
  const archived=await readCollectionDownload(notes,notes.locator('[data-export-button]'));
  assert.equal(archived.profileRecoveryVersion,1);
  assert.ok(archived.notesAuthority);
  assert.equal(archived.snapshot.notes,(await notesProof(notes)).text);
  const oldBasis=(await notesProof(notes)).basis;
  const loader=await rollbackLoader(context);
  await loader.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'M05 synthetic rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await loader.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const native=await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('rolling:latest'));
  assert.equal(native.snapshot.notes,archived.snapshot.notes);
  await editNotes(notes,'Synthetic post-backup Notes');
  const restore=await loader.evaluate(checksum=>TaskPointsStateRuntimeV2.startIsolatedNativeProfileRecovery('rolling:latest',checksum),native.checksum);
  await loader.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (row?.type==='isolated-notes-change') throw new DOMException('Interrupted Notes transition','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(fullProfileResume(loader,restore),/Interrupted Notes transition/);
  const resumedContext=await profile.restart();
  const reopened=await rollbackLoader(resumedContext);
  assert.equal((await fullProfileResume(reopened,restore)).confirmedDurable,true);
  const restored=await openOwnedNotes(resumedContext);
  assert.equal(await notesEditor(restored).inputValue(),archived.snapshot.notes);
  assert.notEqual((await notesProof(restored)).basis.generation,oldBasis.generation);
  const home=await openScoringPage(resumedContext,'index.html');
  await settleRollbackSourceMirror(home);
  const json=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const zip=await home.evaluate(async json=>Array.from(new Uint8Array(await (await buildZipBlobFallback([
    {path:'checkpoint.json',blob:new Blob([JSON.stringify(json)])}
  ])).arrayBuffer())),json);
  await editNotes(restored,'Synthetic ZIP replaces this');
  const settings=await openScoringPage(resumedContext,'settings.html');
  allowRecoveryDialogs(settings);
  await settings.locator('#settingsImportInput').setInputFiles({name:'notes-checkpoint.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
  await settings.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
  const importHome=await openScoringPage(resumedContext,'index.html');
  assert.equal((await notesProof(importHome)).text,archived.snapshot.notes);
  await settleRollbackSourceMirror(importHome);
  const archivedJson=await importHome.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
  const importNotes=await openOwnedNotes(resumedContext);
  await importNotes.setViewportSize({width:390,height:844});
  await editNotes(importNotes,'Synthetic JSON replaces this');
  allowRecoveryDialogs(importNotes);
  await importNotes.locator('[data-import-input]').setInputFiles({name:'notes-checkpoint.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archivedJson))});
  await importNotes.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(importNotes).getByText('Full profile verified.').waitFor();
  const source=await openScoringPage(resumedContext,'index.html');
  assert.equal((await notesProof(source)).text,archived.snapshot.notes);
  await settleRollbackSourceMirror(source);
  const checkpoint=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const target=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(target,checkpoint);
  const legacy=await openOwnedNotes(destination.context);
  assert.equal(await notesEditor(legacy).inputValue(),archived.snapshot.notes);
  await editNotes(legacy,'Synthetic detached edit that survives readmission');
  const code=await target.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),checkpoint);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  const readmit=await target.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[checkpoint,grant]);
  assert.equal(readmit.confirmedDurable,true);
  const successor=await openScoringPage(await destination.restart(),'index.html');
  await waitCollectionHome(successor);
  assert.equal((await notesProof(successor)).text,'Synthetic detached edit that survives readmission');
  assert.deepEqual(await profileImage(successor),[0,17,254,255]);
  await settleRollbackSourceMirror(successor);
  const reset=await fullProfileWrite(successor,'reset-full-profile');
  const resetLoader=await rollbackLoader(successor.context());
  assert.equal((await fullProfileResume(resetLoader,reset)).confirmedDurable,true);
  const empty=await openOwnedNotes(successor.context());
  assert.equal((await notesProof(empty)).text,'');
  assert.equal((await notesProof(empty)).present,false);
});

test('M05 malformed Notes source is held and Notes still writes normally with the experiment disabled',async t=>{
  const malformed={...notesSeed,cache:null};
  const held=await stageTaskCollection(t,undefined,{resettable:true,notesSeed:malformed});
  await assert.rejects(admitCollection(held.page),/owned_notes_source_unverified/);
  assert.equal(await held.page.evaluate(()=>localStorage.getItem('taskpoints_notes_dirty_v1')),'1');
  const {context}=await fixture(t);
  const ordinary=await openScoringPage(context,'notes.html');
  await notesEditor(ordinary).fill('Synthetic ordinary V1 Notes');
  await notesEditor(ordinary).press('Tab');
  assert.equal(await ordinary.evaluate(()=>localStorage.getItem('taskpoints_notes_v1')),'Synthetic ordinary V1 Notes');
  await ordinary.reload();
  assert.equal(await notesEditor(ordinary).inputValue(),'Synthetic ordinary V1 Notes');
});

test('M05 real Settings Notes recovery appends and replaces after verification while preserving the original source',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,notesSeed});
  await admitCollection(page);
  const settings=await openScoringPage(context,'settings.html');
  const source='Recovered synthetic Notes\nwith spacing.  ';
  const errors=[];
  settings.on('pageerror',error=>errors.push(error.message));
  await settings.evaluate(value=>localStorage.setItem('synthetic_notes_recovery_source',value),source);
  await settings.locator('#notesRecoverySection > summary').click();
  await settings.locator('#notesRecoveryScanBtn').click();
  await settings.locator('#notesRecoveryOutput label').filter({hasText:'Key: synthetic_notes_recovery_source'})
    .locator('input[name="notesRecoveryCandidate"]').check().catch(async error=>{
      const status=await settings.locator('#notesRecoveryStatus').textContent();
      assert.fail([error.message,status,...errors].join('\n'));
    });
  const reports=[];
  let promptChoice='replace';
  settings.removeAllListeners('dialog');
  settings.on('dialog',dialog=>{
    reports.push(dialog.message());
    return dialog.accept(dialog.type()==='prompt' ? promptChoice : undefined);
  });
  const notes=await openOwnedNotes(context);
  await settings.locator('#notesRecoveryAppendBtn').click();
  await notes.waitForFunction(value=>document.querySelector('#notesInput').value.includes(value),source);
  assert.match((await notesProof(notes)).text,/Recovered notes from synthetic_notes_recovery_source/);
  await settings.locator('#notesRecoveryRestoreBtn').click();
  await notes.waitForFunction(value=>document.querySelector('#notesInput').value===value,source);
  assert.equal((await notesProof(notes)).text,source);
  assert.equal(await settings.evaluate(()=>localStorage.getItem('synthetic_notes_recovery_source')),source);
  assert.equal(reports.filter(message=>message==='Notes restored and verified.').length,2);
  promptChoice='append';
  const backup={tasks:[],completions:[],notes:'Synthetic Notes from the Settings merge control'};
  await settings.locator('#settingsMergeBackupInput').setInputFiles({name:'notes-merge.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  const merged=source+'\n\n'+backup.notes;
  await notes.waitForFunction(text=>document.querySelector('#notesInput').value===text,merged);
  assert.equal((await notesProof(notes)).text,merged);
});

test('M05 Mood Notes reads verified completion history without changing General Notes',async t=>{
  const report='Synthetic Mood Note from a verified reward';
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,notesSeed:{...notesSeed,moodNote:report}});
  await admitCollection(page);
  assert.equal((await verifiedRewards(page)).find(row=>row.id==='owned-mood-notes')?.moodNotes,report);
  const notes=await openOwnedNotes(context);
  await notes.locator('#moodNotesTab').click();
  await notes.locator('#moodNotesList').filter({hasText:report}).waitFor();
  assert.equal((await notesProof(notes)).text,notesSeed.cache);
});

test('November sync Remove Date uses the real swipe calendar and ordinary V1 Task journal',async t=>{
  const {page}=await fixture(t);
  await page.setViewportSize({width:390,height:844});
  await waitHome(page);
  await swipeSchedule(page,'t1');
  await calendar(page).locator('[data-task-reschedule-action="remove-date"]').click();
  await page.getByText('✓ Date removed!',{exact:true}).waitFor();
  const task=await backingTask(page);
  assert.equal(task.dueDateISO,null);
  assert.equal(task.originalDueDateISO,oldDate);
  assert.equal(task.postponedDays ?? 0,0);
  assert.equal(await page.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.tasks.find(row=>row.id==='t1')?.dueDateISO),null);
});

test('November sync Remove Date keeps verified V2 ownership, counters and earned history after restart',async t=>{
  const profile=await completionProfile(t);
  const {page}=await seedTrash(t,profile.context,{create:true,recurrence:{mode:'weekly'}});
  await page.setViewportSize({width:390,height:844});
  const initial=await trashedTask(page,'t1');
  const history=await verifiedRewards(page), legacy=await backingTask(page);
  await swipeSchedule(page,'t1');
  const remove=()=>calendar(page).locator('[data-task-reschedule-action="remove-date"]').click();
  const result=await scheduleOutcome(page,remove);
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.receipts[0].intent.choice.date,null);
  const expected={...initial,dueDateISO:null,originalDueDateISO:initial.originalDueDateISO || initial.dueDateISO,
    updatedAtISO:result.receipts[0].committedAtISO};
  assert.deepEqual(result.receipts[0].after,expected);
  await page.getByText('✓ Date removed!',{exact:true}).waitFor();
  assert.deepEqual(await verifiedRewards(page),history);
  assert.deepEqual(await backingTask(page),legacy);
  await calendar(page).waitFor({state:'hidden'});
  await swipeSchedule(page,'t1');
  assert.equal((await scheduleOutcome(page,remove)).unchanged,true);
  assert.equal((await scheduleReceipts(page)).filter(row=>row.intent.choice.kind==='swipe-date').length,1);
  const reopened=await openScoringPage(await profile.restart(),'index.html');
  assert.deepEqual(await trashedTask(reopened,'t1'),expected);
});

test('November sync Audit includes pending score entries and owned V2 rewards without copying them to the legacy snapshot',async t=>{
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true});
  await admitCollection(page);
  await page.reload();
  await waitCollectionHome(page);
  const intent=await page.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCompletion('home','alpha'));
  const {receipt}=await commitCompletion(page,intent);
  assert.equal(receipt.completion.points,5);
  const audit=await openScoringPage(context,'audit.html');
  await audit.waitForFunction(()=>!window.__taskpointsAuditRunning);
  await audit.locator('#auditDate').fill(quietDate);
  await audit.evaluate(()=>{
    const core=window.TaskPointsCore;
    core.journalTaskMutation({completionUpsert:{id:'synthetic-audit-pending',title:'Synthetic pending Audit score',
      points:2.5,completedAtISO:'2026-11-18T17:00:00.000Z'}});
    window.__taskpointsAuditReport=null;
  });
  await audit.locator('#runAuditBtn').click();
  await audit.waitForFunction(day=>!window.__taskpointsAuditRunning && window.__taskpointsAuditReport?.dateKey===day,quietDate);
  const report=await audit.evaluate(()=>window.__taskpointsAuditReport);
  assert.equal(report.totals.total,7.5);
  const stored=await canonicalSnapshot(audit);
  assert.equal(stored.completions.some(row=>row.id===receipt.completion.id),false);
  assert.equal(stored.completions.some(row=>row.id==='synthetic-audit-pending'),false);
  assert.equal(await audit.evaluate(()=>TaskPointsCore.readPendingTaskMutations().record.completionUpserts
    .filter(row=>row.id==='synthetic-audit-pending').length),1);
});

const gameGallery='taskpoints_gallery_columns';
const gameSort='taskpoints_player_sort_mode';
const gameGroup='taskpoints_group_active_players';
const gamePreferenceSeed={
  [gameGallery]:JSON.stringify({portrait:2,landscape:4,futurePreference:{keep:'synthetic'}}),
  [gameSort]:'pid-desc'
};
const gamePreferenceProof=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedGamePreferences());
const gamePreferenceWrite=(page,basis,request)=>page.evaluate(([basis,request])=>
  TaskPointsStateRuntimeV2.commitIsolatedGamePreference(basis,request),[basis,request]);
const requestGamePreference=(page,key,value)=>page.evaluate(([key,value])=>
  ({id:crypto.randomUUID(),action:['game-preference',key,value]}),[key,value]);
const legacyGamePreferences=page=>page.evaluate(keys=>
  Object.fromEntries(keys.map(key=>[key,localStorage.getItem(key)])),[gameGallery,gameSort,gameGroup]);
const gamePreferenceRevision=(page,revision)=>page.waitForFunction(async revision=>
  (await TaskPointsStateRuntimeV2.readIsolatedGamePreferences()).basis.revision===revision
    && !document.querySelector('#playerSort')?.disabled,revision);

test('M06 Game preferences use the real controls, keep legacy bytes and preserve unknown options across restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gamePreferences:gamePreferenceSeed});
  await admitCollection(page);
  const game=await openScoringPage(context,'game.html');
  await game.setViewportSize({width:390,height:844});
  await gamePreferenceRevision(game,0);
  assert.deepEqual((await gamePreferenceProof(game)).payload,gamePreferenceSeed);
  const original=await legacyGamePreferences(game);
  const before=await canonicalSnapshot(game);
  assert.equal(await game.locator('#playerSort').inputValue(),'pid-desc');
  await game.locator('#playerSort').selectOption('name-desc');
  await gamePreferenceRevision(game,1);
  await game.locator('#groupActiveToggle').click();
  await gamePreferenceRevision(game,2);
  assert.equal(await game.locator('#groupActiveToggle').isChecked(),true);
  await game.locator('#galleryColumnsSelect').selectOption('3');
  await gamePreferenceRevision(game,3);
  await game.setViewportSize({width:600,height:390});
  await game.locator('#galleryColumnsSelect').getByText('4 cols',{exact:true}).waitFor({state:'attached'});
  await game.locator('#galleryColumnsSelect').selectOption('3');
  await gamePreferenceRevision(game,4);
  const expected={
    [gameGallery]:JSON.stringify({portrait:3,landscape:3,futurePreference:{keep:'synthetic'}}),
    [gameSort]:'name-desc',[gameGroup]:'true'
  };
  assert.deepEqual((await gamePreferenceProof(game)).payload,expected);
  const unrelated=['players','matchups','schedule','gameHistory','opponentDripSchedules','seasonHistory','goldLedger','goldEconomy'];
  const after=await canonicalSnapshot(game);
  for (const key of unrelated) assert.deepEqual(after[key],before[key],key);
  assert.deepEqual(await legacyGamePreferences(game),original);
  await assert.rejects(page.evaluate(key=>localStorage.setItem(key,'created-asc'),gameSort),/verified detached rollback/);
  await assert.rejects(page.evaluate(key=>localStorage.removeItem(key),gameGallery),/verified detached rollback/);
  const reopened=await openScoringPage(await profile.restart(),'game.html');
  await reopened.setViewportSize({width:390,height:844});
  await gamePreferenceRevision(reopened,4);
  assert.equal(await reopened.locator('#playerSort').inputValue(),'name-desc');
  assert.equal(await reopened.locator('#groupActiveToggle').isChecked(),true);
  assert.equal(await reopened.locator('#galleryColumnsSelect').inputValue(),'3');
  assert.deepEqual(await profileImage(reopened),[0,17,254,255]);
});

test('M06 Game preferences serialize stale tabs, abort quota and recover an exact receipt after restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{gamePreferences:{}});
  await admitCollection(page);
  const [first,second]=await Promise.all([openScoringPage(context,'game.html'),openScoringPage(context,'game.html')]);
  const {basis,present}=await gamePreferenceProof(first);
  assert.equal(present,false);
  const request=await requestGamePreference(first,gameGroup,true);
  const competing=await requestGamePreference(second,gameSort,'avg-desc');
  await first.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (row?.type==='isolated-gamePreferences-change')
        throw new DOMException('Synthetic preference quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.restorePreferenceAdd=()=>{IDBObjectStore.prototype.add=add;};
  });
  await assert.rejects(gamePreferenceWrite(first,basis,request),/Synthetic preference quota/);
  assert.deepEqual(await gamePreferenceProof(second),{payload:{},basis,present:false});
  await first.evaluate(()=>window.restorePreferenceAdd());
  const race=await Promise.allSettled([
    gamePreferenceWrite(first,basis,request),gamePreferenceWrite(second,basis,competing)
  ]);
  assert.equal(race.filter(result=>result.status==='fulfilled').length,1);
  assert.match(race.find(result=>result.status==='rejected').reason.message,/revision_conflict/);
  const winner=race.findIndex(result=>result.status==='fulfilled');
  const committed=race[winner].value;
  await gamePreferenceRevision([second,first][winner],1);
  const reopened=await openScoringPage(await profile.restart(),'game.html');
  const replay=await gamePreferenceWrite(reopened,basis,[request,competing][winner]);
  assert.deepEqual(replay.receipt,committed.receipt);
  assert.equal(replay.basis.revision,1);
  const identical=await requestGamePreference(reopened,...[request,competing][winner].action.slice(1));
  assert.equal((await gamePreferenceWrite(reopened,replay.basis,identical)).receipt,null);
  await assert.rejects(gamePreferenceWrite(reopened,basis,{...identical,id:replay.receipt.actionId,action:['game-preference',gameSort,'name-asc']}),/action_conflict/);
  await reopened.evaluate(receipt=>new Promise((resolve,reject)=>{
    const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction('mutations','readwrite');
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
      tx.objectStore('mutations').put({...receipt,action:['game-preference','taskpoints_player_sort_mode','name-asc']});
    };
  }),replay.receipt);
  await assert.rejects(gamePreferenceProof(reopened),/receipt_unverified/);
});

test('M06 Game preferences survive native recovery, signed V1 readmission and full-profile Reset All',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gamePreferences:gamePreferenceSeed});
  await admitCollection(page);
  const game=await openScoringPage(context,'game.html');
  await gamePreferenceRevision(game,0);
  await game.locator('#playerSort').selectOption('name-desc');
  await gamePreferenceRevision(game,1);
  const original=await gamePreferenceProof(game);
  await settleRollbackSourceMirror(page);
  const loader=await rollbackLoader(context);
  await loader.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'M06 synthetic rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await loader.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const checkpoint=await loader.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedNativeProfileBackup('rolling:latest'));
  assert.ok(checkpoint.gamePreferencesAuthority);
  await game.locator('#playerSort').selectOption('avg-desc');
  await gamePreferenceRevision(game,2);
  const recovery=await loader.evaluate(checksum=>TaskPointsStateRuntimeV2.startIsolatedNativeProfileRecovery('rolling:latest',checksum),checkpoint.checksum);
  assert.equal((await fullProfileResume(loader,recovery)).confirmedDurable,true);
  const source=await openScoringPage(context,'index.html');
  const recovered=await gamePreferenceProof(source);
  assert.deepEqual(recovered.payload,original.payload);
  assert.notEqual(recovered.basis.generation,original.basis.generation);
  await settleRollbackSourceMirror(source);
  const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const target=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(target,frozen);
  const legacy=await openScoringPage(destination.context,'game.html');
  assert.equal(await legacy.locator('#playerSort').inputValue(),'name-desc');
  assert.equal((await legacyGamePreferences(legacy))[gameGallery],gamePreferenceSeed[gameGallery]);
  await legacy.locator('#playerSort').selectOption('created-asc');
  assert.equal((await legacyGamePreferences(legacy))[gameSort],'created-asc');
  const code=await target.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  const readmit=(checkpoint,grant)=>target.evaluate(([checkpoint,grant])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[checkpoint,grant]);
  assert.equal((await readmit(frozen,grant)).confirmedDurable,true);
  assert.equal((await readmit(frozen,grant)).confirmedDurable,true);
  const successor=await openScoringPage(await destination.restart(),'index.html');
  assert.equal((await gamePreferenceProof(successor)).payload[gameSort],'created-asc');
  assert.deepEqual(await profileImage(successor),[0,17,254,255]);
  await settleRollbackSourceMirror(successor);
  const reset=await fullProfileWrite(successor,'reset-full-profile');
  const resetLoader=await rollbackLoader(successor.context());
  assert.equal((await fullProfileResume(resetLoader,reset)).confirmedDurable,true);
  const empty=await openScoringPage(successor.context(),'game.html');
  assert.equal((await gamePreferenceProof(empty)).present,false);
  assert.deepEqual((await gamePreferenceProof(empty)).payload,{});
});

test('M06 Game preference admission refuses malformed source without deleting it',async t=>{
  const bad={[gameGallery]:'{"portrait":9,"landscape":4}'};
  const {page}=await stageTaskCollection(t,undefined,{gamePreferences:bad});
  await assert.rejects(admitCollection(page),/game_preferences_gallery_value_invalid/);
  assert.equal((await legacyGamePreferences(page))[gameGallery],bad[gameGallery]);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('taskpoints_isolated_task_fixture_v1')).phase),'prepared');
});

test('M06 Game preferences wait for readback and reopen a lost response from JSON and ZIP recovery',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gamePreferences:gamePreferenceSeed});
  await admitCollection(page);
  const game=await openScoringPage(context,'game.html');
  await gamePreferenceRevision(game,0);
  await game.evaluate(()=>{
    const runtime=TaskPointsStateRuntimeV2,commit=runtime.commitIsolatedGamePreference;
    runtime.commitIsolatedGamePreference=async (...args)=>{
      const value=await commit(...args);
      window.interruptedGamePreference={args,receipt:value.receipt};
      throw Error('Synthetic lost preference response');
    };
  });
  await game.locator('#playerSort').selectOption('created-asc');
  await game.waitForFunction(()=>Boolean(window.interruptedGamePreference));
  const {args:[basis,request],receipt}=await game.evaluate(()=>window.interruptedGamePreference);
  const reopenedContext=await profile.restart();
  const reopened=await openScoringPage(reopenedContext,'game.html');
  await gamePreferenceRevision(reopened,1);
  assert.equal(await reopened.locator('#playerSort').inputValue(),'created-asc');
  assert.deepEqual((await gamePreferenceWrite(reopened,basis,request)).receipt,receipt);
  for (const name of ['game.json','game.zip']) {
    const home=await openScoringPage(reopenedContext,'index.html');
    await waitCollectionHome(home);
    await settleRollbackSourceMirror(home);
    const checkpoint=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
    assert.ok(checkpoint.gamePreferencesAuthority.journal.some(row=>row.id===receipt.id));
    const buffer=name.endsWith('.zip') ? Buffer.from(await home.evaluate(async data=>
      Array.from(new Uint8Array(await (await buildZipBlobFallback([
        {path:'checkpoint.json',blob:new Blob([JSON.stringify(data)])}
      ])).arrayBuffer())),checkpoint)) : Buffer.from(JSON.stringify(checkpoint));
    await home.close();
    const game=await openScoringPage(reopenedContext,'game.html');
    await game.locator('#playerSort').selectOption('avg-desc');
    await game.waitForFunction(()=>document.querySelector('#playerSort')?.value==='avg-desc');
    const settings=await openScoringPage(reopenedContext,'settings.html');
    allowRecoveryDialogs(settings);
    await settings.locator('#settingsImportInput').setInputFiles({
      name,mimeType:name.endsWith('.zip')?'application/zip':'application/json',buffer
    });
    await settings.waitForURL(/rollback\.html\?profile=/);
    await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
    const recovered=await openScoringPage(reopenedContext,'game.html');
    assert.equal((await gamePreferenceProof(recovered)).payload[gameSort],'created-asc');
    assert.deepEqual(await profileImage(recovered),[0,17,254,255]);
    await game.close();
    await settings.close();
    await recovered.close();
  }
});

const settledGameId='m06-synthetic-settlement';
const settledDay='2026-11-15';
const settledAt=settledDay+'T18:00:00.000Z';
const settledGameRow={
  id:settledGameId,matchupId:settledGameId,date: settledDay,dateKey:settledDay,
  playerAId:'GP-A',playerBId:'GP-B',scoreA:50,playerAScore:50,scoreB:40,playerBScore:40,
  playerAEffects:{greedRating:100},playerBEffects:{greedRating:50},futureField:{keep:true},
  goldOutcome:{settled:true,tie:false,winnerId:'GP-A',loserId:'GP-B',
    winnerPregameGold:10,loserPregameGold:20,winnerEffectiveGreed:100,theftRate:0.1,
    marginGoldAwarded:1,theftGoldStolen:2,settledAtISO:settledAt}
};
const goldEntry=(id,type,playerId,amount,balanceAfter,extra={})=>({
  id,type,playerId,amount,balanceAfter,dateKey:settledDay,createdAtISO:settledAt,...extra
});
function settlementFixture(){
  return {
    players:[{id:'GP-A',name:'Synthetic Gold Alpha',greed:100,active:true,pid:'',streaky:50},
      {id:'GP-B',name:'Synthetic Gold Beta',greed:50,active:true,pid:'',streaky:50}],
    matchups:[settledGameRow],
    gameHistory:[
      {id:'m06-game-a',date:settledDay,playerId:'GP-A',score:50,unknown:'preserve'},
      {id:'m06-game-b',date:settledDay,playerId:'GP-B',score:40},
      {id:'m06-older-game',date:'2026-11-14',playerId:'GP-B',score:35}
    ],
    schedule:[{date:settledDay,matchups:[settledGameRow],unknownSettings:{keep:true}}],
    opponentDripSchedules:[],currentSeason:null,seasonHistory:[],
    goldEconomy:{version:1,launchDateKey:'2026-11-13',settledMatchupKeys:['id:'+settledGameId],
      ignoredSameDayMatchupKeys:[],settledChampionKeys:[],ignoredChampionKeys:[]},
    goldLedger:[
      goldEntry('m06-open-a','opening_balance','GP-A',10,10,{dateKey:'2026-11-13',createdAtISO:'2026-11-13T12:00:00.000Z'}),
      goldEntry('m06-open-b','opening_balance','GP-B',20,20,{dateKey:'2026-11-13',createdAtISO:'2026-11-13T12:00:00.000Z'}),
      goldEntry('m06-margin-a','matchup_margin','GP-A',1,11,{matchupId:settledGameId,opponentId:'GP-B'}),
      goldEntry('m06-theft-b','matchup_theft','GP-B',-2,18,{matchupId:settledGameId,opponentId:'GP-A'}),
      goldEntry('m06-theft-a','matchup_theft','GP-A',2,13,{matchupId:settledGameId,opponentId:'GP-B'})
    ]
  };
}
async function startSettlementFixture(t,seed=settlementFixture()){
  const profile=await completionProfile(t);
  const f=await stageTaskCollection(t,profile.context,{resettable:true,gamePreferences:gamePreferenceSeed,settlementSeed:seed});
  await admitCollection(f.page);
  const game=await openScoringPage(profile.context,'matchups.html');
  await game.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Beta'}).waitFor({state:'attached'});
  await settleRollbackSourceMirror(game);
  return {...f,profile,game};
}
const savedSettlement=async page=>{
  const profile=await canonicalSnapshot(page);
  return {row:profile.matchups.find(row=>row.id===settledGameId),history:profile.gameHistory,ledger:profile.goldLedger,
    schedule:profile.schedule,players:profile.players,goldEconomy:profile.goldEconomy};
};
const startSettlement=(page,before,scores)=>page.evaluate(([before,scores])=>
  TaskPointsStateRuntimeV2.startIsolatedMatchupSettlement(before.id,before,scores),[before,scores]);
const settlementStatus=page=>fullProfileStatus(page).getByText('Matchup and Gold adjustment verified.');
function verifyFlippedSettlement(before,after,{allowNewToday=false}={}){
  assert.deepEqual([after.row.scoreA,after.row.playerAScore,after.row.scoreB,after.row.playerBScore],[38,38,40,40]);
  assert.equal(after.row.goldOutcome.winnerId,'GP-B');
  assert.deepEqual([after.row.result,after.row.winnerId,after.row.diff],['b-win','GP-B',-2]);
  assert.equal(after.row.goldOutcome.adjustmentRevision,1);
  assert.deepEqual(after.row.futureField,before.row.futureField);
  assert.deepEqual(after.ledger.slice(0,before.ledger.length),before.ledger);
  const additions=after.ledger.slice(before.ledger.length);
  const linked=allowNewToday ? additions.filter(row=>row.matchupId===settledGameId) : additions;
  assert.deepEqual(linked.map(row=>[row.playerId,row.amount,row.balanceAfter]).sort(),
    [['GP-A',-3.5,9.5],['GP-B',2.7,20.7]]);
  assert.equal(new Set(after.ledger.map(row=>row.id)).size,after.ledger.length);
  const beforeIds=new Set(before.history.map(row=>row.id));
  const observed=allowNewToday ? after.history.filter(row=>row.date!==quietDate || beforeIds.has(row.id)) : after.history;
  assert.deepEqual(observed,before.history.map(row=>row.id==='m06-game-a' ? {...row,score:38} : row));
  assert.deepEqual(after.players,before.players);
  if (allowNewToday) {
    assert.ok(before.goldEconomy.settledMatchupKeys.every(key=>after.goldEconomy.settledMatchupKeys.includes(key)));
    assert.equal(after.goldEconomy.launchDateKey,before.goldEconomy.launchDateKey);
  } else assert.deepEqual(after.goldEconomy,before.goldEconomy);
  if (!allowNewToday) {
    const day=after.schedule.find(row=>(row.dateKey || row.date)===settledDay);
    const scheduled=day?.matchups.find(row=>row.id===settledGameId);
    assert.equal(scheduled?.goldOutcome?.winnerId,'GP-B');
    assert.equal(scheduled.playerAScore,38);
    assert.deepEqual(day.unknownSettings,before.schedule[0].unknownSettings);
  }
}

test('M06 settlement flips an actual historical Matchups edit and payout exactly once with a detached rollback',async t=>{
  const {page,context,game}=await startSettlementFixture(t);
  const before=await savedSettlement(game);
  game.removeAllListeners('dialog');
  let prompts=0;
  game.on('dialog',dialog=>dialog.type()==='prompt' ? dialog.accept(['38','40'][prompts++]) : dialog.dismiss());
  const historical=game.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Alpha'});
  await game.locator('#matchupsChronological > section').filter({hasText:'Synthetic Gold Alpha'})
    .locator('.matchup-collapsible-header').click();
  await historical.getByRole('button',{name:'Edit scores'}).click();
  await game.waitForURL(/rollback\.html\?profile=/);
  await settlementStatus(game).waitFor();
  assert.equal(prompts,2);
  const correction=new URL(game.url()).searchParams.get('profile');
  const replay=await fullProfileResume(game,correction);
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.receipt.intent.profile.settlement.adjustments,(await savedSettlement(game)).ledger.slice(before.ledger.length));
  await game.locator('#openCorrectedMatchups').click();
  await game.waitForURL(/matchups\.html$/);
  verifyFlippedSettlement(before,await savedSettlement(game));
  await assert.rejects(startSettlement(page,before.row,[37,40]),/matchup_settlement_not_selected|profile_recovery_request_stale/);
  const source=await openScoringPage(context,'settings.html');
  assert.deepEqual(await profileImage(source),[0,17,254,255]);
  await settleRollbackSourceMirror(source);
  const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  assert.ok(frozen.receipts.some(row=>row.id===replay.receipt.id));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const target=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(target,frozen);
  const frozenRead=await savedSettlement(target);
  assert.deepEqual(frozenRead.schedule,frozen.snapshot.schedule);
  verifyFlippedSettlement(before,frozenRead,{allowNewToday:true});
  const detached=await openScoringPage(destination.context,'matchups.html');
  verifyFlippedSettlement(before,await savedSettlement(detached),{allowNewToday:true});
  const code=await target.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  assert.equal((await target.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant])).confirmedDurable,true);
  const readmitted=await openScoringPage(await destination.restart(),'matchups.html');
  verifyFlippedSettlement(before,await savedSettlement(readmitted),{allowNewToday:true});
});

test('M06 settlement recovers from storage quota and interruption on either side of the payout',async t=>{
  const {context,profile,game}=await startSettlementFixture(t);
  const before=await savedSettlement(game);
  const id=await startSettlement(game,before.row,[38,40]);
  const loader=await rollbackLoader(context);
  assert.equal(await game.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery('matchups')),id);
  assert.deepEqual(await savedSettlement(loader),before);
  await loader.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if (key===TaskPointsCore.STORAGE_KEY) throw new DOMException('Synthetic settlement snapshot quota','QuotaExceededError');
      return write.call(this,key,value);
    };
  });
  await assert.rejects(fullProfileResume(loader,id),/Synthetic settlement snapshot quota/);
  assert.deepEqual(await savedSettlement(loader),before);
  const resumed=await profile.restart();
  const reopened=await rollbackLoader(resumed);
  await reopened.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (row?.intent?.operation==='correct-settled-matchup') throw new DOMException('Synthetic settlement receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(fullProfileResume(reopened,id),/Synthetic settlement receipt quota/);
  verifyFlippedSettlement(before,await savedSettlement(reopened));
  assert.equal(await reopened.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery()),id);
  const lastContext=await profile.restart();
  const last=await rollbackLoader(lastContext);
  const r=await fullProfileResume(last,id);
  assert.equal(r.confirmedDurable,true);
  verifyFlippedSettlement(before,await savedSettlement(last));
  const afterResponseLoss=await rollbackLoader(await profile.restart());
  const retry=await fullProfileResume(afterResponseLoss,id);
  assert.equal(retry.replayed,true);
  assert.deepEqual(retry.receipt,r.receipt);
  verifyFlippedSettlement(before,await savedSettlement(afterResponseLoss));
});

test('M06 settlement rejects stale and competing inputs, preserves ambiguous evidence, and fences legacy saves',async t=>{
  const {context,game}=await startSettlementFixture(t);
  const before=await savedSettlement(game);
  const peer=await openScoringPage(context,'matchups.html');
  await peer.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Alpha'}).waitFor({state:'attached'});
  await settleRollbackSourceMirror(game);
  await assert.rejects(startSettlement(peer,{...before.row,scoreB:39},[38,40]),/matchup_settlement_stale/);
  await assert.rejects(peer.evaluate(()=>{
    const core=TaskPointsCore,raw=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    return core.saveStateSnapshot(raw,{savePath:'matchups-edit-result',immediateWrite:true});
  }),/Use the verified matchup correction/);
  await game.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (row?.intent?.operation==='correct-settled-matchup') throw new DOMException('Synthetic settlement intent quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
    window.restoreSettlementAdd=()=>{IDBObjectStore.prototype.add=add;};
  });
  await assert.rejects(startSettlement(game,before.row,[38,40]),/Synthetic settlement intent quota/);
  await game.evaluate(()=>window.restoreSettlementAdd());
  assert.equal(await game.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery('matchups')),null);
  assert.deepEqual(await savedSettlement(peer),before);
  const attempts=await Promise.allSettled([startSettlement(game,before.row,[38,40]),startSettlement(peer,before.row,[37,40])]);
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);
  const id=attempts.find(result=>result.status==='fulfilled').value;
  const loader=await rollbackLoader(context);
  assert.equal((await fullProfileResume(loader,id)).confirmedDurable,true);
  const current=await openScoringPage(context,'matchups.html');
  const saved=await savedSettlement(current);
  await assert.rejects(startSettlement(current,saved.row,[saved.row.scoreA,saved.row.scoreB]),/matchup_settlement_source_unverified/);
  assert.deepEqual(await savedSettlement(current),saved);
});

test('M06 settlement keeps a margin-only adjustment through JSON, ZIP, native restore and Reset All',async t=>{
  const {context,game}=await startSettlementFixture(t);
  const before=await savedSettlement(game);
  const id=await startSettlement(game,before.row,[52,40]);
  const loader=await rollbackLoader(context);
  const receipt=(await fullProfileResume(loader,id)).receipt;
  const applied=await savedSettlement(loader);
  assert.equal(applied.row.goldOutcome.winnerId,'GP-A');
  assert.deepEqual(applied.ledger.slice(0,before.ledger.length),before.ledger);
  assert.deepEqual(applied.ledger.slice(before.ledger.length).map(row=>[row.playerId,row.amount]),[['GP-A',0.2]]);
  for (const name of ['settlement.json','settlement.zip']) {
    const source=await openScoringPage(context,'settings.html');
    await settleRollbackSourceMirror(source);
    const saved=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
    assert.ok(saved.receipts.some(row=>row.id===receipt.id));
    const bytes=name.endsWith('.zip') ? Buffer.from(await source.evaluate(async checkpoint=>
      Array.from(new Uint8Array(await (await TaskPointsResponsiveExport.buildZipBlob([
        {path:'checkpoint.json',blob:new Blob([JSON.stringify(checkpoint)])}
      ])).arrayBuffer())),saved)) : Buffer.from(JSON.stringify(saved));
    await source.close();
    const settings=await openScoringPage(context,'settings.html');
    allowRecoveryDialogs(settings);
    await settings.locator('#settingsImportInput').setInputFiles({
      name,mimeType:name.endsWith('.zip')?'application/zip':'application/json',buffer:bytes
    });
    await settings.waitForURL(/rollback\.html\?profile=/);
    await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
    const restored=await savedSettlement(settings);
    assert.deepEqual(restored.row,applied.row);
    assert.deepEqual(restored.ledger,applied.ledger);
    await settings.close();
  }
  const native=await rollbackLoader(context);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'Synthetic settled rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const restore=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,checkpoint=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',checkpoint.checksum);
  });
  assert.equal((await fullProfileResume(native,restore)).confirmedDurable,true);
  assert.deepEqual((await savedSettlement(native)).ledger,applied.ledger);
  const settings=await openScoringPage(context,'settings.html');
  const reset=await fullProfileWrite(settings,'reset-full-profile');
  assert.equal((await fullProfileResume(await rollbackLoader(context),reset)).confirmedDurable,true);
  const after=await canonicalSnapshot(await rollbackLoader(context));
  assert.deepEqual(after.matchups ?? [],[]);
  assert.deepEqual(after.goldLedger ?? [],[]);
});

const photoBytes=(page,id)=>page.evaluate(async id=>{
  const blob=await TaskPointsCore.getImageBlob(id);
  return blob && Array.from(new Uint8Array(await blob.arrayBuffer()));
},id);

test('M06 Game photo stages replacement bytes before the link, recovers, and clears through the real control',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gamePhotos:true});
  await admitCollection(page);
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList [data-player-id="YOU"]').first().waitFor();
  await settleRollbackSourceMirror(game);
  assert.deepEqual(await photoBytes(game,'synthetic-image'),[0,17,254,255]);
  await assert.rejects(game.evaluate(()=>TaskPointsCore.deleteImageBlob('synthetic-image')),/Use a verified Game photo change/);
  const plan=await game.evaluate(async()=>{
    const canvas=document.createElement('canvas');
    canvas.width=16; canvas.height=16;
    const draw=canvas.getContext('2d');
    draw.fillStyle='#ac135a'; draw.fillRect(0,0,16,16);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    const id=await TaskPointsStateRuntimeV2.startIsolatedGamePhoto('YOU','synthetic-image',blob);
    return {id,bytes:Array.from(new Uint8Array(await blob.arrayBuffer()))};
  });
  const newId='img_v2_'+plan.id;
  assert.equal(await photoBytes(game,newId),null);
  const loader=await rollbackLoader(context);
  await loader.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key===TaskPointsCore.STORAGE_KEY) throw new DOMException('Synthetic photo link quota','QuotaExceededError');
      return write.call(this,key,value);
    };
  });
  await assert.rejects(fullProfileResume(loader,plan.id),/Synthetic photo link quota/);
  assert.equal((await canonicalSnapshot(loader)).youImageId,'synthetic-image');
  assert.deepEqual(await photoBytes(loader,newId),plan.bytes);
  assert.deepEqual(await photoBytes(loader,'synthetic-image'),[0,17,254,255]);
  const restarted=await profile.restart();
  const recovered=await rollbackLoader(restarted);
  assert.equal((await fullProfileResume(recovered,plan.id)).confirmedDurable,true);
  assert.equal((await canonicalSnapshot(recovered)).youImageId,newId);
  const players=await openScoringPage(restarted,'game.html');
  await players.locator('#viewCardBtn').click();
  await players.locator('[data-act="edit"][data-id="YOU"]').click();
  await players.locator('[data-act="clear-you-photo"][data-id="YOU"]').click();
  await players.waitForURL(/rollback\.html\?profile=/);
  await fullProfileStatus(players).getByText('Player photo verified.').waitFor();
  assert.equal((await canonicalSnapshot(players)).youImageId,'');
  assert.deepEqual(await photoBytes(players,newId),plan.bytes);
  assert.deepEqual(await photoBytes(players,'synthetic-image'),[0,17,254,255]);
  const home=await openScoringPage(restarted,'index.html');
  await waitCollectionHome(home);
  await settleRollbackSourceMirror(home);
  const frozen=await home.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const target=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(target,frozen);
  assert.equal((await canonicalSnapshot(target)).youImageId,'');
  assert.deepEqual(await photoBytes(target,newId),plan.bytes);
});

const verifiedRoster=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedGameRoster());
async function rosterGamePage(context){
  const game=await openScoringPage(context,'game.html');
  await game.locator('#playersList [data-player-id="YOU"]').first().waitFor();
  return game;
}
async function playerChangeVerified(page) {
  await page.waitForURL(/rollback\.html\?profile=/).catch(async error=>{
    throw new Error([error.message,await page.locator('#gamePhotoStatus').textContent().catch(()=>null)].join('\n'));
  });
  await fullProfileStatus(page).getByText('Player change verified.').waitFor();
}

test('M06 roster admits pending player edits and uses the real Create, Save, PID and Delete controls',async t=>{
  const profile=await completionProfile(t);
  const seed=settlementFixture();
  seed.players[0].opaqueRosterField={keep:'synthetic'};
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameRoster:true,settlementSeed:seed});
  await admitCollection(page);
  const stale=await rosterGamePage(context);
  const game=await rosterGamePage(context);
  const pending=await game.evaluate(()=>localStorage.getItem('taskpoints_pending_player_edits_v1'));
  assert.equal((await verifiedRoster(game)).payload.players[0].notes,'Synthetic pending profile note');
  await assert.rejects(game.evaluate(()=>localStorage.removeItem('taskpoints_pending_player_edits_v1')),/verified detached rollback/);
  await settleRollbackSourceMirror(game);
  await game.locator('#openCreatePlayerModalBtn').click();
  await game.locator('#playerName').fill('Synthetic V2 rookie');
  await game.locator('#playerActive').check();
  await game.locator('#createPlayerForm button[type=submit]').click();
  await playerChangeVerified(game);
  const created=(await canonicalSnapshot(game)).players.find(row=>row.name==='Synthetic V2 rookie');
  assert.match(created.id,/^player-v2-/);
  assert.equal(created.active,true);
  const originalPlan=await game.evaluate(async id=>{
    const db=await new Promise((resolve,reject)=>{
      const open=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
      open.onsuccess=()=>resolve(open.result);open.onerror=()=>reject(open.error);
    });
    try {return await new Promise((resolve,reject)=>{
      const get=db.transaction('meta').objectStore('meta').get('isolated-full-profile-recovery:'+id);
      get.onsuccess=()=>resolve(get.result);get.onerror=()=>reject(get.error);
    });} finally {db.close();}
  },new URL(game.url()).searchParams.get('profile'));
  assert.ok(originalPlan.evidence.before.entries.some(([key,value])=>key==='taskpoints_pending_player_edits_v1' && value===pending));
  const staleProof=await verifiedRoster(stale);
  await assert.rejects(stale.evaluate(([id,basis])=>TaskPointsStateRuntimeV2.startIsolatedGameRoster({
    mode:'edit',playerId:id,fields:{name:'Stale overwrite'},basis
  }),[created.id,staleProof.basis]),/profile_recovery_request_stale/);
  const openEditor=async game=>{
    await game.locator('#viewCardBtn').click();
    await game.locator(`[data-act="edit"][data-id="${created.id}"]`).click();
    return game.locator('#playerEditorContent');
  };
  const edit=await rosterGamePage(context);
  const panel=await openEditor(edit);
  await panel.locator('[data-field="name"]').fill('Synthetic V2 rookie edited');
  await panel.locator('[data-field="baseline"]').fill('74');
  await panel.locator('[data-field="active"]').uncheck();
  const png=await edit.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=16;canvas.height=16;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#345678';ctx.fillRect(0,0,16,16);
    return Array.from(new Uint8Array(await (await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))).arrayBuffer()));
  });
  await panel.locator('[data-field="image"]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from(png)});
  await panel.locator('[data-act="save"]').click();
  await edit.locator('#cropApplyBtn').click();
  await playerChangeVerified(edit);
  const edited=(await canonicalSnapshot(edit)).players.find(row=>row.id===created.id);
  assert.deepEqual([edited.name,edited.baseline,edited.active],['Synthetic V2 rookie edited',74,false]);
  assert.match(edited.imageId,/^img_v2_/);
  const cropped=await photoBytes(edit,edited.imageId);
  assert.ok(cropped.length>0);
  assert.deepEqual((await canonicalSnapshot(edit)).players[0].opaqueRosterField,seed.players[0].opaqueRosterField);
  const resumed=await profile.restart();
  const pid=await rosterGamePage(resumed);
  const pidPanel=await openEditor(pid);
  await pidPanel.locator('[data-field="pid"]').fill('42');
  await pidPanel.locator('[data-act="save-pid"]').click();
  await playerChangeVerified(pid);
  assert.equal((await canonicalSnapshot(pid)).players.find(row=>row.id===created.id).pid,'P042');
  const deleting=await rosterGamePage(resumed);
  deleting.removeAllListeners('dialog');
  deleting.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss());
  await (await openEditor(deleting)).locator('[data-act="delete"]').click();
  await playerChangeVerified(deleting);
  const after=await canonicalSnapshot(deleting);
  assert.ok(after.isolatedRetiredPlayerIds.includes(created.id));
  assert.ok(after.reservedPlayerPids.includes('P042'));
  assert.ok(!after.players.some(row=>row.id===created.id));
  assert.deepEqual(await photoBytes(deleting,edited.imageId),cropped);
  assert.deepEqual(after.goldLedger,seed.goldLedger);
  for (const filename of ['roster.json','roster.zip']) {
    const settings=await openScoringPage(resumed,'settings.html');
    await settleRollbackSourceMirror(settings);
    const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
    assert.ok(checkpoint.gameRosterAuthority.rows.length);
    const bytes=filename.endsWith('.zip') ? Buffer.from(await settings.evaluate(async checkpoint=>
      Array.from(new Uint8Array(await (await TaskPointsResponsiveExport.buildZipBlob([
        {path:'checkpoint.json',blob:new Blob([JSON.stringify(checkpoint)])}
      ])).arrayBuffer())),checkpoint)) : Buffer.from(JSON.stringify(checkpoint));
    allowRecoveryDialogs(settings);
    await settings.locator('#settingsImportInput').setInputFiles({
      name:filename,mimeType:filename.endsWith('.zip')?'application/zip':'application/json',buffer:bytes
    });
    await settings.waitForURL(/rollback\.html\?profile=/);
    await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
    assert.deepEqual((await canonicalSnapshot(settings)).isolatedRetiredPlayerIds,[created.id]);
    assert.deepEqual(await photoBytes(settings,edited.imageId),cropped);
    await settings.close();
  }
  const native=await rollbackLoader(resumed);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'Synthetic roster rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const restore=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,checkpoint=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',checkpoint.checksum);
  });
  assert.equal((await fullProfileResume(native,restore)).confirmedDurable,true);
  assert.deepEqual((await canonicalSnapshot(native)).isolatedRetiredPlayerIds,[created.id]);
  assert.deepEqual(await photoBytes(native,edited.imageId),cropped);
  const settings=await openScoringPage(resumed,'settings.html');
  const reset=await fullProfileWrite(settings,'reset-full-profile');
  assert.equal((await fullProfileResume(await rollbackLoader(resumed),reset)).confirmedDurable,true);
  assert.deepEqual((await verifiedRoster(await rosterGamePage(resumed))).payload,{});
});

test('M06 settlement repeats a winner flip without duplicating earlier ledger rows',async t=>{
  const {context,game}=await startSettlementFixture(t);
  const original=await savedSettlement(game);
  const first=await startSettlement(game,original.row,[38,40]);
  const loader=await rollbackLoader(context);
  const firstReceipt=(await fullProfileResume(loader,first)).receipt;
  const intermediate=await savedSettlement(loader);
  verifyFlippedSettlement(original,intermediate);
  const secondPage=await openScoringPage(context,'matchups.html');
  await secondPage.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Beta'}).waitFor({state:'attached'});
  await settleRollbackSourceMirror(secondPage);
  const second=await startSettlement(secondPage,intermediate.row,[50,40]);
  const secondReceipt=(await fullProfileResume(await rollbackLoader(context),second)).receipt;
  const after=await savedSettlement(await rollbackLoader(context));
  assert.equal(after.row.goldOutcome.adjustmentRevision,2);
  assert.equal(after.row.goldOutcome.winnerId,'GP-A');
  assert.deepEqual(after.ledger.slice(0,intermediate.ledger.length),intermediate.ledger);
  assert.deepEqual(after.ledger.slice(intermediate.ledger.length).map(row=>[row.playerId,row.amount,row.balanceAfter]).sort(),
    [['GP-A',3.5,13],['GP-B',-2.7,18]]);
  assert.deepEqual(firstReceipt.intent.profile.settlement.originalPayout,secondReceipt.intent.profile.settlement.originalPayout);
  const retry=await fullProfileResume(await rollbackLoader(context),second);
  assert.equal(retry.replayed,true);
  assert.deepEqual(retry.receipt,secondReceipt);
});

test('M06 settlement edits the opponent in a real YOU matchup and preserves the verified YOU score',async t=>{
  const seed=JSON.parse(JSON.stringify(settlementFixture()).replaceAll('GP-A','YOU'));
  seed.players=seed.players.filter(row=>row.id!=='YOU');
  seed.gameHistory=seed.gameHistory.filter(row=>row.playerId!=='YOU');
  seed.completions=[{id:'verified-you-day-score',title:'Synthetic verified score',points:50,completedAtISO:settledAt}];
  const {game}=await startSettlementFixture(t,seed);
  const original=await savedSettlement(game);
  await assert.rejects(startSettlement(game,original.row,[49,55]),/matchup_settlement_source_unverified/);
  assert.deepEqual(await savedSettlement(game),original);
  game.removeAllListeners('dialog');
  const labels=[];
  game.on('dialog',dialog=>{
    labels.push(dialog.message());
    return dialog.type()==='prompt' ? dialog.accept('55') : dialog.dismiss();
  });
  await game.locator('#matchupsChronological > section').filter({hasText:'Synthetic Gold Beta'})
    .locator('.matchup-collapsible-header').click();
  await game.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Beta'})
    .getByRole('button',{name:'Edit scores'}).click();
  await game.waitForURL(/rollback\.html\?profile=/);
  await settlementStatus(game).waitFor();
  const after=await savedSettlement(game);
  assert.deepEqual(labels,['Edit Synthetic Gold Beta score:']);
  assert.deepEqual([after.row.scoreA,after.row.playerAScore,after.row.scoreB,after.row.playerBScore],[50,50,55,55]);
  assert.deepEqual([after.row.result,after.row.winnerId,after.row.diff],['you-loss','GP-B',-5]);
  assert.equal(after.row.goldOutcome.winnerId,'GP-B');
  assert.deepEqual(after.ledger.slice(0,original.ledger.length),original.ledger);
  assert.deepEqual(after.ledger.slice(original.ledger.length).map(row=>[row.playerId,row.amount]).sort(),
    [['GP-B',3],['YOU',-3.5]]);
  assert.ok(!after.history.some(row=>row.playerId==='YOU'));
});

test('M06 roster verifies Player Profile ratings, Achievements badges and signed V1 readmission',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameRoster:true,settlementSeed:settlementFixture()});
  await admitCollection(page);
  const game=await rosterGamePage(context);
  await settleRollbackSourceMirror(game);
  await game.evaluate(()=>{location.hash='player=GP-A';});
  await game.locator('[data-tp-profile-action="edit-ratings"]').click();
  const ratings=game.locator('#tpPlayerRatingsForm');
  await ratings.locator('[name="baseline"]').fill('73');
  await ratings.getByRole('button',{name:'Save ratings'}).click();
  await playerChangeVerified(game);
  assert.equal((await canonicalSnapshot(game)).players[0].baseline,73);
  const achievements=await openScoringPage(context,'achievements.html');
  achievements.removeAllListeners('dialog');
  achievements.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss());
  await achievements.locator('#badgesTabBtn').click();
  await achievements.locator('.addBadgeBtn[data-player-id="GP-A"]').click();
  await playerChangeVerified(achievements);
  assert.deepEqual((await canonicalSnapshot(achievements)).playerBadges['GP-A'],['retroWinner']);
  const source=await openScoringPage(context,'settings.html');
  await settleRollbackSourceMirror(source);
  const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  assert.ok(frozen.gameRosterAuthority.rows.length);
  const destination=await completionProfile(t);
  await configureContext(destination.context);
  const target=await rollbackLoader(destination.context);
  await restoreCompletionCheckpoint(target,frozen);
  const legacy=await rosterGamePage(destination.context);
  assert.equal((await canonicalSnapshot(legacy)).players[0].baseline,73);
  await legacy.evaluate(()=>{location.hash='player=GP-A';});
  await legacy.locator('[data-tp-profile-action="edit-ratings"]').click();
  await legacy.locator('#tpPlayerRatingsForm [name="baseline"]').fill('76');
  await legacy.locator('#tpPlayerRatingsForm').getByRole('button',{name:'Save ratings'}).click();
  await legacy.waitForFunction(()=>TaskPointsCore.readPendingPlayerEdits().some(row=>row.patch.baseline===76)
    || TaskPointsCore.readTaskPointsStoredState().players.find(row=>row.id==='GP-A').baseline===76);
  const code=await target.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  const readmit=await target.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant]);
  assert.equal(readmit.confirmedDurable,true);
  const reopened=await rosterGamePage(await destination.restart());
  const proof=await verifiedRoster(reopened);
  assert.equal(proof.payload.players.find(row=>row.id==='GP-A').baseline,76);
  assert.deepEqual(proof.payload.playerBadges['GP-A'],['retroWinner']);
});

test('M06 roster fences competing requests and resumes a combined edit after quota and restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameRoster:true,settlementSeed:settlementFixture()});
  await admitCollection(page);
  const game=await rosterGamePage(context),peer=await rosterGamePage(context);
  await settleRollbackSourceMirror(game);
  const {basis}=await verifiedRoster(game);
  const start=(tab,note)=>tab.evaluate(async ([basis,note])=>{
    const canvas=document.createElement('canvas');canvas.width=8;canvas.height=8;
    canvas.getContext('2d').fillRect(0,0,8,8);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return TaskPointsStateRuntimeV2.startIsolatedGameRoster({mode:'edit',playerId:'GP-A',fields:{notes:note},basis},blob);
  },[basis,note]);
  const attempts=await Promise.allSettled([start(game,'first competing note'),start(peer,'second competing note')]);
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);
  const winner=attempts.findIndex(result=>result.status==='fulfilled');
  const note=['first competing note','second competing note'][winner],id=attempts[winner].value;
  const loader=await rollbackLoader(context);
  await loader.evaluate(()=>{
    const write=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (key===TaskPointsCore.STORAGE_KEY) throw new DOMException('Synthetic roster snapshot quota','QuotaExceededError');
      return write.call(this,key,value);
    };
  });
  await assert.rejects(fullProfileResume(loader,id),/Synthetic roster snapshot quota/);
  const before=await canonicalSnapshot(loader);
  assert.notEqual(before.players[0].notes,note);
  assert.ok(!before.players[0].imageId);
  assert.ok((await photoBytes(loader,'img_v2_'+id)).length>0);
  const saved=await fullProfileResume(await rollbackLoader(await profile.restart()),id);
  assert.equal(saved.confirmedDurable,true);
  const reopened=await rollbackLoader(await profile.restart());
  const replay=await fullProfileResume(reopened,id);
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.receipt,saved.receipt);
  const current=await canonicalSnapshot(reopened);
  assert.equal(current.players[0].notes,note);
  assert.equal(current.players[0].imageId,'img_v2_'+id);
  assert.deepEqual(await photoBytes(reopened,current.players[0].imageId),replay.receipt.intent.profile.roster.photo.image.bytes);
});

test('M06 settlement holds unreceipted adjustments and tournament results with their original evidence',async t=>{
  for (const unsupported of [{adjustmentRevision:1},{tournament:true}]) {
    const seed=settlementFixture();
    const row=structuredClone(seed.matchups[0]);
    if (unsupported.tournament) row.matchupType='tournament';
    else row.goldOutcome.adjustmentRevision=unsupported.adjustmentRevision;
    seed.matchups=[row];
    seed.schedule[0].matchups=[row];
    const {game}=await startSettlementFixture(t,seed);
    const before=await savedSettlement(game);
    await assert.rejects(startSettlement(game,before.row,[52,40]),/matchup_settlement_source_unverified/);
    assert.deepEqual(await savedSettlement(game),before);
    assert.equal(await game.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery('matchups')),null);
  }
});

test('M06 detached Game deletion records the attachment and resumes readmission after a lost acknowledgment',async t=>{
  const seed=settlementFixture();
  seed.players[0].imageId='synthetic-image';
  seed.players[0].pid='P007';
  seed.reservedPlayerPids=['P007'];
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,gameRoster:true,settlementSeed:seed});
  await admitCollection(page);
  const source=await openScoringPage(context,'settings.html');
  await settleRollbackSourceMirror(source);
  const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const profile=await completionProfile(t);
  await configureContext(profile.context);
  const target=await rollbackLoader(profile.context);
  await restoreCompletionCheckpoint(target,frozen);
  const legacy=await rosterGamePage(profile.context);
  const postDeleteGold=(await canonicalSnapshot(legacy)).goldLedger;
  const alerts=[];
  legacy.removeAllListeners('dialog');
  legacy.on('dialog',async dialog=>{
    if (dialog.type()==='confirm') await dialog.accept();
    else {alerts.push(dialog.message());await dialog.dismiss();}
  });
  await legacy.evaluate(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(row) {
      if (row?.id==='isolated-detached-roster-deletions' && !row.pending)
        throw new DOMException('Synthetic lost Game deletion acknowledgment','QuotaExceededError');
      return put.apply(this,arguments);
    };
    window.failDetachedRosterSnapshot=true;
    const commit=TaskPointsCore.commitDetachedPlayerDeletion;
    TaskPointsCore.commitDetachedPlayerDeletion=function(...args) {
      if (window.failDetachedRosterSnapshot)
        throw new DOMException('Synthetic roster snapshot quota','QuotaExceededError');
      return commit(...args);
    };
  });
  await legacy.locator('#viewCardBtn').click();
  await legacy.locator('[data-act="edit"][data-id="GP-A"]').click();
  const remove=legacy.locator('#playerEditorContent [data-act="delete"]');
  await Promise.all([legacy.waitForEvent('dialog',{predicate:dialog=>dialog.type()==='alert'}),remove.click()]);
  assert.match(alerts.at(-1),/Synthetic roster snapshot quota/);
  assert.ok((await canonicalSnapshot(legacy)).players.some(row=>row.id==='GP-A'));
  assert.deepEqual(await photoBytes(legacy,'synthetic-image'),[0,17,254,255]);
  await legacy.evaluate(()=>{window.failDetachedRosterSnapshot=false;});
  await remove.click();
  await legacy.waitForFunction(()=>!TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1'))
    .players.some(player=>player.id==='GP-A'));
  const reopened=await rollbackLoader(await profile.restart());
  const removed=await canonicalSnapshot(reopened);
  assert.ok(removed.isolatedRetiredPlayerIds.includes('GP-A'));
  assert.ok(removed.reservedPlayerPids.includes('P007'));
  assert.equal(removed.matchups.find(row=>row.id===settledGameId).playerAName,'Synthetic Gold Alpha');
  assert.deepEqual(removed.goldLedger,postDeleteGold);
  assert.deepEqual(await photoBytes(reopened,'synthetic-image'),[0,17,254,255]);
  const code=await reopened.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  const readmit=await reopened.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant]);
  assert.equal(readmit.confirmedDurable,true);
  assert.deepEqual(readmit.receipt.intent.handoff.rosterDeletions.map(event=>event.player.id),['GP-A']);
  const game=await rosterGamePage(await profile.restart());
  const roster=(await verifiedRoster(game)).payload;
  assert.ok(!roster.players.some(player=>player.id==='GP-A'));
  assert.ok(roster.isolatedRetiredPlayerIds.includes('GP-A'));
});

function seasonWriterFixture() {
  const seasonId='season_m06_synthetic_november', seriesId='synthetic-qf-1';
  const series={[seriesId]:{
    id:seriesId,seasonId,roundId:'quarterfinals',roundIndex:4,seriesIndex:1,bestOf:5,winsNeeded:3,
    status:'active',playerAId:'YOU',playerAName:'You',playerBId:'M06-NPC',playerBName:'Synthetic season opponent',
    winsA:0,winsB:0,winnerId:'',loserId:'',gameResults:[]
  }};
  return {
    currentSeason:{id:seasonId,monthKey:'2026-11',startDate:'2026-11-01',endDate:'2026-11-30',status:'active',series,
      dateWindows:[{id:'quarterfinals',startDate:'2026-11-14',endDate:quietDate,displayName:'Quarterfinals',bestOf:5}],
      meta:{seasonMatchupControlEnabled:true,roundStartDateKeys:{quarterfinals:'2026-11-14'}}},
    players:[{id:'M06-NPC',name:'Synthetic season opponent',active:true,baseline:40,variance:5,pid:'',streaky:50}],
    completions:[{id:'m06-you-today',title:'Synthetic daily score',points:17,completedAtISO:quietDate+'T14:00:00.000Z'}],
    matchups:[],schedule:[],gameHistory:[],opponentDripSchedules:[],seasonHistory:[],goldLedger:[],goldEconomy:null
  };
}
const seasonOperations=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedTaskScoring(()=>new Promise((resolve,reject)=>{
  const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
    const db=request.result,get=db.transaction('mutations').objectStore('mutations').getAll();
    get.onerror=()=>{db.close();reject(get.error);};
    get.onsuccess=()=>{db.close();resolve(get.result.filter(row=>row.intent?.operation==='maintain-game-season'));};
  };
})));

test('M06 Home automatic Season slate verifies YOU and NPC scores and is idempotent across restart',async t=>{
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameSeasonWriters:true,settlementSeed:seasonWriterFixture()});
  await admitCollection(page);
  const home=await openScoringPage(context,'index.html');
  const lifecycle=[];
  home.on('console',event=>{if (['error','warning'].includes(event.type())) lifecycle.push(event.text());});
  home.on('pageerror',error=>lifecycle.push(error.message));
  try {
    await home.waitForFunction(()=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1'))
      .matchups?.some(row=>row.seriesId==='synthetic-qf-1' && Number.isFinite(row.scoreB)));
    await home.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  } catch (error) {
    const diagnosis=await home.evaluate(async()=>{
      const state=TaskPointsCore.readTaskPointsStoredState();
      const day=TaskPointsCore.todayKey();
      const id=await TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery('season');
      const evidence=id && await new Promise((resolve,reject)=>{
        const request=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
        request.onerror=()=>reject(request.error);
        request.onsuccess=()=>{
          const db=request.result,get=db.transaction('meta').objectStore('meta').getAll();
          get.onerror=()=>{db.close();reject(get.error);};
          get.onsuccess=()=>{db.close();resolve(get.result.find(row=>row.intent?.actionId===id)?.evidence);};
        };
      });
      return {day,enabled:TaskPointsCore.usesIsolatedSeasonWriters(),hold:localStorage.getItem('taskpoints_recovery_write_lock_v1'),
        status:state.currentSeason?.status,existing:state.matchups?.length,
        different:evidence?.after.entries.filter(([key,value])=>localStorage.getItem(key)!==value).map(([key])=>key),
        diagnostics:legacyWrites.filter(row=>row.key==='taskpoints_storage_data_loss_guard_v1').slice(-4).map(row=>row.stack.slice(0,5)),
        extra:Object.keys(localStorage).filter(key=>evidence && !evidence.after.entries.some(([saved])=>saved===key))};
    });
    throw new Error(JSON.stringify({diagnosis,lifecycle:lifecycle.slice(0,7).map(message=>message.split('\n').slice(0,4).join('\n'))}),{cause:error});
  }
  const receipts=await seasonOperations(home);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.kind,'slate');
  const first=await canonicalSnapshot(home);
  const matchup=first.matchups.find(row=>row.seriesId==='synthetic-qf-1');
  assert.equal(matchup.scoreA,17);
  assert.equal(first.gameHistory.filter(row=>row.playerId==='M06-NPC' && row.date===quietDate).length,1);
  assert.equal(first.schedule.find(row=>row.date===quietDate).matchups.some(row=>row.id===matchup.id),true);
  assert.deepEqual(first.goldLedger,[]);
  const schedule=await openScoringPage(context,'schedule.html');
  await schedule.getByText('Synthetic season opponent',{exact:false}).first().waitFor();
  const reopened=await openScoringPage(await profile.restart(),'index.html');
  const retried=await reopened.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('slate',day),quietDate);
  const next=await canonicalSnapshot(reopened);
  assert.equal(retried.unchanged,true,JSON.stringify(Object.fromEntries(['matchups','schedule','gameHistory','currentSeason']
    .filter(key=>JSON.stringify(first[key])!==JSON.stringify(next[key])).map(key=>[key,[first[key],next[key]]]))));
  assert.deepEqual(await seasonOperations(reopened),receipts);
  assert.deepEqual((await canonicalSnapshot(reopened)).matchups,first.matchups);
});

test('M06 Tournament rebuilds the recorded series through the shared verified transition',async t=>{
  const seed=seasonWriterFixture(), day='2026-11-17',id=day+'_synthetic-qf-1_g1';
  const matchup={id,matchupId:id,date:day,dateKey:day,playerAId:'YOU',playerAName:'You',
    playerBId:'M06-NPC',playerBName:'Synthetic season opponent',scoreA:23,scoreB:16,
    playerAScore:23,playerBScore:16,winnerId:'YOU',loserId:'M06-NPC',matchupType:'tournament',
    seasonId:seed.currentSeason.id,seriesId:'synthetic-qf-1',roundId:'quarterfinals',seriesGameNumber:1};
  seed.matchups=[matchup];
  seed.schedule=[{date:day,dateKey:day,matchups:[matchup]}];
  seed.gameHistory=[{id:'m06-recorded-npc',playerId:'M06-NPC',date:day,score:16}];
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  const tournament=await openScoringPage(context,'tournament.html');
  await tournament.waitForFunction(()=>{
    const state=TaskPointsCore.readTaskPointsStoredState();
    return state.currentSeason?.series['synthetic-qf-1']?.winsA===1
      && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null;
  });
  const receipts=await seasonOperations(tournament);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.kind,'series');
  const state=await canonicalSnapshot(tournament), series=state.currentSeason.series['synthetic-qf-1'];
  assert.deepEqual(series.gameResults.map(row=>[row.matchupId,row.winnerId]),[[id,'YOU']]);
  assert.deepEqual(state.gameHistory,seed.gameHistory);
  assert.deepEqual(state.goldLedger,[]);
  const reopened=await openScoringPage(await profile.restart(),'tournament.html');
  assert.equal((await reopened.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('series',day),quietDate)).unchanged,true);
  assert.deepEqual(await seasonOperations(reopened),receipts);
});

test('M06 Season regeneration resumes after quota and Chromium restart without simulating or rerolling scores',async t=>{
  const seed=seasonWriterFixture();
  seed.currentSeason.meta.adminMode=true;
  const profile=await completionProfile(t);
  const {page,context}=await stageTaskCollection(t,profile.context,{resettable:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const season=await openScoringPage(context,'season.html');
  await settleRollbackSourceMirror(season);
  const button=tab=>tab.locator('[data-season-action="admin-regenerate-slate"]');
  const alerts = tab=>{
    const messages=[];
    tab.removeAllListeners('dialog');
    tab.on('dialog',async dialog=>{
      if (dialog.type()==='confirm') await dialog.accept();
      else {messages.push(dialog.message());await dialog.dismiss();}
    });
    return messages;
  };
  const failed=alerts(season);
  const warnings=[];
  season.on('console',event=>{if (event.type()==='warning') warnings.push(event.text().split('\n')[0]);});
  await season.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (this.name==='mutations' && row?.intent?.operation==='maintain-game-season')
        throw new DOMException('Synthetic Season receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await button(season).click();
  await season.waitForFunction(()=>!document.querySelector('[data-season-action="admin-regenerate-slate"]').disabled);
  assert.ok(await season.evaluate(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')),JSON.stringify({failed,warnings}));
  assert.deepEqual(failed,['Season regeneration could not be verified. The saved results remain protected.']);
  const saved=await canonicalSnapshot(season);
  assert.equal(saved.matchups.length,1);
  assert.equal(saved.matchups[0].scoreB,undefined);
  const next=await openScoringPage(await profile.restart(),'season.html');
  const messages=alerts(next);
  await button(next).click();
  await next.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  await next.getByText('Synthetic season opponent',{exact:false}).first().waitFor();
  assert.deepEqual(messages,['Today’s Season slate was regenerated and verified.']);
  assert.equal((await seasonOperations(next)).length,1);
  assert.deepEqual((await canonicalSnapshot(next)).matchups,saved.matchups);
  assert.deepEqual((await canonicalSnapshot(next)).goldLedger,[]);
});

test('M06 corrects a settled active tournament game and its series tally through the real editor',async t=>{
  const seed=settlementFixture(), active=seasonWriterFixture().currentSeason;
  const series=active.series['synthetic-qf-1'];
  Object.assign(series,{playerAId:'GP-A',playerAName:'Synthetic Gold Alpha',playerBId:'GP-B',playerBName:'Synthetic Gold Beta'});
  const row={...seed.matchups[0],seasonId:active.id,seriesId:series.id,seasonSeriesId:series.id,
    roundId:series.roundId,gameNumber:1,seriesGameNumber:1,matchupType:'tournament'};
  seed.currentSeason=active;
  seed.matchups=[row];
  seed.schedule[0].matchups=[row];
  const {page,context}=await stageTaskCollection(t,undefined,{resettable:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const tournament=await openScoringPage(context,'tournament.html');
  await tournament.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().currentSeason?.series['synthetic-qf-1']?.winsA===1
    && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  await tournament.close();
  const matchups=await openScoringPage(context,'matchups.html');
  await settleRollbackSourceMirror(matchups);
  const before=await savedSettlement(matchups);
  const beforeSeries=(await canonicalSnapshot(matchups)).currentSeason.series[series.id];
  matchups.removeAllListeners('dialog');
  let side=0;
  matchups.on('dialog',dialog=>dialog.type()==='prompt' ? dialog.accept(['50','55'][side++]) : dialog.dismiss());
  await matchups.locator('#matchupsChronological > section').filter({hasText:'Synthetic Gold Beta'})
    .locator('.matchup-collapsible-header').click();
  await matchups.locator('#matchupsChronological .matchup-item').filter({hasText:'Synthetic Gold Beta'})
    .getByRole('button',{name:'Edit scores'}).press('Enter');
  await matchups.waitForURL(/rollback\.html\?profile=/).catch(async error=>{
    throw new Error(JSON.stringify({status:await matchups.locator('#matchupCorrectionStatus').innerText(),
      url:matchups.url().split('/').at(-1),prompts:side,
      current:(await savedSettlement(matchups)).row.goldOutcome.adjustmentRevision,
      before:before.row,result:beforeSeries.gameResults}),{cause:error});
  });
  await settlementStatus(matchups).waitFor();
  const after=await savedSettlement(matchups), state=await canonicalSnapshot(matchups);
  const corrected=state.currentSeason.series[series.id];
  assert.equal(after.row.goldOutcome.winnerId,'GP-B');
  assert.deepEqual([corrected.winsA,corrected.winsB,corrected.status],[0,1,'active']);
  assert.deepEqual(corrected.gameResults.map(item=>[item.matchupId,item.winnerId]),[[settledGameId,'GP-B']]);
  assert.deepEqual(after.ledger.slice(0,before.ledger.length),before.ledger);
  assert.deepEqual(after.ledger.slice(before.ledger.length).map(item=>[item.type,item.playerId,item.amount]).sort(),
    [['matchup_adjustment','GP-A',-3.5],['matchup_adjustment','GP-B',3]]);

  const reopened=await openScoringPage(context,'matchups.html');
  await settleRollbackSourceMirror(reopened);
  const id=await startSettlement(reopened,after.row,[60,55]);
  const loader=await rollbackLoader(context);
  const saved=await fullProfileResume(loader,id);
  assert.equal(saved.receipt.intent.profile.settlement.season.result.winnerId,'GP-A');
  assert.equal((await fullProfileResume(loader,id)).replayed,true);
  const final=await savedSettlement(loader);
  assert.deepEqual(final.ledger.slice(0,after.ledger.length),after.ledger);
  assert.deepEqual(final.ledger.slice(after.ledger.length).map(item=>[item.playerId,item.amount]).sort(),[['GP-A',3],['GP-B',-3]]);

  const settings=await openScoringPage(context,'settings.html');
  await settleRollbackSourceMirror(settings);
  const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const destination=await rollbackLoader(target.context);
  assert.deepEqual(await restoreCompletionCheckpoint(destination,checkpoint),{verified:true,checksum:checkpoint.checksum});
  const restored=await canonicalSnapshot(destination);
  assert.deepEqual(restored.goldLedger,final.ledger);
  assert.deepEqual(restored.currentSeason,(await canonicalSnapshot(loader)).currentSeason);
});

async function ownedGoldPage(t,{profile,seed=settlementFixture()}={}) {
  const fixture=await stageTaskCollection(t,profile?.context,{resettable:true,goldCollection:true,settlementSeed:seed});
  await admitCollection(fixture.page);
  await fixture.page.close();
  const ledger=await openScoringPage(fixture.context,'gold_ledger.html');
  const ready=await ledger.evaluate(()=>window.taskPointsGoldLedgerReady);
  assert.equal(ready,true,await ledger.locator('#ledgerLaunchMeta').innerText());
  return {...fixture,ledger};
}

const goldProof=page=>page.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedGold());
const goldWallet=(rows,player)=>rows.filter(row=>row.playerId===player).reduce((total,row)=>total+Math.round(row.amount*10),0)/10;

async function useGoldAdjustment(ledger,mode,amount,note,player='GP-A') {
  ledger.removeAllListeners('dialog');
  ledger.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss());
  await ledger.locator('#goldManualPlayer').selectOption(player);
  await ledger.locator('#goldManualMode').selectOption(mode);
  await ledger.locator('#goldManualAmount').fill(amount);
  await ledger.locator('#goldManualNote').fill(note);
  await ledger.locator('#goldManualSubmit').click();
  const status=ledger.locator('#goldManualStatus');
  await status.getByText(/Saved:/).waitFor().catch(async error=>{throw new Error(await status.innerText(),{cause:error});});
}

test('M07 admits the full Gold ledger and uses the real Add, Subtract and Set controls',async t=>{
  const profile=await completionProfile(t);
  const seed=settlementFixture();
  seed.goldEconomy={...seed.goldEconomy,unknownEconomy:{retained:true}};
  seed.goldLedger=structuredClone(seed.goldLedger);
  seed.goldLedger[0].customMetadata={colour:'green'};
  const {ledger}=await ownedGoldPage(t,{profile,seed});
  const original=(await goldProof(ledger)).payload;
  assert.deepEqual(original,{goldLedger:seed.goldLedger,goldEconomy:seed.goldEconomy});
  await useGoldAdjustment(ledger,'add','1.2','First synthetic credit');
  await useGoldAdjustment(ledger,'subtract','0.7','Synthetic debit');
  await useGoldAdjustment(ledger,'set','18.1','Independent synthetic adjustment');
  const read=(await goldProof(ledger)).payload;
  assert.deepEqual(read.goldLedger.slice(0,5),seed.goldLedger);
  assert.deepEqual(read.goldLedger.slice(5).map(row=>[row.meta.mode,row.amount,row.balanceAfter]),
    [['add',1.2,14.2],['subtract',-0.7,13.5],['set',4.6,18.1]]);
  assert.deepEqual(read.goldEconomy,seed.goldEconomy);
  await ledger.locator('#goldBalances .gold-balance-card').filter({hasText:'Synthetic Gold Alpha'}).getByText('18.1',{exact:true}).waitFor();
  assert.equal(goldWallet(read.goldLedger,'GP-B'),18);
  const raw=await canonicalSnapshot(ledger);
  assert.deepEqual(raw.goldLedger,read.goldLedger);
  assert.deepEqual(raw.goldEconomy,read.goldEconomy);
  await assert.rejects(ledger.evaluate(()=>{
    const current=TaskPointsCore.readTaskPointsStoredState();
    current.goldLedger=[];
    return TaskPointsCore.writeTaskPointsStoredState(current);
  }),/verified Gold transition/);
  const reopened=await openScoringPage(await profile.restart(),'gold_ledger.html');
  assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  assert.deepEqual((await goldProof(reopened)).payload,read);
  await reopened.locator('#goldBalances .gold-balance-card').filter({hasText:'Synthetic Gold Alpha'}).getByText('18.1',{exact:true}).waitFor();
});

test('M07 historical Gold recalculation uses Main replay rules and its verified recovery checkpoint',async t=>{
  const seed=settlementFixture();
  seed.goldLedger=structuredClone(seed.goldLedger);
  seed.goldLedger[2].amount=2;
  seed.goldLedger[2].balanceAfter=12;
  seed.goldLedger[4].balanceAfter=14;
  const {ledger}=await ownedGoldPage(t,{seed});
  const before=(await goldProof(ledger)).payload.goldLedger;
  const projected=await ledger.evaluate(()=>TaskPointsGoldRecalculation.preview());
  assert.deepEqual(projected.changes.map(row=>[row.playerId,row.before,row.after]),[['GP-A',14,13]]);
  await ledger.locator('#goldRecalcSection summary').click();
  await ledger.locator('#goldRecalcPreviewButton').click();
  ledger.removeAllListeners('dialog');
  ledger.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss());
  await ledger.locator('#goldRecalcApplyButton').click();
  await ledger.locator('#goldRecalcStatus').getByText(/Verified: 1 corrections saved/).waitFor();
  const after=(await goldProof(ledger)).payload.goldLedger;
  assert.deepEqual(after.slice(0,before.length),before);
  assert.deepEqual([after.at(-1).type,after.at(-1).amount,after.at(-1).balanceAfter],['gold_recalculation_adjustment',-1,13]);
  assert.deepEqual(await ledger.evaluate(async()=> (await TaskPointsCore.readVerifiedGoldRepairBackup()).state.goldLedger),before);
  assert.deepEqual((await ledger.evaluate(()=>TaskPointsGoldRecalculation.preview())).changes,[]);
  await useGoldAdjustment(ledger,'add','1.1','Independent settlement evidence after recalculation');
  const advanced=(await goldProof(ledger)).payload;
  await ledger.locator('#goldRecalcRestoreBackupButton').click();
  await ledger.locator('#goldRecalcStatus').getByText(/does not match an undisturbed recalculation/).waitFor();
  assert.deepEqual((await goldProof(ledger)).payload,advanced);
});

test('M07 deliberate pre-recalculation Gold backup restore is restart-safe and preserves the ledger',async t=>{
  const profile=await completionProfile(t),seed=settlementFixture();
  seed.goldLedger=structuredClone(seed.goldLedger);
  seed.goldLedger[2].amount=2;
  seed.goldLedger[2].balanceAfter=12;
  seed.goldLedger[4].balanceAfter=14;
  const {ledger}=await ownedGoldPage(t,{profile,seed});
  const before=await canonicalSnapshot(ledger);
  const openRecalc=tab=>tab.locator('#goldRecalcSection summary').click();
  const restore=tab=>tab.locator('#goldRecalcRestoreBackupButton');
  await openRecalc(ledger);
  allowRecoveryDialogs(ledger);
  await ledger.locator('#goldRecalcPreviewButton').click();
  await ledger.locator('#goldRecalcApplyButton').click();
  await ledger.locator('#goldRecalcStatus').getByText(/Verified: 1 corrections saved/).waitFor();
  const originalAdjustment=(await canonicalSnapshot(ledger)).goldLedger.at(-1);
  await useGoldAdjustment(ledger,'add','1.1','Later adjustment to an independent wallet','GP-B');
  const corrected=await canonicalSnapshot(ledger);
  const hash=await ledger.evaluate(async()=>(await TaskPointsCore.readVerifiedGoldRepairBackup()).rawHash);
  await ledger.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.intent?.profile?.gold?.kind==='restore-recalculation')
        throw new DOMException('Synthetic Gold restore receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await restore(ledger).click();
  await ledger.locator('#goldRecalcStatus').getByText(/Synthetic Gold restore receipt quota/).waitFor();
  await assert.rejects(goldProof(ledger),/recovery_evidence_blocks_task_write/);
  const held=await canonicalSnapshot(ledger), inverse=held.goldLedger.at(-1);
  assert.deepEqual(held.goldLedger.slice(0,-1),corrected.goldLedger);
  assert.deepEqual([inverse.amount,inverse.balanceAfter,inverse.meta.backupHash,inverse.meta.reversedTransactionId],
    [1,14,hash,originalAdjustment.id]);
  assert.equal(goldWallet(held.goldLedger,'GP-B'),goldWallet(corrected.goldLedger,'GP-B'));
  assert.deepEqual(held.matchups,before.matchups);
  const restarted=await openScoringPage(await profile.restart(),'gold_ledger.html');
  assert.equal(await restarted.evaluate(()=>taskPointsGoldLedgerReady),true,await restarted.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(restarted)).payload.goldLedger,held.goldLedger);
  await openRecalc(restarted);
  allowRecoveryDialogs(restarted);
  await restore(restarted).click();
  await restarted.locator('#goldRecalcStatus').getByText(/already restored/).waitFor();
  assert.deepEqual((await goldProof(restarted)).payload.goldLedger,held.goldLedger);
  assert.equal(await restarted.evaluate(async()=>(await TaskPointsCore.readVerifiedGoldRepairBackup()).rawHash),hash);
});

test('M07 refuses a contradictory legacy running balance without editing Gold evidence',async t=>{
  const seed=settlementFixture();
  seed.goldLedger=structuredClone(seed.goldLedger);
  seed.goldLedger[3].balanceAfter=99;
  const {page}=await stageTaskCollection(t,undefined,{goldCollection:true,settlementSeed:seed});
  const before=await canonicalSnapshot(page);
  await assert.rejects(admitCollection(page),/owned_gold_balance_unverified/);
  assert.deepEqual((await canonicalSnapshot(page)).goldLedger,before.goldLedger);
  const unmatched=settlementFixture();
  unmatched.goldLedger=unmatched.goldLedger.slice(0,4);
  const incomplete=await stageTaskCollection(t,undefined,{goldCollection:true,settlementSeed:unmatched});
  await assert.rejects(admitCollection(incomplete.page),/owned_gold_transfer_unverified/);
  assert.deepEqual((await canonicalSnapshot(incomplete.page)).goldLedger,unmatched.goldLedger);
});

test('M07 Gold restore holds a repair after a later paid game used the repaired wallet',async t=>{
  const seed=settlementFixture(),day=quietDate;
  seed.goldLedger=structuredClone(seed.goldLedger);
  seed.goldLedger[2].amount=2;
  seed.goldLedger[2].balanceAfter=12;
  seed.goldLedger[4].balanceAfter=14;
  Object.assign(seed.players[0],{baseline:30,variance:0});
  Object.assign(seed.players[1],{baseline:70,variance:0,greed:100});
  const fixtureId='synthetic-dependent-gold-'+day;
  seed.schedule.push({date:day,participantSignature:'GP-A|GP-B|YOU',byeIds:['YOU'],
    matchups:[{id:fixtureId,playerAId:'GP-A',playerBId:'GP-B'}]});
  const {context,page}=await stageTaskCollection(t,undefined,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const ledger=await openSeasonDay(context,'gold_ledger.html',day+'T17:00:00Z');
  allowRecoveryDialogs(ledger);
  await ledger.locator('#goldRecalcSection summary').click();
  await ledger.locator('#goldRecalcPreviewButton').click();
  await ledger.locator('#goldRecalcApplyButton').click();
  await ledger.locator('#goldRecalcStatus').getByText(/Verified: 1 corrections saved/).waitFor();
  const backupHash=await ledger.evaluate(async()=>(await TaskPointsCore.readVerifiedGoldRepairBackup()).rawHash);
  const repaired=(await goldProof(ledger)).payload.goldLedger;
  assert.equal(goldWallet(repaired,'GP-A'),13);
  await ledger.close();

  const players=await openSeasonDay(context,'game.html',day+'T17:00:00Z');
  await players.locator('#simulatePlayersToday').click();
  await players.getByText('Matchups and Gold verified.',{exact:true}).waitFor();
  const played=await canonicalSnapshot(players),game=played.matchups.find(row=>row.id===fixtureId);
  assert.equal(game.playerBEffects.opponentGold,13);
  assert.equal(game.goldOutcome.loserPregameGold,13);
  assert.equal(played.goldLedger.some(row=>row.matchupId===fixtureId && row.type==='matchup_margin'),true);
  await players.close();

  const restore=await openSeasonDay(context,'gold_ledger.html',day+'T18:00:00Z');
  allowRecoveryDialogs(restore);
  await restore.locator('#goldRecalcSection summary').click();
  await restore.locator('#goldRecalcRestoreBackupButton').click();
  await restore.locator('#goldRecalcStatus').getByText(/does not match an undisturbed recalculation/).waitFor();
  assert.deepEqual((await canonicalSnapshot(restore)).matchups,played.matchups);
  assert.deepEqual((await goldProof(restore)).payload.goldLedger,played.goldLedger);
  assert.equal(await restore.evaluate(async()=>(await TaskPointsCore.readVerifiedGoldRepairBackup()).rawHash),backupHash);
});

test('M07 serializes two Gold tabs and replays a quota-interrupted transaction after restart',async t=>{
  const profile=await completionProfile(t);
  const {context,ledger}=await ownedGoldPage(t,{profile});
  const peer=await openScoringPage(context,'gold_ledger.html');
  assert.equal(await peer.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  await settleRollbackSourceMirror(ledger);
  const makeWork=(tab,note)=>tab.evaluate(note=>{
    const request={playerId:'GP-A',mode:'add',amount:'1.1',note};
    return {kind:'manual',request,confirmed:TaskPointsManualGoldAdjustment.preview(request)};
  },note);
  const commit=(tab,work,id)=>tab.evaluate(([work,id])=>TaskPointsStateRuntimeV2.commitIsolatedGold(work,id),[work,id]);
  const [first,second]=await Promise.all([makeWork(ledger,'A'),makeWork(peer,'B')]);
  const intents=[first,second];
  const race=await Promise.allSettled([commit(ledger,first),commit(peer,second)]);
  assert.equal(race.filter(item=>item.status==='fulfilled').length,1);
  const winner=race.findIndex(item=>item.status==='fulfilled');
  assert.equal(race[winner].value.confirmedDurable,true);
  assert.equal(race[winner].value.transaction.meta.note,intents[winner].request.note);
  assert.equal(goldWallet((await goldProof(ledger)).payload.goldLedger,'GP-A'),14.1);
  await peer.close();
  const live=await openScoringPage(context,'gold_ledger.html');
  assert.equal(await live.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  await settleRollbackSourceMirror(live);
  const request=await makeWork(live,'Interrupted at V2 receipt');
  const id=await live.evaluate(()=>crypto.randomUUID());
  await live.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (this.name==='mutations' && row?.intent?.operation==='change-gold-economy')
        throw new DOMException('Synthetic Gold receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await assert.rejects(commit(live,request,id),/Synthetic Gold receipt quota/);
  await assert.rejects(goldProof(live),/recovery_evidence_blocks_task_write/);
  assert.equal(await live.evaluate(()=>TaskPointsStateRuntimeV2.readIsolatedFullProfileRecovery('gold')),id);
  const reopened=await openScoringPage(await profile.restart(),'gold_ledger.html');
  assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  const saved=await commit(reopened,request,id);
  assert.equal(saved.replayed,true);
  assert.equal(saved.transaction.id,'gold:manual:'+id);
  assert.equal(saved.balance,15.2);
  assert.equal((await goldProof(reopened)).payload.goldLedger.filter(row=>row.id===saved.transaction.id).length,1);
  await assert.rejects(commit(reopened,{...request,request:{...request.request,note:'Different action'}},id),/owned_gold_action_conflict/);
});

test('M07 Settings rate and Home Yes or No interest decisions share the Gold ledger and survive restart',async t=>{
  const profile=await completionProfile(t);
  const {context,ledger}=await ownedGoldPage(t,{profile});
  const settings=await openScoringPage(context,'settings.html');
  await settings.locator('#goldInterestSettingsSection summary').click();
  await settings.locator('#goldInterestRateStatus').getByText(/Saved rate applies/).waitFor();
  await settings.locator('#goldInterestRateInput').fill('10');
  await settings.locator('#goldInterestRateSaveBtn').click();
  await settings.locator('#goldInterestRateStatus').getByText(/Saved 10%/).waitFor();
  assert.equal((await goldProof(ledger)).payload.goldEconomy.interestRatePercent,10);
  await Promise.all([settings.close(),ledger.close()]);
  const openOn=async (ctx,date)=>{
    const home=await ctx.newPage();
    home.setDefaultTimeout(12000);
    await home.clock.setFixedTime(new Date(date+'T06:00:00Z'));
    await home.goto(origin+prefix+'index.html');
    return home;
  };
  const first=await openOn(context,'2027-01-01');
  const offer=first.locator('#tpSeasonInterestModal');
  await offer.getByRole('button',{name:/Yes/}).click();
  await offer.waitFor({state:'hidden'});
  const paid=(await goldProof(first)).payload;
  assert.deepEqual(paid.goldLedger.filter(row=>row.type==='season_interest').map(row=>[row.playerId,row.amount]).sort(),
    [['GP-A',1.3],['GP-B',1.8]]);
  const restarted=await profile.restart();
  const again=await openOn(restarted,'2027-01-01');
  const replay=await again.evaluate(()=>TaskPointsGoldSeasonInterest.ensureSeasonDecision());
  assert.equal(replay.status,'applied');
  assert.deepEqual((await goldProof(again)).payload,paid);
  await again.close();
  const next=await openOn(restarted,'2027-03-01');
  const nextOffer=next.locator('#tpSeasonInterestModal');
  await nextOffer.getByRole('button',{name:/No/}).click();
  await nextOffer.waitFor({state:'hidden'});
  const declined=(await goldProof(next)).payload;
  assert.deepEqual(declined.goldLedger,paid.goldLedger);
  assert.deepEqual(declined.goldEconomy.seasonInterestDecisions.map(row=>[row.seasonStartDateKey,row.status]),
    [['2027-01-01','applied'],['2027-03-01','skipped']]);
});

function recordedFinalsFixture() {
  const seed=settlementFixture();
  const seasonId='synthetic-gold-finals',seriesId='synthetic-gold-final-series';
  const gameId='m07-final-game',day='2026-11-17';
  const game={id:gameId,dateKey:day,date:day,playerAId:'GP-A',playerBId:'GP-B',scoreA:61,scoreB:41,
    playerAScore:61,playerBScore:41,winnerId:'GP-A',loserId:'GP-B',seasonId,seriesId,roundId:'finals',matchupType:'tournament'};
  const season={id:seasonId,monthKey:'2026-11',endDate:day,endDateKey:day,
    status:'champion_crowned',championId:'GP-A',series:{[seriesId]:{id:seriesId,roundId:'finals',status:'complete',
      playerAId:'GP-A',playerBId:'GP-B',winsA:1,winsB:0,bestOf:1,winsNeeded:1,winnerId:'GP-A',loserId:'GP-B',
      gameResults:[{matchupId:gameId,dateKey:day,winnerId:'GP-A',playerAScore:61,playerBScore:41}]}}};
  seed.matchups=[...seed.matchups,game];
  seed.currentSeason=season;
  return {seed,seasonId,seriesId,gameId};
}

test('M07 recorded Finals results settle the matchup and champion exactly once',async t=>{
  const profile=await completionProfile(t);
  const {seed,seasonId,seriesId,gameId}=recordedFinalsFixture();
  const {ledger}=await ownedGoldPage(t,{profile,seed});
  const settled=(await goldProof(ledger)).payload;
  const before=seed.goldLedger.length;
  assert.deepEqual(settled.goldLedger.slice(0,before),seed.goldLedger);
  assert.equal(settled.goldLedger.filter(row=>row.matchupId===gameId && row.type==='matchup_margin').length,1,
    await ledger.locator('#ledgerLaunchMeta').innerText());
  assert.equal(settled.goldLedger.filter(row=>row.seasonId===seasonId && row.type==='champion_bonus').length,1);
  assert.equal((await canonicalSnapshot(ledger)).matchups.find(row=>row.id===gameId).goldOutcome.winnerId,'GP-A');
  const again=await openScoringPage(await profile.restart(),'gold_ledger.html');
  assert.equal(await again.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  assert.deepEqual((await goldProof(again)).payload,settled);

  const ambiguous=structuredClone(seed);
  ambiguous.currentSeason.series[seriesId].gameResults[0].matchupId='missing-result';
  const held=await ownedGoldPage(t,{seed:ambiguous});
  assert.deepEqual((await goldProof(held.ledger)).payload.goldLedger,seed.goldLedger);
  await held.ledger.locator('#ledgerLaunchMeta').getByText(/Championship payout lacks verified Finals results/).waitFor();
});

test('M06 Season archive control requires the original Finals payout and resumes after restart',async t=>{
  const profile=await completionProfile(t),{seed,seasonId,seriesId}=recordedFinalsFixture();
  seed.currentSeason.meta={adminMode:true};
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const season=await openScoringPage(context,'season.html');
  await settleRollbackSourceMirror(season);
  const action=tab=>tab.locator('[data-season-action="admin-finalize-season"]');
  const reported=[];
  allowRecoveryDialogs(season,reported);
  await action(season).click();
  await season.waitForFunction(()=>!document.querySelector('[data-season-action="admin-finalize-season"]').disabled);
  assert.match(reported.at(-1),/needs one verified championship payout/);
  assert.equal((await canonicalSnapshot(season)).currentSeason.id,seasonId);

  const ledger=await openScoringPage(context,'gold_ledger.html');
  assert.equal(await ledger.evaluate(()=>taskPointsGoldLedgerReady),true);
  const gold=(await goldProof(ledger)).payload;
  const source=await canonicalSnapshot(ledger);
  const payout=gold.goldLedger.find(row=>row.type==='champion_bonus' && row.seasonId===seasonId);
  assert.ok(payout);
  await ledger.close();
  await season.reload();
  await settleRollbackSourceMirror(season);
  await season.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (this.name==='mutations' && row?.intent?.profile?.season?.kind==='finalize')
        throw new DOMException('Synthetic Season archive receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await action(season).click();
  await season.waitForFunction(()=>!document.querySelector('[data-season-action="admin-finalize-season"]').disabled);
  assert.match(reported.at(-1),/Synthetic Season archive receipt quota/);
  assert.ok(await season.evaluate(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')));
  await assert.rejects(goldProof(season),/recovery_evidence_blocks_task_write/);
  assert.deepEqual((await canonicalSnapshot(season)).goldLedger,gold.goldLedger);

  const reopened=await openScoringPage(await profile.restart(),'season.html');
  await reopened.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  const saved=await canonicalSnapshot(reopened), receipts=await seasonOperations(reopened);
  assert.equal(saved.currentSeason,null);
  assert.equal(saved.latestSeasonId,seasonId);
  const [archive]=saved.seasonHistory.filter(row=>row.id===seasonId);
  assert.equal(saved.seasonHistory.filter(row=>row.id===seasonId).length,1);
  assert.equal(archive.status,'finalized');
  assert.deepEqual(archive.series[seriesId].gameResults,source.currentSeason.series[seriesId].gameResults);
  assert.deepEqual(saved.matchups,source.matchups);
  assert.deepEqual((await goldProof(reopened)).payload,gold);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.finalization.payoutId,payout.id);
  const retry=await reopened.evaluate(([day,seasonId])=>
    TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('finalize',day,{seasonId}),[quietDate,seasonId]);
  assert.equal(retry.unchanged,true);
  assert.deepEqual(await seasonOperations(reopened),receipts);
});

test('M07 Gold survives JSON, ZIP, a native restore, signed readmission and Reset All',async t=>{
  const {context,ledger}=await ownedGoldPage(t);
  await useGoldAdjustment(ledger,'add','1.1','Recovery evidence');
  const original=(await goldProof(ledger)).payload;
  await ledger.close();
  for (const name of ['synthetic-gold.json','synthetic-gold.zip']) {
    const settings=await openScoringPage(context,'settings.html');
    await settleRollbackSourceMirror(settings);
    const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(false,true));
    assert.equal(checkpoint.goldAuthority.owner.present,true);
    const buffer=name.endsWith('.zip') ? Buffer.from(await settings.evaluate(async data=>
      Array.from(new Uint8Array(await (await TaskPointsResponsiveExport.buildZipBlob([
        {path:'checkpoint.json',blob:new Blob([JSON.stringify(data)])}
      ])).arrayBuffer())),checkpoint)) : Buffer.from(JSON.stringify(checkpoint));
    allowRecoveryDialogs(settings);
    await settings.locator('#settingsImportInput').setInputFiles({name,buffer,
      mimeType:name.endsWith('.zip')?'application/zip':'application/json'});
    await settings.waitForURL(/rollback\.html\?profile=/);
    await fullProfileStatus(settings).getByText('Full profile verified.').waitFor();
    assert.deepEqual((await canonicalSnapshot(settings)).goldLedger,original.goldLedger);
    await settings.close();
  }
  const native=await rollbackLoader(context);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),reason:'Synthetic Gold rolling',
      storageKey:core.STORAGE_KEY,summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const restore=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,checkpoint=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',checkpoint.checksum);
  });
  assert.equal((await fullProfileResume(native,restore)).confirmedDurable,true);
  await native.close();
  const source=await openScoringPage(context,'settings.html');
  await settleRollbackSourceMirror(source);
  const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const destination=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(destination,frozen)).verified,true);
  assert.deepEqual((await canonicalSnapshot(destination)).goldLedger,original.goldLedger);
  const code=await destination.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
  const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  assert.equal((await destination.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant])).confirmedDurable,true);
  const readmitted=await openScoringPage(target.context,'settings.html');
  assert.deepEqual((await goldProof(readmitted)).payload,original);
  await settleRollbackSourceMirror(readmitted);
  const reset=await fullProfileWrite(readmitted,'reset-full-profile');
  assert.equal((await fullProfileResume(await rollbackLoader(target.context),reset)).confirmedDurable,true);
  const reopened=await openScoringPage(await target.restart(),'settings.html');
  assert.equal((await goldProof(reopened)).present,false);
  assert.deepEqual((await goldProof(reopened)).payload,{});
});

test('M07 linked matchup correction updates the Gold owner and Home wallet without re-awarding rows',async t=>{
  const seed=settlementFixture();
  seed.youName='Synthetic home wallet';
  const profile=await completionProfile(t);
  const {context,ledger}=await ownedGoldPage(t,{profile,seed});
  const game=await openScoringPage(context,'matchups.html');
  await settleRollbackSourceMirror(game);
  const original=await savedSettlement(game);
  const id=await startSettlement(game,original.row,[50,55]);
  const loader=await rollbackLoader(context);
  assert.equal((await fullProfileResume(loader,id)).confirmedDurable,true);
  const after=(await goldProof(ledger)).payload.goldLedger;
  assert.deepEqual(after.slice(0,original.ledger.length),original.ledger);
  assert.deepEqual(after.slice(original.ledger.length).map(row=>[row.playerId,row.amount]).sort(),[['GP-A',-3.5],['GP-B',3]]);
  assert.equal((await fullProfileResume(loader,id)).replayed,true);
  await game.close();
  await loader.close();
  await ledger.close();
  const current=await openScoringPage(context,'gold_ledger.html');
  assert.equal(await current.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  const home=await context.newPage();
  home.setDefaultTimeout(12000);
  await home.clock.setFixedTime(new Date(quietDate+'T06:00:00Z'));
  await home.goto(origin+prefix+'index.html');
  await home.waitForFunction(()=>getHomepageGoldValue('YOU')===0);
  await settleRollbackSourceMirror(home);
  current.removeAllListeners('dialog');
  current.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss());
  await current.locator('#goldManualPlayer').selectOption('YOU');
  await current.locator('#goldManualAmount').fill('3.2');
  await current.locator('#goldManualSubmit').click();
  await current.locator('#goldManualStatus').getByText(/now has 3.2 Gold/).waitFor();
  await home.waitForFunction(()=>getHomepageGoldValue('YOU')===3.2);
  const verified=(await goldProof(home)).payload.goldLedger;
  assert.equal(goldWallet(verified,'YOU'),3.2);
  assert.deepEqual(verified.slice(0,after.length),after);
  assert.deepEqual((await canonicalSnapshot(home)).goldLedger,verified);
});

test('M07 Home startup settles a newly recorded NPC matchup through the same Gold owner',async t=>{
  const seed=settlementFixture();
  const id='m07-home-unsettled',day=quietDate;
  const game={id,date:day,dateKey:day,playerAId:'GP-A',playerBId:'GP-B',scoreA:61,scoreB:41,
    playerAScore:61,playerBScore:41,winnerId:'GP-A',loserId:'GP-B'};
  seed.matchups=[...seed.matchups,game];
  seed.schedule=[...seed.schedule,{date:day,dateKey:day,matchups:[game]}];
  const {context,page}=await stageTaskCollection(t,undefined,{goldCollection:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const home=await openScoringPage(context,'index.html');
  const diagnostics=[];
  home.on('console',message=>{if (message.type()==='error') diagnostics.push(message.text().split('\n')[0]);});
  await home.waitForFunction(id=>TaskPointsCore.readTaskPointsStoredState().matchups.find(row=>row.id===id)?.goldOutcome?.settled
    && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null,id).catch(error=>{
    throw new Error(diagnostics.join(' | '),{cause:error});
  });
  const verified=(await goldProof(home)).payload;
  assert.equal(verified.goldLedger.filter(row=>row.matchupId===id && row.type==='matchup_margin').length,1);
  assert.deepEqual(verified.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  const ledger=await openScoringPage(context,'gold_ledger.html');
  assert.equal(await ledger.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  assert.deepEqual((await goldProof(ledger)).payload,verified);
});

function linkedSeasonFixture() {
  const seed=seasonWriterFixture(), round=seed.currentSeason;
  const original=round.series['synthetic-qf-1'];
  const player=(id,baseline,greed)=>({id,name:id,active:true,baseline,variance:0,greed,streaky:50});
  seed.players=[player('A',88,100),player('B',12,0),player('C',71,100),player('D',30,0),...seed.players];
  for (const [i,a,b] of [[1,'A','B'],[2,'C','D']]) {
    const id='m07-npc-series-'+i;
    round.series[id]={...original,id,seriesIndex:i+1,playerAId:a,playerAName:a,playerBId:b,playerBName:b};
  }
  seed.goldEconomy={...settlementFixture().goldEconomy,settledMatchupKeys:[]};
  seed.goldLedger=[['A',10],['B',200],['C',20],['D',140]].map(([id,amount])=>
    goldEntry('opening-'+id,'opening_balance',id,amount,amount,{dateKey:'2026-11-13',createdAtISO:'2026-11-13T12:00:00Z'}));
  return seed;
}

async function openSeasonDay(context,file,stamp){
  const page=await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('dialog',dialog=>dialog.dismiss());
  await page.clock.setFixedTime(new Date(stamp));
  await page.goto(origin+prefix+file);
  return page;
}

const seasonEvidence=page=>page.evaluate(async()=>{
  const hold=localStorage.getItem('taskpoints_recovery_write_lock_v1'), id=JSON.parse(hold)?.token;
  const changed=id && await new Promise((resolve,reject)=>{
    const open=indexedDB.open(TaskPointsStateRuntimeV2.DB_NAME);
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,get=db.transaction('meta').objectStore('meta').get('isolated-full-profile-recovery:'+id);
      get.onerror=()=>{db.close();reject(get.error);};
      get.onsuccess=()=>{
        db.close();
        const before=new Map(get.result?.evidence?.before?.entries), after=new Map(get.result?.evidence?.after?.entries);
        resolve([...new Set([...before.keys(),...after.keys()])].filter(key=>
          localStorage.getItem(key)!==(before.get(key) ?? null) && localStorage.getItem(key)!==(after.get(key) ?? null)));
      };
    };
  });
  return {status:document.querySelector('#homeSeasonRecoveryStatus')?.textContent,hold,changed,
    state:TaskPointsCore.readTaskPointsStoredState()?.currentSeason?.status,
    writes:legacyWrites.slice(-9).map(row=>row.key)};
});

test('M06 saved future Season slate waits for its date and recovers its exact games and Gold',async t=>{
  const profile=await completionProfile(t), seed=linkedSeasonFixture(), day='2026-12-01';
  const season=seed.currentSeason;
  season.endDate=season.endDateKey='2026-12-31';
  season.dateWindows=[{id:'quarterfinals',startDate:day,endDate:'2026-12-03',bestOf:5}];
  season.meta.roundStartDateKeys.quarterfinals=day;
  seed.completions[0].completedAtISO=day+'T14:00:00Z';
  const fixtures=Object.values(season.series).map(series=>({
    id:day+'_'+series.id+'_g1',date:day,dateKey:day,playerAId:series.playerAId,playerBId:series.playerBId,
    seasonId:season.id,seriesId:series.id,seriesGameNumber:1,roundId:series.roundId,matchupType:'tournament'
  }));
  seed.schedule=[{date:day,dateKey:day,seasonMatchupControl:true,matchups:fixtures,futureEvidence:'keep'}];
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const schedule=await openSeasonDay(context,'schedule.html','2026-11-30T23:50:00Z');
  await schedule.locator('#scheduleContainer').getByText('A vs B',{exact:true}).waitFor();
  assert.equal((await canonicalSnapshot(schedule)).schedule[0].futureEvidence,'keep');
  assert.deepEqual((await canonicalSnapshot(schedule)).matchups,[]);
  await schedule.close();
  const early=await openSeasonDay(context,'index.html',day+'T09:45:00Z');
  await assert.rejects(early.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('slate',day),day),/opens at 5 AM/);
  assert.deepEqual((await canonicalSnapshot(early)).goldLedger,seed.goldLedger);
  assert.deepEqual((await seasonOperations(early)),[]);
  await early.evaluate(()=>{
    const core=TaskPointsCore,current=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    core.saveStateSnapshot({...current,schedule:[],syntheticOtherEdit:'still writable'},{immediateWrite:true});
  });
  assert.deepEqual((await canonicalSnapshot(early)).schedule,seed.schedule);
  assert.equal((await canonicalSnapshot(early)).syntheticOtherEdit,'still writable');
  await early.close();
  await context.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.intent?.profile?.season?.kind==='slate')
        throw new DOMException('Synthetic scheduled slate receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  const home=await openSeasonDay(context,'index.html',day+'T20:00:00Z');
  await home.locator('#homeSeasonRecoveryStatus').getByText(/Synthetic scheduled slate receipt quota/).waitFor()
    .catch(async error=>{
      const games=await home.evaluate(day=>TaskPointsCore.runWithVerifiedTaskScoring(()=>{
        const core=TaskPointsCore,state=core.readTaskPointsStoredState();
        const roundId=core.getCurrentSeasonRoundIdForDate(day,state.currentSeason);
        return TaskPointsGreedGoldEconomy.projectLinkedSeason(state,day,{roundId,nowISO:day+'T12:00:00Z'}).state.matchups
          .map(({id,playerAId,playerBId,seasonId,seriesId,scoreA,scoreB})=>({id,playerAId,playerBId,seasonId,seriesId,scoreA,scoreB}));
      }),day).catch(error=>String(error));
      throw Error(JSON.stringify({evidence:await seasonEvidence(home),games}),{cause:error});
    });
  await assert.rejects(goldProof(home),/recovery_evidence_blocks_task_write/);
  const peer=await openSeasonDay(context,'schedule.html',day+'T20:00:00Z');
  await peer.locator('#scheduleContainer').getByText(/waiting for recovery verification/).waitFor();
  await peer.close();
  const held=await canonicalSnapshot(home);
  assert.deepEqual(held.matchups.map(row=>row.id).sort(),fixtures.map(row=>row.id).sort());
  const reopened=await openSeasonDay(await profile.restart(),'index.html',day+'T22:00:00Z');
  await reopened.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  const receipts=await seasonOperations(reopened);
  assert.equal(receipts.length,1);
  assert.deepEqual((await canonicalSnapshot(reopened)).matchups,held.matchups);
  assert.deepEqual((await goldProof(reopened)).payload.goldLedger,held.goldLedger);
  assert.equal((await canonicalSnapshot(reopened)).schedule[0].futureEvidence,'keep');
  assert.equal((await reopened.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('slate',day),day)).unchanged,true);
  assert.deepEqual(await seasonOperations(reopened),receipts);

  const missed=await stageTaskCollection(t,undefined,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(missed.page);
  await missed.page.close();
  const late=await openSeasonDay(missed.context,'index.html','2026-12-02T14:00:00Z');
  await late.locator('#homeSeasonRecoveryStatus').getByText(/fixtures for 2026-12-01 need review/).waitFor()
    .catch(async error=>{throw Error(JSON.stringify(await seasonEvidence(late)),{cause:error});});
  assert.deepEqual((await canonicalSnapshot(late)).schedule,seed.schedule);
  assert.deepEqual((await canonicalSnapshot(late)).matchups,[]);
  assert.deepEqual((await goldProof(late)).payload.goldLedger,seed.goldLedger);
});

test('M06 delayed startup resumes an unplayed fixture with a verified plan before the next cutoff',async t=>{
  const profile=await completionProfile(t),seed=linkedSeasonFixture(),day=quietDate;
  const season=seed.currentSeason;
  const fixtures=Object.values(season.series).map(series=>({
    id:day+'_'+series.id+'_g1',date:day,dateKey:day,playerAId:series.playerAId,playerBId:series.playerBId,
    seasonId:season.id,seriesId:series.id,seriesGameNumber:1,roundId:series.roundId,matchupType:'tournament'
  }));
  seed.schedule=[{date:day,dateKey:day,seasonMatchupControl:true,matchups:fixtures}];
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  await context.addInitScript(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if (this===localStorage && key==='taskpoints_v1' && JSON.parse(this.getItem('taskpoints_recovery_write_lock_v1'))?.seasonMaintenance)
        throw new DOMException('Synthetic Season snapshot quota before the first game','QuotaExceededError');
      return set.call(this,key,value);
    };
  });
  const home=await openSeasonDay(context,'index.html',day+'T18:00:00Z');
  await home.locator('#homeSeasonRecoveryStatus').getByText(/quota before the first game/).waitFor()
    .catch(async error=>{throw Error(JSON.stringify(await seasonEvidence(home)),{cause:error});});
  const before=await canonicalSnapshot(home);
  assert.deepEqual(before.matchups,[]);
  assert.deepEqual(before.goldLedger,seed.goldLedger);
  await assert.rejects(goldProof(home),/recovery_evidence_blocks_task_write/);

  const resumed=await openSeasonDay(await profile.restart(),'index.html','2026-11-19T09:50:00Z');
  await resumed.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  const committed=await canonicalSnapshot(resumed), receipts=await seasonOperations(resumed);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.day,day);
  assert.deepEqual(committed.matchups.map(row=>row.id).sort(),fixtures.map(row=>row.id).sort());
  assert.ok(committed.matchups.every(row=>row.date===day && Number.isFinite(row.scoreA) && Number.isFinite(row.scoreB)));
  assert.deepEqual((await goldProof(resumed)).payload.goldLedger,committed.goldLedger);
  assert.equal(new Set(committed.goldLedger.map(row=>row.id)).size,committed.goldLedger.length);
  const reopened=await openSeasonDay(await profile.restart(),'index.html','2026-11-19T09:55:00Z');
  assert.deepEqual(await seasonOperations(reopened),receipts);
  assert.deepEqual((await goldProof(reopened)).payload.goldLedger,committed.goldLedger);
});

test('M06 automatic Season 3 rollover restarts from a durable plan across the month boundary',async t=>{
  const profile=await completionProfile(t), day='2026-10-01', seed=linkedSeasonFixture();
  const prior=recordedFinalsFixture(), priorDay='2026-09-30';
  const season=prior.seed.currentSeason, final=season.series[prior.seriesId];
  Object.assign(season,{monthKey:'2026-09',startDate:'2026-09-01',endDate:priorDay,endDateKey:priorDay,championId:'A'});
  Object.assign(final,{playerAId:'A',playerBId:'B',winnerId:'A',loserId:'B'});
  Object.assign(final.gameResults[0],{dateKey:priorDay,winnerId:'A'});
  seed.currentSeason=season;
  seed.matchups=[{...prior.seed.matchups.find(row=>row.id===prior.gameId),date:priorDay,dateKey:priorDay,
    playerAId:'A',playerBId:'B',winnerId:'A',loserId:'B'}];
  seed.goldEconomy={...seed.goldEconomy,launchDateKey:'2026-09-01'};
  seed.goldLedger=seed.goldLedger.map(row=>({...row,dateKey:'2026-09-01',createdAtISO:'2026-09-01T12:00:00Z'}));
  seed.players=Array.from({length:59},(_,index)=>({id:'synthetic-qualifier-'+index,name:'Synthetic qualifier '+index,
    active:true,baseline:30+index%45,variance:0}));
  seed.players.push(...linkedSeasonFixture().players.slice(0,4));
  seed.completions=[];
  seed.seasonHistory=[{id:'archived-synthetic-season',status:'finalized',label:'Preserve prior archive',seasonEvidence:{keep:true}}];
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await settleRollbackSourceMirror(page);
  await page.close();
  const before=await openSeasonDay(context,'gold_ledger.html','2026-10-01T03:55:00Z');
  assert.equal(await before.evaluate(()=>taskPointsGoldLedgerReady),true,await before.locator('#ledgerLaunchMeta').innerText());
  const opening=await canonicalSnapshot(before);
  assert.equal(opening.currentSeason.id,prior.seasonId);
  const gold=(await goldProof(before)).payload;
  const champion=gold.goldLedger.find(row=>row.type==='champion_bonus' && row.seasonId===prior.seasonId);
  assert.ok(champion);
  await before.close();
  await context.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='meta' && row?.intent?.profile?.season?.kind==='rollover') {
        (window.rolloverStagingIds ||= []).push(row.intent.actionId);
        if (window.rolloverStagingIds.length===1) {
          const key='taskpoints_storage_data_loss_guard_v1', diagnostic=JSON.parse(localStorage.getItem(key)) || {};
          localStorage.setItem(key,JSON.stringify({...diagnostic,syntheticConcurrentRolloverDiagnostic:row.intent.actionId}));
        }
      }
      if (this.name==='mutations' && row?.intent?.profile?.season?.kind==='rollover')
        throw new DOMException('Synthetic rollover receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  const first=await openSeasonDay(context,'index.html',day+'T14:00:00Z');
  await first.locator('#homeSeasonRecoveryStatus').getByText(/Synthetic rollover receipt quota/).waitFor()
    .catch(async error=>{throw Error(JSON.stringify(await seasonEvidence(first)),{cause:error});});
  const stagedIds=await first.evaluate(()=>window.rolloverStagingIds);
  assert.equal(stagedIds.length,2);
  assert.equal(stagedIds[0],stagedIds[1]);
  const staged=await canonicalSnapshot(first);
  assert.equal(staged.currentSeason.seeds.length,60);
  assert.equal(Object.values(staged.currentSeason.series).filter(row=>row.roundId==='play_in').length,12);
  assert.deepEqual(staged.matchups,opening.matchups);
  assert.deepEqual(staged.players,opening.players);
  assert.deepEqual(staged.seasonHistory.slice(0,-1),opening.seasonHistory);
  const archive=staged.seasonHistory.at(-1);
  assert.deepEqual([archive.id,archive.status],[prior.seasonId,'finalized']);
  assert.deepEqual(archive.series[prior.seriesId].gameResults,opening.currentSeason.series[prior.seriesId].gameResults);
  assert.deepEqual(staged.goldLedger,gold.goldLedger);
  await assert.rejects(goldProof(first),/recovery_evidence_blocks_task_write/);
  const saved=await openSeasonDay(await profile.restart(),'index.html',day+'T09:50:00Z');
  await saved.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  const receipts=await seasonOperations(saved);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.kind,'rollover');
  assert.equal(receipts[0].intent.actionId,stagedIds[0]);
  assert.equal(await saved.evaluate(()=>JSON.parse(localStorage.getItem('taskpoints_storage_data_loss_guard_v1')).syntheticConcurrentRolloverDiagnostic),stagedIds[0]);
  assert.equal(receipts[0].intent.profile.season.rollover.payoutId,champion.id);
  const forecast=receipts[0].intent.profile.forecast?.rows;
  assert.equal(forecast?.length,6);
  for (const row of forecast) {
    assert.ok(row.date>day && row.matchups.every(game=>game.seasonId===staged.currentSeason.id));
    assert.deepEqual(staged.schedule.find(saved=>saved.date===row.date),row);
  }
  assert.equal(forecast[0].date,'2026-10-02');
  assert.deepEqual(await canonicalSnapshot(saved),staged);
  assert.deepEqual((await goldProof(saved)).payload,gold);
});

test('M07 Tournament catches up a recorded multi-game Finals and settles its original payouts exactly once',async t=>{
  const profile=await completionProfile(t);
  const {seed,seasonId,seriesId,gameId}=recordedFinalsFixture();
  const series=seed.currentSeason.series[seriesId];
  Object.assign(series,{status:'active',bestOf:3,winsNeeded:2,winsA:0,winsB:0,winnerId:'',loserId:'',gameResults:[]});
  Object.assign(seed.currentSeason,{status:'active',championId:'',
    dateWindows:[{id:'finals',startDate:'2026-11-16',endDate:'2026-11-17',bestOf:3}],
    meta:{seasonMatchupControlEnabled:true,roundStartDateKeys:{finals:'2026-11-16'}}});
  const first=seed.matchups.find(row=>row.id===gameId);
  Object.assign(first,{date:'2026-11-16',dateKey:'2026-11-16',seriesGameNumber:1});
  const second={...first,id:gameId+'-2',date:'2026-11-17',dateKey:'2026-11-17',seriesGameNumber:2,
    scoreA:74,playerAScore:74,scoreB:51,playerBScore:51};
  seed.matchups.push(second);
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const tournament=await openSeasonDay(context,'tournament.html','2026-11-25T16:00:00Z');
  const errors=[];
  tournament.on('console',message=>{if (['warning','error'].includes(message.type())) errors.push(message.text().split('\n')[0]);});
  await tournament.waitForFunction(seasonId=>TaskPointsCore.readTaskPointsStoredState()?.goldLedger
    ?.some(row=>row.type==='champion_bonus' && row.seasonId===seasonId)
    && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null,seasonId)
    .catch(async error=>{throw Error(JSON.stringify({errors:errors.slice(-6),state:await seasonEvidence(tournament)}),{cause:error});});
  const current=await canonicalSnapshot(tournament),gold=(await goldProof(tournament)).payload;
  assert.equal(current.currentSeason.status,'champion_crowned');
  assert.deepEqual(current.currentSeason.series[seriesId].gameResults.map(row=>[row.matchupId,row.playerAScore,row.playerBScore]),
    [[gameId,61,41],[second.id,74,51]]);
  assert.deepEqual(gold.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  for (const id of [gameId,second.id])
    assert.equal(gold.goldLedger.filter(row=>row.type==='matchup_margin' && row.matchupId===id).length,1);
  assert.equal(gold.goldLedger.filter(row=>row.type==='champion_bonus' && row.seasonId===seasonId).length,1);
  const receipts=await seasonOperations(tournament);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.kind,'series');
  assert.ok(receipts[0].intent.profile.season.gold.settledKeys.includes('id:'+second.id));
  // Read the restarted profile before launching another automatic writer.
  const next=await openSeasonDay(await profile.restart(),'settings.html','2026-11-26T16:00:00Z');
  assert.deepEqual((await goldProof(next)).payload,gold);
  assert.deepEqual(await seasonOperations(next),receipts);
  const resumedContext=next.context();
  await next.close();
  const native=await rollbackLoader(resumedContext);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),
      reason:'Synthetic Finals and payout',storageKey:core.STORAGE_KEY,
      summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const restore=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,checkpoint=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',checkpoint.checksum);
  });
  assert.equal((await fullProfileResume(native,restore)).confirmedDurable,true);
  const nextContext=native.context();
  await native.close();
  const settings=await openSeasonDay(nextContext,'settings.html','2026-11-26T16:00:00Z');
  await settleRollbackSourceMirror(settings);
  const frozen=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const loader=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(loader,frozen)).verified,true);
  assert.deepEqual((await canonicalSnapshot(loader)).currentSeason,current.currentSeason);
  assert.deepEqual((await canonicalSnapshot(loader)).goldLedger,gold.goldLedger);
  const code=await loader.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),frozen);
  const authorization=await settings.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
  assert.equal((await loader.evaluate(([data,authorization])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(data,authorization),[frozen,authorization])).confirmedDurable,true);
  const readmitted=await openSeasonDay(target.context,'settings.html','2026-11-26T16:00:00Z');
  assert.deepEqual((await goldProof(readmitted)).payload,gold);
});

test('M06 recorded Play-In results advance the original winner into the next playable round',async t=>{
  const seed=linkedSeasonFixture(),season=seed.currentSeason,seasonId=season.id;
  seed.completions=[];
  const makeSeries=(id,roundId,fields)=>({id,seasonId,roundId,seriesIndex:1,bestOf:3,winsNeeded:2,
    status:'active',winsA:0,winsB:0,gameResults:[],...fields});
  season.series={
    'owned-play-in':makeSeries('owned-play-in','play_in',{roundIndex:0,playerAId:'A',playerBId:'B',
      nextSeriesId:'owned-r32',nextSlot:'B'}),
    'owned-r32':makeSeries('owned-r32','round_of_32',{roundIndex:1,status:'pending',playerAId:'C',playerBId:''})
  };
  season.dateWindows=[
    {id:'play_in',startDate:'2026-11-14',endDate:'2026-11-15',bestOf:3},
    {id:'round_of_32',startDate:'2026-11-19',endDate:'2026-11-22',bestOf:3}
  ];
  season.meta.roundStartDateKeys={play_in:'2026-11-14',round_of_32:'2026-11-19'};
  season.meta.adminMode=true;
  seed.matchups=['2026-11-14','2026-11-15'].map((day,index)=>({
    id:day+'_owned-play-in_g'+(index+1),date:day,dateKey:day,playerAId:'A',playerBId:'B',
    scoreA:80+index,scoreB:20,winnerId:'A',loserId:'B',
    seasonId,seriesId:'owned-play-in',roundId:'play_in',seriesGameNumber:index+1,matchupType:'tournament'
  }));
  const {context,page}=await stageTaskCollection(t,undefined,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const admin=await openSeasonDay(context,'season.html','2026-11-18T17:00:00Z');
  admin.removeAllListeners('dialog');
  const notified=admin.waitForEvent('dialog');
  const click=admin.locator('[data-season-action="admin-resync-results"]').click();
  const dialog=await notified;
  const result=dialog.message();
  await dialog.dismiss();
  await click;
  assert.match(result,/Re-sync complete.*applicable Gold were verified/);
  assert.equal((await seasonOperations(admin)).length,1);
  await admin.close();
  const tournament=await openSeasonDay(context,'tournament.html','2026-11-18T17:00:00Z');
  const errors=[];
  tournament.on('console',message=>{if (message.type()==='warning') errors.push(message.text().split('\n')[0]);});
  await tournament.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState()?.currentSeason
    ?.series?.['owned-r32']?.playerBId==='A' && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null)
    .catch(async error=>{throw Error(JSON.stringify({errors:errors.slice(-8),evidence:await seasonEvidence(tournament)}),{cause:error});});
  const caught=await canonicalSnapshot(tournament);
  assert.deepEqual(caught.currentSeason.series['owned-play-in'].gameResults.map(row=>row.matchupId),seed.matchups.map(row=>row.id));
  assert.equal(caught.currentSeason.series['owned-play-in'].winnerId,'A');
  assert.equal(caught.matchups.some(row=>row.seriesId==='owned-r32'),false);
  assert.equal(caught.goldLedger.filter(row=>row.type==='matchup_margin').length,2);
  const forecast=caught.schedule.find(row=>row.date==='2026-11-19');
  assert.equal(forecast?.forecastStatus,'preview');
  assert.deepEqual(forecast.matchups.filter(row=>row.seriesId==='owned-r32').map(row=>[row.playerAId,row.playerBId]),[['C','A']]);
  assert.equal((await seasonOperations(tournament)).length,1);
  await tournament.close();
  const home=await openSeasonDay(context,'index.html','2026-11-19T19:00:00Z');
  await home.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState()?.matchups?.some(row=>
    row.seriesId==='owned-r32' && row.goldOutcome?.settled) && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null)
    .catch(async error=>{throw Error(JSON.stringify(await seasonEvidence(home)),{cause:error});});
  const played=await canonicalSnapshot(home), next=played.matchups.find(row=>row.seriesId==='owned-r32');
  assert.deepEqual([next.playerAId,next.playerBId,next.dateKey,next.seriesGameNumber],['C','A','2026-11-19',1]);
  assert.equal(played.schedule.find(row=>row.date==='2026-11-19')?.isolatedSeasonForecast,undefined);
  assert.deepEqual(played.goldLedger.slice(0,caught.goldLedger.length),caught.goldLedger);
  assert.equal(played.goldLedger.filter(row=>row.matchupId===next.id && row.type==='matchup_margin').length,1);
});

test('M06 real Season slot repair admits only the recorded winner and rejects a stale tab',async t=>{
  const profile=await completionProfile(t),seed=structuredClone(settlementFixture()),day=quietDate;
  const season=linkedSeasonFixture().currentSeason,seasonId=season.id;
  seed.currentSeason=season;
  seed.players.push({id:'C',name:'C',active:true,baseline:40,variance:0});
  season.seeds=seed.players.map((player,index)=>({playerId:player.id,playerName:player.name,seed:index+1}));
  season.meta={...season.meta,adminMode:true,roundStartDateKeys:{quarterfinals:'2026-11-19'}};
  season.dateWindows=[{id:'quarterfinals',startDate:'2026-11-19',endDate:'2026-11-22',bestOf:3}];
  const original=seed.matchups[0];
  Object.assign(original,{seasonId,seriesId:'recorded-predecessor',roundId:'round_of_16',seriesGameNumber:1,matchupType:'tournament'});
  const successor='verify-empty-quarterfinal';
  season.series={
    'recorded-predecessor':{id:'recorded-predecessor',seasonId,roundId:'round_of_16',roundIndex:0,seriesIndex:1,
      playerAId:original.playerAId,playerBId:original.playerBId,winnerId:original.playerAId,loserId:original.playerBId,
      bestOf:1,winsNeeded:1,status:'complete',winsA:1,winsB:0,nextSeriesId:successor,nextSlot:'B',
      gameResults:[{matchupId:original.id,dateKey:settledDay,winnerId:original.playerAId,playerAScore:50,playerBScore:40}]},
    [successor]:{id:successor,seasonId,roundId:'quarterfinals',roundIndex:1,seriesIndex:1,playerAId:'C',playerBId:'',
      bestOf:3,winsNeeded:2,status:'pending',winsA:0,winsB:0,gameResults:[],customMetadata:{keep:true}}
  };
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const admin=await openSeasonDay(context,'season.html',day+'T17:00:00Z');
  const peer=await openSeasonDay(context,'season.html',day+'T17:00:00Z');
  admin.removeAllListeners('dialog');
  peer.removeAllListeners('dialog');
  const assigns=async(tab,id)=>{
    await tab.locator(`[data-admin-slot-player="${successor}"][data-slot="B"]`).selectOption(id);
    const message=tab.waitForEvent('dialog').then(async dialog=>{const result=dialog.message();await dialog.dismiss();return result;});
    await tab.locator(`[data-season-action="admin-assign-slot"][data-series-id="${successor}"][data-slot="B"]`).click();
    return message;
  };
  assert.match(await assigns(admin,'GP-B'),/Only an empty bracket slot with a verified recorded winner/);
  assert.equal((await seasonOperations(admin)).length,0);
  assert.match(await assigns(admin,'GP-A'),/recorded winner was verified/);
  assert.match(await assigns(peer,'GP-A'),/Season changed/);
  const updated=await canonicalSnapshot(admin),receipts=await seasonOperations(admin);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.assignment.predecessorId,'recorded-predecessor');
  assert.deepEqual(updated.currentSeason.series['recorded-predecessor'],season.series['recorded-predecessor']);
  assert.equal(updated.currentSeason.series[successor].playerBId,'GP-A');
  assert.deepEqual(updated.currentSeason.series[successor].customMetadata,{keep:true});
  assert.deepEqual(updated.goldLedger,seed.goldLedger);
  const restarted=await profile.restart();
  const schedule=await openSeasonDay(restarted,'schedule.html',day+'T19:00:00Z');
  await schedule.locator('#scheduleContainer').getByText(/C vs Synthetic Gold Alpha/).first().waitFor();
  assert.deepEqual((await canonicalSnapshot(schedule)).matchups,updated.matchups);
  const checked=await openSeasonDay(restarted,'season.html',day+'T19:00:00Z');
  assert.deepEqual(await seasonOperations(checked),receipts);
});

function linkedPlayersFixture() {
  const seed=linkedSeasonFixture();
  seed.currentSeason=null;
  seed.players=seed.players.filter(player=>player.id!=='M06-NPC');
  const participantSignature=['A','B','C','D','YOU'].join('|');
  const schedule=(date,pairs)=>({date,participantSignature,byeIds:['YOU'],
    matchups:pairs.map(([playerAId,playerBId])=>({id:'players-'+date+'-'+playerAId,playerAId,playerBId}))});
  seed.schedule=[schedule(quietDate,[['A','B'],['C','D']]),schedule('2026-11-19',[['C','B'],['A','D']]),
    {...schedule('2026-11-27',[['A','D'],['B','C']]),futureField:'preserve outside rolling window'}];
  return seed;
}

test('M06 roster retirement refreshes only verified future Season forecasts',async t=>{
  const profile=await completionProfile(t),seed=linkedSeasonFixture();
  seed.players.push({id:'forecast-bench-a',name:'Synthetic bench A',active:true,baseline:42},
    {id:'forecast-bench-b',name:'Synthetic bench B',active:true,baseline:42},
    {id:'forecast-retired',name:'Synthetic bench inactive',active:false,baseline:42});
  seed.currentSeason.dateWindows[0].endDate='2026-11-22';
  const savedDay={date:'2026-11-17',matchups:[],byeIds:[],unknownFixture:{keep:true}};
  seed.schedule=[savedDay];
  const originalSeason=structuredClone(seed.currentSeason);
  const {context,page}=await stageTaskCollection(t,profile.context,{gameRoster:true,goldCollection:true,
    gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const edit=async(target,id)=>{
    await target.locator('#viewCardBtn').click();
    await target.locator(`[data-act="edit"][data-id="${id}"]`).click();
    return target.locator('#playerEditorContent');
  };
  const first=await rosterGamePage(context);
  allowRecoveryDialogs(first);
  await settleRollbackSourceMirror(first);
  await (await edit(first,'forecast-retired')).locator('[data-act="delete"]').click();
  await playerChangeVerified(first);
  const projected=await canonicalSnapshot(first);
  const forecasts=projected.schedule.filter(row=>row.isolatedSeasonForecast===1);
  assert.ok(forecasts.length>0);
  assert.ok(forecasts.every(row=>row.date>quietDate && row.forecastStatus==='preview' && row.matchups.length===4));
  assert.ok(forecasts.every(row=>row.matchups.some(game=>[game.playerAId,game.playerBId].includes('forecast-bench-a'))));
  assert.deepEqual(projected.currentSeason,originalSeason);
  assert.deepEqual(projected.matchups,seed.matchups);
  assert.deepEqual(projected.goldLedger,seed.goldLedger);
  assert.deepEqual(projected.schedule.find(row=>row.date===savedDay.date),savedDay);
  const schedule=await openScoringPage(context,'schedule.html');
  await schedule.getByText('Projected pairings. The slate is confirmed on game day.').first().waitFor();
  await schedule.close();
  await first.close();
  const nextContext=await profile.restart();
  const retirement=await rosterGamePage(nextContext);
  allowRecoveryDialogs(retirement);
  const panel=await edit(retirement,'forecast-bench-a');
  await panel.locator('[data-field="active"]').uncheck();
  await panel.locator('[data-act="save"]').click();
  await playerChangeVerified(retirement);
  const held=(await canonicalSnapshot(retirement)).schedule.filter(row=>row.isolatedSeasonForecast===1);
  assert.ok(held.length>0 && held.every(row=>row.forecastStatus==='waiting' && row.matchups.length===0));
  await retirement.close();
  const removal=await rosterGamePage(nextContext);
  allowRecoveryDialogs(removal);
  await (await edit(removal,'forecast-bench-b')).locator('[data-act="delete"]').click();
  await playerChangeVerified(removal);
  const current=await canonicalSnapshot(removal);
  assert.ok(current.isolatedRetiredPlayerIds.includes('forecast-bench-b'));
  assert.ok(current.schedule.filter(row=>row.isolatedSeasonForecast===1).every(row=>row.matchups.length===3
    && row.matchups.every(game=>![game.playerAId,game.playerBId].some(id=>id.startsWith('forecast-bench-')))));
  assert.deepEqual(current.currentSeason,originalSeason);
  assert.deepEqual(current.matchups,projected.matchups);
  assert.deepEqual(current.goldLedger,projected.goldLedger);
  await removal.close();
  const refusal=await rosterGamePage(nextContext),alerts=[];
  allowRecoveryDialogs(refusal,alerts);
  await (await edit(refusal,'A')).locator('[data-act="delete"]').click();
  await refusal.locator('#gamePhotoStatus').getByText(/assigned to an undecided Season series/).waitFor();
  assert.ok(alerts.some(message=>/assigned to an undecided Season series/.test(message)));
  assert.deepEqual((await canonicalSnapshot(refusal)).schedule,current.schedule);
});

test('M07 real Matchups applies a late Task score correction as one net Gold adjustment',async t=>{
  const profile=await completionProfile(t),seed=linkedPlayersFixture(),day=quietDate;
  seed.schedule[0].matchups[1].playerBId='YOU';
  seed.schedule[0].byeIds=['D'];
  const reward={id:'synthetic-after-payout-correction',taskId:'done-row',title:'Synthetic earned correction',
    points:65,completedAtISO:'2026-11-16T18:00:00Z'};
  seed.completions.push(reward);
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const players=await openSeasonDay(context,'game.html',day+'T17:00:00Z');
  await players.locator('#simulatePlayersToday').click();
  await players.getByText('Matchups and Gold verified.',{exact:true}).waitFor();
  const saved=(await canonicalSnapshot(players)).matchups.find(row=>row.playerBId==='YOU');
  assert.equal(saved.scoreB,17);
  await players.close();
  const ledger=await openSeasonDay(context,'gold_ledger.html','2026-11-19T17:00:00Z');
  assert.equal(await ledger.evaluate(()=>taskPointsGoldLedgerReady),true,await ledger.locator('#ledgerLaunchMeta').innerText());
  const original=await canonicalSnapshot(ledger);
  const paid=original.matchups.find(row=>row.id===saved.id);
  assert.equal(paid.goldOutcome?.winnerId,'C');
  const oldPayout=original.goldLedger.filter(row=>row.matchupId===saved.id);
  assert.ok(oldPayout.length>0);
  await ledger.close();
  const log=await openSeasonDay(context,'log.html','2026-11-19T17:00:00Z');
  await logDateControl(log,reward.id).waitFor();
  await editLogDate(log,reward.id,day);
  await log.waitForFunction(id=>TaskPointsCore.runWithVerifiedTaskScoring(read=>
    read.completions.find(row=>row.id===id)?.completedAtISO.startsWith('2026-11-18')),reward.id);
  await log.close();

  await context.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.intent?.profile?.settlement?.you)
        throw new DOMException('Synthetic Task correction receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  const matchups=await openSeasonDay(context,'matchups.html','2026-11-19T17:00:00Z');
  const confirmations=[];
  allowRecoveryDialogs(matchups,confirmations);
  const section=matchups.locator('#matchupsChronological > section').filter({hasText:/Nov 18th, 2026/});
  await section.locator('.matchup-collapsible-header').click();
  const edit=section.locator('.matchup-item.you').getByRole('button',{name:'Edit scores'});
  await edit.click();
  await matchups.waitForURL(/rollback\.html\?profile=/).catch(async error=>{
    throw Error(JSON.stringify({status:await matchups.locator('#matchupCorrectionStatus').innerText(),
      paid,oldPayout,confirmations,history:original.gameHistory.filter(row=>row.playerId==='C' && row.date===day),
      slate:(await seasonOperations(matchups)).map(row=>row.intent.profile.season.provisionalYou)}),{cause:error});
  });
  const recovery=new URL(matchups.url()).searchParams.get('profile');
  await fullProfileStatus(matchups).getByText(/Synthetic Task correction receipt quota/).waitFor();
  await assert.rejects(goldProof(matchups),/recovery_evidence_blocks_task_write/);
  assert.ok(confirmations.some(message=>/verified Task score of 82/.test(message)));
  const resumed=await openSeasonDay(await profile.restart(),'rollback.html?profile='+recovery,'2026-11-19T18:00:00Z');
  await settlementStatus(resumed).waitFor();
  const corrected=await canonicalSnapshot(resumed),result=corrected.matchups.find(row=>row.id===saved.id);
  assert.deepEqual([result.scoreA,result.scoreB,result.winnerId,result.goldOutcome.adjustmentRevision],
    [paid.scoreA,82,'YOU',1]);
  assert.deepEqual(corrected.goldLedger.slice(0,original.goldLedger.length),original.goldLedger);
  const adjustments=corrected.goldLedger.slice(original.goldLedger.length);
  assert.ok(adjustments.length && adjustments.every(row=>row.type==='matchup_adjustment' && row.matchupId===saved.id));
  assert.equal(corrected.goldLedger.filter(row=>row.type==='matchup_margin' && row.matchupId===saved.id).length,
    oldPayout.filter(row=>row.type==='matchup_margin').length);
  assert.deepEqual(corrected.matchups.filter(row=>row.id!==saved.id),original.matchups.filter(row=>row.id!==saved.id));
  assert.deepEqual(corrected.gameHistory,original.gameHistory);
  const replay=await fullProfileResume(resumed,recovery);
  assert.equal(replay.replayed,true);
  assert.deepEqual(replay.receipt.intent.profile.settlement.adjustments,adjustments);
  const restarted=await openSeasonDay(resumed.context(),'gold_ledger.html','2026-11-19T20:00:00Z');
  assert.equal(await restarted.evaluate(()=>taskPointsGoldLedgerReady),true,await restarted.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(restarted)).payload.goldLedger,corrected.goldLedger);

  const current=restarted.context();
  await settleRollbackSourceMirror(restarted);
  await Promise.all([resumed.close(),restarted.close()]);
  const native=await rollbackLoader(current);
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),
      reason:'Synthetic corrected YOU settlement',storageKey:core.STORAGE_KEY,
      summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const nativeId=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,archive=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',archive.checksum);
  });
  assert.equal((await fullProfileResume(native,nativeId)).confirmedDurable,true);
  assert.deepEqual((await canonicalSnapshot(native)).matchups,corrected.matchups);
  assert.deepEqual((await canonicalSnapshot(native)).goldLedger,corrected.goldLedger);
  await native.close();
  const settings=await openSeasonDay(current,'settings.html','2026-11-19T20:00:00Z');
  await settleRollbackSourceMirror(settings);
  const frozen=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const detached=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(detached,frozen)).verified,true);
  assert.deepEqual((await canonicalSnapshot(detached)).matchups,corrected.matchups);
  assert.deepEqual((await canonicalSnapshot(detached)).goldLedger,corrected.goldLedger);
  const destination=await detached.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),frozen);
  const authorization=await settings.evaluate(value=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(value),destination);
  assert.equal((await detached.evaluate(([data,grant])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(data,grant),[frozen,authorization])).confirmedDurable,true);
  const readmitted=await openSeasonDay(target.context,'gold_ledger.html','2026-11-19T20:00:00Z');
  assert.deepEqual((await goldProof(readmitted)).payload.goldLedger,corrected.goldLedger);
  assert.deepEqual((await canonicalSnapshot(readmitted)).matchups,corrected.matchups);
});

test('M06 delayed Home restores consecutive skipped Season results across a month boundary once',async t=>{
  const profile=await completionProfile(t),seed=linkedSeasonFixture();
  const current=seed.currentSeason, archive={...structuredClone(current),id:'synthetic-prior-season',status:'finalized'};
  Object.assign(current,{monthKey:'2026-12',startDate:'2026-12-01',startDateKey:'2026-12-01',
    endDate:'2026-12-31',endDateKey:'2026-12-31',dateWindows:[{id:'quarterfinals',startDate:'2026-12-01',endDate:'2026-12-02',bestOf:5}]});
  current.meta.roundStartDateKeys.quarterfinals='2026-12-01';
  seed.seasonHistory=[archive];
  seed.completions=[];
  const results=[
    ['2026-11-30',archive.id,'A','B',55,44],
    ['2026-12-01',current.id,'C','D',63,21],
    ['2026-12-02',current.id,'A','B',60,40]
  ].map(([day,seasonId,a,b,scoreA,scoreB],i)=>({id:'skipped-synthetic-'+i,date:day,dateKey:day,seasonId,
    playerAId:a,playerBId:b,scoreA,scoreB,matchupType:'exhibition'}));
  seed.schedule=results.map(row=>({date:row.date,dateKey:row.date,seasonMatchupControl:true,matchups:[row]}));
  seed.matchups=[{...results[0],scoreB:undefined,partialEvidence:'keep'},results[1]];
  seed.gameHistory=results.flatMap(row=>['A','B'].map(side=>({id:row.id+'-'+side,date:row.date,
    playerId:row['player'+side+'Id'],score:row['score'+side],effects:{greedRating:0}})));
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const home=await openSeasonDay(context,'index.html','2026-12-03T20:30:00Z');
  await home.waitForFunction(ids=>ids.every(id=>TaskPointsCore.readTaskPointsStoredState().matchups.some(row=>row.id===id && row.goldOutcome?.settled))
    && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null,results.map(row=>row.id))
    .catch(async error=>{throw Error(JSON.stringify(await seasonEvidence(home)),{cause:error});});
  const saved=await canonicalSnapshot(home),proof=(await goldProof(home)).payload;
  assert.deepEqual(saved.matchups.map(row=>[row.id,row.scoreA,row.scoreB]),results.map(row=>[row.id,row.scoreA,row.scoreB]));
  assert.equal(saved.matchups[0].partialEvidence,'keep');
  assert.deepEqual(saved.gameHistory,seed.gameHistory);
  assert.deepEqual(saved.seasonHistory,seed.seasonHistory);
  assert.deepEqual(proof.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  assert.deepEqual(proof.goldLedger.filter(row=>row.type==='matchup_margin').map(row=>row.matchupId),results.map(row=>row.id));
  const restarted=await openSeasonDay(await profile.restart(),'gold_ledger.html','2026-12-03T22:00:00Z');
  assert.equal(await restarted.evaluate(()=>taskPointsGoldLedgerReady),true,await restarted.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(restarted)).payload,proof);
  assert.deepEqual((await canonicalSnapshot(restarted)).matchups,saved.matchups);

  const blocked=structuredClone(seed);
  blocked.goldLedger.push(goldEntry('independent-later-wallet-entry','manual_adjustment','A',1,11,
    {dateKey:'2026-12-02',createdAtISO:'2026-12-02T13:00:00Z'}));
  const later=await stageTaskCollection(t,undefined,{goldCollection:true,gameSeasonWriters:true,settlementSeed:blocked});
  await admitCollection(later.page);
  const late=await openSeasonDay(later.context,'index.html','2026-12-03T20:30:00Z');
  await late.locator('#homeSeasonRecoveryStatus').getByText(/Later Gold depends on the original settlement order/).waitFor();
  assert.deepEqual((await goldProof(late)).payload.goldLedger,blocked.goldLedger);
  assert.equal((await canonicalSnapshot(late)).matchups.length,blocked.matchups.length);
  assert.equal(await late.evaluate(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')),null);
});

test('M07 linked YOU score uses later Task rewards and corrected dates before its original Gold payout',async t=>{
  const profile=await completionProfile(t), seed=linkedSeasonFixture(), day=quietDate;
  const reward={id:'synthetic-late-date-correction',taskId:'done-row',title:'Synthetic earned correction',
    points:65,completedAtISO:'2026-11-16T18:00:00Z'};
  seed.completions.push(reward);
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await page.evaluate(([key,day])=>{
    const journal=JSON.parse(localStorage.getItem(key));
    Object.assign(journal.completionUpserts[0],{points:2,completedAtISO:day+'T15:00:00.000Z'});
    localStorage.setItem(key,JSON.stringify(journal));
  },[collectionJournalKey,day]);
  await admitCollection(page);
  await page.close();
  const home=await openSeasonDay(context,'index.html',day+'T17:00:00Z');
  await home.waitForFunction(()=>TaskPointsCore.readTaskPointsStoredState().matchups.some(row=>row.playerAId==='YOU')
    && localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  await waitCollectionHome(home);
  const opening=await canonicalSnapshot(home),game=opening.matchups.find(row=>row.playerAId==='YOU');
  assert.equal(game.scoreA,19);
  const slate=(await seasonOperations(home)).find(row=>row.intent.profile.season.provisionalYou?.id===game.id);
  assert.ok(slate);
  await (await expandCreated(home,'alpha')).locator('[data-task-action="complete"]').click();
  const done=await weekReceipt(home,'home','alpha');
  assert.equal(done.completion.points,5);
  const log=await openScoringPage(context,'log.html');
  await logDateControl(log,reward.id).waitFor();
  await editLogDate(log,reward.id,day);
  await waitHistory(home,1);
  const expected=await home.evaluate(day=>TaskPointsCore.runWithVerifiedTaskScoring(()=>
    TaskPointsCore.youDailyTotalsWithInertia(TaskPointsCore.readTaskPointsStoredState())[day]),day);
  assert.equal(expected,89);
  assert.equal((await canonicalSnapshot(log)).matchups.find(row=>row.id===game.id).scoreA,19);
  const ledgerBefore=(await canonicalSnapshot(log)).goldLedger;
  await Promise.all([home.close(),log.close()]);

  const early=await openSeasonDay(context,'gold_ledger.html','2026-11-19T09:50:00Z');
  assert.equal(await early.evaluate(()=>taskPointsGoldLedgerReady),true,await early.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(early)).payload.goldLedger,ledgerBefore);
  await early.close();
  await context.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row){
      if (this.name==='mutations' && row?.intent?.profile?.gold?.result?.finalizedYou?.length) {
        window.injectedFinalScoreQuota=true;
        throw new DOMException('Synthetic YOU finalization receipt quota','QuotaExceededError');
      }
      return add.apply(this,arguments);
    };
  });
  const first=await openSeasonDay(context,'gold_ledger.html','2026-11-19T17:00:00Z');
  assert.equal(await first.evaluate(()=>taskPointsGoldLedgerReady),false);
  assert.equal(await first.evaluate(()=>window.injectedFinalScoreQuota),true,await first.locator('#ledgerLaunchMeta').innerText());
  await assert.rejects(goldProof(first),/recovery_evidence_blocks_task_write/);
  const staged=await canonicalSnapshot(first),final=staged.matchups.find(row=>row.id===game.id);
  assert.deepEqual([final.scoreA,final.scoreB,final.winnerId],[expected,game.scoreB,'YOU']);
  assert.deepEqual(staged.goldLedger.slice(0,ledgerBefore.length),ledgerBefore);
  assert.equal(staged.goldLedger.filter(row=>row.type==='matchup_margin' && row.matchupId===game.id).length,1);
  const resumed=await openSeasonDay(await profile.restart(),'gold_ledger.html','2026-11-19T19:00:00Z');
  assert.equal(await resumed.evaluate(()=>taskPointsGoldLedgerReady),true,await resumed.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(resumed)).payload.goldLedger,staged.goldLedger);
  assert.deepEqual((await canonicalSnapshot(resumed)).matchups,staged.matchups);
  assert.equal((await resumed.evaluate(()=>TaskPointsStateRuntimeV2.commitIsolatedGold({kind:'settle'}))).unchanged,true);

  const current=resumed.context(),native=await rollbackLoader(current);
  await resumed.close();
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),
      reason:'Synthetic YOU settlement',storageKey:core.STORAGE_KEY,
      summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const id=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,backup=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',backup.checksum);
  });
  assert.equal((await fullProfileResume(native,id)).confirmedDurable,true);
  await native.close();
  const settings=await openSeasonDay(current,'settings.html','2026-11-19T19:00:00Z');
  await settleRollbackSourceMirror(settings);
  const frozen=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const loader=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(loader,frozen)).verified,true);
  assert.deepEqual((await canonicalSnapshot(loader)).matchups,staged.matchups);
  assert.deepEqual((await canonicalSnapshot(loader)).goldLedger,staged.goldLedger);
  const destination=await loader.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),frozen);
  const grant=await settings.evaluate(value=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(value),destination);
  assert.equal((await loader.evaluate(([frozen,grant])=>
    TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(frozen,grant),[frozen,grant])).confirmedDurable,true);
  const readmitted=await openSeasonDay(target.context,'gold_ledger.html','2026-11-19T19:00:00Z');
  assert.deepEqual((await goldProof(readmitted)).payload.goldLedger,staged.goldLedger);
  const movedAfterSettlement=await openSeasonDay(target.context,'log.html','2026-11-19T19:00:00Z');
  await logDateControl(movedAfterSettlement,reward.id).waitFor();
  await editLogDate(movedAfterSettlement,reward.id,'2026-11-17');
  await movedAfterSettlement.waitForFunction(id=>TaskPointsCore.runWithVerifiedTaskScoring(read=>
    read.completions.find(row=>row.id===id)?.completedAtISO.startsWith('2026-11-17')),reward.id);
  await movedAfterSettlement.close();
  const later=await openSeasonDay(target.context,'gold_ledger.html','2026-11-19T20:00:00Z');
  assert.equal(await later.evaluate(()=>taskPointsGoldLedgerReady),true,await later.locator('#ledgerLaunchMeta').innerText());
  assert.deepEqual((await goldProof(later)).payload.goldLedger,staged.goldLedger);
  assert.deepEqual((await canonicalSnapshot(later)).matchups,staged.matchups);
});

test('M06 Players control recovers a linked Game and Gold slate after receipt quota failure and Chromium restart',async t=>{
  const profile=await completionProfile(t),seed=linkedPlayersFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  const players=await openScoringPage(context,'game.html');
  await players.evaluate(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if (this.name==='mutations' && row?.intent?.profile?.season?.kind==='players')
        throw new DOMException('Synthetic Players receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  await players.locator('#simulatePlayersToday').click();
  const status=players.locator('#playersSimulationStatus');
  await status.getByText(/Simulation paused.*Synthetic Players receipt quota/).waitFor().catch(async error=>{
    throw Error(await status.innerText(),{cause:error});
  });
  assert.equal(await players.locator('#simResults').innerText(),'');
  await assert.rejects(goldProof(players),/recovery_evidence_blocks_task_write/);
  const held=await canonicalSnapshot(players);
  assert.ok(held.goldLedger.some(row=>row.type==='matchup_margin'));
  const reopened=await openScoringPage(await profile.restart(),'game.html');
  const waitVerified=()=>reopened.getByText('Matchups and Gold verified.',{exact:true}).waitFor().catch(async error=>{
    const evidence=await reopened.evaluate(()=>({
      status:document.querySelector('#playersSimulationStatus').textContent,
      hold:localStorage.getItem('taskpoints_recovery_write_lock_v1')!==null,
      writes:legacyWrites.slice(-8).map(row=>row.key)
    }));
    throw Error(JSON.stringify(evidence),{cause:error});
  });
  await waitVerified();
  const receipts=await seasonOperations(reopened);
  assert.equal(receipts.length,1);
  assert.equal(receipts[0].intent.profile.season.kind,'players');
  const first=await canonicalSnapshot(reopened), proof=await goldProof(reopened);
  assert.deepEqual(first.matchups,held.matchups);
  assert.deepEqual(proof.payload.goldLedger,held.goldLedger);
  assert.deepEqual(first.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  const gameA=first.matchups.find(row=>row.playerAId==='A' && row.date===quietDate);
  const gameC=first.matchups.find(row=>row.playerAId==='C' && row.date===quietDate);
  assert.equal(gameA.playerAEffects.richestActiveNpcGold,200);
  assert.equal(gameC.playerAEffects.richestActiveNpcGold,200);
  const debit=first.goldLedger.find(row=>row.matchupId===gameA.id && row.playerId==='B');
  assert.ok(debit.amount<0);
  assert.deepEqual(receipts[0].intent.profile.season.gold.settledKeys,['id:'+gameA.id,'id:'+gameC.id]);
  assert.deepEqual(first.goldLedger.slice(seed.goldLedger.length).map(row=>row.id),receipts[0].intent.profile.season.gold.transactionIds);
  assert.deepEqual(first.schedule.find(row=>row.date==='2026-11-27'),seed.schedule.at(-1));
  assert.ok(first.schedule.some(row=>row.date==='2026-11-24'));
  await reopened.locator('#simulatePlayersToday').click();
  await reopened.getByText('Today’s saved matchups are already verified.',{exact:true}).waitFor();
  assert.deepEqual(await seasonOperations(reopened),receipts);
  assert.deepEqual(await goldProof(reopened),proof);

  await reopened.clock.setFixedTime(new Date('2026-11-19T17:00:00Z'));
  await reopened.locator('#simulatePlayersToday').click();
  await waitVerified();
  const second=await canonicalSnapshot(reopened), after=await goldProof(reopened);
  const nextGame=second.matchups.find(row=>row.playerAId==='C' && row.date==='2026-11-19');
  assert.equal(nextGame.playerAEffects.richestActiveNpcGold,200+debit.amount);
  assert.deepEqual(second.matchups.filter(row=>row.date===quietDate),first.matchups);
  assert.deepEqual(second.goldLedger.slice(0,first.goldLedger.length),first.goldLedger);
  assert.equal((await seasonOperations(reopened)).length,2);
  const settings=await openScoringPage(reopened.context(),'settings.html');
  await settleRollbackSourceMirror(settings);
  const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const loader=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(loader,checkpoint)).verified,true);
  assert.deepEqual((await canonicalSnapshot(loader)).goldLedger,after.payload.goldLedger);
  assert.deepEqual((await canonicalSnapshot(loader)).matchups,second.matchups);
  const code=await loader.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),checkpoint);
  const grant=await settings.evaluate(value=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(value),code);
  const session=await loader.evaluate(([data,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(data,grant),[checkpoint,grant]);
  assert.equal(session.confirmedDurable,true);
  const readmitted=await openScoringPage(target.context,'settings.html');
  assert.deepEqual((await goldProof(readmitted)).payload,after.payload);
});

test('M06 Players controls survive pre-write quota, competing tabs and lost acknowledgment with a native backup',async t=>{
  const profile=await completionProfile(t), seed=linkedPlayersFixture();
  seed.schedule[0].matchups[1].playerBId='YOU';
  seed.schedule[0].byeIds=['D'];
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await context.addInitScript(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value) {
      if (window.syntheticPlayersQuota && key==='taskpoints_v1')
        throw new DOMException('Synthetic Players snapshot quota','QuotaExceededError');
      return set.call(this,key,value);
    };
  });
  const players=await openScoringPage(context,'game.html');
  const peer=await openScoringPage(context,'game.html');
  const before=(await goldProof(players)).payload;
  await players.evaluate(()=>{window.syntheticPlayersQuota=true;});
  await players.locator('#simulatePlayersToday').click();
  await players.locator('#playersSimulationStatus').getByText(/Simulation paused.*Synthetic Players snapshot quota/).waitFor().catch(async error=>{
    throw Error(await players.locator('#playersSimulationStatus').innerText(),{cause:error});
  });
  assert.equal(await players.locator('#simResults').innerText(),'');
  assert.deepEqual((await canonicalSnapshot(players)).goldLedger,before.goldLedger);
  await assert.rejects(goldProof(players),/recovery_evidence_blocks_task_write/);
  await Promise.all([players,peer].map(tab=>tab.evaluate(()=>{
    window.syntheticPlayersQuota=false;
    const run=TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance;
    TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance=async(...args)=>{
      const result=await run(...args);
      if (result.confirmedDurable) throw Error('Synthetic lost Players acknowledgment');
      return result;
    };
  })));
  await Promise.all([players.locator('#simulatePlayersToday').click(),peer.locator('#simulatePlayersToday').click()]);
  await Promise.all([players,peer].map(tab=>tab.waitForFunction(()=>!document.querySelector('#simulatePlayersToday').disabled)));
  const statuses=await Promise.all([players,peer].map(tab=>tab.locator('#playersSimulationStatus').innerText()));
  assert.ok(statuses.some(value=>value.includes('Synthetic lost Players acknowledgment')),statuses.join('\n'));
  assert.equal((await seasonOperations(peer)).length,1);
  const state=await canonicalSnapshot(peer), proof=await goldProof(peer);
  assert.equal(state.matchups.length,2);
  assert.equal(state.gameHistory.length,3);
  const you=state.matchups.find(row=>row.playerBId==='YOU');
  assert.equal(you.scoreB,17);
  assert.equal(you.goldOutcome?.settled,undefined);
  const receipts=await seasonOperations(peer), [payoutKey]=receipts[0].intent.profile.season.gold.settledKeys;
  assert.equal(payoutKey,'id:'+state.matchups.find(row=>row.playerAId==='A').id);
  const restarted=await openScoringPage(await profile.restart(),'game.html');
  await restarted.locator('#simulatePlayersToday').click();
  await restarted.getByText('Today’s saved matchups are already verified.',{exact:true}).waitFor();
  assert.deepEqual(await seasonOperations(restarted),receipts);
  assert.deepEqual(await goldProof(restarted),proof);
  const native=await rollbackLoader(restarted.context());
  await native.evaluate(()=>{
    const core=TaskPointsCore,state=core.parseTaskPointsStorageJson(localStorage.getItem(core.STORAGE_KEY));
    localStorage.setItem('taskpoints_backup_latest',JSON.stringify({timestamp:new Date().toISOString(),
      reason:'Synthetic Players result and payout',storageKey:core.STORAGE_KEY,
      summary:{tasks:state.tasks.length,completions:state.completions.length},state}));
  });
  assert.equal((await native.evaluate(()=>TaskPointsStateRuntimeV2.captureIsolatedNativeProfileBackup('rolling:latest'))).verified,true);
  const restore=await native.evaluate(async()=>{
    const runtime=TaskPointsStateRuntimeV2,checkpoint=await runtime.readIsolatedNativeProfileBackup('rolling:latest');
    return runtime.startIsolatedNativeProfileRecovery('rolling:latest',checkpoint.checksum);
  });
  assert.equal((await fullProfileResume(native,restore)).confirmedDurable,true);
  assert.deepEqual((await canonicalSnapshot(native)).matchups,state.matchups);
  const restored=await openScoringPage(restarted.context(),'settings.html');
  assert.deepEqual((await goldProof(restored)).payload,proof.payload);
});

test('M07 Home links Season scores and sequential Greed payouts through quota and restart',async t=>{
  const profile=await completionProfile(t),seed=linkedSeasonFixture();
  const {context,page}=await stageTaskCollection(t,profile.context,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  await context.addInitScript(()=>{
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(row) {
      if(this.name==='mutations' && row?.intent?.profile?.season?.gold)
        throw new DOMException('Synthetic linked Season receipt quota','QuotaExceededError');
      return add.apply(this,arguments);
    };
  });
  const home=await openScoringPage(context,'index.html');
  const errors=[];
  home.on('console',message=>{if(['error','warning'].includes(message.type()))errors.push(message.text().split('\n')[0]);});
  await home.waitForFunction(()=>TaskPointsCore.parseTaskPointsStorageJson(localStorage.getItem('taskpoints_v1')).goldLedger.some(row=>row.type==='matchup_margin')
    && Boolean(localStorage.getItem('taskpoints_recovery_write_lock_v1'))).catch(async error=>{
    const state=await canonicalSnapshot(home);
    throw Error(JSON.stringify({errors:errors.filter(text=>/simulation failed|Season slate/.test(text)).slice(-7),
      matchups:state.matchups.map(row=>[row.seriesId,row.playerAId,row.playerBId,row.scoreA,row.scoreB,row.goldOutcome]),
      payouts:state.goldLedger.map(row=>[row.type,row.playerId,row.amount])}),{cause:error});
  });
  await assert.rejects(goldProof(home),/recovery_evidence_blocks_task_write/);
  const nextContext=await profile.restart();
  const reopened=await nextContext.newPage();
  await reopened.clock.setFixedTime(new Date(quietDate+'T06:00:00Z'));
  await reopened.goto(origin+prefix+'index.html');
  await reopened.waitForFunction(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')===null);
  const receipts=await seasonOperations(reopened);
  const receipt=receipts.find(row=>row.intent.profile.season.gold?.settledKeys.length);
  assert.ok(receipt);
  assert.equal(receipts.length,1);
  const proof=await goldProof(reopened),state=await canonicalSnapshot(reopened);
  const first=state.matchups.find(row=>row.seriesId==='m07-npc-series-1');
  const second=state.matchups.find(row=>row.seriesId==='m07-npc-series-2');
  const you=state.matchups.find(row=>row.playerAId==='YOU' || row.playerBId==='YOU');
  assert.deepEqual(receipt.intent.profile.season.gold.settledKeys,['id:'+first.id,'id:'+second.id]);
  const firstDebit=proof.payload.goldLedger.find(row=>row.matchupId===first.id && row.playerId==='B');
  assert.ok(firstDebit.amount<0);
  assert.equal(second.playerAEffects.richestActiveNpcGold,200+firstDebit.amount);
  assert.equal(you.playerAId==='YOU' ? you.scoreA : you.scoreB,17);
  assert.equal(you.goldOutcome?.settled,undefined);
  assert.deepEqual(proof.payload.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  assert.deepEqual(proof.payload.goldLedger.slice(seed.goldLedger.length).map(row=>row.id),receipt.intent.profile.season.gold.transactionIds);
  // Recovery was verified before opening time. Test a new request after it.
  await reopened.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  const replay=await reopened.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('slate',day),quietDate);
  const afterReplay=await canonicalSnapshot(reopened);
  const changed=(previous,next,path='')=>{
    if (JSON.stringify(previous)===JSON.stringify(next)) return [];
    if (!previous || !next || typeof previous!=='object' || typeof next!=='object') return [path];
    return [...new Set([...Object.keys(previous),...Object.keys(next)])].flatMap(key=>changed(previous[key],next[key],path+'.'+key));
  };
  assert.equal(replay.unchanged,true,JSON.stringify(changed(state,afterReplay).slice(0,18)));
  assert.deepEqual(await goldProof(reopened),proof);
  // Freeze the profile after closing Home and its automatic maintenance.
  // The detached reader still has to match the verified ledger and results.
  await reopened.close();
  const settings=await openScoringPage(nextContext,'settings.html');
  await settleRollbackSourceMirror(settings);
  const checkpoint=await settings.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
  const target=await completionProfile(t);
  await configureContext(target.context);
  const loader=await rollbackLoader(target.context);
  assert.equal((await restoreCompletionCheckpoint(loader,checkpoint)).verified,true);
  assert.deepEqual((await canonicalSnapshot(loader)).goldLedger,proof.payload.goldLedger);
  assert.deepEqual((await canonicalSnapshot(loader)).matchups,state.matchups);
  const code=await loader.evaluate(data=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(data),checkpoint);
  const grant=await settings.evaluate(value=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(value),code);
  const session=await loader.evaluate(([data,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(data,grant),[checkpoint,grant]);
  assert.equal(session.confirmedDurable,true);
  const readmitted=await openScoringPage(target.context,'settings.html');
  assert.deepEqual((await goldProof(readmitted)).payload,proof.payload);
});

test('M07 linked Season refuses an unsettled earlier game without changing scores or Gold',async t=>{
  const seed=linkedSeasonFixture(), day='2026-11-17';
  seed.matchups=[{id:'unsettled-previous-game',dateKey:day,date:day,playerAId:'A',playerBId:'B',scoreA:72,scoreB:29}];
  const {context,page}=await stageTaskCollection(t,undefined,{goldCollection:true,gameSeasonWriters:true,settlementSeed:seed});
  await admitCollection(page);
  await page.close();
  const home=await context.newPage();
  await home.clock.setFixedTime(new Date(quietDate+'T06:00:00Z'));
  await home.goto(origin+prefix+'index.html');
  const before=await canonicalSnapshot(home);
  // Keep the earlier payout unsettled while exercising the slate after 5 AM.
  await home.clock.setFixedTime(new Date(quietDate+'T17:00:00Z'));
  await assert.rejects(home.evaluate(day=>TaskPointsStateRuntimeV2.runIsolatedSeasonMaintenance('slate',day),quietDate),
    /owned_season_gold_settlement_unverified|owned_season_unrelated_history_changed/);
  const after=await canonicalSnapshot(home);
  assert.deepEqual(after.goldLedger,before.goldLedger);
  assert.deepEqual(after.matchups,before.matchups);
  assert.deepEqual(after.gameHistory,before.gameHistory);
  assert.equal(await home.evaluate(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')),null);
});

function finalYouSettlementSeed(recordedScore) {
  const seed=settlementFixture();
  // The shared collection fixture journals an unrelated 1.25-point reward on Nov 17.
  // Use Nov 16 for the independent known 50-point score witness.
  const id='review-final-you-result',day='2026-11-16';
  // Use the same completion shape as the qualified YOU correction case.
  seed.completions=[{id:'review-final-you-completion',title:'Synthetic final YOU score',points:50,
    completedAtISO:day+'T18:00:00.000Z'}];
  const match={id,matchupId:id,date:day,dateKey:day,playerAId:'YOU',playerBId:'GP-A',
    scoreA:recordedScore,playerAScore:recordedScore,scoreB:30,playerBScore:30,
    winnerId:'YOU',loserId:'GP-A',playerAEffects:{greedRating:0},playerBEffects:{greedRating:100}};
  seed.matchups=[...seed.matchups,match];
  seed.schedule=[...seed.schedule,{date:day,dateKey:day,matchups:[match]}];
  seed.gameHistory=[...seed.gameHistory,{id:'review-final-you-opponent-score',date:day,dateKey:day,playerId:'GP-A',score:30}];
  return {seed,id,day};
}

test('M07 real Gold Ledger settles a new final YOU result once and retains the verified payout after restart',async t=>{
  const profile=await completionProfile(t);
  const {seed,id,day}=finalYouSettlementSeed(50);
  const {ledger}=await ownedGoldPage(t,{profile,seed});
  const verifiedScore=await ledger.evaluate(day=>TaskPointsCore.runWithVerifiedTaskScoring(()=>
    TaskPointsCore.youDailyTotalsWithInertia(TaskPointsCore.readTaskPointsStoredState()))
    .then(scores=>scores[day]),day);
  assert.equal(verifiedScore,50,'independent verified Task score witness');
  const current=(await goldProof(ledger)).payload;
  assert.deepEqual(current.goldLedger.slice(0,seed.goldLedger.length),seed.goldLedger);
  const rows=current.goldLedger.filter(row=>row.matchupId===id);
  const margin=rows.filter(row=>row.type==='matchup_margin');
  assert.equal(margin.length,1,await ledger.locator('#ledgerLaunchMeta').innerText());
  assert.equal(margin[0].playerId,'YOU');
  assert.equal(margin[0].amount,2);
  const saved=(await canonicalSnapshot(ledger)).matchups.find(row=>row.id===id);
  assert.equal(saved.goldOutcome?.settled,true);
  assert.equal(saved.goldOutcome?.winnerId,'YOU');
  assert.equal(saved.scoreA,50);
  assert.equal(new Set(current.goldLedger.map(row=>row.id)).size,current.goldLedger.length);
  assert.deepEqual((await canonicalSnapshot(ledger)).goldLedger,current.goldLedger);
  const reopened=await openScoringPage(await profile.restart(),'gold_ledger.html');
  assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
  assert.deepEqual((await goldProof(reopened)).payload,current);
  assert.deepEqual((await canonicalSnapshot(reopened)).matchups.find(row=>row.id===id),saved);
});

test('M07 final YOU mismatch refuses payout rather than trusting unverified recorded score',async t=>{
  const {seed,id,day}=finalYouSettlementSeed(49);
  const {ledger}=await ownedGoldPage(t,{seed});
  const verifiedScore=await ledger.evaluate(day=>TaskPointsCore.runWithVerifiedTaskScoring(()=>
    TaskPointsCore.youDailyTotalsWithInertia(TaskPointsCore.readTaskPointsStoredState()))
    .then(scores=>scores[day]),day);
  assert.equal(verifiedScore,50,'mismatch fixture has a verified 50-point score');
  const proof=(await goldProof(ledger)).payload;
  assert.deepEqual(proof.goldLedger,seed.goldLedger);
  assert.ok(!proof.goldEconomy.settledMatchupKeys.includes('id:'+id));
  assert.ok(!(await canonicalSnapshot(ledger)).matchups.find(row=>row.id===id)?.goldOutcome?.settled);
  assert.match(await ledger.locator('#ledgerLaunchMeta').innerText(),/verified final YOU score/);
  assert.equal(await ledger.evaluate(()=>localStorage.getItem('taskpoints_recovery_write_lock_v1')),null);
});
