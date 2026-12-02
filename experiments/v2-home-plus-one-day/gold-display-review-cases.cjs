'use strict';
// Registration is deliberately isolated from the evolving lifecycle runner.
// The review launcher supplies the existing fixture helpers, not substitutes.
module.exports = function registerGoldDisplayReview(h) {
  const {test,assert,completionProfile,settlementFixture,ownedGoldPage,goldProof,
    useGoldAdjustment,openScoringPage,canonicalSnapshot,goldEntry} = h;

  const sumTenths = rows => rows.reduce((sum,row)=>sum+Math.round(row.amount*10),0);
  const format = value => (value/10).toFixed(1);
  async function verifyCirculation(ledger, expected) {
    const proof = (await goldProof(ledger)).payload;
    assert.equal(sumTenths(proof.goldLedger),expected,'verified ledger sum');
    await ledger.waitForFunction(expected=>document.getElementById('goldCirculationTotal')?.textContent.trim()===expected,format(expected));
    // The actual ledger renders one card for every wallet, including a retired ID.
    const rendered = await ledger.locator('#goldBalances .gold-balance-value').allTextContents();
    assert.ok(rendered.length >= 3,'wallet cards are present');
    assert.equal(rendered.reduce((n,s)=>n+Math.round(Number(s)*10),0),expected);
    assert.deepEqual((await canonicalSnapshot(ledger)).goldLedger,proof.goldLedger);
    return proof;
  }

  async function historicalDisplays(context) {
    const standings=await openScoringPage(context,'standings.html');
    const rankings=await openScoringPage(context,'rankings.html');
    try {
      const result={standings:{},rankings:{}};
      for (const scope of ['season4','lifetime','season1','season2','season3']) {
        const tab=standings.locator('[data-standings-scope="'+scope+'"]');
        await tab.click();
        await standings.waitForFunction(scope=>document.querySelector('[data-standings-scope="'+scope+'"]')?.getAttribute('aria-selected')==='true',scope);
        // A synchronous render is used only to settle the real page's output.
        await standings.evaluate(()=>renderTable());
        result.standings[scope]=await standings.locator('#playersTableBody tr').evaluateAll(rows=>Object.fromEntries(rows.map(row=>[
          row.cells[0].textContent.trim(),row.querySelector('.standings-gold-col').textContent.trim()
        ])));
      }
      for (const scope of ['season4','overall','season1','season2','season3']) {
        const tab=rankings.locator('[data-rankings-scope="'+scope+'"]');
        await tab.click();
        await rankings.waitForFunction(scope=>document.querySelector('[data-rankings-scope="'+scope+'"]')?.getAttribute('aria-selected')==='true',scope);
        // Await the real async renderer (including any photo reads).
        await rankings.evaluate(()=>renderRankings());
        result.rankings[scope]=await rankings.locator('#rankingsList .ranking-row').evaluateAll(rows=>rows.map(row=>({
          id:row.getAttribute('data-player-id'),
          rank:row.querySelector('.ranking-index')?.textContent.trim(),
          gold:row.querySelector('.ranking-stat-gold')?.textContent.trim()
        })));
      }
      return result;
    } finally {
      await Promise.all([standings.close(),rankings.close()]);
    }
  }

  test('M07 review circulation includes retired wallets and survives an actual manual credit and restart',async t=>{
    const profile=await completionProfile(t);
    const seed=settlementFixture();
    seed.goldLedger=[...seed.goldLedger,goldEntry('review-retired-opening','opening_balance','REVIEW-RETIRED',4.2,4.2)];
    const {ledger}=await ownedGoldPage(t,{profile,seed});
    const original=await verifyCirculation(ledger,352);
    await ledger.waitForFunction(()=>document.getElementById('goldCirculationContext')?.textContent.includes('Across 4 player wallets'));
    assert.ok(original.goldLedger.some(row=>row.playerId==='REVIEW-RETIRED'));
    await useGoldAdjustment(ledger,'add','1.2','Review circulation credit');
    const credited=await verifyCirculation(ledger,364);
    assert.deepEqual(credited.goldLedger.slice(0,original.goldLedger.length),original.goldLedger);
    assert.equal(credited.goldLedger.length,original.goldLedger.length+1);
    const reopened=await openScoringPage(await profile.restart(),'gold_ledger.html');
    assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
    assert.deepEqual(await verifyCirculation(reopened,364),credited);
  });

  test('M07 review real Standings keeps historical Gold and Rankings uses the verified wallet after a credit',async t=>{
    const profile=await completionProfile(t);
    const {ledger,context}=await ownedGoldPage(t,{profile});
    const original=await verifyCirculation(ledger,310);
    const before=await historicalDisplays(context);
    assert.equal(before.standings.season4['Synthetic Gold Alpha'],'1.0');
    assert.equal(before.standings.lifetime['Synthetic Gold Alpha'],'1.0');
    assert.equal(before.standings.season4['Synthetic Gold Beta'],'0.0');
    for (const scope of ['season4','overall']) {
      assert.equal(before.rankings[scope].find(row=>row.id==='GP-A')?.gold,'Gold 13.0',scope+' Alpha wallet');
      assert.equal(before.rankings[scope].find(row=>row.id==='GP-B')?.gold,'Gold 18.0',scope+' Beta wallet');
    }
    // No historical matchups or wins change when a manual wallet credit is made.
    const beforeMatches=(await canonicalSnapshot(ledger)).matchups;
    await useGoldAdjustment(ledger,'add','100.0','Review wallet versus historical Gold');
    const after=await verifyCirculation(ledger,1310);
    assert.deepEqual(after.goldLedger.slice(0,original.goldLedger.length),original.goldLedger);
    assert.equal(after.goldLedger.length,original.goldLedger.length+1);
    assert.deepEqual((await canonicalSnapshot(ledger)).matchups,beforeMatches);
    const updated=await historicalDisplays(context);
    assert.deepEqual(updated.standings,before.standings,'historical Standings margins must not change with a wallet-only credit');
    for (const scope of ['season4','overall']) {
      assert.equal(updated.rankings[scope].find(row=>row.id==='GP-A')?.gold,'Gold 113.0',scope+' Alpha credit');
      assert.equal(updated.rankings[scope].find(row=>row.id==='GP-B')?.gold,'Gold 18.0',scope+' unchanged Beta wallet');
    }
    const restarted=await profile.restart();
    const reopened=await openScoringPage(restarted,'gold_ledger.html');
    assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
    assert.deepEqual(await verifyCirculation(reopened,1310),after);
    assert.deepEqual(await historicalDisplays(restarted),updated);
  });
  test('M07 review Rankings refuses unavailable Gold and recovers through real rendering without changing the ledger',async t=>{
    const profile=await completionProfile(t);
    const {ledger,context}=await ownedGoldPage(t,{profile});
    const initial=(await goldProof(ledger)).payload;
    const page=await openScoringPage(context,'rankings.html');
    await page.locator('[data-rankings-scope="overall"]').click();
    await page.evaluate(()=>renderRankings());
    await page.waitForFunction(()=>document.querySelector('[data-player-id="GP-A"] .ranking-stat-gold')?.textContent.trim()==='Gold 13.0');
    await page.evaluate(async()=>{
      const runtime=TaskPointsStateRuntimeV2;
      window.reviewOriginalGoldRead=runtime.readIsolatedGold;
      runtime.readIsolatedGold=async()=>{throw Error('Synthetic Gold proof refusal');};
      await renderRankings();
    });
    assert.equal(await page.locator('#rankingsList .ranking-row').count(),0);
    await page.getByText('Synthetic Gold proof refusal',{exact:true}).waitFor();
    await page.locator('[data-rankings-scope="season4"]').click();
    await page.evaluate(()=>renderRankings());
    assert.equal(await page.locator('#rankingsList .ranking-row').count(),0);
    await page.evaluate(async()=>{
      TaskPointsStateRuntimeV2.readIsolatedGold=window.reviewOriginalGoldRead;
      await renderRankings();
    });
    await page.waitForFunction(()=>document.querySelector('[data-player-id="GP-A"] .ranking-stat-gold')?.textContent.trim()==='Gold 13.0');
    assert.deepEqual((await goldProof(ledger)).payload,initial);
  });
  test('M07 review Emergency Recovery downloads original Gold repair evidence without authorizing a V2 overwrite',async t=>{
    const fs=require('node:fs');
    const profile=await completionProfile(t);
    const seed=settlementFixture();
    seed.goldLedger=structuredClone(seed.goldLedger);
    seed.goldLedger[2].amount=2;
    seed.goldLedger[2].balanceAfter=12;
    seed.goldLedger[4].balanceAfter=14;
    const {ledger,context}=await ownedGoldPage(t,{profile,seed});
    const original=(await goldProof(ledger)).payload.goldLedger;
    await ledger.locator('#goldRecalcSection summary').click();
    await ledger.locator('#goldRecalcPreviewButton').click();
    ledger.removeAllListeners('dialog');
    ledger.on('dialog',dialog=>dialog.type()==='confirm'?dialog.accept():dialog.dismiss());
    await ledger.locator('#goldRecalcApplyButton').click();
    await ledger.locator('#goldRecalcStatus').getByText(/Verified: 1 corrections saved/).waitFor();
    const corrected=(await goldProof(ledger)).payload;
    assert.deepEqual(corrected.goldLedger.slice(0,original.length),original);
    assert.deepEqual([corrected.goldLedger.at(-1).type,corrected.goldLedger.at(-1).amount],
      ['gold_recalculation_adjustment',-1]);
    const lockKey='taskpoints_recovery_write_lock_v1';
    const attemptKey='taskpoints_recovery_attempt_lock_v1';
    const locks=page=>page.evaluate(keys=>keys.map(key=>localStorage.getItem(key)),[lockKey,attemptKey]);
    const beforeLocks=await locks(ledger);
    const recovery=await openScoringPage(context,'emergency_recovery.html');
    const downloadButton=recovery.locator('[data-download="gold-repair-backup"]');
    await downloadButton.waitFor();
    assert.equal(await recovery.evaluate(()=>window.isTaskPointsCollectionRecoveryHeld()),true);
    assert.notEqual(await recovery.evaluate(()=>window.__taskPointsEmergencyRecoveryAuthorized),true);
    assert.deepEqual(await locks(recovery),beforeLocks);
    const [download]=await Promise.all([recovery.waitForEvent('download'),downloadButton.click()]);
    const copy=JSON.parse(fs.readFileSync(await download.path(),'utf8'));
    assert.equal(copy.exportType,'taskpoints_emergency_recovery_candidate');
    assert.deepEqual(copy.state.goldLedger,original);
    assert.match(await downloadButton.locator('xpath=ancestor::article').innerText(),/cannot replace the verified collection/);
    await recovery.locator('[data-restore="gold-repair-backup"]').click();
    await recovery.getByText(/legacy copy cannot replace/).waitFor();
    assert.deepEqual(await locks(ledger),beforeLocks);
    assert.deepEqual((await goldProof(ledger)).payload,corrected);
    await recovery.close();
    const restarted=await profile.restart();
    const reopened=await openScoringPage(restarted,'gold_ledger.html');
    assert.equal(await reopened.evaluate(()=>window.taskPointsGoldLedgerReady),true);
    assert.deepEqual((await goldProof(reopened)).payload,corrected);
    const review=await openScoringPage(restarted,'emergency_recovery.html');
    await review.locator('[data-download="gold-repair-backup"]').waitFor();
    assert.notEqual(await review.evaluate(()=>window.__taskPointsEmergencyRecoveryAuthorized),true);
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

  test('M07 review real Gold Ledger settles a new final YOU result once and retains the verified payout after restart',async t=>{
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

  test('M07 review final YOU mismatch refuses payout rather than trusting unverified recorded score',async t=>{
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

  test('M07 review real detached manual Add Subtract Set retain exact Gold rows through signed readmission',async t=>{
    const sourceProfile=await completionProfile(t);
    const {context,ledger}=await ownedGoldPage(t,{profile:sourceProfile});
    const original=(await goldProof(ledger)).payload;
    const source=await openScoringPage(context,'settings.html');
    await settleRollbackSourceMirror(source);
    const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
    const target=await completionProfile(t);
    await configureContext(target.context);
    const destination=await rollbackLoader(target.context);
    assert.equal((await restoreCompletionCheckpoint(destination,frozen)).verified,true);
    const legacy=await openScoringPage(target.context,'gold_ledger.html');
    assert.equal(await legacy.evaluate(()=>TaskPointsStateRuntimeV2.usesDetachedManualGold()),true);
    await useGoldAdjustment(legacy,'add','1.2','Detached credit');
    await useGoldAdjustment(legacy,'subtract','0.7','Detached debit');
    await useGoldAdjustment(legacy,'set','18.1','Detached set');
    const after=await canonicalSnapshot(legacy);
    assert.deepEqual(after.goldLedger.slice(0,original.goldLedger.length),original.goldLedger);
    assert.deepEqual(after.goldLedger.slice(original.goldLedger.length).map(row=>[row.amount,row.balanceAfter]),[[1.2,14.2],[-0.7,13.5],[4.6,18.1]]);
    assert.deepEqual(after.goldEconomy,original.goldEconomy);
    await legacy.close();
    const reopened=await rollbackLoader(await target.restart());
    const code=await reopened.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
    const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
    const result=await reopened.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant]);
    assert.equal(result.confirmedDurable,true);
    assert.deepEqual(result.receipt.intent.handoff.goldEdits.map(event=>event.entry),after.goldLedger.slice(original.goldLedger.length));
    const verified=await openScoringPage(await target.restart(),'gold_ledger.html');
    assert.equal(await verified.evaluate(()=>window.taskPointsGoldLedgerReady),true);
    assert.deepEqual((await goldProof(verified)).payload,{goldLedger:after.goldLedger,goldEconomy:after.goldEconomy});
  });

  test('M07 review detached manual Gold preserves a declined save and resumes a lost acknowledgment during signed readmission',async t=>{
    const {context,ledger}=await ownedGoldPage(t);
    const original=(await goldProof(ledger)).payload;
    const source=await openScoringPage(context,'settings.html');
    await settleRollbackSourceMirror(source);
    const frozen=await source.evaluate(()=>TaskPointsStateRuntimeV2.prepareIsolatedTaskCollectionPackage(true));
    const target=await completionProfile(t);
    await configureContext(target.context);
    const destination=await rollbackLoader(target.context);
    assert.equal((await restoreCompletionCheckpoint(destination,frozen)).verified,true);
    const legacy=await openScoringPage(target.context,'gold_ledger.html');
    const request={playerId:'GP-A',mode:'add',amount:'1.2',note:'Interrupted detached credit'};
    const confirmed=await legacy.evaluate(request=>TaskPointsManualGoldAdjustment.preview(request),request);
    // Fail the real protected save after its durable detached intent exists.
    await legacy.evaluate(()=>{
      window.reviewOriginalGoldSave=TaskPointsCore.saveValidatedSnapshot;
      TaskPointsCore.saveValidatedSnapshot=()=>{throw new DOMException('Synthetic detached Gold snapshot quota','QuotaExceededError');};
    });
    const commit=(request,confirmed)=>legacy.evaluate(([request,confirmed])=>TaskPointsManualGoldAdjustment.commit(request,confirmed),[request,confirmed]);
    await assert.rejects(commit(request,confirmed),/Synthetic detached Gold snapshot quota/);
    assert.deepEqual((await canonicalSnapshot(legacy)).goldLedger,original.goldLedger);
    await legacy.evaluate(()=>{
      TaskPointsCore.saveValidatedSnapshot=window.reviewOriginalGoldSave;
      const put=IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put=function(row){
        if(row?.id==='isolated-detached-gold-manual-edits' && !row.pending)
          throw new DOMException('Synthetic detached Gold acknowledgment quota','QuotaExceededError');
        return put.apply(this,arguments);
      };
    });
    await assert.rejects(commit(request,confirmed),/Synthetic detached Gold acknowledgment quota/);
    const after=await canonicalSnapshot(legacy);
    assert.deepEqual(after.goldLedger.slice(0,original.goldLedger.length),original.goldLedger);
    assert.equal(after.goldLedger.length,original.goldLedger.length+1);
    assert.deepEqual([after.goldLedger.at(-1).amount,after.goldLedger.at(-1).balanceAfter],[1.2,14.2]);
    await assert.rejects(commit({...request,note:'Different action'},confirmed),/needs verified recovery/);
    const reopened=await rollbackLoader(await target.restart());
    const code=await reopened.evaluate(checkpoint=>TaskPointsStateRuntimeV2.getIsolatedCollectionDestination(checkpoint),frozen);
    const grant=await source.evaluate(code=>TaskPointsStateRuntimeV2.authorizeIsolatedCollectionDestination(code),code);
    const readmit=()=>reopened.evaluate(([checkpoint,grant])=>TaskPointsStateRuntimeV2.readmitIsolatedDetachedCollection(checkpoint,grant),[frozen,grant]);
    const result=await readmit();
    assert.equal(result.confirmedDurable,true);
    assert.deepEqual(result.receipt.intent.handoff.goldEdits.map(event=>event.entry),after.goldLedger.slice(original.goldLedger.length));
    assert.deepEqual(await readmit(),result);
    const verified=await openScoringPage(await target.restart(),'gold_ledger.html');
    assert.equal(await verified.evaluate(()=>window.taskPointsGoldLedgerReady),true);
    assert.deepEqual((await goldProof(verified)).payload,{goldLedger:after.goldLedger,goldEconomy:after.goldEconomy});
  });

};
