const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const planner = require('../gold_incident_repair_preview.js');
const replay = require('../gold_recalculation.js');
const coreSource = fs.readFileSync(path.join(__dirname,'..','scoring_core.js'),'utf8');
const start = coreSource.indexOf('  function consumeVerifiedGoldRepairBackup(');
const end = coreSource.indexOf('  async function readVerifiedGoldRepairBackup()',start);
assert.ok(start >= 0 && end > start);
const actualCoreFunctions = coreSource.slice(start,end);

function fixture() {
  const old={version:1,launchDateKey:'2026-11-05',launchedAtISO:'2026-11-05T12:00:00Z',
    settledMatchupKeys:['id:old'],ignoredChampionKeys:['season1'],interestRatePercent:5};
  const incident={version:1,launchDateKey:'2026-12-12',launchedAtISO:'2026-12-13T02:17:00Z',
    settledMatchupKeys:['id:new'],ignoredChampionKeys:[],settledChampionKeys:['season1']};
  const row=(id,type,amount,balanceAfter,extra={})=>({id,type,amount,balanceAfter,playerId:'A',...extra});
  const reference=[row('opening','opening_balance',100,100,{dateKey:old.launchDateKey,createdAtISO:old.launchedAtISO}),
    row('old-margin','matchup_margin',10,110,{matchupId:'old'}),
    row('bonus','champion_bonus',25,135,{seasonId:'season1',dateKey:'2026-06-30'})];
  const evidence={format:'taskpoints-gold-incident-evidence-v1',beforeEconomy:old,incidentEconomy:incident,
    beforeLedgerCount:2,referenceLedger:structuredClone(reference)};
  const state={goldEconomy:incident,goldLedger:[...reference,row('new-margin','matchup_margin',2,137,{matchupId:'new'})],
    tasks:[{id:'keep',nested:{x:1}}],players:[{id:'A',name:'Alice'}],notes:'keep',gameHistory:[{id:'g'}]};
  return {state,evidence};
}

function install(options={}) {
  const {state,evidence}=fixture(), expected=JSON.stringify(state), approved=planner.plan(state,evidence);
  const rows=new Map([['taskpoints_v1',expected]]), token={}, writes=[];
  const localStorage={getItem:k=>rows.get(k)??null};
  const global={TaskPointsGoldIncidentRepairPreview:planner,TaskPointsCore:{}};
  const body=`
    const STORAGE_KEY='taskpoints_v1';
    let verifiedGoldRepairBackup={token,raw:expected,purpose:options.purpose||'gold-incident-repair'};
    const readPendingHabitDeltas=()=>[];
    const readPendingPlayerEdits=()=>[];
    const parseTaskPointsStorageJson=(raw)=>JSON.parse(raw);
    const validateSnapshotShape=()=>({ok:true});
    const buildOptimizedTaskPointsStorageRaw=(state)=>({chosenRaw:JSON.stringify(options.lossy?{...state,notes:'lost'}:state)});
    const cancelPendingInteractiveRecompress=()=>{};
    const safeReplaceTaskPointsStorage=(key,raw)=>{
      if(options.quota)throw Error('QuotaExceededError');
      writes.push(raw); rows.set(key,raw);
    };
    ${actualCoreFunctions}
    return {commitGoldIncidentRepair, consumeVerifiedGoldRepairBackup};
  `;
  const api=new Function('localStorage','global','token','expected','options','rows','writes',body)
    (localStorage,global,token,expected,options,rows,writes);
  return {state,evidence,expected,approved,rows,token,writes,api,global,apply(){
    return api.commitGoldIncidentRepair(expected,evidence,approved,token);
  }};
}

test('exact incident commit preserves all existing rows and non-Gold data; consumes token once',()=>{
  const h=install();
  const result=h.apply();
  assert.equal(result.verified,true);
  assert.equal(h.writes.length,1);
  const actual=JSON.parse(h.rows.get('taskpoints_v1'));
  assert.deepEqual(actual,result.state);
  assert.equal(actual.goldEconomy.launchDateKey,'2026-11-05');
  assert.deepEqual(actual.goldLedger.slice(0,h.state.goldLedger.length),h.state.goldLedger);
  const {goldEconomy,goldLedger,...rest}=actual;
  const {goldEconomy:old,goldLedger:ledger,...original}=h.state;
  assert.deepEqual(rest,original);
  assert.equal(result.adjustments.length,1);
  assert.equal(result.adjustments[0].amount,-25);
  assert.equal(h.api.consumeVerifiedGoldRepairBackup(h.token,'taskpoints_v1',
    {source:'gold-incident-repair',savePath:'gold-incident-repair'},'gold-incident-repair'),false);
  assert.throws(()=>h.apply(),/Saved data changed/);
  assert.equal(h.writes.length,1);
});

test('incident commit rejects stale raw, unrelated recovery token, active recovery and pending edits',()=>{
  for(const configure of [
    h=>h.rows.set('taskpoints_v1',JSON.stringify({...h.state,notes:'new'})),
    h=>h.rows.set('taskpoints_phase4_storage_mode_v1','indexeddb_primary'),
    h=>h.rows.set('taskpoints_emergency_recovery_hold_v1','{"active":true}'),
    h=>h.rows.set('taskpoints_pending_task_mutations_v1','{"tasks":[1]}'),
    h=>h.rows.set('taskpoints_pending_flex_order_v1','bad journal'),
    h=>h.rows.set('taskpoints_storage_guard_incident_v1','{"active":true}')
  ]){
    const h=install(); configure(h); const before=h.rows.get('taskpoints_v1');
    assert.throws(()=>h.apply()); assert.equal(h.writes.length,0);
    assert.equal(h.rows.get('taskpoints_v1'),before);
  }
  const wrong=install({purpose:'gold-recalculation'});
  assert.throws(()=>wrong.apply(),/stale or unavailable/);
  assert.equal(wrong.writes.length,0);
});

test('incident commit rejects lossy encoding and quota errors without changing the primary',()=>{
  for(const options of [{lossy:true},{quota:true}]){
    const h=install(options);
    assert.throws(()=>h.apply());
    assert.equal(h.rows.get('taskpoints_v1'),h.expected);
    assert.equal(h.writes.length,0);
  }
});

test('incident commit can preserve an already restored recovery hold without re-enabling IndexedDB',()=>{
  const h=install();
  const hold='{"active":true,"restored":true}';
  h.rows.set('taskpoints_emergency_recovery_hold_v1',hold);
  h.rows.set('taskpoints_phase4_storage_mode_v1','off');
  assert.equal(h.apply().verified,true);
  assert.equal(h.rows.get('taskpoints_emergency_recovery_hold_v1'),hold);
  assert.equal(h.rows.get('taskpoints_phase4_storage_mode_v1'),'off');
});

test('replay omits both validated historical champion reversal rows and rejects inconsistent pairs',()=>{
  const h=install();
  const repaired=h.apply().state;
  assert.deepEqual([...replay.incidentReversedChampionRows(repaired)].sort(),['bonus','gold:incident-champion-reversal:bonus']);
  const bad=structuredClone(repaired);
  bad.goldLedger.at(-1).amount=-24;
  assert.throws(()=>replay.incidentReversedChampionRows(bad),/ambiguous/);
  const ordinary=structuredClone(repaired);
  ordinary.goldLedger.at(-1).meta.reason='normal manual adjustment';
  assert.equal(replay.incidentReversedChampionRows(ordinary).size,0);
});
