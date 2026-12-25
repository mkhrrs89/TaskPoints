const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const planner=require('../gold_downstream_repair'), audit=require('../audit_gold_integrity');
const stamp='2026-11-05T11:46:23.479Z', incident='2026-12-13T02:17:53.484Z',time='2026-12-22T17:00:00.000Z';
function fixture(){
 const economy={version:1,launchDateKey:'2026-11-05',launchedAtISO:stamp,ignoredChampionKeys:['s1','s2','s3']};
 const ledger=['A','B','C'].map(playerId=>({id:'open'+playerId,playerId,type:'opening_balance',amount:100,balanceAfter:100,dateKey:economy.launchDateKey,createdAtISO:stamp}));
 for(const [i,playerId] of ['A','B','C'].entries())ledger.push({id:'bonus'+i,playerId,type:'champion_bonus',amount:i===2?30:25,balanceAfter:i===2?130:125,seasonId:'s'+(i+1),dateKey:'2026-10-31'});
 ledger.push({id:'margin',type:'matchup_margin',playerId:'B',opponentId:'A',matchupId:'m',amount:1,balanceAfter:126,dateKey:'2026-12-13'},
 {id:'loss',type:'matchup_theft',playerId:'A',opponentId:'B',matchupId:'m',transferId:'t',amount:-12.5,balanceAfter:112.5,dateKey:'2026-12-13',meta:{theftRate:.1,pregameGold:125}},
 {id:'gain',type:'matchup_theft',playerId:'B',opponentId:'A',matchupId:'m',transferId:'t',amount:12.5,balanceAfter:138.5,dateKey:'2026-12-13',meta:{theftRate:.1,opponentPregameGold:125}});
 const state={players:['A','B','C'].map(id=>({id,name:id})),goldEconomy:economy,goldLedger:ledger,matchups:[{id:'m',dateKey:'2026-12-13',goldOutcome:{settled:true,winnerId:'B',loserId:'A',theftRate:.1,loserPregameGold:125,theftGoldStolen:12.5,marginGoldAwarded:1,settledAtISO:'2026-12-13T12:00:00Z'}}],tasks:[{id:'keep'}]};
 const recovery={timestamp:'2026-12-22T16:59:59Z',state:structuredClone({...state,goldEconomy:{...economy,launchDateKey:'2026-12-12',launchedAtISO:incident,ignoredChampionKeys:[]}})};
 for(const [i,playerId] of ['A','B','C'].entries())ledger.push({id:'gold:incident-champion-reversal:bonus'+i,playerId,type:'manual_adjustment',amount:i===2?-30:-25,balanceAfter:[87.5,113.5,100][i],seasonId:'s'+(i+1),dateKey:'2026-12-22',createdAtISO:time,meta:{reason:'gold_incident_historical_champion_reversal',reversalOf:'bonus'+i,originalDateKey:'2026-10-31'}});
 return {state,recovery};
}
test('replay derives zero-net corrections, preserves every original row and does not alter existing outcomes',()=>{
 const {state,recovery}=fixture(), before=structuredClone(state), p=planner.plan(state);
 assert.equal(p.reviewed,1);assert.equal(p.changed,1);assert.equal(p.redistributed,2.5);
 assert.deepEqual(p.wallets.map(w=>[w.id,w.delta]),[['A',2.5],['B',-2.5]]);
 const result=planner.buildCandidate(state,recovery,p,'2026-12-24T12:00:00Z');
 assert.deepEqual(state,before);assert.deepEqual(result.candidate.goldLedger.slice(0,state.goldLedger.length),state.goldLedger);
 assert.deepEqual(result.candidate.matchups,state.matchups);assert.deepEqual(result.candidate.goldEconomy,state.goldEconomy);
 const empty={...recovery.state,goldLedger:[]};
 assert.deepEqual(audit.buildGoldIntegrityChecks(result.candidate,{rollingBackups:[empty],verifiedIncidentRecovery:recovery}).map(c=>c.status),['PASS','PASS','PASS','PASS']);
 assert.throws(()=>planner.plan(result.candidate),/already exists/);
});
test('rejects missing or altered recovery evidence, changed preview, missing rate, conflicting outcome, unsupported later row',()=>{
 for(const change of [
   ({recovery})=>{recovery.state.goldLedger[0].amount=99},
   ({recovery})=>{recovery.state.goldLedger.pop()},
   ({recovery})=>{recovery.timestamp='2026-12-23T00:00:00Z'},
 ]){const f=fixture(),p=planner.plan(f.state);change(f);assert.throws(()=>planner.buildCandidate(f.state,f.recovery,p,time),/snapshot/);}
 for(const change of [
   s=>{s.matchups[0].goldOutcome.theftRate=.05},
   s=>{s.gameHistory=[{matchupId:'m',goldOutcome:{...s.matchups[0].goldOutcome,theftGoldStolen:1}}]},
   s=>{s.goldLedger.push({id:'new',playerId:'A',type:'season_interest',amount:1,balanceAfter:88.5})},
 ]){const {state}=fixture();change(state);assert.throws(()=>planner.plan(state));}
 const {state,recovery}=fixture(),p=planner.plan(state);p.redistributed=1;assert.throws(()=>planner.buildCandidate(state,recovery,p,time),/Preview changed/);
});
test('downstream commit uses separate single-use recovery purpose and protects non-Gold data',()=>{
 const {state,recovery}=fixture(), raw=JSON.stringify(state), approved=planner.plan(state), token={};
 const core=fs.readFileSync(path.join(__dirname,'../scoring_core.js'),'utf8');
 const source=core.slice(core.indexOf('  function consumeVerifiedGoldRepairBackup('),core.indexOf('  async function readVerifiedGoldRepairBackup()'));
 assert.match(core,/purpose === 'gold-downstream-repair' \? 'downstream-pre-repair' : 'latest'/);
 for(const purpose of ['gold-downstream-repair','gold-incident-repair']){
   let stored=raw;let writes=0;
   const global={TaskPointsGoldDownstreamRepair:planner,TaskPointsCore:{}},localStorage={getItem:k=>k==='taskpoints_v1'?stored:null};
   const api=new Function('global','localStorage','token','raw','purpose','write',`
     const STORAGE_KEY='taskpoints_v1';let verifiedGoldRepairBackup={token,raw,purpose};
     const readPendingHabitDeltas=()=>[],readPendingPlayerEdits=()=>[];
     const parseTaskPointsStorageJson=JSON.parse,validateSnapshotShape=()=>({ok:true});
     const buildOptimizedTaskPointsStorageRaw=s=>({chosenRaw:JSON.stringify(s)});
     const cancelPendingInteractiveRecompress=()=>{},safeReplaceTaskPointsStorage=(k,v)=>write(v);
     ${source}
     return {commitGoldDownstreamRepair};
   `)(global,localStorage,token,raw,purpose,v=>{stored=v;writes++;});
   if(purpose==='gold-downstream-repair'){const result=api.commitGoldDownstreamRepair(raw,recovery,approved,token);assert.equal(result.verified,true);assert.equal(writes,1);assert.throws(()=>api.commitGoldDownstreamRepair(raw,recovery,approved,token));}
   else {assert.throws(()=>api.commitGoldDownstreamRepair(raw,recovery,approved,token),/stale or unavailable/);assert.equal(writes,0);}
 }
});

test('Gold replay recognizes only the complete verified theft redistribution',()=>{
  const replay=require('../gold_recalculation');
  const {state,recovery}=fixture();
  const {candidate,adjustments}=planner.buildCandidate(state,recovery,planner.plan(state),'2026-12-24T12:00:00Z');
  const verify=rows=>replay.verifiedRedistributionRows({...candidate,goldLedger:rows});
  const rows=candidate.goldLedger;
  const ordinary={id:'manual',type:'manual_adjustment',amount:1,playerId:'A'};
  assert.deepEqual([...verify([...rows,ordinary])],adjustments.map(r=>r.id));
  assert.equal(verify([...state.goldLedger,ordinary]).size,0);
  assert.throws(()=>verify(rows.slice(0,-1)),/could not be verified/);
  assert.throws(()=>verify([...rows,adjustments[0]]),/could not be verified/);
  for(const patch of [{amount:1},{id:'other'},{meta:{}},{playerId:'C'},{balanceAfter:1}]){
    assert.throws(()=>verify([...rows.slice(0,-1),{...rows.at(-1),...patch}]),/could not be verified/);
  }
});
