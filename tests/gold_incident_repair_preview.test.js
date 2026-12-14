const test = require('node:test');
const assert = require('node:assert/strict');
const {plan,buildCandidate} = require('../gold_incident_repair_preview.js');

function fixture() {
  const start = '2026-11-05T12:00:00Z';
  const before = {version:1,launchDateKey:'2026-11-05',launchedAtISO:start,
    settledMatchupKeys:['id:old'],ignoredChampionKeys:['season1'],interestRatePercent:5};
  const incident = {version:1,launchDateKey:'2026-12-12',launchedAtISO:'2026-12-13T02:17:00Z',
    settledMatchupKeys:[],ignoredChampionKeys:[],settledChampionKeys:['season1']};
  const row = (id,type,amount,balanceAfter,extra={}) => ({id,type,playerId:'A',amount,balanceAfter,...extra});
  const reference = [row('opening','opening_balance',100,100,{dateKey:before.launchDateKey,createdAtISO:start}),
    row('margin','matchup_margin',10,110,{matchupId:'old'}),
    row('bonus','champion_bonus',25,135,{seasonId:'season1',dateKey:'2026-06-30'})];
  const evidence = {format:'taskpoints-gold-incident-evidence-v1',beforeEconomy:before,
    incidentEconomy:incident,beforeLedgerCount:2,referenceLedger:structuredClone(reference)};
  const state = {goldEconomy:structuredClone(incident),goldLedger:[...reference,
    row('new','matchup_margin',2,137,{matchupId:'new'})],players:[{id:'A',name:'Alice'}],
    tasks:[{id:'keep'}],notes:'keep'};
  return {state,evidence};
}

test('restores launch metadata and proposes append-only reversal while preserving all current data',()=>{
  const {state,evidence}=fixture(), original=structuredClone(state);
  const p=plan(state,evidence);
  assert.equal(p.launchAfter,evidence.beforeEconomy.launchedAtISO);
  assert.deepEqual(p.proposedEconomy.settledMatchupKeys,['id:old','id:new']);
  assert.deepEqual(p.proposedEconomy.ignoredChampionKeys,['season1']);
  assert.deepEqual(p.proposedEconomy.settledChampionKeys,['season1']);
  assert.equal(p.interestAfter,5);
  assert.equal(p.newerRows,1);
  assert.equal(p.directGoldDelta,-25);
  assert.equal(p.corrections[0].after,112);
  assert.deepEqual(state,original);
});
test('rejects shortened, changed or unrelated saved ledgers without mutation',()=>{
  for(const mutate of [
    s=>s.goldLedger.pop()&&s.goldLedger.pop(),
    s=>s.goldLedger[0].dateKey='2026-11-06',
    s=>s.goldEconomy.launchDateKey='2026-12-14',
    s=>s.goldLedger[3].balanceAfter=0
  ]){
    const {state,evidence}=fixture();
    mutate(state);
    const original=structuredClone(state);
    assert.throws(()=>plan(state,evidence));
    assert.deepEqual(state,original);
  }
});
test('retains a current explicit interest setting and later settlements',()=>{
  const {state,evidence}=fixture();
  state.goldEconomy.interestRatePercent=7;
  state.goldEconomy.settledMatchupKeys=['id:tie'];
  const p=plan(state,evidence);
  assert.equal(p.interestAfter,7);
  assert.ok(p.proposedEconomy.settledMatchupKeys.includes('id:tie'));
});
test('an already recorded matching reversal is not proposed again',()=>{
  const {state,evidence}=fixture();
  const p=plan(state,evidence),c=p.corrections[0];
  state.goldEconomy=p.proposedEconomy;
  state.goldLedger.push({id:c.id,type:'manual_adjustment',playerId:c.playerId,amount:c.delta,balanceAfter:c.after,seasonId:c.seasonId,meta:{reversalOf:c.originalId,reason:'gold_incident_historical_champion_reversal',originalDateKey:c.effectiveOriginalDate}});
  const again=plan(state,evidence);
  assert.equal(again.metadataChanged,false);
  assert.equal(again.corrections.length,0);
});


test('candidate construction appends a stable correction and preserves every other field',()=>{
  const {state,evidence}=fixture(), original=structuredClone(state);
  const result=buildCandidate(state,evidence,plan(state,evidence),'2026-12-14T17:00:00.000Z');
  assert.deepEqual(state,original);
  assert.deepEqual(result.candidate.goldLedger.slice(0,state.goldLedger.length),state.goldLedger);
  assert.equal(result.adjustments.length,1);
  const row=result.adjustments[0];
  assert.equal(row.id,'gold:incident-champion-reversal:bonus');
  assert.equal(row.meta.reversalOf,'bonus');
  assert.equal(row.meta.reason,'gold_incident_historical_champion_reversal');
  assert.equal(row.amount,-25);
  assert.equal(row.balanceAfter,112);
  const {goldEconomy,goldLedger,...other}=result.candidate;
  const {goldEconomy:oldEconomy,goldLedger:oldLedger,...oldOther}=state;
  assert.deepEqual(other,oldOther);
  assert.equal(plan(result.candidate,evidence).corrections.length,0);
  assert.throws(()=>buildCandidate(result.candidate,evidence,plan(result.candidate,evidence),'2026-12-14T17:00:00.000Z'),/No incident repair/);
});

test('a changed approved preview refuses candidate construction',()=>{
  const {state,evidence}=fixture(),p=plan(state,evidence);
  p.corrections[0].delta=-2;
  assert.throws(()=>buildCandidate(state,evidence,p,'2026-12-14T17:00:00.000Z'),/preview changed/);
});


test('an incomplete or ambiguous prior reversal is rejected rather than silently reused',()=>{
  const {state,evidence}=fixture(),p=plan(state,evidence),c=p.corrections[0];
  state.goldLedger.push({id:c.id,type:'manual_adjustment',playerId:c.playerId,amount:c.delta,balanceAfter:c.after,meta:{reversalOf:c.originalId}});
  assert.throws(()=>plan(state,evidence),/prior correction conflicts/);
});
