const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildGoldIntegrityChecks } = require('../audit_gold_integrity.js');

function fixture() {
  return {
    players: [{id:'D',name:'Drumpf'},{id:'B',name:'Rival'}],
    goldEconomy: {version:1,launchDateKey:'2026-11-05',
      launchedAtISO:'2026-11-05T11:46:23.000Z',
      ignoredSameDayMatchupKeys:[],settledMatchupKeys:['id:today']},
    goldLedger: [
      {id:'open-d',type:'opening_balance',playerId:'D',amount:4.7,balanceAfter:4.7,dateKey:'2026-11-05'},
      {id:'open-b',type:'opening_balance',playerId:'B',amount:10,balanceAfter:10,dateKey:'2026-11-05'},
      {id:'margin',type:'matchup_margin',matchupId:'today',playerId:'D',amount:1.3,balanceAfter:6,dateKey:'2026-11-05'},
      {id:'loss',type:'matchup_theft',transferId:'t',matchupId:'today',playerId:'B',opponentId:'D',amount:-.2,balanceAfter:9.8,dateKey:'2026-11-05'},
      {id:'gain',type:'matchup_theft',transferId:'t',matchupId:'today',playerId:'D',opponentId:'B',amount:.2,balanceAfter:6.2,dateKey:'2026-11-05'}
    ],
    matchups: [
      {id:'old',dateKey:'2026-11-03',goldOutcome:{settled:true,winnerId:'D',loserId:'B',theftGoldStolen:12,marginGoldAwarded:1.1}},
      {id:'today',dateKey:'2026-11-05',goldOutcome:{settled:true,winnerId:'D',loserId:'B',theftGoldStolen:.2,marginGoldAwarded:1.3}}
    ]
  };
}
const copy=s=>JSON.parse(JSON.stringify(s));
const run=(s,prior=s)=>buildGoldIntegrityChecks(s,{rollingBackups:[{source:'prior',state:copy(prior)}]});
const statuses=x=>x.map(c=>c.status);
test('fresh ledger ignores prelaunch thefts and passes all checks',()=>{
 const s=fixture(), before=JSON.stringify(s);
 assert.deepEqual(statuses(run(s)),['PASS','PASS','PASS','PASS']);
 assert.equal(JSON.stringify(s),before);
});
test('wrong running balance is a hard failure',()=>{
 const s=fixture();s.goldLedger[4].balanceAfter=100;
 assert.equal(run(s)[0].status,'FAIL');
});
test('broken or duplicate theft pair is caught',()=>{
 const s=fixture();s.goldLedger.push({...s.goldLedger[4]});
 assert.equal(run(s)[0].status,'FAIL');
 assert.equal(run(s)[1].status,'FAIL');
});
test('post-launch missing theft is a hard failure',()=>{
 const s=fixture();
 s.matchups.push({id:'new',dateKey:'2026-11-06',
 goldOutcome:{settled:true,winnerId:'D',loserId:'B',theftGoldStolen:2}});
 assert.equal(run(s)[2].status,'FAIL');
});
test('post-launch missing margin is a hard failure',()=>{
 const s=fixture();
 s.matchups.push({id:'new',dateKey:'2026-11-06',
 goldOutcome:{settled:true,winnerId:'D',loserId:'B',marginGoldAwarded:3}});
 assert.equal(run(s)[2].status,'FAIL');
});
test('unexpected Gold launch change and missing historical IDs are detected',()=>{
 const prior=fixture(),current=copy(prior);
 current.goldEconomy.launchedAtISO='2026-11-06T10:00:00Z';
 assert.equal(run(current,prior)[3].status,'FAIL');
 const missing=copy(prior);missing.goldLedger.splice(2,1);
 assert.equal(run(missing,prior)[3].status,'FAIL');
});
test('missing prior baseline warns rather than claiming continuity verified',()=>{
 assert.deepEqual(statuses(buildGoldIntegrityChecks(fixture())),['PASS','PASS','PASS','WARN']);
});
test('Audit page wires four Gold checks without replacing existing checks',()=>{
 const audit=fs.readFileSync(path.join(__dirname,'../audit.html'),'utf8');
 assert.match(audit,/audit_gold_integrity\.js\?v=20261224-incident-recovery-baseline-3/);
 assert.match(audit,/checks\.push\(\.\.\.window\.TaskPointsAuditGoldIntegrity\.buildGoldIntegrityChecks/);
 assert.match(audit,/buildHabitViceScoringDateAudit/);
 assert.match(audit,/daily-total-parity/);
});

test('gameHistory row uses matchupId rather than its per-player history-row ID',()=>{
 const s=fixture();
 s.gameHistory=[{id:'history-row-123',matchupId:'today',dateKey:'2026-11-05',
   goldOutcome:{settled:true,winnerId:'D',loserId:'B',theftGoldStolen:.2,marginGoldAwarded:1.3}}];
 assert.equal(run(s)[2].status,'PASS');
});
test('invalid economy metadata does not downgrade a real duplicate-ledger failure',()=>{
 const s=fixture();delete s.goldEconomy;
 s.goldLedger.push({...s.goldLedger[4]});
 const results=buildGoldIntegrityChecks(s);
 assert.equal(results[0].status,'FAIL');
 assert.equal(results[1].status,'FAIL');
 assert.equal(results[3].status,'FAIL');
});

function incidentFixture() {
 const now=fixture();
 now.goldEconomy.launchedAtISO='2026-11-05T11:46:23.479Z';
 now.goldEconomy.ignoredChampionKeys=['s1','s2','s3'];
 now.goldLedger.filter(r=>r.type==='opening_balance').forEach(r=>r.createdAtISO=now.goldEconomy.launchedAtISO);
 let balance=6.2;
 for (const [i,amount] of [25,25,30].entries()) {
   balance=Math.round((balance+amount)*10)/10;
   now.goldLedger.push({id:'bonus'+i,type:'champion_bonus',playerId:'D',seasonId:'s'+(i+1),dateKey:'2026-10-31',amount,balanceAfter:balance});
 }
 const prior=copy(now);
 prior.goldEconomy.launchedAtISO='2026-12-13T02:17:53.484Z';
 prior.goldEconomy.launchDateKey='2026-12-12';
 prior.goldEconomy.ignoredChampionKeys=[];
 for (const [i,amount] of [25,25,30].entries()) {
   balance=Math.round((balance-amount)*10)/10;
   now.goldLedger.push({id:'gold:incident-champion-reversal:bonus'+i,type:'manual_adjustment',playerId:'D',seasonId:'s'+(i+1),dateKey:'2026-12-22',createdAtISO:'2026-12-22T17:00:00.000Z',amount:-amount,balanceAfter:balance,meta:{reason:'gold_incident_historical_champion_reversal',reversalOf:'bonus'+i,originalDateKey:'2026-10-31'}});
 }
 return {now,prior};
}
test('verified incident launch repair preserves pre-repair snapshots and remains read only',()=>{
 const {now,prior}=incidentFixture();const before=JSON.stringify({now,prior});
 const checks=buildGoldIntegrityChecks(now,{rollingBackups:[{source:'old',state:prior},{source:'new',state:copy(now)}]});
 assert.deepEqual(statuses(checks),['PASS','PASS','PASS','PASS']);
 assert.match(checks[3].actual,/1 pre-repair snapshot/);
 assert.equal(JSON.stringify({now,prior}),before);
});
test('incident recognition fails closed on unexpected launch, missing/mutated history or invalid reversal',()=>{
 for(const change of [
   (n,p)=>{n.goldEconomy.launchedAtISO='2026-11-05T11:46:24.479Z'},
   (n,p)=>{p.goldEconomy.launchedAtISO='2026-12-14T02:17:53.484Z'},
   (n,p)=>{n.goldLedger.splice(2,1)},
   (n,p)=>{n.goldLedger[2].dateKey='2026-11-06'},
   (n,p)=>{n.goldLedger.at(-1).meta.reversalOf='bonus0'},
   (n,p)=>{n.goldLedger.at(-1).amount=-29},
   (n,p)=>{n.goldLedger[0].createdAtISO='2026-11-05T11:46:24.479Z'},
   (n,p)=>{n.goldLedger.pop()},
   (n,p)=>{p.goldLedger=copy(n.goldLedger)},
 ]) { const {now,prior}=incidentFixture();change(now,prior);assert.equal(run(now,prior)[3].status,'FAIL',change.toString()); }
});
test('one recognized pre-repair backup cannot hide mismatches in another',()=>{
 const {now,prior}=incidentFixture();const unrelated=copy(prior);unrelated.goldEconomy.launchedAtISO='2026-12-15T00:00:00Z';
 assert.equal(buildGoldIntegrityChecks(now,{rollingBackups:[prior,unrelated]})[3].status,'FAIL');
});

test('known timestamp transition reports precise failed evidence without allowing it',()=>{
 const {now,prior}=incidentFixture();
 prior.goldLedger[2].dateKey='2026-11-07';
 const check=run(now,prior)[3];
 assert.equal(check.status,'FAIL');
 assert.match(check.details.join(' '),/Backup ledger differs at row 3 of 8 \(fields: dateKey\)/);
});
test('known timestamp transition reports reversal already in a stale backup',()=>{
 const {now,prior}=incidentFixture();
 prior.goldLedger.push(copy(now.goldLedger.at(-3)));
 const check=run(now,prior)[3];
 assert.equal(check.status,'FAIL');
 assert.match(check.details.join(' '),/Backup already contains an incident reversal/);
});

test('empty incident rolling snapshots require a verified nonempty independent recovery baseline',()=>{
 const {now,prior}=incidentFixture();const empty={...prior,goldLedger:[]};
 const recovery={timestamp:'2026-12-22T16:59:59.000Z',state:prior};
 const options={rollingBackups:[empty,empty,empty]};
 assert.equal(buildGoldIntegrityChecks(now,options)[3].status,'FAIL');
 const check=buildGoldIntegrityChecks(now,{...options,verifiedIncidentRecovery:recovery})[3];
 assert.equal(check.status,'PASS');
 assert.match(check.actual,/3 empty incident snapshot/);
 assert.match(check.actual,/Independent pre-repair copy: 8 unchanged transactions verified/);
 for(const invalid of [
   {...recovery,timestamp:'2026-12-22T17:01:00Z'},
   {...recovery,state:empty},
   {...recovery,state:{...prior,goldLedger:prior.goldLedger.slice(0,-1)}},
   {...recovery,state:{...prior,goldLedger:prior.goldLedger.slice(1)}},
 ]) assert.equal(buildGoldIntegrityChecks(now,{...options,verifiedIncidentRecovery:invalid})[3].status,'FAIL');
 const changed=copy(now);changed.goldLedger[2].dateKey='2026-11-06';
 assert.equal(buildGoldIntegrityChecks(changed,{...options,verifiedIncidentRecovery:recovery})[3].status,'FAIL');
 const unrelated=copy(prior);unrelated.goldEconomy.launchedAtISO='2026-12-15T02:00:00.000Z';
 assert.equal(buildGoldIntegrityChecks(now,{rollingBackups:[empty,unrelated],verifiedIncidentRecovery:recovery})[3].status,'FAIL');
});
test('empty same-launch backups cannot count as history verification',()=>{
 const {now}=incidentFixture();
 assert.equal(run(now,{...now,goldLedger:[]})[3].status,'WARN');
});
